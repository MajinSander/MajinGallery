#include "CardFrame.h"

namespace
{
    // YCbCr to linear light. HDR10: BT.2020 matrix, PQ, then BT.709
    // primaries (wide colors go negative, as in scRGB). SDR: BT.709 matrix and the
    // sRGB curve a PC shows it with, so its codes survive the way to the stream.
    constexpr char kCardPS[] = R"(
cbuffer Params : register(b0)
{
    uint2 size;
    uint  format; // 1 = P010, 2 = NV12, 3 = YUY2
    uint  flags;  // 1 = HDR10, 2 = full range
};

Texture2D<float4> luma : register(t0);
Texture2D<float4> chroma : register(t1);
SamplerState linearClamp : register(s0);

float3 PQToNits(float3 e)
{
    const float m1 = 2610.0 / 16384.0, m2 = 2523.0 / 4096.0 * 128.0;
    const float c1 = 3424.0 / 4096.0, c2 = 2413.0 / 4096.0 * 32.0, c3 = 2392.0 / 4096.0 * 32.0;
    float3 p = pow(saturate(e), 1.0 / m2);
    return 10000.0 * pow(max(p - c1, 0.0) / (c2 - c3 * p), 1.0 / m1);
}

float3 SrgbToLinear(float3 c)
{
    return c <= 0.04045 ? c / 12.92 : pow((max(c, 0.0) + 0.055) / 1.055, 2.4);
}

float4 main(float4 pos : SV_Position) : SV_Target
{
    uint2 p = uint2(pos.xy);
    float y;
    float2 c;
    if (format == 3)
    {
        float4 pair = luma.Load(int3(p.x / 2, p.y, 0)); // Y0 U Y1 V
        y = (p.x & 1) ? pair.b : pair.r;
        c = pair.ga;
        if ((p.x & 1) && p.x + 1 < size.x)
            c = (c + luma.Load(int3(p.x / 2 + 1, p.y, 0)).ga) * 0.5;
    }
    else
    {
        // Chroma sits on the left luma column and halfway between two rows.
        y = luma.Load(int3(p, 0)).r;
        c = chroma.SampleLevel(linearClamp, float2((p.x * 0.5 + 0.5) / (size.x / 2), (p.y + 0.5) / size.y), 0).rg;
    }

    // To 10-bit or 8-bit code values, then to 0..1 and -0.5..0.5.
    float scale = format == 1 ? 65535.0 / 64.0 : 255.0;
    float bits = format == 1 ? 4.0 : 1.0;
    if (flags & 2)
    {
        y = y * scale / (256.0 * bits - 1.0);
        c = (c * scale - 128.0 * bits) / (256.0 * bits - 1.0);
    }
    else
    {
        y = (y * scale - 16.0 * bits) / (219.0 * bits);
        c = (c * scale - 128.0 * bits) / (224.0 * bits);
    }

    if (flags & 1)
    {
        float3 rgb = PQToNits(float3(y + 1.4746 * c.y, y - 0.164553 * c.x - 0.571353 * c.y, y + 1.8814 * c.x));
        const float3x3 toBt709 = {
             1.660491, -0.587641, -0.072850,
            -0.124550,  1.132900, -0.008349,
            -0.018151, -0.100579,  1.118730 };
        return float4(mul(toBt709, rgb) / 80.0, 1.0);
    }
    float3 rgb = float3(y + 1.5748 * c.y, y - 0.187324 * c.x - 0.468124 * c.y, y + 1.8556 * c.x);
    return float4(SrgbToLinear(saturate(rgb)), 1.0);
}
)";
}

size_t CardFrameBytes(CardFormat format, UINT stride, UINT height)
{
    switch (format)
    {
    case CardFormat::P010:
    case CardFormat::NV12:
        return size_t(stride) * height + size_t(stride) * (height / 2);
    case CardFormat::YUY2:
        return size_t(stride) * height;
    default:
        return 0;
    }
}

