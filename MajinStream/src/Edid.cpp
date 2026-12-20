#include "Edid.h"

namespace
{
    float Chroma(uint8_t hi, uint8_t lo2)
    {
        return float((hi << 2) | lo2) / 1024.f;
    }

    // CTA-861 codes luminance as 50 * 2^(cv / 32) nits.
    float CtaLuminance(uint8_t cv)
    {
        return 50.f * std::pow(2.f, cv / 32.f);
    }

    std::wstring DescriptorText(const uint8_t* d)
    {
        std::wstring s;
        for (int i = 5; i < 18 && d[i] != 0x0A && d[i] != 0; ++i)
            s += wchar_t(d[i]);
        while (!s.empty() && s.back() == L' ')
            s.pop_back();
        return s;
    }

    void ParseCta(const uint8_t* b, EdidInfo& info)
    {
        uint8_t dtdOffset = b[2];
        if (dtdOffset < 4 || dtdOffset > 127)
            dtdOffset = 127;
        for (size_t i = 4; i < dtdOffset;)
        {
            uint8_t tag = b[i] >> 5, len = b[i] & 31;
            if (i + 1 + len > dtdOffset)
                break;
            const uint8_t* p = b + i + 1;
            if (tag == 7 && len >= 1)
            {
                uint8_t ext = p[0];
                if (ext == 6 && len >= 3) // HDR static metadata
                {
                    info.hdrMetadata = true;
                    info.pq = (p[1] & 0x04) != 0;
                    if (len >= 4 && p[3])
                        info.maxLuminance = CtaLuminance(p[3]);
                    if (len >= 5 && p[4])
                        info.maxFrameAverage = CtaLuminance(p[4]);
                    if (len >= 6 && info.maxLuminance > 0.f)
                        info.minLuminance = info.maxLuminance * std::pow(p[5] / 255.f, 2.f) / 100.f;
                }
                else if (ext == 5 && len >= 2) // Colorimetry
                {
                    info.bt2020 = (p[1] & 0x80) != 0;
                }
            }
            i += 1 + len;
        }
    }

    // DisplayID 2.x can carry the luminance instead of (or as well as) CTA-861.
    void ParseDisplayId(const uint8_t* b, EdidInfo& info)
    {
        // Block: 0x70, then a DisplayID section starting at byte 1.
        const uint8_t* s = b + 1;
        uint8_t sectionLen = s[1];
        size_t end = std::min<size_t>(4 + sectionLen, 126);
        for (size_t i = 4; i + 3 <= end;)
        {
            uint8_t tag = s[i], len = s[i + 2];
            if (i + 3 + len > end)
                break;
            const uint8_t* p = s + i + 3;
            // Display Parameters (0x21): native max luminance (full and 10%), min, as half floats.
            if (tag == 0x21 && len >= 29 && info.maxLuminance <= 0.f)
            {
                auto half = [](uint16_t h) {
                    int e = (h >> 10) & 31, m = h & 1023;
                    if (e == 0)
                        return m / 1024.f * std::pow(2.f, -14.f);
                    return (1.f + m / 1024.f) * std::pow(2.f, float(e - 15));
                };
                float full = half(uint16_t(p[21] | (p[22] << 8)));
                float tenPct = half(uint16_t(p[23] | (p[24] << 8)));
                float minimum = half(uint16_t(p[25] | (p[26] << 8)));
                if (tenPct > 0.f && tenPct < 10000.f)
                {
                    info.maxLuminance = tenPct;
                    info.hdrMetadata = true;
                }
                if (full > 0.f && full < 10000.f)
                    info.maxFrameAverage = full;
                if (minimum > 0.f && minimum < 100.f)
                    info.minLuminance = minimum;
            }
            i += 3 + len;
        }
    }

    // "\\?\DISPLAY#MSI3CB0#5&2b1e4a3&0&UID4352#{e6f07b5f-...}" ->
    // HKLM\SYSTEM\CurrentControlSet\Enum\DISPLAY\MSI3CB0\5&2b1e4a3&0&UID4352\Device Parameters
    std::wstring RegistryKeyFor(std::wstring_view path)
    {
        if (path.starts_with(L"\\\\?\\"))
            path.remove_prefix(4);
        auto first = path.find(L'#');
        auto second = first == std::wstring_view::npos ? first : path.find(L'#', first + 1);
        auto third = second == std::wstring_view::npos ? second : path.find(L'#', second + 1);
        if (third == std::wstring_view::npos)
            return {};
        std::wstring key = L"SYSTEM\\CurrentControlSet\\Enum\\";
        key += path.substr(0, first);
        key += L'\\';
        key += path.substr(first + 1, second - first - 1);
        key += L'\\';
        key += path.substr(second + 1, third - second - 1);
        key += L"\\Device Parameters";
        return key;
    }
}

