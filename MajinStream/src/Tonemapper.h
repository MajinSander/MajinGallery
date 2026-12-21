#pragma once
#include "pch.h"
#include "Gpu.h"
#include "Settings.h"

struct TonemapParams
{
    TonemapMode mode = TonemapMode::NativeSdr;
    float sdrWhiteNits = 203.f; // Brightness that maps to SDR 100% white (the game's paper white)
    float peakNits = 1000.f;    // Brightest value the source can contain
    float rolloffStart = 0.7f;  // NativeSdr: fraction of white where highlight compression starts
    float vividness = 1.f;      // Saturation; 1 keeps the source's
    bool dither = false;        // Smooths HDR gradients on their way to 8 bits
    bool gamutCompression = true;
    float gamutLimits[3] = { 1.f, 1.f, 1.f }; // How far the source display's gamut reaches past BT.709
};

// Turns captured FP16 scRGB frames into an 8-bit sRGB image at the source's
// resolution. Both the output window and the UI preview draw from that image.
// It also measures how bright each frame is, to tell HDR content from SDR.
class Tonemapper
{
public:
    void Init(const Gpu& gpu);

    // Reads the frame directly, without copying it: its contents have to stay
    // valid until the next call to Process or Clear.
    void Process(ID3D11Texture2D* frame, UINT contentWidth, UINT contentHeight, const TonemapParams& params);
    // Re-run the tonemap on the last frame, e.g. after a settings change.
    void Reprocess(const TonemapParams& params);
    void Clear();

    // Brightest pixel (nits) of a recent frame, or a negative value if none was
    // measured yet. Measured a few times per second, a frame or two behind.
    float MeasuredPeakNits() const { return m_measuredPeak; }

    bool HasOutput() const { return m_outputSrv != nullptr; }
    ID3D11ShaderResourceView* OutputSrv() const { return m_outputSrv.get(); }
    UINT Width() const { return m_width; }
    UINT Height() const { return m_height; }

private:
    void EnsureOutput(UINT width, UINT height);
    void Measure();

    const Gpu* m_gpu = nullptr;
    winrt::com_ptr<ID3D11PixelShader> m_ps;
    winrt::com_ptr<ID3D11PixelShader> m_peakPs;
    winrt::com_ptr<ID3D11Buffer> m_constants;

    winrt::com_ptr<ID3D11ShaderResourceView> m_sourceSrv;
    winrt::com_ptr<ID3D11Texture2D> m_output;
    winrt::com_ptr<ID3D11RenderTargetView> m_outputRtv;
    winrt::com_ptr<ID3D11ShaderResourceView> m_outputSrv;
    UINT m_width = 0, m_height = 0;

    // Peak measurement: a small max-reduced copy, read back through two staging textures.
    winrt::com_ptr<ID3D11Texture2D> m_peakTarget;
    winrt::com_ptr<ID3D11RenderTargetView> m_peakRtv;
    winrt::com_ptr<ID3D11Texture2D> m_peakStaging[2];
    bool m_peakPending[2] = {};
    int m_peakIndex = 0;
    float m_measuredPeak = -1.f;
    std::chrono::steady_clock::time_point m_lastMeasure{};
};
