#include "AudioPassthrough.h"
#include "SilentOutput.h"
#include "WindowUtil.h"

#include <audioclient.h>
#include <audioclientactivationparams.h>
#include <audiopolicy.h>
#include <functiondiscoverykeys_devpkey.h>
#include <mmdeviceapi.h>
#include <tlhelp32.h>

#include <deque>
#include <map>
#include <set>

namespace
{
    constexpr UINT32 kSampleRate = 48000;
    constexpr UINT32 kChannels = 2;
    constexpr REFERENCE_TIME kBufferDuration = 400000; // 40 ms, in 100 ns units
    constexpr size_t kPrimeFrames = kSampleRate / 50;   // 20 ms before a source starts playing
    constexpr size_t kMaxQueuedFrames = kSampleRate / 10; // Drop backlog beyond 100 ms

    // Waits for ActivateAudioInterfaceAsync. C++/WinRT makes it agile, as required.
    struct ActivationHandler : winrt::implements<ActivationHandler, IActivateAudioInterfaceCompletionHandler>
    {
        winrt::handle done{ CreateEventW(nullptr, TRUE, FALSE, nullptr) };

        HRESULT STDMETHODCALLTYPE ActivateCompleted(IActivateAudioInterfaceAsyncOperation*) override
        {
            SetEvent(done.get());
            return S_OK;
        }
    };

    WAVEFORMATEX PcmFormat()
    {
        WAVEFORMATEX f{};
        f.wFormatTag = WAVE_FORMAT_PCM;
        f.nChannels = kChannels;
        f.nSamplesPerSec = kSampleRate;
        f.wBitsPerSample = 16;
        f.nBlockAlign = f.nChannels * f.wBitsPerSample / 8;
        f.nAvgBytesPerSec = f.nSamplesPerSec * f.nBlockAlign;
        return f;
    }

    WAVEFORMATEX FloatFormat()
    {
        WAVEFORMATEX f{};
        f.wFormatTag = WAVE_FORMAT_IEEE_FLOAT;
        f.nChannels = kChannels;
        f.nSamplesPerSec = kSampleRate;
        f.wBitsPerSample = 32;
        f.nBlockAlign = f.nChannels * f.wBitsPerSample / 8;
        f.nAvgBytesPerSec = f.nSamplesPerSec * f.nBlockAlign;
        return f;
    }

    // The card's place in the capture list, where apps go by process id.
    constexpr DWORD kCardSource = 0;

    // Loopback capture of one process and everything it spawned, or of a capture card.
    struct ProcessCapture
    {
        DWORD pid = 0;
        std::shared_ptr<AudioFeed> feed; // Set for a card whose driver hands us the sound
        winrt::com_ptr<IAudioClient> client;
        winrt::com_ptr<IAudioCaptureClient> capture;
        winrt::handle event{ CreateEventW(nullptr, FALSE, FALSE, nullptr) };
        std::deque<float> queue; // Interleaved stereo samples
        bool primed = false;

        // Diagnostics for the status line.
        ULONGLONG startedAt = GetTickCount64();
        ULONGLONG lastPacketAt = 0; // Any data from Windows, even silence
        ULONGLONG lastSoundAt = 0;  // Data with at least one non-zero sample
        HRESULT lastError = S_OK;
        std::wstring errorStage;

        bool Check(HRESULT hr, const wchar_t* stage)
        {
            if (SUCCEEDED(hr))
                return true;
            lastError = hr;
            errorStage = stage;
            return false;
        }

        // How this capture is doing, for the status line; empty when sound is flowing.
        std::wstring Health() const
        {
            ULONGLONG now = GetTickCount64();
            if (FAILED(lastError))
            {
                wchar_t text[48];
                swprintf_s(text, L"error 0x%08X", unsigned(lastError));
                return errorStage + L": " + text;
            }
            if (now - startedAt < 3000 || now - lastSoundAt < 3000)
                return {};
            if (now - lastPacketAt < 3000)
                return L"getting only silence";
            return L"no data from Windows";
        }

