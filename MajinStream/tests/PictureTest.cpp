// Runs the real conversion on known colours and checks the 8-bit result viewers get.
#include "CardFrame.h"
#include "Picture.h"

#include <DirectXPackedVector.h>
#include <array>
#include <cstdio>
#include <thread>

namespace
{
    using Rgb = std::array<float, 3>; // Linear nits
    using Codes = std::array<int, 3>;

    int g_failures = 0;

    void Check(bool ok, const char* name, const std::string& detail = {})
    {
        printf("%s %s%s%s\n", ok ? "PASS" : "FAIL", name, detail.empty() ? "" : ": ", detail.c_str());
        if (!ok)
            ++g_failures;
    }

    std::string Text(const Codes& c)
    {
        return "(" + std::to_string(c[0]) + "," + std::to_string(c[1]) + "," + std::to_string(c[2]) + ")";
    }

    float Decode(int code)
    {
        float c = code / 255.f;
        return c <= 0.04045f ? c / 12.92f : std::pow((c + 0.055f) / 1.055f, 2.4f);
    }

    float Encode(float linear)
    {
        return 255.f * (linear <= 0.0031308f ? linear * 12.92f : 1.055f * std::pow(linear, 1.f / 2.4f) - 0.055f);
    }

    // An HDR monitor with a DCI-P3 gamut and a 1000-nit peak.
    DisplayInfo HdrMonitor()
    {
        DisplayInfo d;
        d.hdr = true;
        d.sdrWhiteNits = 240.f;
        d.edid.valid = true;
        d.edid.maxLuminance = 1000.f;
        const float p3[3][2] = { { 0.680f, 0.320f }, { 0.265f, 0.690f }, { 0.150f, 0.060f } };
        memcpy(d.edid.primaries, p3, sizeof(p3));
        return d;
    }

    winrt::com_ptr<ID3D11Texture2D> Frame(const Gpu& gpu, const std::vector<Rgb>& pixels, UINT width)
    {
        using namespace DirectX::PackedVector;
        std::vector<HALF> data;
        for (const auto& p : pixels)
        {
            for (float c : p)
                data.push_back(XMConvertFloatToHalf(c / 80.f));
            data.push_back(XMConvertFloatToHalf(1.f));
        }
        D3D11_TEXTURE2D_DESC desc{};
        desc.Width = width;
        desc.Height = UINT(pixels.size()) / width;
        desc.MipLevels = desc.ArraySize = 1;
        desc.Format = DXGI_FORMAT_R16G16B16A16_FLOAT;
        desc.SampleDesc.Count = 1;
        desc.BindFlags = D3D11_BIND_SHADER_RESOURCE;
        D3D11_SUBRESOURCE_DATA init{ data.data(), width * 4 * UINT(sizeof(HALF)), 0 };
        winrt::com_ptr<ID3D11Texture2D> texture;
        winrt::check_hresult(gpu.device->CreateTexture2D(&desc, &init, texture.put()));
        return texture;
    }

    std::vector<Codes> Output(const Gpu& gpu, const Tonemapper& tonemapper)
    {
        winrt::com_ptr<ID3D11Resource> resource;
        tonemapper.OutputSrv()->GetResource(resource.put());
        auto texture = resource.as<ID3D11Texture2D>();
        D3D11_TEXTURE2D_DESC desc{};
        texture->GetDesc(&desc);
        desc.Usage = D3D11_USAGE_STAGING;
        desc.BindFlags = 0;
        desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
        winrt::com_ptr<ID3D11Texture2D> staging;
        winrt::check_hresult(gpu.device->CreateTexture2D(&desc, nullptr, staging.put()));
        gpu.context->CopyResource(staging.get(), texture.get());
        D3D11_MAPPED_SUBRESOURCE mapped{};
        winrt::check_hresult(gpu.context->Map(staging.get(), 0, D3D11_MAP_READ, 0, &mapped));
        std::vector<Codes> out;
        for (UINT y = 0; y < desc.Height; ++y)
        {
            auto* row = static_cast<const uint8_t*>(mapped.pData) + size_t(y) * mapped.RowPitch;
            for (UINT x = 0; x < desc.Width; ++x)
                out.push_back({ row[x * 4 + 2], row[x * 4 + 1], row[x * 4] });
        }
        gpu.context->Unmap(staging.get(), 0);
        return out;
    }

