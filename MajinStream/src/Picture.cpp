#include "Picture.h"

namespace
{
    // BT.2408 reference white: where HDR games put paper white (UI, white walls)
    // by default, and what MajinGallery's SDR export maps to SDR white.
    constexpr float kReferenceWhite = 203.f;
}

// SDR content is composed by Windows at the "SDR content brightness" level, so
// mapping that level to white gives back exactly the picture the game would
// draw in SDR.
float PictureWhite(const Settings& settings, const DisplayInfo& display, bool contentIsHdr)
{
    if (settings.sdrWhiteNits > 0)
        return float(settings.sdrWhiteNits);
    if (!display.hdr)
        return 80.f; // An SDR display: scRGB 1.0 is already white.
    return contentIsHdr ? kReferenceWhite : display.sdrWhiteNits;
}

// For an HDR game it's the peak the source monitor reports in its EDID (games
// calibrate to it, and the monitor clips above it). SDR content never goes past
// white, so nothing is compressed.
float PicturePeak(const Settings& settings, const DisplayInfo& display, bool contentIsHdr)
{
    float white = PictureWhite(settings, display, contentIsHdr);
    if (settings.peakNits > 0)
        return std::max(float(settings.peakNits), white);
    if (!display.hdr || !contentIsHdr)
        return white;
    return std::max(display.SourcePeakNits(), white);
}

TonemapParams PictureParams(const Settings& settings, const DisplayInfo& display, bool contentIsHdr)
{
    TonemapParams p;
    p.mode = settings.mode;
    p.sdrWhiteNits = PictureWhite(settings, display, contentIsHdr);
    p.peakNits = PicturePeak(settings, display, contentIsHdr);
    p.rolloffStart = settings.rolloffStart / 100.f;
    p.vividness = settings.vividness / 100.f;
    // SDR content already fits in sRGB and in 8 bits: any of these would only
    // move it away from the game's own picture.
    p.gamutCompression = settings.gamutCompression && contentIsHdr;
    p.dither = contentIsHdr;
    GamutLimits(display.edid, p.gamutLimits);
    return p;
}