EdidInfo ParseEdid(const uint8_t* d, size_t size)
{
    EdidInfo info;
    static const uint8_t header[8] = { 0x00, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x00 };
    if (size < 128 || memcmp(d, header, 8) != 0)
        return info;
    info.valid = true;

    uint16_t id = uint16_t((d[8] << 8) | d[9]);
    info.manufacturer += wchar_t('A' - 1 + ((id >> 10) & 31));
    info.manufacturer += wchar_t('A' - 1 + ((id >> 5) & 31));
    info.manufacturer += wchar_t('A' - 1 + (id & 31));
    info.productCode = uint16_t(d[10] | (d[11] << 8));

    if (d[23] != 0xFF)
        info.gamma = (d[23] + 100) / 100.f;
    info.srgbDefault = (d[24] & 0x04) != 0;

    uint8_t lo1 = d[25], lo2 = d[26];
    info.primaries[0][0] = Chroma(d[27], (lo1 >> 6) & 3);
    info.primaries[0][1] = Chroma(d[28], (lo1 >> 4) & 3);
    info.primaries[1][0] = Chroma(d[29], (lo1 >> 2) & 3);
    info.primaries[1][1] = Chroma(d[30], lo1 & 3);
    info.primaries[2][0] = Chroma(d[31], (lo2 >> 6) & 3);
    info.primaries[2][1] = Chroma(d[32], (lo2 >> 4) & 3);
    info.white[0] = Chroma(d[33], (lo2 >> 2) & 3);
    info.white[1] = Chroma(d[34], lo2 & 3);

    for (int i = 0; i < 4; ++i)
    {
        const uint8_t* desc = d + 54 + i * 18;
        if (desc[0] == 0 && desc[1] == 0 && desc[3] == 0xFC)
            info.name = DescriptorText(desc);
    }

    size_t extensions = std::min<size_t>(d[126], size / 128 - 1);
    for (size_t e = 1; e <= extensions; ++e)
    {
        const uint8_t* b = d + e * 128;
        if (b[0] == 0x02)
            ParseCta(b, info);
        else if (b[0] == 0x70)
            ParseDisplayId(b, info);
    }
    return info;
}

EdidInfo ReadEdid(const wchar_t* monitorDevicePath)
{
    if (!monitorDevicePath || !*monitorDevicePath)
        return {};
    std::wstring key = RegistryKeyFor(monitorDevicePath);
    if (key.empty())
        return {};

    std::vector<uint8_t> data(32 * 128);
    DWORD size = DWORD(data.size());
    if (RegGetValueW(HKEY_LOCAL_MACHINE, key.c_str(), L"EDID", RRF_RT_REG_BINARY, nullptr, data.data(), &size) != ERROR_SUCCESS)
        return {};
    return ParseEdid(data.data(), size);
}

void XyToRec709(float x, float y, float rgb[3])
{
    float X = x / y, Y = 1.f, Z = (1.f - x - y) / y;
    rgb[0] = 3.2404542f * X - 1.5371385f * Y - 0.4985314f * Z;
    rgb[1] = -0.9692660f * X + 1.8760108f * Y + 0.0415560f * Z;
    rgb[2] = 0.0556434f * X - 0.2040259f * Y + 1.0572252f * Z;
}

void GamutLimits(const EdidInfo& edid, float limits[3])
{
    limits[0] = limits[1] = limits[2] = 1.f;
    if (!edid.valid)
        return;
    for (const auto& p : edid.primaries)
    {
        if (p[0] <= 0.f || p[1] <= 0.f)
            return;
        float rgb[3];
        XyToRec709(p[0], p[1], rgb);
        float ach = std::max({ rgb[0], rgb[1], rgb[2] });
        if (ach <= 0.f)
            return;
        for (int c = 0; c < 3; ++c)
            limits[c] = std::max(limits[c], (ach - rgb[c]) / ach);
    }
}

float GamutAreaVsSrgb(const EdidInfo& edid)
{
    auto area = [](const float p[3][2]) {
        return std::abs((p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1])) * 0.5f;
    };
    static const float srgb[3][2] = { { 0.64f, 0.33f }, { 0.30f, 0.60f }, { 0.15f, 0.06f } };
    float a = area(edid.primaries);
    return edid.valid && a > 0.f ? a / area(srgb) * 100.f : 0.f;
}
