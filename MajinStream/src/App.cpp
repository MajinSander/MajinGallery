#include "App.h"
#include "Panel.h"
#include "Picture.h"
#include "WindowUtil.h"

#include <DirectXPackedVector.h>

using namespace std::chrono;

App::App() = default;

App::~App()
{
    m_capture.reset();
    m_card.reset();
    m_panel.reset();
    if (m_frameEvent)
        CloseHandle(m_frameEvent);
}

float App::EffectiveWhite() const
{
    return PictureWhite(settings, m_display, m_contentIsHdr);
}

float App::EffectivePeak() const
{
    return PicturePeak(settings, m_display, m_contentIsHdr);
}

TonemapParams App::Params() const
{
    return PictureParams(settings, m_display, m_contentIsHdr);
}

void App::CheckContentBrightness()
{
    if (m_contentIsHdr || !m_display.hdr)
        return;
    // Brighter than SDR white (with a margin for rounding) can only come from HDR content.
    float measured = m_tonemapper.MeasuredPeakNits();
    if (measured > std::max(m_display.sdrWhiteNits, 80.f) * 1.15f + 5.f)
    {
        m_contentIsHdr = true;
        m_tonemapper.Reprocess(Params());
        m_output.Present(m_tonemapper);
        WriteStatus();
    }
}

void App::RefreshDisplayInfo()
{
    if (m_demo)
        return;
    HMONITOR monitor = m_sourceMonitor;
    if (m_sourceWindow)
        monitor = MonitorFromWindow(m_sourceWindow, MONITOR_DEFAULTTONEAREST);
    if (!monitor)
        monitor = MonitorFromPoint({ 0, 0 }, MONITOR_DEFAULTTOPRIMARY);

    UpdateOutputLevel();

    float oldWhite = EffectiveWhite(), oldPeak = EffectivePeak();
    m_display = m_card ? CardDisplay(EnumerateDisplays(), m_contentIsHdr) : QueryDisplay(monitor);

    // The Windows "SDR content brightness" slider may have moved.
    if (oldWhite != EffectiveWhite() || oldPeak != EffectivePeak())
    {
        m_tonemapper.Reprocess(Params());
        m_output.Present(m_tonemapper);
    }
}

void App::UpdateOutputLevel()
{
    m_output.SetLevel(settings.streamLevel / 100.f);
}

void App::ApplySettings()
{
    UpdateOutputLevel();
    m_settingsDirty = true;
    if (m_capture)
        m_capture->SetCaptureCursor(settings.captureCursor);
    m_output.SetInBackground(settings.outputInBackground);
    m_panel->SetExcludedFromCapture(settings.hidePanelFromCapture);
    m_tonemapper.Reprocess(Params());
    m_output.Present(m_tonemapper);
    UpdateStreamTitle();
    UpdateAudio();
}

// Audio follows the video source: the shared window's app, or every app for a display.
void App::UpdateAudio()
{
    DWORD target = 0;
    if (settings.audioMode == 0 && m_sourceWindow)
        GetWindowThreadProcessId(m_sourceWindow, &target);
    AudioPassthrough::Card card;
    if (m_card)
    {
        card.name = m_cardDevice.name;
        card.endpoint = settings.cardAudio;
        // Unless one was picked by hand: the card's own sound, or the recording
        // device named after it. Never a guess, it could be a microphone.
        if (card.endpoint.empty())
        {
            card.feed = m_card->Audio();
            for (const auto& d : AudioPassthrough::EnumerateInputDevices())
                if (!card.feed && card.endpoint.empty() &&
                    WindowUtil::Lower(d.name).find(WindowUtil::Lower(m_cardDevice.name)) != std::wstring::npos)
                    card.endpoint = d.id;
        }
    }
    m_audio.Configure(settings.audioEnabled && (m_capture || m_card), settings.audioDevice, target, card);
}

void App::StartCapture(winrt::Windows::Graphics::Capture::GraphicsCaptureItem const& item)
{
    HANDLE frameEvent = m_frameEvent;
    HWND panel = m_panel->Hwnd();
    m_capture = std::make_unique<Capture>(
        m_gpu.winrtDevice, item, settings.captureCursor,
        [frameEvent] { SetEvent(frameEvent); },
        [panel] { PostMessageW(panel, Panel::WM_APP_SOURCE_CLOSED, 0, 0); });

    auto size = item.Size();
    BeginStream(UINT(size.Width), UINT(size.Height));
}