int PickCardMode(const std::vector<CardMode>& modes, const CardMode& current, CardSignal signal, UINT width, UINT height)
{
    auto rank = [signal](CardFormat format) {
        switch (format)
        {
        case CardFormat::P010:
            return signal == CardSignal::Sdr ? 1 : 3;
        case CardFormat::NV12:
            return signal == CardSignal::Hdr ? 0 : 2;
        case CardFormat::YUY2:
            return signal == CardSignal::Hdr ? 0 : 1;
        default:
            return 0;
        }
    };
    auto better = [&](const CardMode& a, const CardMode& b) {
        auto same = [](const CardMode& m, UINT w, UINT h) { return m.width == w && m.height == h; };
        // Size first: a smaller or larger picture is worse than fewer bits.
        const int sizeA = same(a, width, height) ? 2 : same(a, current.width, current.height) ? 1 : 0;
        const int sizeB = same(b, width, height) ? 2 : same(b, current.width, current.height) ? 1 : 0;
        if (sizeA != sizeB)
            return sizeA > sizeB;
        if (UINT64(a.width) * a.height != UINT64(b.width) * b.height)
            return UINT64(a.width) * a.height > UINT64(b.width) * b.height;
        if (rank(a.format) != rank(b.format))
            return rank(a.format) > rank(b.format);
        return a.fps > b.fps;
    };
    int best = -1;
    for (int i = 0; i < int(modes.size()); ++i)
        if (rank(modes[size_t(i)].format) > 0 && modes[size_t(i)].width && modes[size_t(i)].height &&
            (best < 0 || better(modes[size_t(i)], modes[size_t(best)])))
            best = i;
    return best;
}

void CardWatch::Look(const CardFrame& frame, double seconds)
{
    if (frame.data.size() < CardFrameBytes(frame.format, frame.stride, frame.height) || frame.width < 16 || frame.height < 16)
        return;
    // Brightness of a sparse grid of pixels, in 8-bit code values.
    const bool deep = frame.format == CardFormat::P010;
    const UINT step = frame.format == CardFormat::NV12 ? 1 : 2;
    const float white = m_fullRange ? 255.f : 219.f, black = m_fullRange ? 0.f : 16.f;
    int total = 0, bright = 0, dark = 0;
    for (UINT y = 4; y < frame.height; y += 8)
    {
        const uint8_t* row = frame.data.data() + size_t(y) * frame.stride;
        for (UINT x = 4; x < frame.width; x += 8, ++total)
        {
            float code = row[x * step];
            if (deep)
            {
                uint16_t v = 0;
                memcpy(&v, row + x * 2, 2);
                code = v / 256.f;
            }
            bright += (code - black) / white > 0.92f; // About 4600 nits in HDR10
            dark += code < 12.f;
        }
    }
    // At least 1% of the picture, without a break.
    auto lasts = [&](int count, double& since, double wanted) {
        if (count * 100 < total)
            since = -1.0;
        else if (since < 0.0)
            since = seconds;
        return since >= 0.0 && seconds - since >= wanted;
    };
    if (lasts(dark, m_darkSince, 0.3))
        m_fullRange = true;
    if (frame.hdr && lasts(bright, m_brightSince, 1.5))
        m_sdr = true;
}

DisplayInfo CardDisplay(const std::vector<DisplayInfo>& displays, bool hdr)
{
    DisplayInfo info;
    // Through the card, the console reads the EDID of the monitor behind it.
    for (const DisplayInfo& d : displays)
        if (hdr && d.hdr)
        {
            info = d;
            break;
        }
    info.monitor = nullptr;
    info.hdr = hdr;
    if (hdr && !info.edid.valid)
    {
        // Consoles master for DCI-P3 screens.
        const float p3[3][2] = { { 0.680f, 0.320f }, { 0.265f, 0.690f }, { 0.150f, 0.060f } };
        memcpy(info.edid.primaries, p3, sizeof(p3));
        info.edid.valid = true;
    }
    return info;
}

void CardConverter::Init(const Gpu& gpu)
{
    m_gpu = &gpu;
    auto ps = CompileShader(kCardPS, sizeof(kCardPS) - 1, "main", "ps_5_0");
    winrt::check_hresult(gpu.device->CreatePixelShader(ps->GetBufferPointer(), ps->GetBufferSize(), nullptr, m_ps.put()));
    D3D11_BUFFER_DESC cb{ 16, D3D11_USAGE_DYNAMIC, D3D11_BIND_CONSTANT_BUFFER, D3D11_CPU_ACCESS_WRITE, 0, 0 };
    winrt::check_hresult(gpu.device->CreateBuffer(&cb, nullptr, m_constants.put()));
}

