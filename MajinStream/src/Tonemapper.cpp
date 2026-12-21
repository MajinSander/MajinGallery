#include "Tonemapper.h"

namespace
{
    // Input is scRGB: linear BT.709 primaries where 1.0 = 80 nits. HDR highlights
    // go well above 1.0 and wide-gamut colors show up as negative components.
    // Output is relative to SDR white and sRGB-encoded, exactly like a game
    // running in SDR would encode its picture.
    constexpr char kTonemapPS[] = R"(
cbuffer Params : register(b0)
{
    float sdrWhiteNits;
    float peakNits;
    uint  mode;
    uint  gamut;
    float3 gamutLimits;
    float rolloffStart;
    uint2 contentSize;
    float vividness;
    uint  dither;
};

Texture2D<float4> source : register(t0);

// SMPTE ST 2084 (PQ), in absolute nits.
static const float m1 = 2610.0 / 16384.0;
static const float m2 = 2523.0 / 4096.0 * 128.0;
static const float c1 = 3424.0 / 4096.0;
static const float c2 = 2413.0 / 4096.0 * 32.0;
static const float c3 = 2392.0 / 4096.0 * 32.0;

float NitsToPQ(float nits)
{
    float y = pow(saturate(nits / 10000.0), m1);
    return pow((c1 + c2 * y) / (1.0 + c3 * y), m2);
}

float PQToNits(float e)
{
    float p = pow(saturate(e), 1.0 / m2);
    return 10000.0 * pow(max(p - c1, 0.0) / (c2 - c3 * p), 1.0 / m1);
}

// ITU-R BT.2390 EETF: leaves everything below the knee alone and rolls the
// rest off smoothly so that peakNits lands exactly on sdrWhiteNits.
float BT2390(float nits)
{
    float srcMax = NitsToPQ(peakNits);
    float e1 = min(NitsToPQ(nits) / srcMax, 1.0);
    float maxLum = NitsToPQ(sdrWhiteNits) / srcMax;
    float ks = max(1.5 * maxLum - 0.5, 0.0);
    float e2 = e1;
    if (e1 > ks)
    {
        float t = (e1 - ks) / (1.0 - ks);
        float t2 = t * t;
        float t3 = t2 * t;
        e2 = (2 * t3 - 3 * t2 + 1) * ks + (t3 - 2 * t2 + t) * (1 - ks) + (-2 * t3 + 3 * t2) * maxLum;
    }
    return PQToNits(e2 * srcMax);
}

// Mobius (same curve as MajinGallery's SDR export and ffmpeg's tonemap=mobius):
// linear up to j, then a smooth roll-off that puts the peak exactly on white.
// x and peak are relative to SDR white. Anything past the peak stays on white,
// so scaling by it never clips a single channel and shifts the hue.
float Mobius(float x, float j, float peak)
{
    if (x <= j || peak <= 1.0)
        return x;
    x = min(x, peak);
    float a = -j * j * (peak - 1.0) / (j * j - 2.0 * j + peak);
    float b = (j * j - 2.0 * j * peak + peak) / max(peak - 1.0, 1e-6);
    return (b * b + 2.0 * b * j + j * j) / (b - a) * (x + a) / (x + b);
}

// Gamut compression into BT.709 (after the ACES reference gamut compression).
// Colors the source display can show beyond BT.709 are pulled inside smoothly
// instead of clipping per channel, which would shift their hue. limit is how
// far the source display's own gamut reaches; it lands exactly on the edge.
// Only the last 5% makes room for them, so vivid BT.709 colors stay vivid.
float CompressDistance(float d, float limit)
{
    const float threshold = 0.95;
    const float power = 1.2;
    if (d < threshold || limit <= 1.0001)
        return d;
    float scale = (limit - threshold) / pow(pow((1.0 - threshold) / (limit - threshold), -power) - 1.0, 1.0 / power);
    float n = (d - threshold) / scale;
    return threshold + scale * n / pow(1.0 + pow(n, power), 1.0 / power);
}

float3 CompressGamut(float3 rgb)
{
    float ach = max(max(rgb.r, rgb.g), rgb.b);
    if (ach <= 0.0)
        return 0.0;
    float3 d = (ach - rgb) / ach;
    d = float3(CompressDistance(d.r, gamutLimits.r), CompressDistance(d.g, gamutLimits.g), CompressDistance(d.b, gamutLimits.b));
    return ach - d * ach;
}

float3 LinearToSrgb(float3 c)
{
    return c <= 0.0031308 ? c * 12.92 : 1.055 * pow(c, 1.0 / 2.4) - 0.055;
}

float4 main(float4 pos : SV_Position) : SV_Target
{
    // The output is exactly the content's size; the source may be padded.
    float3 rgb = source.Load(int3(pos.xy, 0)).rgb;
    if (vividness != 1.0)
        rgb = lerp(dot(rgb, float3(0.2126, 0.7152, 0.0722)), rgb, vividness);
    if (gamut != 0)
        rgb = CompressGamut(rgb);
    float3 nits = max(rgb, 0.0) * 80.0;

    // Tonemap the brightest channel and scale RGB by the same ratio, which
    // keeps hue and saturation instead of washing highlights out to white.
    float peak = max(max(nits.r, nits.g), nits.b);
    if (peak > 0.0)
    {
        if (mode == 0)
        {
            float x = peak / sdrWhiteNits;
            nits *= Mobius(x, rolloffStart, peakNits / sdrWhiteNits) / x;
        }
        else if (mode == 1 && peakNits > sdrWhiteNits)
        {
            nits *= BT2390(peak) / peak;
        }
        else if (mode == 2)
        {
            float x = peak / sdrWhiteNits;
            float w = max(peakNits / sdrWhiteNits, 1.0001);
            float y = x * (1.0 + x / (w * w)) / (1.0 + x);
            nits *= y * sdrWhiteNits / peak;
        }
    }
    float3 c = LinearToSrgb(saturate(nits / sdrWhiteNits));
    if (dither != 0)
    {
        // Interleaved gradient noise, +-0.5 of an 8-bit step, hides banding.
        float noise = frac(52.9829189 * frac(dot(pos.xy, float2(0.06711056, 0.00583715))));
        c = saturate(c + (noise - 0.5) / 255.0);
    }
    return float4(c, 1.0);
}
)";

    // Max of the source's brightest channel over a block of pixels, in nits.
    // Every second pixel in each direction is enough to catch real highlights.
    constexpr char kPeakPS[] = R"(