// What every source needs once it's running.
void App::BeginStream(UINT width, UINT height)
{
    m_lastError.clear();
    m_contentIsHdr = m_card && m_card->Hdr();
    m_cardWatch = {};
    m_framesThisSecond = 0;
    m_fps = 0.f;
    m_fpsWindowStart = steady_clock::now();
    RefreshDisplayInfo();

    m_output.SetVisible(true);
    PlaceOutputOnHdrDisplay();
    m_output.SizeToSource(width, height);
    UpdateStreamTitle();
    UpdateAudio();
    WriteStatus();
}

// Discord streams a window on an SDR monitor too dark when an HDR monitor is
// connected, so the output goes to an HDR monitor: the source's, if it is one.
void App::PlaceOutputOnHdrDisplay()
{
    if (!settings.outputOnHdrDisplay)
        return;
    HMONITOR current = MonitorFromWindow(m_output.Hwnd(), MONITOR_DEFAULTTONEAREST);
    if (QueryDisplay(current).hdr)
        return;
    std::optional<DisplayInfo> target;
    for (const auto& d : EnumerateDisplays())
    {
        if (!d.hdr)
            continue;
        if (!target || d.monitor == m_display.monitor)
            target = d;
    }
    if (target)
        m_output.MoveToMonitor(target->bounds);
}

// The output window is what Discord lists and labels the stream with, so it
// carries the game's name instead of the app's.
void App::UpdateStreamTitle()
{
    std::wstring title = L"MajinStream";
    if (settings.useGameName && m_sourceWindow && !m_sourceName.empty())
        title = m_sourceName;
    if (settings.useGameName && m_card && !settings.cardTitle.empty())
        title = settings.cardTitle;
    if (title != m_streamTitle)
    {
        m_streamTitle = title;
        m_output.SetTitle(title);
    }
}

void App::CaptureMonitor(const DisplayInfo& display)
{
    StopCapture();
    try
    {
        m_sourceMonitor = display.monitor;
        m_sourceName = display.friendlyName.empty() ? display.deviceName : display.friendlyName;
        StartCapture(Capture::CreateItemForMonitor(display.monitor));
    }
    catch (winrt::hresult_error const& e)
    {
        StopCapture(L"No se ha podido capturar esa pantalla. " + std::wstring(e.message()));
    }
}

void App::CaptureWindow(HWND window, const std::wstring& name)
{
    StopCapture();
    if (!IsWindow(window))
    {
        StopCapture(L"Esa ventana se ha cerrado.");
        return;
    }
    try
    {
        m_sourceWindow = window;
        m_sourceName = name;
        m_sourceExe = WindowUtil::ProcessExe(window);
        StartCapture(Capture::CreateItemForWindow(window));
    }
    catch (winrt::hresult_error const& e)
    {
        StopCapture(L"No se ha podido capturar esa ventana. Los juegos en pantalla completa exclusiva no se "
                    L"pueden capturar: ponlos en ventana sin bordes. (" + std::wstring(e.message()) + L")");
    }
}

void App::CaptureCard(const CardDevice& device)
{
    StopCapture();
    std::string report;
    try
    {
        HANDLE frameEvent = m_frameEvent;
        CardRequest request{ CardSignal(settings.cardSignal), UINT(settings.cardWidth), UINT(settings.cardHeight) };
        m_card = std::make_unique<CardCapture>(device, request, [frameEvent] { SetEvent(frameEvent); }, m_panel->Hwnd(), Panel::WM_APP_CARD_EVENT, &report);
        m_cardDevice = device;
        m_sourceName = device.name;
        BeginStream(m_card->Mode().width, m_card->Mode().height);
    }
    catch (winrt::hresult_error const& e)
    {
        StopCapture(L"No se ha podido abrir la capturadora. " + std::wstring(e.message()));
    }
    WriteCardReport(report);
}

void App::OnCardEvent()
{
    if (m_card && m_card->Lost())
        StopCapture(L"La capturadora se ha desconectado.");
}

