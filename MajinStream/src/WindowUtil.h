#pragma once
#include "pch.h"

// Small Win32 helpers shared by the app and the control panel.
namespace WindowUtil
{
    inline std::string Utf8(const std::wstring& w)
    {
        if (w.empty())
            return {};
        int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), int(w.size()), nullptr, 0, nullptr, nullptr);
        std::string s(n, '\0');
        WideCharToMultiByte(CP_UTF8, 0, w.data(), int(w.size()), s.data(), n, nullptr, nullptr);
        return s;
    }

    inline std::wstring Lower(std::wstring s)
    {
        if (!s.empty())
            CharLowerBuffW(s.data(), DWORD(s.size()));
        return s;
    }

    // File name of a process's executable, e.g. "eldenring.exe".
    inline std::wstring ProcessExe(DWORD pid)
    {
        std::wstring name;
        if (HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid))
        {
            wchar_t path[MAX_PATH] = {};
            DWORD size = MAX_PATH;
            if (QueryFullProcessImageNameW(process, 0, path, &size))
            {
                std::wstring p(path, size);
                name = p.substr(p.find_last_of(L'\\') + 1);
            }
            CloseHandle(process);
        }
        return name;
    }

    inline std::wstring ProcessExe(HWND hwnd)
    {
        DWORD pid = 0;
        GetWindowThreadProcessId(hwnd, &pid);
        return ProcessExe(pid);
    }

    inline std::wstring WindowTitle(HWND hwnd)
    {
        std::wstring title(size_t(GetWindowTextLengthW(hwnd)) + 1, L'\0');
        title.resize(size_t(GetWindowTextW(hwnd, title.data(), int(title.size()))));
        return title;
    }

    // A visible, top-level, titled window of another app that Windows can capture.
    inline bool IsCapturableWindow(HWND hwnd)
    {
        if (!IsWindowVisible(hwnd) || GetWindow(hwnd, GW_OWNER) || IsIconic(hwnd))
            return false;
        if (GetWindowLongW(hwnd, GWL_EXSTYLE) & WS_EX_TOOLWINDOW)
            return false;
        DWORD pid = 0;
        GetWindowThreadProcessId(hwnd, &pid);
        if (pid == GetCurrentProcessId())
            return false;
        BOOL cloaked = FALSE;
        DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &cloaked, sizeof(cloaked));
        if (cloaked)
            return false;
        return GetWindowTextLengthW(hwnd) > 0;
    }

    // The largest capturable window of the given executable (case-insensitive), or null.
    inline HWND FindGameWindow(const std::wstring& exe)
    {
        struct Search
        {
            std::wstring exe;
            HWND best = nullptr;
            LONGLONG bestArea = 0;
        } search{ Lower(exe) };
        if (search.exe.empty())
            return nullptr;
        EnumWindows([](HWND hwnd, LPARAM lp) -> BOOL {
            auto* s = reinterpret_cast<Search*>(lp);
            if (!IsCapturableWindow(hwnd) || Lower(ProcessExe(hwnd)) != s->exe)
                return TRUE;
            RECT rc{};
            GetWindowRect(hwnd, &rc);
            LONGLONG area = LONGLONG(rc.right - rc.left) * (rc.bottom - rc.top);
            if (area > s->bestArea)
            {
                s->best = hwnd;
                s->bestArea = area;
            }
            return TRUE;
        }, reinterpret_cast<LPARAM>(&search));
        return search.best;
    }
}