    std::vector<Codes> Convert(const Gpu& gpu, const std::vector<Rgb>& pixels, const TonemapParams& params)
    {
        Tonemapper tonemapper;
        tonemapper.Init(gpu);
        auto frame = Frame(gpu, pixels, UINT(pixels.size()));
        tonemapper.Process(frame.get(), UINT(pixels.size()), 1, params);
        return Output(gpu, tonemapper);
    }

    // Every pixel the same colour, so dithering averages out.
    std::array<double, 3> Average(const Gpu& gpu, const Rgb& color, const TonemapParams& params)
    {
        constexpr UINT size = 256;
        Tonemapper tonemapper;
        tonemapper.Init(gpu);
        auto frame = Frame(gpu, std::vector<Rgb>(size * size, color), size);
        tonemapper.Process(frame.get(), size, size, params);
        std::array<double, 3> sum{};
        for (const auto& p : Output(gpu, tonemapper))
            for (int c = 0; c < 3; ++c)
                sum[c] += p[c];
        for (double& s : sum)
            s /= double(size) * size;
        return sum;
    }

    void SdrGameIsUnchanged(const Gpu& gpu)
    {
        std::vector<Codes> colors;
        for (int i = 0; i < 256; ++i)
            colors.push_back({ i, i, i });
        for (int v : { 64, 160, 255 })
            for (Codes c : { Codes{ v, 0, 0 }, Codes{ 0, v, 0 }, Codes{ 0, 0, v }, Codes{ v, v, 0 }, Codes{ 0, v, v }, Codes{ v, 0, v } })
                colors.push_back(c);
        colors.push_back({ 224, 172, 105 });
        colors.push_back({ 250, 20, 40 });

        DisplayInfo display = HdrMonitor();
        std::vector<Rgb> pixels;
        for (const auto& c : colors)
            pixels.push_back({ Decode(c[0]) * display.sdrWhiteNits, Decode(c[1]) * display.sdrWhiteNits, Decode(c[2]) * display.sdrWhiteNits });
        auto out = Convert(gpu, pixels, PictureParams(Settings{}, display, false));
        int wrong = 0;
        std::string first;
        for (size_t i = 0; i < colors.size(); ++i)
            if (out[i] != colors[i] && wrong++ == 0)
                first = Text(colors[i]) + " became " + Text(out[i]);
        Check(wrong == 0, "an SDR game keeps every colour", wrong ? std::to_string(wrong) + " changed, first " + first : "");
    }

    void HdrMidtonesMatch(const Gpu& gpu)
    {
        auto params = PictureParams(Settings{}, HdrMonitor(), true);
        double worst = 0;
        for (float nits : { 1.f, 5.f, 20.f, 50.f, 100.f, 140.f })
            worst = std::max(worst, std::abs(Average(gpu, { nits, nits, nits }, params)[0] - Encode(nits / 203.f)));
        Check(worst < 0.6, "HDR shadows and midtones keep their brightness up to 140 nits", "worst difference " + std::to_string(worst));
        double white = Average(gpu, { 203.f, 203.f, 203.f }, params)[0];
        Check(white > 236, "HDR paper white is close to SDR white", std::to_string(white));
    }

    void HdrHighlightsKeepOrder(const Gpu& gpu)
    {
        auto params = PictureParams(Settings{}, HdrMonitor(), true);
        double last = -1;
        bool rising = true;
        for (float nits : { 150.f, 203.f, 300.f, 500.f, 1000.f })
        {
            double v = Average(gpu, { nits, nits, nits }, params)[0];
            rising = rising && v > last + 0.5;
            last = v;
        }
        Check(rising && last > 254.9, "HDR highlights stay distinct up to the monitor's peak", "peak " + std::to_string(last));
    }