// %APPDATA%\MajinStream\capturadora.txt: what the card offered and what was
// picked, to find out why one doesn't work.
void App::WriteCardReport(const std::string& report)
{
    PWSTR appData = nullptr;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_RoamingAppData, 0, nullptr, &appData)))
    {
        std::wstring path = std::wstring(appData) + L"\\MajinStream\\capturadora.txt";
        winrt::file_handle file{ CreateFileW(path.c_str(), GENERIC_WRITE, FILE_SHARE_READ, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr) };
        DWORD written = 0;
        if (file)
            WriteFile(file.get(), report.data(), DWORD(report.size()), &written, nullptr);
    }
    CoTaskMemFree(appData);
}

void App::StopCapture(const std::wstring& error)
{
    m_capture.reset();
    m_card.reset();
    m_cardDevice = {};
    m_demo = false;
    m_demoFrame = nullptr;
    m_sourceMonitor = nullptr;
    m_sourceWindow = nullptr;
    m_sourceName.clear();
    m_sourceExe.clear();
    m_contentIsHdr = false;
    m_lastError = error;
    m_fps = 0.f;
    m_tonemapper.Clear();
    m_cardConverter.Clear();
    RefreshDisplayInfo();
    m_output.Present(m_tonemapper);
    UpdateStreamTitle();
    UpdateAudio();
    WriteStatus();
}

void App::OnSourceClosed()
{
    StopCapture(L"La ventana que transmitías se ha cerrado. Elige otra abajo.");
}

void App::HandleCommands(const std::vector<std::wstring>& args)
{
    auto value = [](const std::wstring& arg, std::wstring_view flag) -> std::optional<std::wstring> {
        if (arg.size() > flag.size() && arg.compare(0, flag.size(), flag) == 0)
            return arg.substr(flag.size());
        return std::nullopt;
    };
    for (const auto& arg : args)
    {
        if (arg == L"--show")
            m_panel->BringToFront();
        else if (arg == L"--stop")
            StopCapture();
        else if (arg == L"--quit")
            PostQuitMessage(0);
        else if (auto exe = value(arg, L"--game="))
        {
            if (HWND game = WindowUtil::FindGameWindow(*exe); game && game != m_sourceWindow)
                CaptureWindow(game, WindowUtil::WindowTitle(game));
        }
        else if (auto card = value(arg, L"--card="))
        {
            for (const auto& device : CardCapture::Enumerate())
                if (WindowUtil::Lower(device.name).find(WindowUtil::Lower(*card)) != std::wstring::npos)
                {
                    CaptureCard(device);
                    break;
                }
        }
        else if (auto index = value(arg, L"--display="))
        {
            auto displays = EnumerateDisplays();
            int i = _wtoi(index->c_str()) - 1;
            if (i >= 0 && i < int(displays.size()))
                CaptureMonitor(displays[size_t(i)]);
        }
    }
    WriteStatus();
}

// %APPDATA%\MajinStream\status.json, so MajinGallery can follow it. Written when
// something happens (start, stop, HDR detected, a command), never on a timer.
void App::WriteStatus()
{
    auto escape = [](const std::wstring& w) {
        std::string s = WindowUtil::Utf8(w), out;
        for (char c : s)
        {
            if (c == '"' || c == '\\')
                out += '\\';
            if (static_cast<unsigned char>(c) >= 0x20)
                out += c;
        }
        return out;
    };
    char buf[2048];
    snprintf(buf, sizeof(buf),
             "{\"capturing\":%s,\"source\":\"%s\",\"exe\":\"%s\",\"streamTitle\":\"%s\",\"hdrContent\":%s,"
             "\"whiteNits\":%.0f,\"peakNits\":%.0f,\"measuredPeakNits\":%.0f,\"fps\":%.0f,\"cardConvertsHdr\":%s,\"fullRange\":%s,\"error\":\"%s\",\"pid\":%lu}",
             Capturing() ? "true" : "false", escape(m_sourceName).c_str(), escape(m_sourceExe).c_str(),
             escape(m_streamTitle).c_str(), m_contentIsHdr ? "true" : "false", EffectiveWhite(), EffectivePeak(),
             std::max(m_tonemapper.MeasuredPeakNits(), 0.f), m_fps,
             CardConvertsHdr() ? "true" : "false", m_card && m_cardWatch.FullRange() ? "true" : "false", escape(m_lastError).c_str(), GetCurrentProcessId());
    if (buf == m_lastStatus)
        return;
    m_lastStatus = buf;

    PWSTR appData = nullptr;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_RoamingAppData, 0, nullptr, &appData)))
    {
        std::wstring dir = std::wstring(appData) + L"\\MajinStream";
        CreateDirectoryW(dir.c_str(), nullptr);
        std::wstring tmp = dir + L"\\status.json.tmp", path = dir + L"\\status.json";
        HANDLE file = CreateFileW(tmp.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
        if (file != INVALID_HANDLE_VALUE)
        {
            DWORD written = 0;
            WriteFile(file, m_lastStatus.data(), DWORD(m_lastStatus.size()), &written, nullptr);
            CloseHandle(file);
            MoveFileExW(tmp.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING);
        }
    }
    CoTaskMemFree(appData);
}

