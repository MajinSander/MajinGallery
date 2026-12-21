// Opt-in Windows hardware test. A quiet tone source and the helper run as
// siblings, so capturing the helper's process tree cannot capture the tone
// directly. No microphone or audio files are used.
#include "../src/AudioPassthrough.cpp"
#include "../src/SilentOutput.h"
#include <endpointvolume.h>
#include <iostream>

namespace
{
    struct Child
    {
        winrt::handle process;
        explicit Child(const std::wstring& args)
        {
            wchar_t path[MAX_PATH]{};
            GetModuleFileNameW(nullptr, path, ARRAYSIZE(path));
            std::wstring command = L"\"" + std::wstring(path) + L"\" " + args;
            STARTUPINFOW startup{ sizeof(startup) };
            startup.dwFlags = STARTF_USESHOWWINDOW | STARTF_USESTDHANDLES;
            startup.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
            startup.hStdError = GetStdHandle(STD_ERROR_HANDLE);
            startup.wShowWindow = SW_HIDE;
            PROCESS_INFORMATION info{};
            winrt::check_bool(CreateProcessW(nullptr, command.data(), nullptr, nullptr,
                TRUE, CREATE_NO_WINDOW, nullptr, nullptr, &startup, &info));
            process.attach(info.hProcess);
            CloseHandle(info.hThread);
        }
        DWORD Pid() const { return GetProcessId(process.get()); }
        ~Child()
        {
            // Only terminate the synthetic child owned by this test.
            if (WaitForSingleObject(process.get(), 0) == WAIT_TIMEOUT)
            {
                TerminateProcess(process.get(), 0);
                WaitForSingleObject(process.get(), 2000);
            }
        }
    };