    void HdrColorsStayVivid(const Gpu& gpu)
    {
        auto params = PictureParams(Settings{}, HdrMonitor(), true);
        double worst = 0;
        for (Rgb c : { Rgb{ 140.f, 0.f, 0.f }, Rgb{ 0.f, 140.f, 0.f }, Rgb{ 0.f, 0.f, 140.f } })
        {
            auto out = Average(gpu, c, params);
            for (int i = 0; i < 3; ++i)
                if (c[i] == 0.f)
                    worst = std::max(worst, out[i]);
        }
        Check(worst < 40, "pure HDR colours are not washed out", "worst leak " + std::to_string(worst));
    }

    void HdrHueKeptPastPeak(const Gpu& gpu)
    {
        auto params = PictureParams(Settings{}, HdrMonitor(), true);
        auto out = Average(gpu, { 4000.f, 1600.f, 800.f }, params);
        double wantG = Encode(0.4f), wantB = Encode(0.2f);
        Check(std::abs(out[1] - wantG) < 1 && std::abs(out[2] - wantB) < 1, "a light brighter than the monitor's peak keeps its hue",
              std::to_string(out[0]) + "," + std::to_string(out[1]) + "," + std::to_string(out[2]));
    }

    void HdrGradientsAreSmooth(const Gpu& gpu)
    {
        auto params = PictureParams(Settings{}, HdrMonitor(), true);
        double worst = 0;
        for (float code : { 20.25f, 20.5f, 60.4f, 100.75f })
        {
            float c = code / 255.f;
            float nits = 203.f * (c <= 0.04045f ? c / 12.92f : std::pow((c + 0.055f) / 1.055f, 2.4f));
            worst = std::max(worst, std::abs(Average(gpu, { nits, nits, nits }, params)[0] - code));
        }
        Check(worst < 0.1, "levels between two 8-bit steps are dithered", "worst difference " + std::to_string(worst));
    }

    void VividnessAddsColor(const Gpu& gpu)
    {
        Settings settings;
        auto normal = Average(gpu, { 100.f, 60.f, 40.f }, PictureParams(settings, HdrMonitor(), true));
        settings.vividness = 130;
        auto vivid = Average(gpu, { 100.f, 60.f, 40.f }, PictureParams(settings, HdrMonitor(), true));
        auto grey = Average(gpu, { 60.f, 60.f, 60.f }, PictureParams(settings, HdrMonitor(), true));
        Check(vivid[0] - vivid[2] > normal[0] - normal[2] + 10, "Viveza above 100% saturates colours");
        Check(std::abs(grey[0] - grey[2]) < 0.1, "Viveza leaves greys neutral");
    }

    // Capture surfaces can be bigger than the window they show after a resize.
    void PaddingIsIgnored(const Gpu& gpu)
    {
        constexpr UINT width = 64, height = 40;
        std::vector<Rgb> pixels;
        for (UINT y = 0; y < height; ++y)
            for (UINT x = 0; x < width; ++x)
                pixels.push_back(x < 50 && y < 30 ? Rgb{ 100.f, 100.f, 100.f } : Rgb{ 900.f, 900.f, 900.f });
        auto frame = Frame(gpu, pixels, width);
        Tonemapper tonemapper;
        tonemapper.Init(gpu);
        auto params = PictureParams(Settings{}, HdrMonitor(), true);
        for (int i = 0; i < 40 && tonemapper.MeasuredPeakNits() < 0.f; ++i)
        {
            tonemapper.Process(frame.get(), 50, 30, params);
            gpu.context->Flush();
            std::this_thread::sleep_for(std::chrono::milliseconds(20));
        }
        int highest = 0;
        for (const auto& c : Output(gpu, tonemapper))
            highest = std::max(highest, c[0]);
        Check(tonemapper.Width() == 50 && tonemapper.Height() == 30 && highest < 200, "only the window's own area is shown", std::to_string(highest));
        Check(std::abs(tonemapper.MeasuredPeakNits() - 100.f) < 1.f, "only the window's own area is measured",
              std::to_string(tonemapper.MeasuredPeakNits()));
    }

    void SettingsApplyWithoutANewFrame(const Gpu& gpu)
    {
        Tonemapper tonemapper;
        tonemapper.Init(gpu);
        auto frame = Frame(gpu, std::vector<Rgb>(16, Rgb{ 100.f, 100.f, 100.f }), 16);
        Settings settings;
        tonemapper.Process(frame.get(), 16, 1, PictureParams(settings, HdrMonitor(), true));
        int before = Output(gpu, tonemapper)[0][0];
        settings.sdrWhiteNits = 400;
        tonemapper.Reprocess(PictureParams(settings, HdrMonitor(), true));
        int after = Output(gpu, tonemapper)[0][0];
        Check(after < before - 20, "a settings change applies to a still picture", std::to_string(before) + " to " + std::to_string(after));
    }