void App::ProcessFrame()
{
    if (!m_capture && !m_card)
        return;
    try
    {
        if (m_card)
        {
            const CardFrame* card = m_card->TakeFrame();
            if (!card)
                return;
            m_cardWatch.Look(*card, duration<double>(steady_clock::now().time_since_epoch()).count());
            // What the user picked by hand is never second-guessed.
            const bool hdr = card->hdr && !(settings.cardSignal == int(CardSignal::Auto) && m_cardWatch.LooksSdr());
            ID3D11Texture2D* picture = m_cardConverter.Convert(*card, hdr, m_cardWatch.FullRange());
            if (!picture)
                return;
            if (hdr != m_contentIsHdr)
            {
                m_contentIsHdr = hdr;
                RefreshDisplayInfo();
                WriteStatus();
            }
            m_tonemapper.Process(picture, card->width, card->height, Params());
            m_output.Present(m_tonemapper);
            ++m_framesThisSecond;
            return;
        }
        auto frame = m_capture->TryGetLatestFrame();
        if (!frame)
            return;
        auto size = frame.ContentSize();
        m_tonemapper.Process(Capture::GetTexture(frame).get(), UINT(size.Width), UINT(size.Height), Params());
        CheckContentBrightness();
        m_output.Present(m_tonemapper);
        ++m_framesThisSecond;
    }
    catch (winrt::hresult_error const& e)
    {
        StopCapture(L"La captura se ha detenido de forma inesperada. " + std::wstring(e.message()));
    }
}

// Synthetic HDR scene (sunset with a 1000-nit sun) in scRGB, used for screenshots.
void App::StartDemo()
{
    using DirectX::PackedVector::HALF;
    using DirectX::PackedVector::XMConvertFloatToHalf;
    constexpr UINT W = 1920, H = 1080;
    std::vector<HALF> pixels(size_t(W) * H * 4);
    auto mixf = [](float a, float b, float t) { return a + (b - a) * t; };

    for (UINT y = 0; y < H; ++y)
    {
        for (UINT x = 0; x < W; ++x)
        {
            float u = x / float(W), v = y / float(H);
            // Sky: deep blue overhead to a warm, bright horizon (values are nits / 80).
            float t = std::pow(std::clamp(v / 0.62f, 0.f, 1.f), 1.6f);
            float r = mixf(0.25f, 4.2f, t), g = mixf(0.55f, 2.4f, t), b = mixf(1.9f, 1.1f, t);

            // Sun and its glow, well above SDR white.
            float dx = (u - 0.68f) * (float(W) / H), dy = v - 0.47f;
            float d = std::sqrt(dx * dx + dy * dy);
            float glow = 6.f * std::exp(-d * 9.f);
            r += glow * 1.0f; g += glow * 0.75f; b += glow * 0.4f;
            if (d < 0.045f) { r = 12.5f; g = 11.8f; b = 10.5f; }

            // Layered hills in the foreground.
            float hill1 = 0.70f + 0.05f * std::sin(u * 7.f + 1.3f) + 0.03f * std::sin(u * 17.f);
            float hill2 = 0.80f + 0.04f * std::sin(u * 5.f + 4.0f) + 0.02f * std::sin(u * 23.f + 2.f);
            if (v > hill1) { r = 0.55f; g = 0.30f; b = 0.42f; }
            if (v > hill2) { r = 0.10f; g = 0.07f; b = 0.12f; }

            HALF* p = &pixels[(size_t(y) * W + x) * 4];
            p[0] = XMConvertFloatToHalf(r);
            p[1] = XMConvertFloatToHalf(g);
            p[2] = XMConvertFloatToHalf(b);
            p[3] = XMConvertFloatToHalf(1.f);
        }
    }

    D3D11_TEXTURE2D_DESC desc{};
    desc.Width = W;
    desc.Height = H;
    desc.MipLevels = 1;
    desc.ArraySize = 1;
    desc.Format = DXGI_FORMAT_R16G16B16A16_FLOAT;
    desc.SampleDesc.Count = 1;
    desc.Usage = D3D11_USAGE_DEFAULT;
    desc.BindFlags = D3D11_BIND_SHADER_RESOURCE;
    D3D11_SUBRESOURCE_DATA data{ pixels.data(), W * 4 * sizeof(HALF), 0 };
    winrt::check_hresult(m_gpu.device->CreateTexture2D(&desc, &data, m_demoFrame.put()));

    m_demo = true;
    m_sourceName = L"Imagen de prueba HDR";
    m_display.hdr = true;
    m_display.sdrWhiteNits = 240.f;
    m_display.peakNits = 1000.f;
    m_contentIsHdr = true;
    m_tonemapper.Process(m_demoFrame.get(), W, H, Params());
}