void CardConverter::EnsureTextures(const CardFrame& frame)
{
    if (m_output && frame.format == m_format && frame.width == m_width && frame.height == m_height)
        return;
    Clear();

    const bool packed = frame.format == CardFormat::YUY2;
    const bool deep = frame.format == CardFormat::P010;
    D3D11_TEXTURE2D_DESC desc{};
    desc.MipLevels = desc.ArraySize = 1;
    desc.SampleDesc.Count = 1;
    desc.Usage = D3D11_USAGE_DYNAMIC;
    desc.BindFlags = D3D11_BIND_SHADER_RESOURCE;
    desc.CPUAccessFlags = D3D11_CPU_ACCESS_WRITE;
    for (int i = 0; i < (packed ? 1 : 2); ++i)
    {
        desc.Width = packed || i == 1 ? frame.width / 2 : frame.width;
        desc.Height = i == 1 ? frame.height / 2 : frame.height;
        desc.Format = packed ? DXGI_FORMAT_R8G8B8A8_UNORM
                      : i == 0 ? (deep ? DXGI_FORMAT_R16_UNORM : DXGI_FORMAT_R8_UNORM)
                               : (deep ? DXGI_FORMAT_R16G16_UNORM : DXGI_FORMAT_R8G8_UNORM);
        winrt::check_hresult(m_gpu->device->CreateTexture2D(&desc, nullptr, m_planes[i].put()));
        winrt::check_hresult(m_gpu->device->CreateShaderResourceView(m_planes[i].get(), nullptr, m_planeSrvs[i].put()));
    }

    desc.Width = frame.width;
    desc.Height = frame.height;
    desc.Format = DXGI_FORMAT_R16G16B16A16_FLOAT;
    desc.Usage = D3D11_USAGE_DEFAULT;
    desc.CPUAccessFlags = 0;
    desc.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET;
    winrt::check_hresult(m_gpu->device->CreateTexture2D(&desc, nullptr, m_output.put()));
    winrt::check_hresult(m_gpu->device->CreateRenderTargetView(m_output.get(), nullptr, m_outputRtv.put()));
    m_format = frame.format;
    m_width = frame.width;
    m_height = frame.height;
}

ID3D11Texture2D* CardConverter::Convert(const CardFrame& frame, bool hdr, bool fullRange)
{
    const size_t bytes = CardFrameBytes(frame.format, frame.stride, frame.height);
    if (bytes == 0 || frame.data.size() < bytes || frame.width < 2 || frame.height < 2)
        return nullptr;
    EnsureTextures(frame);
    auto* ctx = m_gpu->context.get();

    const UINT pixelBytes = frame.format == CardFormat::NV12 ? 1 : 2;
    const uint8_t* source = frame.data.data();
    for (int i = 0; i < 2 && m_planes[i]; ++i)
    {
        D3D11_MAPPED_SUBRESOURCE mapped{};
        winrt::check_hresult(ctx->Map(m_planes[i].get(), 0, D3D11_MAP_WRITE_DISCARD, 0, &mapped));
        const UINT rows = i == 1 ? frame.height / 2 : frame.height;
        const size_t rowBytes = std::min<size_t>(size_t(frame.width / 2) * 2 * pixelBytes, frame.stride);
        for (UINT y = 0; y < rows; ++y, source += frame.stride)
            memcpy(static_cast<uint8_t*>(mapped.pData) + size_t(y) * mapped.RowPitch, source, rowBytes);
        ctx->Unmap(m_planes[i].get(), 0);
    }

    D3D11_MAPPED_SUBRESOURCE mapped{};
    winrt::check_hresult(ctx->Map(m_constants.get(), 0, D3D11_MAP_WRITE_DISCARD, 0, &mapped));
    const UINT params[4] = { frame.width, frame.height, UINT(frame.format), (hdr ? 1u : 0u) | (fullRange ? 2u : 0u) };
    memcpy(mapped.pData, params, sizeof(params));
    ctx->Unmap(m_constants.get(), 0);

    D3D11_VIEWPORT vp{ 0.f, 0.f, float(m_width), float(m_height), 0.f, 1.f };
    auto* rtv = m_outputRtv.get();
    auto* cb = m_constants.get();
    auto* sampler = m_gpu->linearClamp.get();
    ID3D11ShaderResourceView* srvs[] = { m_planeSrvs[0].get(), m_planeSrvs[1].get() };
    // The tonemapper may still have last frame's output bound as an input.
    ID3D11ShaderResourceView* none[2] = {};
    ctx->PSSetShaderResources(0, 2, none);
    ctx->OMSetRenderTargets(1, &rtv, nullptr);
    ctx->RSSetViewports(1, &vp);
    ctx->IASetInputLayout(nullptr);
    ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    ctx->VSSetShader(m_gpu->fullscreenVS.get(), nullptr, 0);
    ctx->PSSetShader(m_ps.get(), nullptr, 0);
    ctx->PSSetConstantBuffers(0, 1, &cb);
    ctx->PSSetSamplers(0, 1, &sampler);
    ctx->PSSetShaderResources(0, 2, srvs);
    ctx->Draw(3, 0);
    ctx->PSSetShaderResources(0, 2, none);
    ctx->OMSetRenderTargets(0, nullptr, nullptr);
    return m_output.get();
}

void CardConverter::Clear()
{
    for (int i = 0; i < 2; ++i)
    {
        m_planeSrvs[i] = nullptr;
        m_planes[i] = nullptr;
    }
    m_outputRtv = nullptr;
    m_output = nullptr;
    m_format = CardFormat::None;
    m_width = m_height = 0;
}