cbuffer Params : register(b0)
{
    float4 unused[2];
    uint2 contentSize;
};

Texture2D<float4> source : register(t0);

float main(float4 pos : SV_Position) : SV_Target
{
    uint w = contentSize.x, h = contentSize.y;
    uint2 cell = uint2(pos.xy);
    uint2 size = uint2((w + 31) / 32, (h + 17) / 18);
    uint2 start = cell * size;
    uint2 stop = min(start + size, uint2(w, h));
    float m = 0.0;
    for (uint y = start.y; y < stop.y; y += 2)
        for (uint x = start.x; x < stop.x; x += 2)
        {
            float3 c = source.Load(int3(x, y, 0)).rgb;
            m = max(m, max(max(c.r, c.g), c.b));
        }
    return m * 80.0;
}
)";

    constexpr UINT kPeakW = 32, kPeakH = 18;

    struct alignas(16) Constants
    {
        float sdrWhiteNits;
        float peakNits;
        UINT mode;
        UINT gamut;
        float gamutLimits[3];
        float rolloffStart;
        UINT contentSize[2];
        float vividness;
        UINT dither;
    };
}

void Tonemapper::Init(const Gpu& gpu)
{
    m_gpu = &gpu;
    auto ps = CompileShader(kTonemapPS, sizeof(kTonemapPS) - 1, "main", "ps_5_0");
    winrt::check_hresult(gpu.device->CreatePixelShader(ps->GetBufferPointer(), ps->GetBufferSize(), nullptr, m_ps.put()));
    auto peakPs = CompileShader(kPeakPS, sizeof(kPeakPS) - 1, "main", "ps_5_0");
    winrt::check_hresult(gpu.device->CreatePixelShader(peakPs->GetBufferPointer(), peakPs->GetBufferSize(), nullptr, m_peakPs.put()));

    D3D11_TEXTURE2D_DESC peak{};
    peak.Width = kPeakW;
    peak.Height = kPeakH;
    peak.MipLevels = 1;
    peak.ArraySize = 1;
    peak.Format = DXGI_FORMAT_R32_FLOAT;
    peak.SampleDesc.Count = 1;
    peak.Usage = D3D11_USAGE_DEFAULT;
    peak.BindFlags = D3D11_BIND_RENDER_TARGET;
    winrt::check_hresult(gpu.device->CreateTexture2D(&peak, nullptr, m_peakTarget.put()));
    winrt::check_hresult(gpu.device->CreateRenderTargetView(m_peakTarget.get(), nullptr, m_peakRtv.put()));
    peak.Usage = D3D11_USAGE_STAGING;
    peak.BindFlags = 0;
    peak.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
    for (auto& staging : m_peakStaging)
        winrt::check_hresult(gpu.device->CreateTexture2D(&peak, nullptr, staging.put()));

    D3D11_BUFFER_DESC cb{};
    cb.ByteWidth = sizeof(Constants);
    cb.Usage = D3D11_USAGE_DYNAMIC;
    cb.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
    cb.CPUAccessFlags = D3D11_CPU_ACCESS_WRITE;
    winrt::check_hresult(gpu.device->CreateBuffer(&cb, nullptr, m_constants.put()));
}