    void Tone(const std::wstring& deviceId)
    {
        auto enumerator = winrt::create_instance<IMMDeviceEnumerator>(__uuidof(MMDeviceEnumerator));
        winrt::com_ptr<IMMDevice> device;
        winrt::check_hresult(deviceId.empty() ? enumerator->GetDefaultAudioEndpoint(eRender, eConsole, device.put())
                                              : enumerator->GetDevice(deviceId.c_str(), device.put()));
        winrt::com_ptr<IAudioClient> render;
        winrt::check_hresult(device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, render.put_void()));
        auto format = FloatFormat();
        GUID session;
        winrt::check_hresult(CoCreateGuid(&session));
        winrt::check_hresult(render->Initialize(AUDCLNT_SHAREMODE_SHARED,
            AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_NOPERSIST,
            kBufferDuration, 0, &format, &session));
        winrt::com_ptr<IAudioRenderClient> output;
        winrt::check_hresult(render->GetService(IID_PPV_ARGS(output.put())));
        UINT32 size = 0;
        winrt::check_hresult(render->GetBufferSize(&size));
        winrt::check_hresult(render->Start());
        uint64_t sample = 0;
        auto started = GetTickCount64();
        while (GetTickCount64() - started < 60000)
        {
            UINT32 padding = 0;
            winrt::check_hresult(render->GetCurrentPadding(&padding));
            if (size > padding)
            {
                BYTE* buffer = nullptr;
                winrt::check_hresult(output->GetBuffer(size - padding, &buffer));
                auto dst = reinterpret_cast<float*>(buffer);
                for (UINT32 i = 0; i < size - padding; ++i, ++sample)
                    dst[2*i] = dst[2*i+1] = .01f * std::sin(float(sample % kSampleRate) * 440.f * 6.2831853f / kSampleRate);
                winrt::check_hresult(output->ReleaseBuffer(size - padding, 0));
            }
            Sleep(5);
        }
        render->Stop();
    }

    // Replays like the app does. Exit code 0: sound went out; 2: refused for lack of a silent output.
    int Relay(DWORD source, const std::wstring& deviceId, DWORD duration)
    {
        AudioPassthrough audio;
        audio.Configure(true, deviceId, source);
        float peak = 0;
        bool refused = false;
        auto started = GetTickCount64();
        while (GetTickCount64() - started < duration)
        {
            const auto status = audio.GetStatus();
            if (!status.error.empty() && !refused)
                std::cout << "relay: " << winrt::to_string(status.error) << std::endl;
            refused |= !status.error.empty();
            peak = std::max(peak, status.level);
            Sleep(20);
        }
        return peak >= .002f ? 0 : refused ? 2 : 3;
    }

    winrt::com_ptr<IMMDevice> Device(const std::wstring& id)
    {
        auto enumerator = winrt::create_instance<IMMDeviceEnumerator>(__uuidof(MMDeviceEnumerator));
        winrt::com_ptr<IMMDevice> device;
        winrt::check_hresult(enumerator->GetDevice(id.c_str(), device.put()));
        return device;
    }

    winrt::com_ptr<IAudioEndpointVolume> EndpointVolume(const std::wstring& id)
    {
        winrt::com_ptr<IAudioEndpointVolume> volume;
        winrt::check_hresult(Device(id)->Activate(__uuidof(IAudioEndpointVolume), CLSCTX_ALL, nullptr, volume.put_void()));
        return volume;
    }

    bool Muted(const std::wstring& id)
    {
        BOOL muted = FALSE;
        winrt::check_hresult(EndpointVolume(id)->GetMute(&muted));
        return muted != FALSE;
    }

    // Loudest the process gets on the device over a second. Windows also lists its
    // loopback captures as sessions of the default output, but those stay at zero.
    float LevelOn(const std::wstring& id, DWORD pid)
    {
        winrt::com_ptr<IAudioSessionManager2> manager;
        winrt::check_hresult(Device(id)->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr, manager.put_void()));
        winrt::com_ptr<IAudioSessionEnumerator> sessions;
        winrt::check_hresult(manager->GetSessionEnumerator(sessions.put()));
        int count = 0;
        sessions->GetCount(&count);
        std::vector<winrt::com_ptr<IAudioMeterInformation>> meters;
        for (int i = 0; i < count; ++i)
        {
            winrt::com_ptr<IAudioSessionControl> control;
            winrt::check_hresult(sessions->GetSession(i, control.put()));
            DWORD owner = 0;
            control.as<IAudioSessionControl2>()->GetProcessId(&owner);
            if (owner == pid)
                meters.push_back(control.as<IAudioMeterInformation>());
        }
        float loudest = 0;
        for (int i = 0; i < 50 && !meters.empty(); ++i, Sleep(20))
            for (auto& meter : meters)
            {
                float peak = 0;
                meter->GetPeakValue(&peak);
                loudest = std::max(loudest, peak);
            }
        return loudest;
    }

    DWORD ExitCode(const Child& child, DWORD timeout)
    {
        DWORD code = STILL_ACTIVE;
        WaitForSingleObject(child.process.get(), timeout);
        winrt::check_bool(GetExitCodeProcess(child.process.get(), &code));
        return code;
    }

    // Roles and sessions of every output, to make sense of a failure on CI.
    void PrintOutputs()
    {
        auto enumerator = winrt::create_instance<IMMDeviceEnumerator>(__uuidof(MMDeviceEnumerator));
        for (const auto& d : AudioPassthrough::EnumerateOutputDevices())
        {
            std::cout << "OUTPUT " << winrt::to_string(d.name) << " muted=" << Muted(d.id) << " roles:";
            for (ERole role : { eConsole, eMultimedia, eCommunications })
            {
                winrt::com_ptr<IMMDevice> device;
                LPWSTR id = nullptr;
                if (SUCCEEDED(enumerator->GetDefaultAudioEndpoint(eRender, role, device.put())) &&
                    SUCCEEDED(device->GetId(&id)) && d.id == id)
                    std::cout << ' ' << int(role);
                CoTaskMemFree(id);
            }
            winrt::com_ptr<IAudioSessionManager2> manager;
            winrt::com_ptr<IAudioSessionEnumerator> sessions;
            winrt::check_hresult(Device(d.id)->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr, manager.put_void()));
            winrt::check_hresult(manager->GetSessionEnumerator(sessions.put()));
            int count = 0;
            sessions->GetCount(&count);
            for (int i = 0; i < count; ++i)
            {
                winrt::com_ptr<IAudioSessionControl> control;
                winrt::check_hresult(sessions->GetSession(i, control.put()));
                DWORD pid = 0;
                AudioSessionState state = AudioSessionStateExpired;
                control->GetState(&state);
                control.as<IAudioSessionControl2>()->GetProcessId(&pid);
                std::cout << " [" << winrt::to_string(ExeName(pid)) << " pid " << pid << " state " << int(state) << "]";
            }
            std::cout << std::endl;
        }
    }

    int g_failures = 0;
    void Expect(bool ok, const char* what)
    {
        std::cout << (ok ? "PASS  " : "FAIL  ") << what << std::endl;
        g_failures += ok ? 0 : 1;
    }

    void TestRanking()
    {
        using SilentOutput::Rank;
        const int steam = Rank({ L"Steam Streaming Speakers", L"ROOT", Speakers });
        const int monitor = Rank({ L"NVIDIA High Definition Audio", L"HDAUDIO", DigitalAudioDisplayDevice });
        const int realtek = Rank({ L"Realtek(R) Audio", L"HDAUDIO", Speakers });
        const int headset = Rank({ L"USB Headset", L"USB", Headset });
        Expect(steam >= 0 && steam < monitor && monitor < realtek && realtek < headset, "ranking: Steam, monitor, speakers, headset");
        Expect(Rank({ L"SteelSeries Sonar Virtual Audio Device", L"ROOT", Speakers }) < 0, "ranking: virtual mixers are never automatic");
        Expect(Rank({ L"Steam Streaming Microphone", L"ROOT", Speakers }) < 0, "ranking: virtual microphones are never automatic");
    }

    float Measure(ProcessCapture& capture, DWORD duration)
    {
        float peak = 0;
        auto started = GetTickCount64();
        while (GetTickCount64() - started < duration)
        {
            capture.Drain();
            for (float value : capture.queue) peak = std::max(peak, std::abs(value));
            capture.queue.clear();
            Sleep(5);
        }
        return peak;
    }
}

