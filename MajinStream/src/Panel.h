#pragma once
#include "pch.h"
#include "AudioPassthrough.h"
#include "CardCapture.h"
#include "Display.h"

#include <chrono>

class App;
struct ImFont;

// The control panel: a Dear ImGui window with a live preview of the
// tonemapped output, the source picker and the picture settings.
class Panel
{
public:
    static constexpr UINT WM_APP_SOURCE_CLOSED = WM_APP + 1;
    static constexpr UINT WM_APP_CARD_EVENT = WM_APP + 2;

    explicit Panel(App& app);
    ~Panel();

    void Create(HINSTANCE instance, int showCmd);
    HWND Hwnd() const { return m_hwnd; }

    // Draws the panel if it's due: at 60 Hz while in use, at 10 Hz while it's only
    // in sight and not at all while nobody can see it. Returns the milliseconds
    // until it wants to be called again. Never waits for the GPU or the display.
    DWORD Update();
    void BringToFront();
    void SetExcludedFromCapture(bool excluded);
    // Saves the next rendered frame as a PNG, then quits the app.
    void RequestScreenshot(const std::wstring& path) { m_screenshotPath = path; }

private:
    struct WindowEntry
    {
        HWND hwnd = nullptr;
        std::wstring title;
        std::string titleUtf8;
        std::string processUtf8;
    };

    static LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp);
    LRESULT HandleMessage(UINT msg, WPARAM wp, LPARAM lp);
    void ResizeTarget();
    void PaintWindow(HDC dc);
    void BuildFonts();
    void ApplyStyle();
    // Lists windows, displays and audio outputs again. Runs at launch and after
    // something the user does, never on a timer.
    void RefreshSources();
    void Render();
    bool InUse() const;
    bool Covered() const;

    void DrawHeader();
    std::function<void()> SelectedSource();
    void DrawPreview(float width, float height);
    void DrawSources(float width, float height);
    void DrawCardOptions();
    void DrawPicture(float width);
    void DrawAudio(float width);
    void DrawDisplays(float width);
    void DrawOptions(float width);
    void DrawHowTo(float width, float height);

    App& m_app;
    HWND m_hwnd = nullptr;
    // The panel renders offscreen and is shown with GDI instead of a DXGI swap
    // chain. Discord's application capture hooks the app's swap chain presents,
    // so the output window has to be the only swap chain in the process.
    winrt::com_ptr<ID3D11Texture2D> m_target;
    winrt::com_ptr<ID3D11RenderTargetView> m_rtv;
    winrt::com_ptr<ID3D11Texture2D> m_staging[2];
    bool m_stagingFilled[2] = {};
    int m_stagingIndex = 0;
    int m_skippedReads = 0;
    UINT m_width = 0, m_height = 0;
    std::vector<uint32_t> m_pixels; // Last frame read back, m_pixelsWidth x m_pixelsHeight BGRA
    UINT m_pixelsWidth = 0, m_pixelsHeight = 0;
    bool m_imguiReady = false;

    float m_scale = 1.f;
    bool m_rebuildFonts = true;
    ImFont* m_fontBody = nullptr;
    ImFont* m_fontSemibold = nullptr;
    ImFont* m_fontTitle = nullptr;
    ImFont* m_fontSmall = nullptr;
    ImFont* m_fontIcon = nullptr;
    ImFont* m_fontHeroIcon = nullptr;

    int m_sourceTab = 0;   // 0 = windows, 1 = displays, 2 = capture cards
    int m_settingsTab = 0; // 0 = picture, 1 = audio, 2 = displays, 3 = options
    bool m_showAdvanced = false;
    bool m_showAdvancedAudio = false;
    std::vector<AudioPassthrough::Device> m_audioDevices;
    std::vector<AudioPassthrough::Device> m_audioInputs;
    std::vector<DisplayInfo> m_displays;
    std::vector<CardDevice> m_cards;
    std::vector<WindowEntry> m_windows;
    // Picked in the list; streaming starts with the button.
    HWND m_selectedWindow = nullptr;
    HMONITOR m_selectedDisplay = nullptr;
    std::wstring m_selectedCard; // Its path
    bool m_refreshPending = false; // List the sources again before the next frame
    std::chrono::steady_clock::time_point m_lastRender{};
    std::wstring m_screenshotPath;
    std::function<void()> m_pendingAction; // Runs after the frame is rendered
};
