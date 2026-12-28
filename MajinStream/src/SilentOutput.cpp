#include "SilentOutput.h"
#include "WindowUtil.h"

#include <audiopolicy.h>
#include <endpointvolume.h>
#include <functiondiscoverykeys_devpkey.h>
#include <mmdeviceapi.h>

namespace
{
    // PKEY_AudioEndpoint_FormFactor, spelled out because the SDK only declares it.
    constexpr PROPERTYKEY kFormFactor{ { 0x1da5d803, 0xd492, 0x4edd, { 0x8c, 0x23, 0xe0, 0xc0, 0xff, 0xee, 0x7f, 0x0e } }, 0 };

    // One value per device we muted, named after its id, until it's unmuted.
    constexpr wchar_t kMutedKey[] = L"Software\\MajinStream\\MutedDevices";

    std::wstring StringProperty(IPropertyStore* props, const PROPERTYKEY& key)
    {
        std::wstring text;
        PROPVARIANT value;
        PropVariantInit(&value);
        if (SUCCEEDED(props->GetValue(key, &value)) && value.vt == VT_LPWSTR && value.pwszVal)
            text = value.pwszVal;
        PropVariantClear(&value);
        return text;
    }

    std::wstring DeviceId(IMMDevice* device)
    {
        std::wstring id;
        LPWSTR raw = nullptr;
        if (SUCCEEDED(device->GetId(&raw)))
            id = raw;
        CoTaskMemFree(raw);
        return id;
    }

    bool IsDefault(IMMDeviceEnumerator* enumerator, const std::wstring& id)
    {
        for (ERole role : { eConsole, eMultimedia, eCommunications })
        {
            winrt::com_ptr<IMMDevice> device;
            if (SUCCEEDED(enumerator->GetDefaultAudioEndpoint(eRender, role, device.put())) && DeviceId(device.get()) == id)
                return true;
        }
        return false;
    }

    struct Usage
    {
        std::wstring playing;     // An app that is playing on the device, or empty
        bool discordOpen = false; // Discord has it open, playing or not
    };

    // Discord and some games open every output without playing on it, so only an
    // active session counts as use. During a call Discord's is always active.
    Usage GetUsage(IMMDevice* device)
    {
        Usage usage;
        winrt::com_ptr<IAudioSessionManager2> manager;
        winrt::com_ptr<IAudioSessionEnumerator> sessions;
        if (FAILED(device->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr, manager.put_void())) ||
            FAILED(manager->GetSessionEnumerator(sessions.put())))
        {
            usage.playing = L"otra app"; // Can't tell, so don't risk muting it.
            return usage;
        }
        int count = 0;
        sessions->GetCount(&count);
        for (int i = 0; i < count; ++i)
        {
            winrt::com_ptr<IAudioSessionControl> control;
            if (FAILED(sessions->GetSession(i, control.put())))
                continue;
            auto control2 = control.try_as<IAudioSessionControl2>();
            AudioSessionState state = AudioSessionStateExpired;
            DWORD pid = 0;
            if (!control2 || control2->IsSystemSoundsSession() == S_OK || FAILED(control2->GetState(&state)) ||
                state == AudioSessionStateExpired || FAILED(control2->GetProcessId(&pid)) || pid == 0 ||
                pid == GetCurrentProcessId())
                continue;
            const std::wstring exe = WindowUtil::ProcessExe(pid);
            usage.discordOpen |= _wcsnicmp(exe.c_str(), L"Discord", 7) == 0;
            if (state == AudioSessionStateActive)
                usage.playing = exe.empty() ? L"otra app" : exe;
        }
        return usage;
    }

    void RememberMuted(const std::wstring& id)
    {
        DWORD one = 1;
        RegSetKeyValueW(HKEY_CURRENT_USER, kMutedKey, id.c_str(), REG_DWORD, &one, sizeof(one));
    }

    void ForgetMuted(const std::wstring& id)
    {
        RegDeleteKeyValueW(HKEY_CURRENT_USER, kMutedKey, id.c_str());
    }
}

int SilentOutput::Rank(const Candidate& c)
{
    if (c.adapterName.find(L"Steam Streaming Speakers") != std::wstring::npos)
        return 0;
    const bool hardware = c.enumerator == L"HDAUDIO" || c.enumerator == L"INTELAUDIO" || c.enumerator == L"USB" ||
                          c.enumerator == L"PCI";
    if (!hardware)
        return -1;
    switch (c.formFactor)
    {
    case DigitalAudioDisplayDevice: return 1; // A monitor over HDMI or DisplayPort
    case SPDIF: return 2;
    case Speakers:
    case LineLevel: return 3;
    case Headphones:
    case Headset: return 4;
    default: return 5;
    }
}

SilentOutput::Lease::Lease(winrt::com_ptr<IMMDevice> device, std::wstring id, std::wstring name)
    : m_device(std::move(device)), m_id(std::move(id)), m_name(std::move(name))
{
    winrt::check_hresult(m_device->Activate(__uuidof(IAudioEndpointVolume), CLSCTX_ALL, nullptr, m_volume.put_void()));
    BOOL muted = FALSE;
    winrt::check_hresult(m_volume->GetMute(&muted));
    if (muted)
        return;
    RememberMuted(m_id); // First, so a crash in between still gets undone.
    HRESULT hr = m_volume->SetMute(TRUE, nullptr);
    if (SUCCEEDED(hr))
        hr = m_volume->GetMute(&muted);
    if (FAILED(hr) || !muted)
    {
        m_volume->SetMute(FALSE, nullptr);
        ForgetMuted(m_id);
        throw winrt::hresult_error(FAILED(hr) ? hr : E_FAIL, L"No se ha podido silenciar la salida.");
    }
    m_restore = true;
}

