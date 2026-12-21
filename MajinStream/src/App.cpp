#include "App.h"
#include "Panel.h"
#include "WindowUtil.h"

#include <DirectXPackedVector.h>

using namespace std::chrono;

App::App() = default;

App::~App()
{
    m_capture.reset();
    m_panel.reset();
    if (m_frameEvent)
        CloseHandle(m_frameEvent);
}

namespace
{
    // BT.2408 reference white: where HDR games put paper white (UI, white walls)
    // by default, and what MajinGallery's SDR export maps to SDR white.
    constexpr float kReferenceWhite = 203.f;
}

// Paper white of the picture, which becomes SDR 100% white. SDR content is
// composed by Windows at the "SDR content brightness" level, so mapping that
// level to white gives back exactly the picture the game would draw in SDR.
float App::EffectiveWhite() const
{
    if (settings.sdrWhiteNits > 0)
        return float(settings.sdrWhiteNits);
    if (!m_display.hdr)
        return 80.f; // An SDR display: scRGB 1.0 is already white.
    return m_contentIsHdr ? kReferenceWhite : m_display.sdrWhiteNits;
}

// Brightest level the picture can reach. For an HDR game it's the peak the
// source monitor reports in its EDID (games calibrate to it, and the monitor
// clips above it). SDR content never goes past white, so nothing is compressed.
float App::EffectivePeak() const
{
    float white = EffectiveWhite();
    if (settings.peakNits > 0)
        return std::max(float(settings.peakNits), white);
    if (!m_display.hdr || !m_contentIsHdr)
        return white;
    return std::max(m_display.SourcePeakNits(), white);
}

TonemapParams App::Params() const
{
    TonemapParams p;
    p.mode = settings.mode;
    p.sdrWhiteNits = EffectiveWhite();
    p.peakNits = EffectivePeak();
    p.rolloffStart = settings.rolloffStart / 100.f;
    p.gamutCompression = settings.gamutCompression;
    GamutLimits(m_display.edid, p.gamutLimits);
    return p;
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
    m_display = QueryDisplay(monitor);
    m_lastDisplayRefresh = steady_clock::now();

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
    m_audio.Configure(settings.audioEnabled && m_capture != nullptr, settings.audioDevice, target);
}

void App::StartCapture(winrt::Windows::Graphics::Capture::GraphicsCaptureItem const& item)
{
    HANDLE frameEvent = m_frameEvent;
    HWND panel = m_panel->Hwnd();
    m_capture = std::make_unique<Capture>(
        m_gpu.winrtDevice, item, settings.captureCursor,
        [frameEvent] { SetEvent(frameEvent); },
        [panel] { PostMessageW(panel, Panel::WM_APP_SOURCE_CLOSED, 0, 0); });

    m_lastError.clear();
    m_contentIsHdr = false;
    m_framesThisSecond = 0;
    m_fps = 0.f;
    m_fpsWindowStart = steady_clock::now();
    RefreshDisplayInfo();

    auto size = item.Size();
    m_output.SetVisible(true);
    PlaceOutputOnHdrDisplay();
    m_output.SizeToSource(UINT(size.Width), UINT(size.Height));
    UpdateStreamTitle();
    UpdateAudio();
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
        if (!m_sourceExe.empty() && WindowUtil::Lower(m_sourceExe) != WindowUtil::Lower(settings.lastGameExe))
        {
            settings.lastGameExe = m_sourceExe;
            m_settingsDirty = true;
        }
        StartCapture(Capture::CreateItemForWindow(window));
    }
    catch (winrt::hresult_error const& e)
    {
        StopCapture(L"No se ha podido capturar esa ventana. Los juegos en pantalla completa exclusiva no se "
                    L"pueden capturar: ponlos en ventana sin bordes. (" + std::wstring(e.message()) + L")");
    }
}

void App::StopCapture(const std::wstring& error)
{
    m_capture.reset();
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
    RefreshDisplayInfo();
    m_output.Present(m_tonemapper);
    UpdateStreamTitle();
    UpdateAudio();
}

void App::StopCaptureByUser()
{
    m_autoCaptureArmed = false;
    StopCapture();
}

void App::OnSourceClosed()
{
    StopCapture(settings.autoCapture && !settings.lastGameExe.empty()
                    ? L"El juego se ha cerrado. Se volverá a capturar en cuanto lo abras."
                    : L"La ventana capturada se ha cerrado.");
}

// Captures the last game as soon as its window shows up, so streaming is just
// "open the game, share MajinStream in Discord". A manual Stop holds off until
// the game's window goes away (the game is closed or restarted).
void App::AutoCaptureGame()
{
    if (!settings.autoCapture || settings.lastGameExe.empty())
        return;
    HWND game = WindowUtil::FindGameWindow(settings.lastGameExe);
    if (!game)
    {
        m_autoCaptureArmed = true;
        return;
    }
    if (m_capture || m_demo || !m_autoCaptureArmed)
        return;
    CaptureWindow(game, WindowUtil::WindowTitle(game));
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
            StopCaptureByUser();
        else if (arg == L"--quit")
            PostQuitMessage(0);
        else if (auto exe = value(arg, L"--game="))
        {
            settings.lastGameExe = *exe;
            settings.autoCapture = true;
            m_settingsDirty = true;
            m_autoCaptureArmed = true;
            if (HWND game = WindowUtil::FindGameWindow(*exe); game && game != m_sourceWindow)
                CaptureWindow(game, WindowUtil::WindowTitle(game));
        }
        else if (auto index = value(arg, L"--display="))
        {
            auto displays = EnumerateDisplays();
            int i = _wtoi(index->c_str()) - 1;
            if (i >= 0 && i < int(displays.size()))
                CaptureMonitor(displays[size_t(i)]);
        }
    }
}

// %APPDATA%\MajinStream\status.json, rewritten when it changes, so MajinGallery can follow it.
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
    char buf[1024];
    snprintf(buf, sizeof(buf),
             "{\"capturing\":%s,\"source\":\"%s\",\"exe\":\"%s\",\"streamTitle\":\"%s\",\"hdrContent\":%s,"
             "\"whiteNits\":%.0f,\"peakNits\":%.0f,\"fps\":%.0f,\"pid\":%lu}",
             Capturing() ? "true" : "false", escape(m_sourceName).c_str(), escape(m_sourceExe).c_str(),
             escape(m_streamTitle).c_str(), m_contentIsHdr ? "true" : "false", EffectiveWhite(), EffectivePeak(), m_fps,
             GetCurrentProcessId());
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
    if (!m_capture)
        return;
    try
    {
        auto frame = m_capture->TryGetLatestFrame();
        if (!frame)
            return;
        auto size = frame.ContentSize();
        m_tonemapper.Process(Capture::GetTexture(frame).get(), UINT(size.Width), UINT(size.Height), Params());
        frame.Close();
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

        if (WaitForSingleObject(m_frameEvent, 0) == WAIT_OBJECT_0)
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
        if (now - m_lastDisplayRefresh >= seconds(2))
            RefreshDisplayInfo();
        if (now - m_lastAutoCapture >= seconds(2) && screenshotPath.empty())
        {
            m_lastAutoCapture = now;
            AutoCaptureGame();
            WriteStatus();
        }

        // The panel presents with vsync, which paces this loop. When it's hidden,
        // sleep until a frame or a message arrives instead of spinning.
        if (!m_panel->Render())
            MsgWaitForMultipleObjects(1, &m_frameEvent, FALSE, 100, QS_ALLINPUT);
    }
}
