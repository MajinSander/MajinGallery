#pragma once
#include "pch.h"
#include "Edid.h"

struct DisplayInfo
{
    HMONITOR monitor = nullptr;
    std::wstring deviceName;  // e.g. \\.\DISPLAY1
    std::wstring friendlyName; // e.g. "LG ULTRAGEAR", may be empty
    RECT bounds{};
    bool primary = false;
    bool hdr = false;          // Windows HDR is turned on for this display
    float sdrWhiteNits = 80.f; // "SDR content brightness" slider in Windows settings
    float peakNits = 1000.f;   // Peak luminance Windows reports (DXGI)
    EdidInfo edid;             // What the monitor itself reports

    // Peak to tonemap from: the EDID's HDR metadata when present, else Windows'.
    float SourcePeakNits() const { return edid.maxLuminance > 0.f ? edid.maxLuminance : peakNits; }
    std::wstring DisplayName() const;
};

// All active displays, primary first.
std::vector<DisplayInfo> EnumerateDisplays();

// Info for the display that contains (most of) the given window or monitor.
DisplayInfo QueryDisplay(HMONITOR monitor);