SilentOutput::Lease::~Lease()
{
    if (!m_restore)
        return;
    // An unplugged monitor can't be unmuted now; keep the note for when it's back.
    if (SUCCEEDED(m_volume->SetMute(FALSE, nullptr)))
        ForgetMuted(m_id);
}

bool SilentOutput::Lease::Muted() const
{
    BOOL muted = FALSE;
    return SUCCEEDED(m_volume->GetMute(&muted)) && muted;
}

bool SilentOutput::Lease::Free(IMMDeviceEnumerator* enumerator) const
{
    return !IsDefault(enumerator, m_id) && GetUsage(m_device.get()).playing.empty();
}

std::unique_ptr<SilentOutput::Lease> SilentOutput::Acquire(IMMDeviceEnumerator* enumerator, const std::wstring& preferredId,
                                                           const std::set<std::wstring>& excluded, std::wstring* why)
{
    struct Entry
    {
        bool discordOpen;
        int rank;
        std::wstring id, name;
        winrt::com_ptr<IMMDevice> device;
    };
    std::vector<Entry> entries;
    winrt::com_ptr<IMMDeviceCollection> devices;
    winrt::check_hresult(enumerator->EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, devices.put()));
    UINT count = 0;
    devices->GetCount(&count);
    for (UINT i = 0; i < count; ++i)
    {
        Entry e;
        winrt::com_ptr<IPropertyStore> props;
        if (FAILED(devices->Item(i, e.device.put())) || FAILED(e.device->OpenPropertyStore(STGM_READ, props.put())))
            continue;
        e.id = DeviceId(e.device.get());
        e.name = StringProperty(props.get(), PKEY_Device_FriendlyName);
        Candidate c;
        c.adapterName = StringProperty(props.get(), PKEY_DeviceInterface_FriendlyName);
        c.enumerator = StringProperty(props.get(), PKEY_Device_EnumeratorName);
        PROPVARIANT form;
        PropVariantInit(&form);
        if (SUCCEEDED(props->GetValue(kFormFactor, &form)) && form.vt == VT_UI4)
            c.formFactor = form.uintVal;
        PropVariantClear(&form);
        e.rank = !preferredId.empty() && e.id == preferredId ? -1000 : Rank(c);
        const Usage usage = GetUsage(e.device.get());
        const std::wstring reason = IsDefault(enumerator, e.id) ? L"es la que escuchas"
                                    : e.rank == -1             ? L"es virtual y puede llevar a otra parte"
                                    : excluded.count(e.id)     ? L"no ha funcionado"
                                    : !usage.playing.empty()   ? L"la usa " + usage.playing
                                                               : L"";
        if (!reason.empty())
        {
            if (why)
                *why += L"\n- " + e.name + L": " + reason;
            continue;
        }
        // The one Discord has open could be the one chosen for calls: leave it for last.
        e.discordOpen = usage.discordOpen && e.rank != -1000;
        entries.push_back(std::move(e));
    }
    std::stable_sort(entries.begin(), entries.end(), [](const Entry& a, const Entry& b) {
        return a.discordOpen != b.discordOpen ? b.discordOpen : a.rank < b.rank;
    });

    for (auto& e : entries)
    {
        try
        {
            return std::make_unique<Lease>(e.device, e.id, e.name);
        }
        catch (winrt::hresult_error const&)
        {
            // Can't be muted; try the next one.
            if (why)
                *why += L"\n- " + e.name + L": no se deja silenciar";
        }
    }
    return nullptr;
}

void SilentOutput::UnmuteLeftovers(IMMDeviceEnumerator* enumerator, const std::wstring& inUse)
{
    HKEY key = nullptr;
    if (RegOpenKeyExW(HKEY_CURRENT_USER, kMutedKey, 0, KEY_QUERY_VALUE, &key) != ERROR_SUCCESS)
        return;
    std::vector<std::wstring> ids;
    wchar_t name[512];
    DWORD length = ARRAYSIZE(name);
    for (DWORD i = 0; RegEnumValueW(key, i, name, &length, nullptr, nullptr, nullptr, nullptr) == ERROR_SUCCESS; ++i)
    {
        ids.emplace_back(name, length);
        length = ARRAYSIZE(name);
    }
    RegCloseKey(key);

    for (const auto& id : ids)
    {
        if (id == inUse)
            continue;
        winrt::com_ptr<IMMDevice> device;
        winrt::com_ptr<IAudioEndpointVolume> volume;
        if (SUCCEEDED(enumerator->GetDevice(id.c_str(), device.put())) &&
            SUCCEEDED(device->Activate(__uuidof(IAudioEndpointVolume), CLSCTX_ALL, nullptr, volume.put_void())) &&
            SUCCEEDED(volume->SetMute(FALSE, nullptr)))
            ForgetMuted(id);
    }
}