int App::Run(HINSTANCE instance, int showCmd, const std::wstring& screenshotPath, const std::vector<std::wstring>& args)
{
    settings.Load();
    m_gpu.Init();
    m_tonemapper.Init(m_gpu);
    m_cardConverter.Init(m_gpu);
    m_frameEvent = CreateEventW(nullptr, FALSE, FALSE, nullptr);

    m_panel = std::make_unique<Panel>(*this);
    m_output.Create(instance, m_gpu, [this] { m_panel->BringToFront(); });
    m_panel->Create(instance, showCmd);

    // Show the (idle) output right away so it already appears in Discord's share picker.
    m_output.SetInBackground(settings.outputInBackground);
    m_output.SetVisible(true);
    m_panel->SetExcludedFromCapture(settings.hidePanelFromCapture);
    RefreshDisplayInfo();
    m_output.Present(m_tonemapper);

    auto start = steady_clock::now();
    bool screenshotRequested = false;
    if (!screenshotPath.empty())
    {
        settings = Settings{}; // Defaults, not the user's saved settings.
        StartDemo();
    }
    else
    {
        HandleCommands(args);
    }

    for (;;)
    {
        MSG msg;
        while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE))
        {
            if (msg.message == WM_QUIT)
            {
                if (m_settingsDirty && screenshotPath.empty())
                    settings.Save();
                return int(msg.wParam);
            }
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }

        if (auto commands = std::exchange(m_queuedCommands, {}); !commands.empty())
            HandleCommands(commands);

        // Checked on every pass: the wait below resets the event when a frame
        // wakes it, so the event alone can't tell whether one is pending.
        ProcessFrame();
        if (m_demo)
        {
            m_tonemapper.Process(m_demoFrame.get(), m_tonemapper.Width(), m_tonemapper.Height(), Params());
            m_output.Present(m_tonemapper);
            ++m_framesThisSecond;
        }
        if (!screenshotPath.empty() && !screenshotRequested && steady_clock::now() - start >= milliseconds(2500))
        {
            m_panel->RequestScreenshot(screenshotPath);
            screenshotRequested = true;
        }

        auto now = steady_clock::now();
        if (now - m_fpsWindowStart >= seconds(1))
        {
            m_fps = m_framesThisSecond / duration<float>(now - m_fpsWindowStart).count();
            m_framesThisSecond = 0;
            m_fpsWindowStart = now;
            // Debounced so dragging a slider doesn't write the file every frame.
            if (m_settingsDirty && screenshotPath.empty())
            {
                settings.Save();
                m_settingsDirty = false;
            }
        }

        // Sleep until a frame or a message arrives, or the panel wants to draw.
        // Video never waits for the panel's pace.
        DWORD wait = std::min<DWORD>(m_panel->Update(), 100);
        MsgWaitForMultipleObjects(1, &m_frameEvent, FALSE, m_demo ? std::min<DWORD>(wait, 15) : wait, QS_ALLINPUT);
    }
}
