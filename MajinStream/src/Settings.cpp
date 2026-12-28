#include "Settings.h"

namespace
{
    constexpr wchar_t kSection[] = L"Picture";
    constexpr int kVersion = 2; // 2: MajinStream 1.2, highlights start to compress at 70% instead of 50%
    constexpr wchar_t kStreamSection[] = L"Stream";
    constexpr wchar_t kCardSection[] = L"Card";
    constexpr wchar_t kAudioSection[] = L"Audio";
    constexpr wchar_t kRunKey[] = L"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
    constexpr wchar_t kRunValue[] = L"MajinStream";

    std::wstring DefaultPath()
    {
        PWSTR appData = nullptr;
        std::wstring path;
        if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_RoamingAppData, 0, nullptr, &appData)))
        {
            path = appData;
            path += L"\\MajinStream";
            CreateDirectoryW(path.c_str(), nullptr);
            path += L"\\settings.ini";
        }
        CoTaskMemFree(appData);
        return path;
    }

    int ReadInt(const std::wstring& path, const wchar_t* section, const wchar_t* key, int fallback, int lo, int hi)
    {
        return std::clamp<int>(int(GetPrivateProfileIntW(section, key, fallback, path.c_str())), lo, hi);
    }

    bool ReadBool(const std::wstring& path, const wchar_t* section, const wchar_t* key, bool fallback)
    {
        return GetPrivateProfileIntW(section, key, fallback ? 1 : 0, path.c_str()) != 0;
    }

    std::wstring ReadString(const std::wstring& path, const wchar_t* section, const wchar_t* key)
    {
        wchar_t buffer[1024] = {};
        GetPrivateProfileStringW(section, key, L"", buffer, ARRAYSIZE(buffer), path.c_str());
        return buffer;
    }

    void Write(const std::wstring& path, const wchar_t* section, const wchar_t* key, int value)
    {
        WritePrivateProfileStringW(section, key, std::to_wstring(value).c_str(), path.c_str());
    }
}

void Settings::Load(std::wstring path)
{
    if (path.empty())
        path = DefaultPath();
    if (path.empty())
        return;
    mode = static_cast<TonemapMode>(ReadInt(path, kSection, L"Mode", 0, 0, 3));
    sdrWhiteNits = ReadInt(path, kSection, L"SdrWhiteNits", 0, 0, 1000);
    peakNits = ReadInt(path, kSection, L"PeakNits", 0, 0, 10000);
    rolloffStart = ReadInt(path, kSection, L"RolloffStart", Settings{}.rolloffStart, 10, 95);
    if (rolloffStart == 50 && ReadInt(path, kSection, L"Version", 1, 1, kVersion) < 2)
        rolloffStart = Settings{}.rolloffStart; // The old default, not a choice
    vividness = ReadInt(path, kSection, L"Vividness", 100, 50, 150);
    gamutCompression = ReadBool(path, kSection, L"GamutCompression", true);
    streamLevel = ReadInt(path, kSection, L"StreamBrightness", 100, 10, 100);
    captureCursor = ReadBool(path, kStreamSection, L"CaptureCursor", true);
    outputInBackground = ReadBool(path, kStreamSection, L"OutputInBackground", true);
    outputOnHdrDisplay = ReadBool(path, kStreamSection, L"OutputOnHdrDisplay", true);
    hidePanelFromCapture = ReadBool(path, kStreamSection, L"HidePanelFromCapture", true);
    useGameName = ReadBool(path, kStreamSection, L"UseGameName", true);
    cardSignal = ReadInt(path, kCardSection, L"Signal", 0, 0, 2);
    cardWidth = ReadInt(path, kCardSection, L"Width", 0, 0, 16384);
    cardHeight = ReadInt(path, kCardSection, L"Height", 0, 0, 16384);
    if (auto title = ReadString(path, kCardSection, L"Title"); !title.empty())
        cardTitle = title;
    cardAudio = ReadString(path, kCardSection, L"Audio");
    audioEnabled = ReadBool(path, kAudioSection, L"Enabled", true);
    audioMode = ReadInt(path, kAudioSection, L"Mode", 0, 0, 1);
    audioDevice = ReadString(path, kAudioSection, L"Device");
}

void Settings::Save(std::wstring path) const
{
    if (path.empty())
        path = DefaultPath();
    if (path.empty())
        return;
    Write(path, kSection, L"Version", kVersion);
    Write(path, kSection, L"Mode", static_cast<int>(mode));
    Write(path, kSection, L"SdrWhiteNits", sdrWhiteNits);
    Write(path, kSection, L"PeakNits", peakNits);
    Write(path, kSection, L"RolloffStart", rolloffStart);
    Write(path, kSection, L"Vividness", vividness);
    Write(path, kSection, L"GamutCompression", gamutCompression);
    Write(path, kSection, L"StreamBrightness", streamLevel);
    Write(path, kStreamSection, L"CaptureCursor", captureCursor);
    Write(path, kStreamSection, L"OutputInBackground", outputInBackground);
    Write(path, kStreamSection, L"OutputOnHdrDisplay", outputOnHdrDisplay);
    Write(path, kStreamSection, L"HidePanelFromCapture", hidePanelFromCapture);
    Write(path, kStreamSection, L"UseGameName", useGameName);
    Write(path, kCardSection, L"Signal", cardSignal);
    Write(path, kCardSection, L"Width", cardWidth);
    Write(path, kCardSection, L"Height", cardHeight);
    WritePrivateProfileStringW(kCardSection, L"Title", cardTitle.c_str(), path.c_str());
    WritePrivateProfileStringW(kCardSection, L"Audio", cardAudio.c_str(), path.c_str());
    Write(path, kAudioSection, L"Enabled", audioEnabled);
    Write(path, kAudioSection, L"Mode", audioMode);
    WritePrivateProfileStringW(kAudioSection, L"Device", audioDevice.c_str(), path.c_str());
}

bool Settings::StartsWithWindows()
{
    return RegGetValueW(HKEY_CURRENT_USER, kRunKey, kRunValue, RRF_RT_REG_SZ, nullptr, nullptr, nullptr) == ERROR_SUCCESS;
}

void Settings::SetStartWithWindows(bool enabled)
{
    HKEY key = nullptr;
    if (RegOpenKeyExW(HKEY_CURRENT_USER, kRunKey, 0, KEY_SET_VALUE, &key) != ERROR_SUCCESS)
        return;
    if (enabled)
    {
        wchar_t exe[MAX_PATH] = {};
        GetModuleFileNameW(nullptr, exe, MAX_PATH);
        std::wstring command = L"\"" + std::wstring(exe) + L"\" --minimized";
        RegSetValueExW(key, kRunValue, 0, REG_SZ, reinterpret_cast<const BYTE*>(command.c_str()),
                       DWORD((command.size() + 1) * sizeof(wchar_t)));
    }
    else
    {
        RegDeleteValueW(key, kRunValue);
    }
    RegCloseKey(key);
}