void Tonemapper::EnsureOutput(UINT width, UINT height)
{
    if (m_output && width == m_width && height == m_height)
        return;
    Clear();
    auto* device = m_gpu->device.get();

    D3D11_TEXTURE2D_DESC desc{};
    desc.Width = width;
    desc.Height = height;
    desc.MipLevels = 1;
    desc.ArraySize = 1;
    desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM; // The shader writes sRGB-encoded values
    desc.SampleDesc.Count = 1;
    desc.Usage = D3D11_USAGE_DEFAULT;
    desc.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET;
    winrt::check_hresult(device->CreateTexture2D(&desc, nullptr, m_output.put()));
    winrt::check_hresult(device->CreateRenderTargetView(m_output.get(), nullptr, m_outputRtv.put()));
    winrt::check_hresult(device->CreateShaderResourceView(m_output.get(), nullptr, m_outputSrv.put()));

    m_width = width;
    m_height = height;
}

void Tonemapper::Process(ID3D11Texture2D* frame, UINT contentWidth, UINT contentHeight, const TonemapParams& params)
{
    D3D11_TEXTURE2D_DESC frameDesc{};
    frame->GetDesc(&frameDesc);
    // The texture may be larger than the content after a resize.
    UINT width = std::min(contentWidth, frameDesc.Width);
    UINT height = std::min(contentHeight, frameDesc.Height);
    if (width == 0 || height == 0)
        return;

    EnsureOutput(width, height);
    m_sourceSrv = nullptr;
    winrt::check_hresult(m_gpu->device->CreateShaderResourceView(frame, nullptr, m_sourceSrv.put()));
    Reprocess(params);
    Measure();
}