        bool StartCard(IMMDeviceEnumerator* enumerator, const AudioPassthrough::Card& card)
        {
            pid = kCardSource;
            feed = card.feed;
            if (feed)
            {
                feed->Take(); // Skip what piled up before we were listening
                return true;
            }
            if (!Check(card.endpoint.empty() ? E_NOTFOUND : S_OK, L"no encuentro su sonido; elígelo en Audio > Ajustes manuales"))
                return false;
            winrt::com_ptr<IMMDevice> device;
            if (!Check(enumerator->GetDevice(card.endpoint.c_str(), device.put()), L"Open recording device") ||
                !Check(device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, client.put_void()), L"Activate recording device"))
                return false;
            WAVEFORMATEX format = PcmFormat();
            DWORD flags = AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY | AUDCLNT_STREAMFLAGS_NOPERSIST;
            HRESULT hr = client->Initialize(AUDCLNT_SHAREMODE_SHARED, flags, kBufferDuration * 5, 0, &format, nullptr);
            // Windows counts a card's sound as a microphone.
            if (!Check(hr, hr == E_ACCESSDENIED ? L"Windows no me deja: activa Configuración > Privacidad > Micrófono para apps de escritorio"
                                                : L"Initialize recording") ||
                !Check(client->GetService(IID_PPV_ARGS(capture.put())), L"Get capture service"))
                return false;
            return Check(client->Start(), L"Start recording");
        }

        bool Start(DWORD processId)
        {
            pid = processId;
            AUDIOCLIENT_ACTIVATION_PARAMS params{};
            params.ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK;
            params.ProcessLoopbackParams.TargetProcessId = processId;
            params.ProcessLoopbackParams.ProcessLoopbackMode = PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE;
            PROPVARIANT pv{};
            pv.vt = VT_BLOB;
            pv.blob.cbSize = sizeof(params);
            pv.blob.pBlobData = reinterpret_cast<BYTE*>(&params);

            auto handler = winrt::make_self<ActivationHandler>();
            winrt::com_ptr<IActivateAudioInterfaceAsyncOperation> op;
            if (!Check(ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, __uuidof(IAudioClient), &pv,
                                                   handler.get(), op.put()), L"Activate process loopback"))
                return false;
            DWORD wait = WaitForSingleObject(handler->done.get(), 5000);
            if (wait != WAIT_OBJECT_0)
                return Check(HRESULT_FROM_WIN32(wait == WAIT_TIMEOUT ? ERROR_TIMEOUT : GetLastError()), L"Wait for audio activation");

            HRESULT activateResult = E_FAIL;
            winrt::com_ptr<::IUnknown> unknown;
            if (!Check(op->GetActivateResult(&activateResult, unknown.put()), L"Get activation result") ||
                !Check(activateResult, L"Activate process loopback") || !Check(unknown ? S_OK : E_POINTER, L"Get audio client"))
                return false;
            if (!Check(unknown->QueryInterface(IID_PPV_ARGS(client.put())), L"Get audio client"))
                return false;

