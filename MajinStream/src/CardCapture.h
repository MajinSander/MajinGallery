#pragma once
#include "pch.h"
#include "AudioFeed.h"
#include "CardFrame.h"

#include <memory>

struct CardDevice
{
    std::wstring name;
    std::wstring path; // DirectShow's display name; identifies the device
};

struct CardRequest
{
    CardSignal signal = CardSignal::Auto;
    UINT width = 0, height = 0; // 0 = what the card is receiving
};

// Reads a capture card through DirectShow, which every card supports and the only
// way cards deliver 10-bit HDR. Frames arrive on the driver's thread; the UI
// thread takes the newest one.
class CardCapture
{
public:
    // Lists the cards and cameras without opening them.
    static std::vector<CardDevice> Enumerate();

    // Starts right away; throws winrt::hresult_error with a readable message.
    // onFrame is called from the driver's thread. window gets eventMessage when
    // the device goes away or fails; answer it with Lost(). report gets what was
    // found and chosen, also when it throws.
    CardCapture(const CardDevice& device, const CardRequest& request, std::function<void()> onFrame, HWND window, UINT eventMessage,
                std::string* report = nullptr);
    ~CardCapture();
    CardCapture(const CardCapture&) = delete;
    CardCapture& operator=(const CardCapture&) = delete;

    // The newest frame since the last call, or null.
    const CardFrame* TakeFrame();
    // True once the device was unplugged or its driver stopped.
    bool Lost();

    const CardMode& Mode() const;
    const std::vector<CardMode>& Modes() const;
    bool Hdr() const;
    // The card's own sound, or null if it only offers it as a Windows recording device.
    std::shared_ptr<AudioFeed> Audio() const;

private:
    struct Impl;
    std::unique_ptr<Impl> m;
};
