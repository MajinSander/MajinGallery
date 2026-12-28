// A capture card's sound reaches the silent output, both when the card is a
// Windows recording device and when its driver hands the sound over directly.
// VB-Cable and HiFi Cable play the parts: what's played into one comes out of
// its recording device, like the console's sound out of the card's.
#include "AudioPassthrough.h"

#include <audioclient.h>
#include <mmdeviceapi.h>
#include <cstdio>

namespace
{
    int g_failures = 0;

    void Check(bool ok, const char* name, float level)
    {
        printf("%s %s: level %.4f\n", ok ? "PASS" : "FAIL", name, level);
        if (!ok)
            ++g_failures;
    }

    const AudioPassthrough::Device* Find(const std::vector<AudioPassthrough::Device>& devices, std::wstring_view prefix)
    {
        for (const auto& d : devices)
            if (d.name.starts_with(prefix))
                return &d;
        return nullptr;
    }

    std::vector<float> Tone(uint64_t& sample, size_t frames)
    {
        std::vector<float> out(frames * 2);
        for (size_t i = 0; i < frames; ++i, ++sample)
            out[i * 2] = out[i * 2 + 1] = 0.05f * std::sin(float(sample % 48000) * 440.f * 6.2831853f / 48000.f);
        return out;
    }

    void PlayTone(const std::wstring& id, const std::atomic<bool>& stop)
    {
        winrt::init_apartment();
        auto enumerator = winrt::create_instance<IMMDeviceEnumerator>(__uuidof(MMDeviceEnumerator));
        winrt::com_ptr<IMMDevice> device;
        winrt::check_hresult(enumerator->GetDevice(id.c_str(), device.put()));
        winrt::com_ptr<IAudioClient> client;
        winrt::check_hresult(device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, client.put_void()));
        WAVEFORMATEX format{ WAVE_FORMAT_IEEE_FLOAT, 2, 48000, 48000 * 8, 8, 32, 0 };
        winrt::check_hresult(client->Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM, 1000000, 0, &format, nullptr));
        winrt::com_ptr<IAudioRenderClient> render;
        winrt::check_hresult(client->GetService(IID_PPV_ARGS(render.put())));
        UINT32 size = 0;
        winrt::check_hresult(client->GetBufferSize(&size));
        winrt::check_hresult(client->Start());
        for (uint64_t sample = 0; !stop; Sleep(5))
        {
            UINT32 padding = 0;
            BYTE* buffer = nullptr;
            if (FAILED(client->GetCurrentPadding(&padding)) || padding == size || FAILED(render->GetBuffer(size - padding, &buffer)))
                continue;
            auto tone = Tone(sample, size - padding);
            memcpy(buffer, tone.data(), tone.size() * sizeof(float));
            render->ReleaseBuffer(size - padding, 0);
        }
        client->Stop();
    }

    float LoudestLevel(const AudioPassthrough& audio, const std::function<void()>& tick)
    {
        float level = 0.f;
        AudioPassthrough::Status status;
        for (int i = 0; i < 800 && level < 0.03f; ++i, Sleep(10))
        {
            tick();
            status = audio.GetStatus();
            level = std::max(level, status.level);
        }
        printf("  via %ls, %zu sources%ls%ls\n", status.device.c_str(), status.sources.size(), status.sources.empty() ? L"" : L": ",
               status.sources.empty() ? status.error.c_str() : status.sources[0].c_str());
        return level;
    }
}

int main()
{
    winrt::init_apartment();
    auto outputs = AudioPassthrough::EnumerateOutputDevices();
    auto inputs = AudioPassthrough::EnumerateInputDevices();
    for (const auto& d : outputs)
        printf("output %ls%s\n", d.name.c_str(), d.isDefault ? " (default)" : "");
    for (const auto& d : inputs)
        printf("input %ls\n", d.name.c_str());

    const wchar_t* cables[2][2] = { { L"CABLE Input", L"CABLE Output" }, { L"Hi-Fi Cable Input", L"Hi-Fi Cable Output" } };
    // The replay never goes to the default device, so that one plays the console.
    auto* first = Find(outputs, cables[0][0]);
    const int console = first && !first->isDefault ? 1 : 0;
    auto* consoleIn = Find(outputs, cables[console][0]);
    auto* card = Find(inputs, cables[console][1]);
    auto* silent = Find(outputs, cables[1 - console][0]);
    if (!consoleIn || !card || !silent)
    {
        printf("FAIL the virtual cables are missing\n");
        return 1;
    }

    {
        std::atomic<bool> stop = false;
        std::thread player([&] { PlayTone(consoleIn->id, stop); });
        AudioPassthrough audio;
        audio.Configure(true, silent->id, 0, { L"Card", nullptr, card->id });
        float level = LoudestLevel(audio, [] {});
        Check(level > 0.03f, "sound from the card's recording device is replayed", level);
        audio.Shutdown();
        stop = true;
        player.join();
    }
    {
        AudioPassthrough audio;
        auto feed = std::make_shared<AudioFeed>();
        audio.Configure(true, silent->id, 0, { L"Card", feed, {} });
        uint64_t sample = 0;
        float level = LoudestLevel(audio, [&] { feed->Push(Tone(sample, 480)); });
        Check(level > 0.03f, "sound from the card's driver is replayed", level);
    }
    printf("%d failures\n", g_failures);
    return g_failures ? 1 : 0;
}