            // Process loopback has no mix format of its own; we ask for 48 kHz 16-bit stereo.
            WAVEFORMATEX format = PcmFormat();
            DWORD flags = AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM;
            if (!Check(client->Initialize(AUDCLNT_SHAREMODE_SHARED, flags, kBufferDuration * 5, 0, &format, nullptr), L"Initialize capture"))
                return false;
            if (!Check(client->SetEventHandle(event.get()), L"Set capture event"))
                return false;
            if (!Check(client->GetService(IID_PPV_ARGS(capture.put())), L"Get capture service"))
                return false;
            return Check(client->Start(), L"Start capture");
        }

        void Drain()
        {
            if (feed)
            {
                auto samples = feed->Take();
                if (!samples.empty())
                    lastPacketAt = GetTickCount64();
                if (std::any_of(samples.begin(), samples.end(), [](float v) { return v != 0.f; }))
                    lastSoundAt = lastPacketAt;
                queue.insert(queue.end(), samples.begin(), samples.end());
            }

            // Read packets until the buffer is empty. GetBuffer is used directly
            // rather than GetNextPacketSize, which some builds report as 0.
            for (int guard = 0; capture && guard < 64; ++guard)
            {
                BYTE* data = nullptr;
                UINT32 frames = 0;
                DWORD flags = 0;
                HRESULT hr = capture->GetBuffer(&data, &frames, &flags, nullptr, nullptr);
                if (!Check(hr, L"Read capture packet"))
                    break;
                if (hr == AUDCLNT_S_BUFFER_EMPTY || frames == 0)
                    break;
                ULONGLONG now = GetTickCount64();
                lastPacketAt = now;
                const bool silent = (flags & AUDCLNT_BUFFERFLAGS_SILENT) || !data;
                auto* samples = reinterpret_cast<const int16_t*>(data);
                bool sound = false;
                for (UINT32 i = 0; i < frames * kChannels; ++i)
                {
                    int16_t v = silent ? 0 : samples[i];
                    sound |= v != 0;
                    queue.push_back(v / 32768.f);
                }
                if (sound)
                    lastSoundAt = now;
                if (!Check(capture->ReleaseBuffer(frames), L"Release capture packet"))
                    break;
            }

            // Keep latency bounded if playback can't keep up.
            size_t frames = queue.size() / kChannels;
            if (frames > kMaxQueuedFrames)
                queue.erase(queue.begin(), queue.begin() + static_cast<std::ptrdiff_t>((frames - kPrimeFrames) * kChannels));
            if (!primed && queue.size() / kChannels >= kPrimeFrames)
                primed = true;
        }

        ~ProcessCapture()
        {
            if (client)
                client->Stop();
        }
    };

    std::wstring ExeName(DWORD pid)
    {
        return WindowUtil::ProcessExe(pid);
    }

    std::map<DWORD, DWORD> ParentMap()
    {
        std::map<DWORD, DWORD> parents;
        HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if (snapshot == INVALID_HANDLE_VALUE)
            return parents;
        PROCESSENTRY32W entry{ sizeof(entry) };
        for (BOOL ok = Process32FirstW(snapshot, &entry); ok; ok = Process32NextW(snapshot, &entry))
            parents[entry.th32ProcessID] = entry.th32ParentProcessID;
        CloseHandle(snapshot);
        return parents;
    }

    // Every process with an audio session on any output device, minus system
    // sounds, Discord and ourselves. A process whose parent is also in the set
    // is dropped, since capturing the parent's tree already includes it.
    std::set<DWORD> AudioProcesses()
    {
        std::set<DWORD> pids;
        winrt::com_ptr<IMMDeviceEnumerator> enumerator;
        if (FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, IID_PPV_ARGS(enumerator.put()))))
            return pids;
        winrt::com_ptr<IMMDeviceCollection> devices;
        if (FAILED(enumerator->EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, devices.put())))
            return pids;

        UINT deviceCount = 0;
        devices->GetCount(&deviceCount);
        for (UINT d = 0; d < deviceCount; ++d)
        {
            winrt::com_ptr<IMMDevice> device;
            winrt::com_ptr<IAudioSessionManager2> manager;
            winrt::com_ptr<IAudioSessionEnumerator> sessions;
            if (FAILED(devices->Item(d, device.put())) ||
                FAILED(device->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr, manager.put_void())) ||
                FAILED(manager->GetSessionEnumerator(sessions.put())))
                continue;

            int sessionCount = 0;
            sessions->GetCount(&sessionCount);
            for (int s = 0; s < sessionCount; ++s)
            {
                winrt::com_ptr<IAudioSessionControl> control;
                if (FAILED(sessions->GetSession(s, control.put())))
                    continue;
                auto control2 = control.try_as<IAudioSessionControl2>();
                AudioSessionState state = AudioSessionStateExpired;
                DWORD pid = 0;
                if (!control2 || control2->IsSystemSoundsSession() == S_OK || FAILED(control2->GetState(&state)) ||
                    state == AudioSessionStateExpired || FAILED(control2->GetProcessId(&pid)) || pid == 0)
                    continue;
                pids.insert(pid);
            }
        }

        DWORD self = GetCurrentProcessId();
        std::erase_if(pids, [self](DWORD pid) {
            if (pid == self)
                return true;
            auto name = ExeName(pid);
            return _wcsnicmp(name.c_str(), L"Discord", 7) == 0;
        });

        auto parents = ParentMap();
        std::set<DWORD> roots;
        for (DWORD pid : pids)
        {
            bool covered = false;
            DWORD cur = pid;
            for (int depth = 0; depth < 32; ++depth)
            {
                auto it = parents.find(cur);
                if (it == parents.end() || it->second == 0 || it->second == cur)
                    break;
                cur = it->second;
                if (pids.count(cur))
                {
                    covered = true;
                    break;
                }
            }
            if (!covered)
                roots.insert(pid);
        }
        return roots;
    }
}

AudioPassthrough::AudioPassthrough()
{
    m_wake = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    m_thread = std::thread([this] { ThreadMain(); });
}

