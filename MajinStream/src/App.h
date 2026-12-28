#pragma once
#include "pch.h"
#include "AudioPassthrough.h"
#include "Capture.h"
#include "CardCapture.h"
#include "Display.h"
#include "Gpu.h"
#include "OutputWindow.h"
#include "Settings.h"
#include "Tonemapper.h"

#include <chrono>
#include <memory>
#include <optional>

class Panel;

// Owns the capture pipeline and the windows. The control panel reads its state
// and calls the actions below; everything runs on the UI thread.
class App
{
public:
    App();
    ~App();

    // screenshotPath: when set, shows a built-in HDR test pattern, saves a
    // screenshot of the control panel to that path and exits.
    int Run(HINSTANCE instance, int showCmd, const std::wstring& screenshotPath, const std::vector<std::wstring>& args);

    Settings settings;

    bool Capturing() const { return m_capture || m_card || m_demo; }
    HMONITOR SourceMonitor() const { return m_sourceMonitor; }
    HWND SourceWindow() const { return m_sourceWindow; }
    const std::wstring& SourceName() const { return m_sourceName; }
    const std::wstring& LastError() const { return m_lastError; }
    const DisplayInfo& SourceDisplay() const { return m_display; }
    float FramesPerSecond() const { return m_fps; }

    float EffectiveWhite() const;
    float EffectivePeak() const;
    // True once the captured picture has gone brighter than SDR white: an HDR game.
    bool ContentIsHdr() const { return m_contentIsHdr; }
    float MeasuredPeakNits() const { return m_tonemapper.MeasuredPeakNits(); }
    const std::wstring& StreamTitle() const { return m_streamTitle; }

    const Gpu& GetGpu() const { return m_gpu; }
    const Tonemapper& GetTonemapper() const { return m_tonemapper; }
    OutputWindow& Output() { return m_output; }
    AudioPassthrough::Status AudioStatus() const { return m_audio.GetStatus(); }

    void CaptureMonitor(const DisplayInfo& display);
    void CaptureWindow(HWND window, const std::wstring& name);
    void CaptureCard(const CardDevice& device);
    // The card's driver has something to say, e.g. that it was unplugged.
    void OnCardEvent();
    // The card being streamed, or null.
    const CardCapture* Card() const { return m_card.get(); }
    // The card is turning the console's HDR into SDR by itself.
    bool CardConvertsHdr() const { return m_card && m_card->Hdr() && !m_contentIsHdr; }
    const CardDevice& SourceCard() const { return m_cardDevice; }
    void StopCapture(const std::wstring& error = {});
    void OnSourceClosed();

    // Command-line options, from this launch or forwarded by a second launch
    // (MajinGallery can drive MajinStream this way). See README for the list.
    void HandleCommands(const std::vector<std::wstring>& args);
    // Same, from inside a message another process sent: Windows refuses to start
    // a capture there, so the main loop runs them right after.
    void QueueCommands(std::vector<std::wstring> args) { m_queuedCommands = std::move(args); }

    // Call after changing `settings`: saves them and applies them right away.
    void ApplySettings();
    // Reads the HDR state, SDR brightness and EDID of the display the game is on.
    // Runs at launch, when streaming starts, when Windows reports a display
    // change and from the Refresh button, never on a timer.
    void RefreshDisplayInfo();
    // Windows is shutting down: give the silent output back before we are killed.
    void OnSessionEnding() { m_audio.Shutdown(); }

private:
    void StartCapture(winrt::Windows::Graphics::Capture::GraphicsCaptureItem const& item);
    void BeginStream(UINT width, UINT height);
    void WriteCardReport(const std::string& report);
    void StartDemo();
    void ProcessFrame();
    TonemapParams Params() const;
    void UpdateAudio();
    void UpdateOutputLevel();
    void UpdateStreamTitle();
    void PlaceOutputOnHdrDisplay();
    void CheckContentBrightness();
    void WriteStatus();

    Gpu m_gpu;
    Tonemapper m_tonemapper;
    OutputWindow m_output;
    std::unique_ptr<Panel> m_panel;
    std::unique_ptr<Capture> m_capture;
    std::unique_ptr<CardCapture> m_card;
    CardConverter m_cardConverter;
    CardDevice m_cardDevice;
    AudioPassthrough m_audio;

    HANDLE m_frameEvent = nullptr;
    HMONITOR m_sourceMonitor = nullptr;
    HWND m_sourceWindow = nullptr;
    std::wstring m_sourceName;
    std::wstring m_lastError;
    DisplayInfo m_display;
    bool m_settingsDirty = false;
    std::vector<std::wstring> m_queuedCommands;
    bool m_demo = false;
    bool m_contentIsHdr = false;
    CardWatch m_cardWatch;
    std::wstring m_sourceExe;
    std::wstring m_streamTitle;
    std::string m_lastStatus;
    winrt::com_ptr<ID3D11Texture2D> m_demoFrame;

    // Rolling frame-rate measurement for the status display.
    int m_framesThisSecond = 0;
    float m_fps = 0.f;
    std::chrono::steady_clock::time_point m_fpsWindowStart = std::chrono::steady_clock::now();
};