int wmain(int argc, wchar_t** argv)
{
    winrt::init_apartment(winrt::apartment_type::multi_threaded);
    try
    {
        const std::wstring mode = argc > 1 ? argv[1] : L"";
        if (mode == L"--source")
        {
            Tone(argc > 2 ? argv[2] : L"");
            return 0;
        }
        if (mode == L"--relay")
            return Relay(std::stoul(argv[2]), argv[3], std::stoul(argv[4]));

        TestRanking();

        // VB-Cable's two outputs share one stream: while something plays on one, the
        // other can't be opened. That one stands in for a blocked device.
        std::wstring listening, silent, sibling;
        for (const auto& d : AudioPassthrough::EnumerateOutputDevices())
        {
            if (d.isDefault)
                listening = d.id;
            else if (d.name.find(L"CABLE In 16ch") != std::wstring::npos)
                sibling = d.id;
            else
                silent = d.id;
        }
        if (listening.empty() || silent.empty())
        {
            PrintOutputs();
            throw winrt::hresult_error(E_FAIL, L"The test needs a default output and another one");
        }
        PrintOutputs();
        EndpointVolume(silent)->SetMute(FALSE, nullptr);

        Child source(L"--source");
        {
            ProcessCapture capture;
            if (!capture.Start(source.Pid()) || Measure(capture, 1500) < .002f)
                throw winrt::hresult_error(E_FAIL, L"Test tone unavailable");
        }
        auto relayArgs = [&](const std::wstring& device, int duration) {
            return L"--relay " + std::to_wstring(source.Pid()) + L" \"" + device + L"\" " + std::to_wstring(duration);
        };

        {
            Child relay(relayArgs(silent, 9000));
            ProcessCapture discord; // Same API and target Discord uses
            if (!discord.Start(relay.Pid()))
                throw winrt::hresult_error(E_FAIL, L"Relay capture failed");
            Expect(Measure(discord, 5500) > .002f, "viewers get the sound, also after the self-check");
            Expect(Muted(silent), "the silent output is muted meanwhile");
            Expect(!Muted(listening) && LevelOn(listening, relay.Pid()) == 0.f, "nothing extra plays where the user listens");
            // Proof that the meter would have noticed.
            Expect(LevelOn(listening, source.Pid()) > .002f, "the game itself is still heard there");
            Expect(ExitCode(relay, 5000) == 0, "the replay reports sound");
            Expect(!Muted(silent), "the output is unmuted afterwards");
        }
        {
            // Automatic, and asking for the default output: a silent one or nothing.
            Child automatic(relayArgs(L"", 5000)), onDefault(relayArgs(listening, 5000));
            Sleep(2000);
            Expect(LevelOn(listening, automatic.Pid()) == 0.f, "automatic never plays on the default output");
            Expect(LevelOn(listening, onDefault.Pid()) == 0.f, "choosing the default output doesn't play on it either");
            Expect(!Muted(listening), "the default output is never muted");
            const DWORD a = ExitCode(automatic, 5000), b = ExitCode(onDefault, 5000);
            Expect((a == 0 || a == 2) && (b == 0 || b == 2), "it finds a silent output or says there is none");
        }
        if (!sibling.empty())
        {
            Child holder(L"--source \"" + silent + L"\"");
            Sleep(1000);
            Child relay(relayArgs(sibling, 2500));
            const DWORD code = ExitCode(relay, 6000);
            Expect((code == 0 || code == 2) && !Muted(sibling), "an output that can't be opened is skipped and left as it was");
        }
        {
            Child relay(relayArgs(silent, 30000));
            Sleep(1500);
            const bool before = Muted(silent);
            Child other(L"--source \"" + silent + L"\"");
            Sleep(3000);
            Expect(before && !Muted(silent), "the output is handed back when another app uses it");
        }
        {
            {
                Child relay(relayArgs(silent, 30000));
                Sleep(1500);
            } // Killed
            const bool left = Muted(silent);
            AudioPassthrough next;
            Sleep(1000);
            Expect(left && !Muted(silent), "a restart unmutes the output after a crash");
        }
        std::cout << g_failures << " failures" << std::endl;
        return g_failures ? 1 : 0;
    }
    catch (winrt::hresult_error const& e)
    {
        std::cerr << "Audio test failed: 0x" << std::hex << unsigned(e.code()) << " " << winrt::to_string(e.message()) << std::endl;
        return 1;
    }
}
