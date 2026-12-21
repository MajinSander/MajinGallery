#include "pch.h"
#include "App.h"

namespace
{
    // Everything after the executable path, as separate arguments.
    std::vector<std::wstring> CommandLineArgs()
    {
        std::vector<std::wstring> args;
        int argc = 0;
        if (LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc))
        {
            for (int i = 1; i < argc; ++i)
                args.emplace_back(argv[i]);
            LocalFree(argv);
        }
        return args;
    }
}

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int showCmd)
{
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    winrt::init_apartment(winrt::apartment_type::single_threaded);

    auto args = CommandLineArgs();

    // Only one copy at a time. A second launch hands its options to the first
    // (with none, it just brings the first one forward), which is also how
    // MajinGallery can send commands to a running MajinStream.
    HANDLE mutex = CreateMutexW(nullptr, TRUE, L"MajinStream.SingleInstance");
    if (GetLastError() == ERROR_ALREADY_EXISTS)
    {
        if (HWND existing = FindWindowW(L"MajinStreamPanel", nullptr))
        {
            std::wstring line;
            for (const auto& a : args)
                line += L"\"" + a + L"\" ";
            COPYDATASTRUCT data{ 0x4D53 /* 'MS' */, DWORD((line.size() + 1) * sizeof(wchar_t)), line.data() };
            AllowSetForegroundWindow(ASFW_ANY);
            SendMessageTimeoutW(existing, WM_COPYDATA, 0, reinterpret_cast<LPARAM>(&data), SMTO_ABORTIFHUNG, 3000, nullptr);
        }
        return 0;
    }

    // Hidden option used by CI to produce a screenshot of the UI.
    std::wstring screenshotPath;
    constexpr std::wstring_view flag = L"--screenshot=";
    for (const auto& a : args)
    {
        if (std::wstring_view(a).starts_with(flag))
            screenshotPath = a.substr(flag.size());
        else if (a == L"--minimized")
            showCmd = SW_SHOWMINNOACTIVE;
    }

    if (screenshotPath.empty() && !winrt::Windows::Graphics::Capture::GraphicsCaptureSession::IsSupported())
    {
        MessageBoxW(nullptr, L"Esta versión de Windows no permite capturar la pantalla.\n"
                             L"MajinStream necesita Windows 10 versión 2004 o posterior.",
                    L"MajinStream", MB_ICONERROR);
        return 1;
    }

    int result = 1;
    try
    {
        App app;
        result = app.Run(instance, showCmd, screenshotPath, args);
    }
    catch (winrt::hresult_error const& e)
    {
        std::wstring message = L"MajinStream ha tenido un error y tiene que cerrarse:\n\n" + std::wstring(e.message());
        MessageBoxW(nullptr, message.c_str(), L"MajinStream", MB_ICONERROR);
    }

    if (mutex)
        CloseHandle(mutex);
    return result;
}