    float ToPq(float nits)
    {
        float y = std::pow(std::clamp(nits / 10000.f, 0.f, 1.f), 2610.f / 16384.f);
        return std::pow((3424.f / 4096.f + 2413.f / 128.f * y) / (1.f + 2392.f / 128.f * y), 2523.f / 32.f);
    }

    // What a console sends for BT.709 light: BT.2020 primaries, PQ, limited-range P010.
    std::array<int, 3> ToHdr10(const Rgb& c)
    {
        float r = ToPq(0.627404f * c[0] + 0.329283f * c[1] + 0.043313f * c[2]);
        float g = ToPq(0.069097f * c[0] + 0.919540f * c[1] + 0.011362f * c[2]);
        float b = ToPq(0.016391f * c[0] + 0.088013f * c[1] + 0.895595f * c[2]);
        float y = 0.2627f * r + 0.678f * g + 0.0593f * b;
        return { int(std::lround(64 + 876 * y)), int(std::lround(512 + 896 * (b - y) / 1.8814f)), int(std::lround(512 + 896 * (r - y) / 1.4746f)) };
    }

    std::array<int, 3> ToSdrVideo(const Codes& c)
    {
        float r = c[0] / 255.f, g = c[1] / 255.f, b = c[2] / 255.f;
        float y = 0.2126f * r + 0.7152f * g + 0.0722f * b;
        return { int(std::lround(16 + 219 * y)), int(std::lround(128 + 224 * (b - y) / 1.8556f)), int(std::lround(128 + 224 * (r - y) / 1.5748f)) };
    }

    // One 16x16 block per colour, left to right, with padding after each row.
    CardFrame CardPicture(CardFormat format, const std::vector<std::array<int, 3>>& yuv)
    {
        CardFrame f;
        f.format = format;
        f.width = UINT(yuv.size()) * 16;
        f.height = 16;
        f.stride = f.width * (format == CardFormat::NV12 ? 1 : 2) + 32;
        f.data.assign(CardFrameBytes(format, f.stride, f.height), 0xFF);
        auto put = [&](size_t offset, int value) {
            if (format == CardFormat::P010)
            {
                uint16_t v = uint16_t(value << 6);
                memcpy(&f.data[offset], &v, 2);
            }
            else
                f.data[offset] = uint8_t(value);
        };
        const size_t bytes = format == CardFormat::P010 ? 2 : 1;
        for (UINT y = 0; y < f.height; ++y)
            for (UINT x = 0; x < f.width; ++x)
            {
                const auto& c = yuv[x / 16];
                if (format == CardFormat::YUY2)
                {
                    put(size_t(y) * f.stride + x * 2, c[0]);
                    put(size_t(y) * f.stride + x * 2 + 1, c[x % 2 ? 2 : 1]);
                    continue;
                }
                put(size_t(y) * f.stride + x * bytes, c[0]);
                if (y < f.height / 2)
                    put(size_t(f.height + y) * f.stride + x * bytes, c[x % 2 ? 2 : 1]);
            }
        return f;
    }

    std::vector<Codes> StreamCard(const Gpu& gpu, const CardFrame& frame, bool fullRange = false)
    {
        CardConverter converter;
        converter.Init(gpu);
        Tonemapper tonemapper;
        tonemapper.Init(gpu);
        // The same monitor data as for a PC game.
        auto display = frame.hdr ? CardDisplay({ HdrMonitor() }, true) : CardDisplay({ HdrMonitor() }, false);
        tonemapper.Process(converter.Convert(frame, frame.hdr, fullRange), frame.width, frame.height, PictureParams(Settings{}, display, frame.hdr));
        auto all = Output(gpu, tonemapper);
        std::vector<Codes> centers;
        for (UINT x = 8; x < frame.width; x += 16)
            centers.push_back(all[size_t(8) * frame.width + x]);
        return centers;
    }