AudioPassthrough::~AudioPassthrough()
{
    Shutdown();
    CloseHandle(m_wake);
}

void AudioPassthrough::Shutdown()
{
    m_stop = true;
    SetEvent(m_wake);
    if (m_thread.joinable())
        m_thread.join();
}

static std::vector<AudioPassthrough::Device> EnumerateDevices(EDataFlow flow)
{
    std::vector<AudioPassthrough::Device> result;
    winrt::com_ptr<IMMDeviceEnumerator> enumerator;
    if (FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, IID_PPV_ARGS(enumerator.put()))))
        return result;

    std::wstring defaultId;
    winrt::com_ptr<IMMDevice> defaultDevice;
    if (SUCCEEDED(enumerator->GetDefaultAudioEndpoint(flow, eConsole, defaultDevice.put())))
    {
        LPWSTR id = nullptr;
        if (SUCCEEDED(defaultDevice->GetId(&id)))
            defaultId = id;
        CoTaskMemFree(id);
    }

    winrt::com_ptr<IMMDeviceCollection> devices;
    if (FAILED(enumerator->EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE, devices.put())))
        return result;
    UINT count = 0;
    devices->GetCount(&count);
    for (UINT i = 0; i < count; ++i)
    {
        winrt::com_ptr<IMMDevice> device;
        if (FAILED(devices->Item(i, device.put())))
            continue;
        AudioPassthrough::Device d;
        LPWSTR id = nullptr;
        if (SUCCEEDED(device->GetId(&id)))
            d.id = id;
        CoTaskMemFree(id);

        winrt::com_ptr<IPropertyStore> props;
        if (SUCCEEDED(device->OpenPropertyStore(STGM_READ, props.put())))
        {
            PROPVARIANT name;
            PropVariantInit(&name);
            if (SUCCEEDED(props->GetValue(PKEY_Device_FriendlyName, &name)) && name.vt == VT_LPWSTR)
                d.name = name.pwszVal;
            PropVariantClear(&name);
        }
        d.isDefault = d.id == defaultId;
        result.push_back(std::move(d));
    }
    return result;
}

std::vector<AudioPassthrough::Device> AudioPassthrough::EnumerateOutputDevices()
{
    return EnumerateDevices(eRender);
}

std::vector<AudioPassthrough::Device> AudioPassthrough::EnumerateInputDevices()
{
    return EnumerateDevices(eCapture);
}

void AudioPassthrough::Configure(bool enabled, const std::wstring& deviceId, DWORD targetProcess, const Card& card)
{
    Config config{ enabled, deviceId, targetProcess, card };
    std::lock_guard lock(m_mutex);
    if (config == m_config)
        return;
    m_config = config;
    ++m_generation;
    SetEvent(m_wake);
}

AudioPassthrough::Status AudioPassthrough::GetStatus() const
{
    std::lock_guard lock(m_mutex);
    return m_status;
}

void AudioPassthrough::ThreadMain()
{
    winrt::init_apartment(winrt::apartment_type::multi_threaded);
    auto enumerator = winrt::try_create_instance<IMMDeviceEnumerator>(__uuidof(MMDeviceEnumerator));
    uint64_t lastGeneration = 0;
    while (!m_stop)
    {
        if (enumerator)
            SilentOutput::UnmuteLeftovers(enumerator.get());
        Config config;
        uint64_t generation;
        {
            std::lock_guard lock(m_mutex);
            config = m_config;
            generation = m_generation;
        }
        if (generation != lastGeneration)
        {
            m_rejected.clear();
            lastGeneration = generation;
        }

        if (config.enabled)
        {
            try
            {
                RunPipeline(config, generation);
            }
            catch (winrt::hresult_error const& e)
            {
                std::lock_guard lock(m_mutex);
                m_status = {};
                wchar_t code[32];
                swprintf_s(code, L" (0x%08X)", unsigned(e.code()));
                m_status.error = std::wstring(e.message()) + code;
            }
        }
        else
        {
            std::lock_guard lock(m_mutex);
            m_status = {};
        }

        // Wait for a config change (or retry a failed pipeline after a moment).
        bool changed;
        {
            std::lock_guard lock(m_mutex);
            changed = generation != m_generation;
        }
        if (!changed && !m_stop)
            WaitForSingleObject(m_wake, 2000);
    }
    enumerator = nullptr;
    winrt::uninit_apartment();
}

