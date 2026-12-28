#pragma once
#include "pch.h"

#include <memory>
#include <set>

struct IMMDevice;
struct IMMDeviceEnumerator;
struct IAudioEndpointVolume;

// Finds an output device nobody is listening to and keeps it muted while the
// game audio is replayed into it. Windows' per-app capture, which Discord uses,
// takes the sound before the device's mute, so viewers hear it and nobody here does.
namespace SilentOutput
{
    // What the automatic choice looks at. Kept apart from COM so it can be tested.
    struct Candidate
    {
        std::wstring adapterName; // e.g. "NVIDIA High Definition Audio"
        std::wstring enumerator;  // Bus the device hangs from, e.g. "HDAUDIO", "USB", "ROOT"
        UINT formFactor = 0;      // EndpointFormFactor
    };

    // Lower is better; negative means never pick it automatically. Virtual devices
    // are skipped because many forward their sound to the real headphones or to a
    // microphone. Steam's streaming speakers are the exception: they lead nowhere.
    int Rank(const Candidate& candidate);

    // A device picked for the replay. Muted from construction until destruction,
    // when it goes back to how it was.
    class Lease
    {
    public:
        Lease(winrt::com_ptr<IMMDevice> device, std::wstring id, std::wstring name);
        ~Lease();
        Lease(const Lease&) = delete;
        Lease& operator=(const Lease&) = delete;

        IMMDevice* Device() const { return m_device.get(); }
        const std::wstring& Id() const { return m_id; }
        const std::wstring& Name() const { return m_name; }
        // False if someone unmuted it by hand.
        bool Muted() const;
        // False once it became someone's output: made default or used by another app.
        bool Free(IMMDeviceEnumerator* enumerator) const;

    private:
        winrt::com_ptr<IMMDevice> m_device;
        winrt::com_ptr<IAudioEndpointVolume> m_volume;
        std::wstring m_id;
        std::wstring m_name;
        bool m_restore = false; // We muted it, so we unmute it
    };

    // The preferred device if it can be used silently, otherwise the best free one.
    // Null when there is none; the replay must then not play at all. why gets a line
    // per output that was passed over.
    std::unique_ptr<Lease> Acquire(IMMDeviceEnumerator* enumerator, const std::wstring& preferredId,
                                   const std::set<std::wstring>& excluded, std::wstring* why = nullptr);

    // Unmutes devices we left muted because the app was killed or the monitor was
    // off at the time. Skips the one in use now, if any.
    void UnmuteLeftovers(IMMDeviceEnumerator* enumerator, const std::wstring& inUse = {});
}
