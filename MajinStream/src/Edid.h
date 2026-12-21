#pragma once
#include "pch.h"

// What a monitor says about itself in its EDID: name, gamut, gamma and, for HDR
// monitors, the luminance range from the CTA-861 HDR static metadata block.
struct EdidInfo
{
    bool valid = false;
    std::wstring manufacturer; // PNP id, e.g. "MSI", "BNQ"
    uint16_t productCode = 0;
    std::wstring name;         // Monitor name descriptor, e.g. "MAG 271QPX"
    float gamma = 2.2f;
    bool srgbDefault = false;  // Default color space is sRGB
    float primaries[3][2] = {}; // CIE 1931 xy of red, green, blue
    float white[2] = {};

    bool hdrMetadata = false;  // Has an HDR static metadata block
    bool pq = false;           // Supports SMPTE ST 2084
    bool bt2020 = false;       // Colorimetry block lists BT.2020 RGB
    float maxLuminance = 0.f;  // Desired content max luminance, nits (0 = not given)
    float maxFrameAverage = 0.f;
    float minLuminance = 0.f;
};

// Parses a raw EDID (base block plus extensions).
EdidInfo ParseEdid(const uint8_t* data, size_t size);

// Reads the EDID of the monitor behind a DisplayConfig target device path
// (DISPLAYCONFIG_TARGET_DEVICE_NAME::monitorDevicePath).
EdidInfo ReadEdid(const wchar_t* monitorDevicePath);

// Linear BT.709 RGB of an xy chromaticity at Y = 1.
void XyToRec709(float x, float y, float rgb[3]);

// How far outside BT.709 each channel of the monitor's gamut reaches, as the
// distance ratio used by the gamut compression: (max - c) / max, per channel.
// 1 means the gamut edge sits exactly on BT.709. Returns {1,1,1} without data.
void GamutLimits(const EdidInfo& edid, float limits[3]);

// Area of the monitor's xy gamut triangle relative to sRGB, in percent.
float GamutAreaVsSrgb(const EdidInfo& edid);