void Tonemapper::Measure()
{
    auto* ctx = m_gpu->context.get();

    // Read back a measurement queued earlier, if the GPU has finished it.
    for (int i = 0; i < 2; ++i)
    {
        if (!m_peakPending[i])
            continue;
        D3D11_MAPPED_SUBRESOURCE mapped{};
        if (ctx->Map(m_peakStaging[i].get(), 0, D3D11_MAP_READ, D3D11_MAP_FLAG_DO_NOT_WAIT, &mapped) != S_OK)
            continue;
        float peak = 0.f;
        for (UINT y = 0; y < kPeakH; ++y)
        {
            auto* row = reinterpret_cast<const float*>(static_cast<const uint8_t*>(mapped.pData) + size_t(y) * mapped.RowPitch);
            for (UINT x = 0; x < kPeakW; ++x)
                if (std::isfinite(row[x]))
                    peak = std::max(peak, row[x]);
        }
        ctx->Unmap(m_peakStaging[i].get(), 0);
        m_peakPending[i] = false;
        m_measuredPeak = peak;
    }

    auto now = std::chrono::steady_clock::now();
    if (now - m_lastMeasure < std::chrono::milliseconds(200) || m_peakPending[m_peakIndex])
        return;
    m_lastMeasure = now;

    D3D11_VIEWPORT vp{ 0.f, 0.f, float(kPeakW), float(kPeakH), 0.f, 1.f };
    auto* rtv = m_peakRtv.get();
    auto* srv = m_sourceSrv.get();
    auto* cb = m_constants.get(); // Filled by Reprocess for this frame
    ctx->OMSetRenderTargets(1, &rtv, nullptr);
    ctx->RSSetViewports(1, &vp);
    ctx->IASetInputLayout(nullptr);
    ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    ctx->VSSetShader(m_gpu->fullscreenVS.get(), nullptr, 0);
    ctx->PSSetShader(m_peakPs.get(), nullptr, 0);
    ctx->PSSetConstantBuffers(0, 1, &cb);
    ctx->PSSetShaderResources(0, 1, &srv);
    ctx->Draw(3, 0);
    ID3D11ShaderResourceView* nullSrv = nullptr;
    ctx->PSSetShaderResources(0, 1, &nullSrv);
    ctx->OMSetRenderTargets(0, nullptr, nullptr);

    ctx->CopyResource(m_peakStaging[m_peakIndex].get(), m_peakTarget.get());
    m_peakPending[m_peakIndex] = true;
    m_peakIndex ^= 1;
}

void Tonemapper::Reprocess(const TonemapParams& params)
{
    if (!m_sourceSrv)
        return;
    auto* ctx = m_gpu->context.get();

    D3D11_MAPPED_SUBRESOURCE mapped{};
    if (SUCCEEDED(ctx->Map(m_constants.get(), 0, D3D11_MAP_WRITE_DISCARD, 0, &mapped)))
    {
        auto* c = static_cast<Constants*>(mapped.pData);
        c->sdrWhiteNits = std::max(params.sdrWhiteNits, 1.f);
        c->peakNits = std::max(params.peakNits, 1.f);
        c->mode = static_cast<UINT>(params.mode);
        c->gamut = params.gamutCompression ? 1u : 0u;
        for (int i = 0; i < 3; ++i)
            c->gamutLimits[i] = std::clamp(params.gamutLimits[i], 1.f, 2.f);
        c->contentSize[0] = m_width;
        c->contentSize[1] = m_height;
        c->vividness = std::clamp(params.vividness, 0.f, 2.f);
        c->dither = params.dither ? 1u : 0u;
        c->rolloffStart = std::clamp(params.rolloffStart, 0.1f, 0.95f);
        ctx->Unmap(m_constants.get(), 0);
    }

    D3D11_VIEWPORT vp{ 0.f, 0.f, float(m_width), float(m_height), 0.f, 1.f };
    auto* rtv = m_outputRtv.get();
    auto* srv = m_sourceSrv.get();
    auto* cb = m_constants.get();
    ctx->OMSetRenderTargets(1, &rtv, nullptr);
    ctx->RSSetViewports(1, &vp);
    ctx->IASetInputLayout(nullptr);
    ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    ctx->VSSetShader(m_gpu->fullscreenVS.get(), nullptr, 0);
    ctx->PSSetShader(m_ps.get(), nullptr, 0);
    ctx->PSSetConstantBuffers(0, 1, &cb);
    ctx->PSSetShaderResources(0, 1, &srv);
    ctx->Draw(3, 0);

    ID3D11ShaderResourceView* nullSrv = nullptr;
    ctx->PSSetShaderResources(0, 1, &nullSrv);
    ctx->OMSetRenderTargets(0, nullptr, nullptr);
}

void Tonemapper::Clear()
{
    m_sourceSrv = nullptr;
    m_outputSrv = nullptr;
    m_outputRtv = nullptr;
    m_output = nullptr;
    m_width = m_height = 0;
    m_peakPending[0] = m_peakPending[1] = false;
    m_measuredPeak = -1.f;
}
