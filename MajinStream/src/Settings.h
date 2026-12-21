#pragma once
#include "pch.h"

enum class TonemapMode : int
{
    NativeSdr = 0, // Mobius roll-off from the game's paper white to the display's peak (default)
    BT2390 = 1,    // Keeps SDR-range content as-is, rolls off highlights
    Reinhard = 2,  // Softer, compresses the whole range a little
    Clip = 3,      // No highlight compression, just brightness correction
};

struct Settings
{
    TonemapMode mode = TonemapMode::NativeSdr;
    int sdrWhiteNits = 0;     // 0 = automatic (203 nits for HDR games, Windows' SDR brightness for SDR content)
    int peakNits = 0;         // 0 = the source display's peak from its EDID
    int rolloffStart = 70;    // NativeSdr: percent of white where highlights start to compress
    int vividness = 100;      // Saturation in percent; 100 = as the game draws it
    bool gamutCompression = true; // Pull wide-gamut colors into sRGB smoothly instead of clipping
    bool captureCursor = true;
    bool outputInBackground = true;   // Keep the output window under all other windows
    bool outputOnHdrDisplay = true;   // Move the output window to an HDR display (Discord darkens SDR ones)
    bool hidePanelFromCapture = true; // Keep the control panel out of the stream
    bool useGameName = true;  // Title the output window after the game, so Discord shows its name
    int streamLevel = 100;    // Output brightness in percent; lower it if the stream looks too bright

    int cardSignal = 0;       // Capture card: 0 = automatic, 1 = HDR, 2 = SDR (see CardSignal)
    int cardWidth = 0;        // Capture card size; 0 = what the card is receiving
    int cardHeight = 0;
    std::wstring cardTitle = L"PS5"; // Name Discord shows while streaming a card
    std::wstring cardAudio;   // Recording device with the card's sound; empty = automatic

    bool audioEnabled = true;   // Replay app audio so Discord's window share carries it
    int audioMode = 0;          // 0 = the captured window's app (all apps for a display), 1 = all apps
    std::wstring audioDevice;   // Output device to replay into; empty = pick a silent one

    // An empty path is %APPDATA%\\MajinStream\\settings.ini.
    void Load(std::wstring path = {});
    void Save(std::wstring path = {}) const;

    // "Start with Windows", kept in the HKCU Run key rather than the settings file.
    static bool StartsWithWindows();
    static void SetStartWithWindows(bool enabled);
};