    void ConsoleHdrMatchesPcHdr(const Gpu& gpu)
    {
        const std::vector<Rgb> colors = { { 0, 0, 0 }, { 5, 5, 5 }, { 50, 50, 50 }, { 203, 203, 203 }, { 600, 600, 600 }, { 1000, 1000, 1000 },
                                          { 140, 10, 10 }, { 20, 120, 30 }, { 15, 30, 150 }, { 180, 110, 80 }, { 800, 500, 150 } };
        std::vector<std::array<int, 3>> yuv;
        for (const auto& c : colors)
            yuv.push_back(ToHdr10(c));
        auto frame = CardPicture(CardFormat::P010, yuv);
        frame.hdr = true;
        auto card = StreamCard(gpu, frame);
        auto pc = Convert(gpu, colors, PictureParams(Settings{}, HdrMonitor(), true));
        int worst = 0;
        std::string where;
        for (size_t i = 0; i < colors.size(); ++i)
            for (int c = 0; c < 3; ++c)
                if (int d = std::abs(card[i][c] - pc[i][c]); d > worst)
                {
                    worst = d;
                    where = Text(pc[i]) + " on PC, " + Text(card[i]) + " from the console";
                }
        // 10-bit video rounds, most visibly in dark channels of vivid colours.
        Check(worst <= 4, "a console's HDR looks like a PC game's HDR", std::to_string(worst) + " " + where);
    }

    void ConsoleSdrIsUnchanged(const Gpu& gpu)
    {
        std::vector<Codes> colors;
        for (int v : { 0, 16, 60, 128, 200, 255 })
            colors.push_back({ v, v, v });
        for (Codes c : { Codes{ 200, 40, 40 }, Codes{ 40, 180, 60 }, Codes{ 50, 60, 220 }, Codes{ 224, 172, 105 } })
            colors.push_back(c);
        std::vector<std::array<int, 3>> yuv;
        for (const auto& c : colors)
            yuv.push_back(ToSdrVideo(c));
        for (CardFormat format : { CardFormat::NV12, CardFormat::YUY2 })
        {
            auto out = StreamCard(gpu, CardPicture(format, yuv));
            int worst = 0;
            for (size_t i = 0; i < colors.size(); ++i)
                for (int c = 0; c < 3; ++c)
                    worst = std::max(worst, std::abs(out[i][c] - colors[i][c]));
            Check(worst <= 2, format == CardFormat::NV12 ? "a console's SDR is unchanged (NV12)" : "a console's SDR is unchanged (YUY2)", std::to_string(worst));
        }
    }

    // An Elgato card with its own HDR conversion on: SDR inside the HDR format.
    void ConvertedHdrIsNoticed(const Gpu& gpu)
    {
        std::vector<Codes> colors = { { 0, 0, 0 }, { 60, 60, 60 }, { 128, 128, 128 }, { 255, 255, 255 }, { 200, 40, 40 }, { 40, 180, 60 }, { 50, 60, 220 } };
        std::vector<std::array<int, 3>> limited, full;
        for (const auto& c : colors)
        {
            auto v = ToSdrVideo(c);
            limited.push_back({ v[0] * 4, v[1] * 4, v[2] * 4 });
            auto wide = [](int code, float from, float mid, float range) { return int(std::lround((code - from) / range * 1023.f + mid)); };
            full.push_back({ wide(v[0], 16.f, 0.f, 219.f), wide(v[1], 128.f, 512.f, 224.f), wide(v[2], 128.f, 512.f, 224.f) });
        }
        auto watch = [](CardFrame frame, double seconds) {
            frame.hdr = true;
            CardWatch w;
            for (double t = 0.0; t <= seconds; t += 1.0 / 60.0)
                w.Look(frame, t);
            return w;
        };
        auto frame = CardPicture(CardFormat::P010, limited);
        Check(watch(frame, 3.0).LooksSdr() && !watch(frame, 3.0).FullRange(), "SDR inside the HDR format is noticed");
        Check(!watch(frame, 0.5).LooksSdr(), "a brief flash is not taken for SDR");
        Check(watch(CardPicture(CardFormat::P010, full), 3.0).FullRange(), "full range is noticed");
        std::vector<std::array<int, 3>> game;
        for (float nits : { 0.f, 5.f, 100.f, 203.f, 1000.f, 4000.f })
            game.push_back(ToHdr10({ nits, nits, nits }));
        auto hdr = watch(CardPicture(CardFormat::P010, game), 30.0);
        Check(!hdr.LooksSdr() && !hdr.FullRange(), "a real HDR picture is left alone");

        for (bool wide : { false, true })
        {
            auto out = StreamCard(gpu, CardPicture(CardFormat::P010, wide ? full : limited), wide);
            int worst = 0;
            for (size_t i = 0; i < colors.size(); ++i)
                for (int c = 0; c < 3; ++c)
                    worst = std::max(worst, std::abs(out[i][c] - colors[i][c]));
            Check(worst <= 2, wide ? "SDR in the HDR format keeps its colours (full range)" : "SDR in the HDR format keeps its colours", std::to_string(worst));
        }
    }