void AudioPassthrough::RunPipeline(const Config& config, uint64_t generation)
{
    // Playback on a device nobody listens to.
    winrt::com_ptr<IMMDeviceEnumerator> enumerator;
    winrt::check_hresult(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, IID_PPV_ARGS(enumerator.put())));
    // Process loopback includes session volume, so muting the replay itself would
    // also mute what Discord captures. It doesn't include the device's mute.
    // Without a silent device nothing is played: it must never be heard twice.
    std::unique_ptr<SilentOutput::Lease> output;
    winrt::com_ptr<IAudioClient> render;
    winrt::handle renderEvent{ CreateEventW(nullptr, FALSE, FALSE, nullptr) };
    WAVEFORMATEX format = FloatFormat();
    HRESULT hr = S_OK;
    for (auto skip = m_rejected; !render;)
    {
        output.reset();
        std::wstring why;
        output = SilentOutput::Acquire(enumerator.get(), config.deviceId, skip, &why);
        if (!output)
        {
            std::lock_guard lock(m_mutex);
            m_status = {};
            m_status.error = L"No hay ninguna salida de audio libre, así que el stream va sin sonido (no lo pongo por la que "
                             L"escuchas). En cuanto una quede libre se activará solo:" + why;
            return;
        }
        // Some devices are listed but can't be opened, e.g. when another app holds
        // them exclusively. Move on to the next one.
        winrt::com_ptr<IAudioClient> client;
        hr = output->Device()->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, client.put_void());
        if (SUCCEEDED(hr))
            hr = client->Initialize(AUDCLNT_SHAREMODE_SHARED,
                                    AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM |
                                        AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY | AUDCLNT_STREAMFLAGS_NOPERSIST,
                                    kBufferDuration, 0, &format, nullptr);
        if (SUCCEEDED(hr))
            hr = client->SetEventHandle(renderEvent.get());
        if (SUCCEEDED(hr))
            hr = client->Start();
        if (SUCCEEDED(hr))
            render = std::move(client);
        else
            skip.insert(output->Id());
    }

    winrt::com_ptr<IAudioRenderClient> renderClient;
    winrt::check_hresult(render->GetService(IID_PPV_ARGS(renderClient.put())));
    // Also recover sessions left at zero (or muted) by previous versions or
    // Windows' saved app volume.
    winrt::com_ptr<ISimpleAudioVolume> volume;
    winrt::check_hresult(render->GetService(IID_PPV_ARGS(volume.put())));
    winrt::check_hresult(volume->SetMasterVolume(1.f, nullptr));
    winrt::check_hresult(volume->SetMute(FALSE, nullptr));
    UINT32 bufferFrames = 0;
    winrt::check_hresult(render->GetBufferSize(&bufferFrames));

    std::map<DWORD, std::unique_ptr<ProcessCapture>> captures;
    struct Failure { std::wstring reason; ULONGLONG retryAt; };
    std::map<DWORD, Failure> failed;
    ULONGLONG lastScan = 0;
    std::vector<float> mix;

    // Listens to this process the way Discord does, to catch a driver whose mute
    // does reach the capture. After a few seconds of proof it's closed.
    auto selfCheck = std::make_unique<ProcessCapture>();
    if (!selfCheck->Start(GetCurrentProcessId()))
        selfCheck.reset();
    ULONGLONG playingSince = 0;

    while (!m_stop)
    {
        {
            std::lock_guard lock(m_mutex);
            if (generation != m_generation)
                break;
        }

        // Track which apps to capture.
        ULONGLONG now = GetTickCount64();
        if (now - lastScan >= 1500)
        {
            lastScan = now;
            SilentOutput::UnmuteLeftovers(enumerator.get(), output->Id());
            const bool muted = output->Muted();
            if (!muted || !output->Free(enumerator.get()))
            {
                // It's somebody's output now: hand it back at once and find another.
                if (!muted)
                    m_rejected.insert(output->Id()); // Unmuted by hand: don't fight over it.
                render->Stop();
                SetEvent(m_wake);
                break;
            }
            // The app's own volume does reach Discord, so keep it up whatever the mixer says.
            volume->SetMasterVolume(1.f, nullptr);
            volume->SetMute(FALSE, nullptr);

            const bool card = !config.card.name.empty();
            std::set<DWORD> wanted = card ? std::set<DWORD>{ kCardSource } : config.targetProcess ? std::set<DWORD>{ config.targetProcess } : AudioProcesses();
            std::erase_if(failed, [&](auto& kv) { return !wanted.count(kv.first); });
            std::erase_if(captures, [&](auto& kv) {
                if (!wanted.count(kv.first))
                    return true;
                if (FAILED(kv.second->lastError))
                {
                    failed[kv.first] = { kv.second->Health(), now + 5000 };
                    return true;
                }
                return false;
            });
            for (DWORD pid : wanted)
            {
                auto failure = failed.find(pid);
                if (captures.count(pid) || (failure != failed.end() && now < failure->second.retryAt))
                    continue;
                auto capture = std::make_unique<ProcessCapture>();
                if (card ? capture->StartCard(enumerator.get(), config.card) : capture->Start(pid))
                {
                    captures.emplace(pid, std::move(capture));
                    failed.erase(pid);
                }
                else
                    failed[pid] = { capture->Health(), GetTickCount64() + 5000 };
            }

            auto sourceName = [&](DWORD pid) { return card ? config.card.name : ExeName(pid); };
            std::vector<std::wstring> sources;
            for (auto& kv : captures)
            {
                std::wstring name = sourceName(kv.first);
                auto health = kv.second->Health();
                if (!health.empty())
                    name += L" (" + health + L")";
                sources.push_back(std::move(name));
            }
            for (const auto& [pid, failure] : failed)
                sources.push_back(sourceName(pid) + L" (" + failure.reason + L"; retrying)");
            std::lock_guard lock(m_mutex);
            m_status.running = !captures.empty();
            m_status.error.clear();
            m_status.device = output->Name();
            m_status.sources = std::move(sources);
        }

        HANDLE waits[] = { renderEvent.get(), m_wake };
        DWORD wait = WaitForMultipleObjects(2, waits, FALSE, 100);
        if (wait == WAIT_OBJECT_0 + 1)
            continue; // Recheck config/stop; re-signalling here causes a busy loop.
        if (wait == WAIT_FAILED)
            winrt::throw_last_error();

        for (auto& kv : captures)
            kv.second->Drain();

        UINT32 padding = 0;
        hr = render->GetCurrentPadding(&padding);
        if (FAILED(hr))
            throw winrt::hresult_error(hr, L"La salida de audio ha dejado de funcionar; buscando otra.");
        UINT32 frames = bufferFrames - padding;
        if (frames == 0)
            continue;

        mix.assign(size_t(frames) * kChannels, 0.f);
        for (auto& kv : captures)
        {
            ProcessCapture& c = *kv.second;
            if (!c.primed)
                continue;
            size_t n = std::min(mix.size(), c.queue.size());
            for (size_t i = 0; i < n; ++i)
                mix[i] += c.queue[i];
            c.queue.erase(c.queue.begin(), c.queue.begin() + static_cast<std::ptrdiff_t>(n));
            if (c.queue.empty())
                c.primed = false; // Ran dry: re-buffer instead of crackling.
        }

        BYTE* out = nullptr;
        winrt::check_hresult(renderClient->GetBuffer(frames, &out));
        auto* dst = reinterpret_cast<float*>(out);
        float peak = 0.f;
        for (size_t i = 0; i < mix.size(); ++i)
        {
            float v = std::clamp(mix[i], -1.f, 1.f);
            dst[i] = v;
            peak = std::max(peak, std::abs(v));
        }
        winrt::check_hresult(renderClient->ReleaseBuffer(frames, 0));

        if (selfCheck)
        {
            selfCheck->Drain();
            bool heard = std::any_of(selfCheck->queue.begin(), selfCheck->queue.end(), [](float v) { return v != 0.f; });
            selfCheck->queue.clear();
            if (peak > 0.001f && playingSince == 0)
                playingSince = GetTickCount64();
            if (heard || FAILED(selfCheck->lastError))
                selfCheck.reset();
            else if (playingSince && GetTickCount64() - playingSince > 3000)
            {
                m_rejected.insert(output->Id());
                SetEvent(m_wake);
                break;
            }
        }

        {
            std::lock_guard lock(m_mutex);
            m_status.level = std::max(m_status.level * 0.85f, peak);
        }
    }

    render->Stop();
    std::lock_guard lock(m_mutex);
    m_status = {};
}
