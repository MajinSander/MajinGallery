#pragma once
#include "pch.h"
#include "Display.h"
#include "Gpu.h"

#include <mutex>

// Pixel layouts capture cards deliver. P010 is the 10-bit one that carries HDR.
enum class CardFormat { None, P010, NV12, YUY2 };

// What the console sends: HDR10 (PQ, BT.2020) or SDR (BT.709).
enum class CardSignal : int { Auto = 0, Hdr = 1, Sdr = 2 };

struct CardMode
{
    UINT width = 0, height = 0;
    float fps = 0.f;
    CardFormat format = CardFormat::None;
};

struct CardFrame
{
    CardFormat format = CardFormat::None;
    UINT width = 0, height = 0;
    UINT stride = 0; // Bytes per row of the first plane
    bool hdr = false;
    std::vector<uint8_t> data;
};

// Bytes a full frame needs, or 0 for an unsupported format.
size_t CardFrameBytes(CardFormat format, UINT stride, UINT height);

// Picks a mode: the requested size if it's offered, else the one the card is on
// now (which follows the console), at the highest frame rate. HDR needs P010,
// so Auto takes P010 when it's there. Returns the index, or -1.
int PickCardMode(const std::vector<CardMode>& modes, const CardMode& current, CardSignal signal, UINT width, UINT height);

// The display a console's picture is meant for, as far as the conversion is
// concerned: the HDR monitor it plays on, or plain SDR.
DisplayInfo CardDisplay(const std::vector<DisplayInfo>& displays, bool hdr);

// Cards don't say what their picture is, so this works it out from the frames of
// one capture:
// - SDR inside the HDR format: Elgato cards can convert HDR to SDR themselves. Read
//   as HDR10, SDR white is close to 10,000 nits, which real HDR only reaches in
//   small or brief highlights.
// - Full range: limited-range video keeps black at 16, so a good part of the
//   picture below that means that black is 0.
class CardWatch
{
public:
    void Look(const CardFrame& frame, double seconds);
    bool LooksSdr() const { return m_sdr; }
    bool FullRange() const { return m_fullRange; }

private:
    bool m_sdr = false, m_fullRange = false;
    double m_brightSince = -1.0, m_darkSince = -1.0;
};

// Uploads a card's YUV frame and turns it into FP16 scRGB, the same thing Windows
// gives for a captured game, so everything after it is shared.
class CardConverter
{
public:
    void Init(const Gpu& gpu);
    ID3D11Texture2D* Convert(const CardFrame& frame, bool hdr, bool fullRange);
    void Clear();

private:
    void EnsureTextures(const CardFrame& frame);

    const Gpu* m_gpu = nullptr;
    winrt::com_ptr<ID3D11PixelShader> m_ps;
    winrt::com_ptr<ID3D11Buffer> m_constants;
    winrt::com_ptr<ID3D11Texture2D> m_planes[2];
    winrt::com_ptr<ID3D11ShaderResourceView> m_planeSrvs[2];
    winrt::com_ptr<ID3D11Texture2D> m_output;
    winrt::com_ptr<ID3D11RenderTargetView> m_outputRtv;
    CardFormat m_format = CardFormat::None;
    UINT m_width = 0, m_height = 0;
};