    // The list a 4K60 Pro MK.2 gives for a PS5 at 1440p.
    void CardModesArePicked()
    {
        const std::vector<CardMode> modes = { { 2560, 1440, 60.f, CardFormat::YUY2 }, { 1920, 1080, 60.f, CardFormat::YUY2 },
                                              { 1920, 1080, 50.f, CardFormat::YUY2 }, { 2560, 1440, 60.f, CardFormat::NV12 },
                                              { 2560, 1440, 60.f, CardFormat::P010 } };
        const CardMode& current = modes[0];
        Check(PickCardMode(modes, current, CardSignal::Auto, 0, 0) == 4, "Automatic takes the HDR format at the console's size");
        Check(PickCardMode(modes, current, CardSignal::Hdr, 0, 0) == 4, "HDR takes the HDR format");
        Check(PickCardMode(modes, current, CardSignal::Sdr, 0, 0) == 3, "SDR takes an 8-bit format");
        Check(PickCardMode(modes, current, CardSignal::Auto, 1920, 1080) == 1, "a chosen size is used at its highest rate");
        Check(PickCardMode({ modes[0] }, current, CardSignal::Hdr, 0, 0) == -1, "HDR without the HDR format is refused");
    }

    void OldDefaultsAreUpgraded()
    {
        wchar_t dir[MAX_PATH] = {};
        GetTempPathW(MAX_PATH, dir);
        std::wstring path = std::wstring(dir) + L"majinstream-test.ini";
        auto load = [&] { Settings s; s.Load(path); return s.rolloffStart; };

        DeleteFileW(path.c_str());
        WritePrivateProfileStringW(L"Picture", L"RolloffStart", L"50", path.c_str());
        Check(load() == Settings{}.rolloffStart && load() != 50, "1.1's default highlight setting moves to the new one", std::to_string(load()));
        WritePrivateProfileStringW(L"Picture", L"RolloffStart", L"35", path.c_str());
        Check(load() == 35, "a highlight setting the user picked in 1.1 is kept", std::to_string(load()));
        Settings chosen;
        chosen.rolloffStart = 50;
        chosen.Save(path);
        Check(load() == 50, "50% can still be picked in this version", std::to_string(load()));
        DeleteFileW(path.c_str());
    }
}

int main()
{
    winrt::init_apartment();
    try
    {
        Gpu gpu;
        gpu.Init();
        SdrGameIsUnchanged(gpu);
        HdrMidtonesMatch(gpu);
        HdrHighlightsKeepOrder(gpu);
        HdrColorsStayVivid(gpu);
        HdrHueKeptPastPeak(gpu);
        HdrGradientsAreSmooth(gpu);
        VividnessAddsColor(gpu);
        PaddingIsIgnored(gpu);
        SettingsApplyWithoutANewFrame(gpu);
        ConsoleHdrMatchesPcHdr(gpu);
        ConsoleSdrIsUnchanged(gpu);
        ConvertedHdrIsNoticed(gpu);
        CardModesArePicked();
        OldDefaultsAreUpgraded();
    }
    catch (winrt::hresult_error const& e)
    {
        Check(false, "unexpected error", winrt::to_string(e.message()));
    }
    printf("%d failures\n", g_failures);
    return g_failures ? 1 : 0;
}
