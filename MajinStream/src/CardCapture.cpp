#include "CardCapture.h"
#include "WindowUtil.h"

#define NO_DSHOW_STRSAFE
#include <dshow.h>
#include <dvdmedia.h>

// winrt::implements only answers for the interfaces it's given; these add the
// ones they derive from.
namespace winrt
{
    template <> inline bool is_guid_of<IBaseFilter>(guid const& id) noexcept
    {
        return is_guid_of<IBaseFilter, IMediaFilter, IPersist>(id);
    }
}

namespace
{
    // MEDIASUBTYPE_P010, which older SDK headers lack.
    constexpr GUID kP010{ 0x30313050, 0x0000, 0x0010, { 0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71 } };
    // Transfer functions in DXVA_ExtendedFormat, the top 5 bits of the color flags.
    constexpr UINT kTransferPq = 15;

    void FreeType(AM_MEDIA_TYPE& mt)
    {
        CoTaskMemFree(mt.pbFormat);
        if (mt.pUnk)
            mt.pUnk->Release();
        mt = {};
    }

    void DeleteType(AM_MEDIA_TYPE* mt)
    {
        if (mt)
        {
            FreeType(*mt);
            CoTaskMemFree(mt);
        }
    }

    HRESULT CopyType(AM_MEDIA_TYPE& to, const AM_MEDIA_TYPE& from)
    {
        to = from;
        to.pbFormat = nullptr;
        if (from.cbFormat)
        {
            to.pbFormat = static_cast<BYTE*>(CoTaskMemAlloc(from.cbFormat));
            if (!to.pbFormat)
            {
                to = {};
                return E_OUTOFMEMORY;
            }
            memcpy(to.pbFormat, from.pbFormat, from.cbFormat);
        }
        if (to.pUnk)
            to.pUnk->AddRef();
        return S_OK;
    }

    CardFormat FormatOf(const GUID& subtype)
    {
        if (subtype == kP010)
            return CardFormat::P010;
        if (subtype == MEDIASUBTYPE_NV12)
            return CardFormat::NV12;
        if (subtype == MEDIASUBTYPE_YUY2)
            return CardFormat::YUY2;
        return CardFormat::None;
    }

    const char* FormatName(CardFormat format)
    {
        return format == CardFormat::P010 ? "P010" : format == CardFormat::NV12 ? "NV12" : format == CardFormat::YUY2 ? "YUY2" : "?";
    }

    std::string GuidText(const GUID& id)
    {
        OLECHAR text[40] = {};
        StringFromGUID2(id, text, 40);
        return WindowUtil::Utf8(text);
    }

    struct VideoType
    {
        CardMode mode;
        UINT stride = 0;
        UINT colorFlags = 0; // DXVA_ExtendedFormat, 0 if the driver doesn't say
    };

    bool ReadVideoType(const AM_MEDIA_TYPE& mt, VideoType& out)
    {
        if (mt.majortype != MEDIATYPE_Video || !mt.pbFormat)
            return false;
        const BITMAPINFOHEADER* bmi = nullptr;
        REFERENCE_TIME interval = 0;
        out = {};
        if (mt.formattype == FORMAT_VideoInfo && mt.cbFormat >= sizeof(VIDEOINFOHEADER))
        {
            auto* v = reinterpret_cast<const VIDEOINFOHEADER*>(mt.pbFormat);
            bmi = &v->bmiHeader;
            interval = v->AvgTimePerFrame;
        }
        else if (mt.formattype == FORMAT_VideoInfo2 && mt.cbFormat >= sizeof(VIDEOINFOHEADER2))
        {
            auto* v = reinterpret_cast<const VIDEOINFOHEADER2*>(mt.pbFormat);
            bmi = &v->bmiHeader;
            interval = v->AvgTimePerFrame;
            if (v->dwControlFlags & AMCONTROL_COLORINFO_PRESENT)
                out.colorFlags = v->dwControlFlags;
        }
        else
            return false;
        out.mode.format = FormatOf(mt.subtype);
        out.mode.width = UINT(std::max<LONG>(bmi->biWidth, 0));
        out.mode.height = UINT(std::abs(bmi->biHeight));
        out.mode.fps = interval > 0 ? 1e7f / float(interval) : 0.f;
        out.stride = out.mode.width * (out.mode.format == CardFormat::NV12 ? 1 : 2);
        return out.mode.width > 0 && out.mode.height > 0;
    }

    void SetInterval(AM_MEDIA_TYPE& mt, REFERENCE_TIME interval)
    {
        if (mt.formattype == FORMAT_VideoInfo)
            reinterpret_cast<VIDEOINFOHEADER*>(mt.pbFormat)->AvgTimePerFrame = interval;
        else if (mt.formattype == FORMAT_VideoInfo2)
            reinterpret_cast<VIDEOINFOHEADER2*>(mt.pbFormat)->AvgTimePerFrame = interval;
    }

    // An enumerator over a fixed list of pins.
    struct PinList : winrt::implements<PinList, IEnumPins>
    {
        std::vector<winrt::com_ptr<IPin>> pins;
        size_t next = 0;

        HRESULT STDMETHODCALLTYPE Next(ULONG count, IPin** out, ULONG* fetched) noexcept override
        {
            ULONG n = 0;
            for (; n < count && next < pins.size(); ++n)
                pins[next++].copy_to(&out[n]);
            if (fetched)
                *fetched = n;
            return n == count ? S_OK : S_FALSE;
        }
        HRESULT STDMETHODCALLTYPE Skip(ULONG count) noexcept override
        {
            next += count;
            return next <= pins.size() ? S_OK : S_FALSE;
        }
        HRESULT STDMETHODCALLTYPE Reset() noexcept override
        {
            next = 0;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE Clone(IEnumPins** out) noexcept override
        {
            auto copy = winrt::make_self<PinList>();
            copy->pins = pins;
            copy->next = next;
            copy.as<IEnumPins>().copy_to(out);
            return S_OK;
        }
    };

    // The sink accepts what the source proposes, so it has no types of its own.
    struct NoTypes : winrt::implements<NoTypes, IEnumMediaTypes>
    {
        HRESULT STDMETHODCALLTYPE Next(ULONG, AM_MEDIA_TYPE**, ULONG* fetched) noexcept override
        {
            if (fetched)
                *fetched = 0;
            return S_FALSE;
        }
        HRESULT STDMETHODCALLTYPE Skip(ULONG) noexcept override { return S_FALSE; }
        HRESULT STDMETHODCALLTYPE Reset() noexcept override { return S_OK; }
        HRESULT STDMETHODCALLTYPE Clone(IEnumMediaTypes** out) noexcept override
        {
            winrt::make<NoTypes>().copy_to(out);
            return S_OK;
        }
    };

    // The end of the DirectShow graph: a filter with one input that hands every
    // sample to a callback. It never waits for a clock, so it adds no delay.
    struct Sink
    {
        std::function<bool(const AM_MEDIA_TYPE&)> accept;
        std::function<void(const AM_MEDIA_TYPE&)> connected;
        std::function<void(const BYTE*, size_t)> sample;
    };

    struct SinkFilter;

    struct SinkPin : winrt::implements<SinkPin, IPin, IMemInputPin>
    {
        SinkFilter* filter; // Owns this pin
        Sink sink;
        winrt::com_ptr<IPin> peer;
        AM_MEDIA_TYPE type{};
        std::atomic<bool> flushing = false;

        SinkPin(SinkFilter* owner, Sink callbacks) : filter(owner), sink(std::move(callbacks)) {}
        ~SinkPin() { FreeType(type); }

        HRESULT STDMETHODCALLTYPE Connect(IPin*, const AM_MEDIA_TYPE*) noexcept override { return E_UNEXPECTED; }
        HRESULT STDMETHODCALLTYPE ReceiveConnection(IPin* from, const AM_MEDIA_TYPE* mt) noexcept override
        {
            if (!from || !mt)
                return E_POINTER;
            if (peer)
                return VFW_E_ALREADY_CONNECTED;
            if (!sink.accept(*mt))
                return VFW_E_TYPE_NOT_ACCEPTED;
            FreeType(type);
            HRESULT hr = CopyType(type, *mt);
            if (FAILED(hr))
                return hr;
            peer.copy_from(from);
            sink.connected(type);
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE Disconnect() noexcept override
        {
            if (!peer)
                return S_FALSE;
            peer = nullptr;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE ConnectedTo(IPin** out) noexcept override
        {
            if (!out)
                return E_POINTER;
            peer.copy_to(out);
            return peer ? S_OK : VFW_E_NOT_CONNECTED;
        }
        HRESULT STDMETHODCALLTYPE ConnectionMediaType(AM_MEDIA_TYPE* out) noexcept override
        {
            if (!out)
                return E_POINTER;
            *out = {};
            return peer ? CopyType(*out, type) : VFW_E_NOT_CONNECTED;
        }
        HRESULT STDMETHODCALLTYPE QueryPinInfo(PIN_INFO* info) noexcept override;
        HRESULT STDMETHODCALLTYPE QueryDirection(PIN_DIRECTION* direction) noexcept override
        {
            *direction = PINDIR_INPUT;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE QueryId(LPWSTR* id) noexcept override
        {
            constexpr wchar_t name[] = L"In";
            *id = static_cast<LPWSTR>(CoTaskMemAlloc(sizeof(name)));
            if (!*id)
                return E_OUTOFMEMORY;
            memcpy(*id, name, sizeof(name));
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE QueryAccept(const AM_MEDIA_TYPE* mt) noexcept override { return mt && sink.accept(*mt) ? S_OK : S_FALSE; }
        HRESULT STDMETHODCALLTYPE EnumMediaTypes(IEnumMediaTypes** out) noexcept override
        {
            winrt::make<NoTypes>().copy_to(out);
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE QueryInternalConnections(IPin**, ULONG*) noexcept override { return E_NOTIMPL; }
        HRESULT STDMETHODCALLTYPE EndOfStream() noexcept override { return S_OK; }
        HRESULT STDMETHODCALLTYPE BeginFlush() noexcept override
        {
            flushing = true;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE EndFlush() noexcept override
        {
            flushing = false;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE NewSegment(REFERENCE_TIME, REFERENCE_TIME, double) noexcept override { return S_OK; }

        HRESULT STDMETHODCALLTYPE GetAllocator(IMemAllocator** out) noexcept override
        {
            *out = nullptr;
            return VFW_E_NO_ALLOCATOR; // The source brings its own
        }
        HRESULT STDMETHODCALLTYPE NotifyAllocator(IMemAllocator*, BOOL) noexcept override { return S_OK; }
        HRESULT STDMETHODCALLTYPE GetAllocatorRequirements(ALLOCATOR_PROPERTIES*) noexcept override { return E_NOTIMPL; }
        HRESULT STDMETHODCALLTYPE Receive(IMediaSample* media) noexcept override;
        HRESULT STDMETHODCALLTYPE ReceiveMultiple(IMediaSample** samples, long count, long* processed) noexcept override
        {
            *processed = 0;
            HRESULT hr = S_OK;
            for (; *processed < count && hr == S_OK; ++*processed)
                hr = Receive(samples[*processed]);
            return hr;
        }
        HRESULT STDMETHODCALLTYPE ReceiveCanBlock() noexcept override { return S_FALSE; }
    };

    struct SinkFilter : winrt::implements<SinkFilter, IBaseFilter>
    {
        winrt::com_ptr<SinkPin> pin;
        std::atomic<FILTER_STATE> state = State_Stopped;
        IFilterGraph* graph = nullptr; // Not owned, by contract
        winrt::com_ptr<IReferenceClock> clock;
        std::wstring name;

        explicit SinkFilter(Sink sink) { pin = winrt::make_self<SinkPin>(this, std::move(sink)); }

        HRESULT STDMETHODCALLTYPE GetClassID(CLSID* id) noexcept override
        {
            *id = {};
            return E_NOTIMPL;
        }
        HRESULT STDMETHODCALLTYPE Stop() noexcept override
        {
            state = State_Stopped;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE Pause() noexcept override
        {
            state = State_Paused;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE Run(REFERENCE_TIME) noexcept override
        {
            state = State_Running;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE GetState(DWORD, FILTER_STATE* out) noexcept override
        {
            *out = state;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE SetSyncSource(IReferenceClock* c) noexcept override
        {
            clock.copy_from(c);
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE GetSyncSource(IReferenceClock** out) noexcept override
        {
            clock.copy_to(out);
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE EnumPins(IEnumPins** out) noexcept override
        {
            auto list = winrt::make_self<PinList>();
            list->pins.push_back(pin.as<IPin>());
            list.as<IEnumPins>().copy_to(out);
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE FindPin(LPCWSTR id, IPin** out) noexcept override
        {
            *out = nullptr;
            if (wcscmp(id, L"In") != 0)
                return VFW_E_NOT_FOUND;
            pin.as<IPin>().copy_to(out);
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE QueryFilterInfo(FILTER_INFO* info) noexcept override
        {
            wcsncpy_s(info->achName, name.c_str(), _TRUNCATE);
            info->pGraph = graph;
            if (graph)
                graph->AddRef();
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE JoinFilterGraph(IFilterGraph* g, LPCWSTR n) noexcept override
        {
            graph = g;
            name = n ? n : L"";
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE QueryVendorInfo(LPWSTR*) noexcept override { return E_NOTIMPL; }
    };

    HRESULT SinkPin::QueryPinInfo(PIN_INFO* info) noexcept
    {
        *info = {};
        info->dir = PINDIR_INPUT;
        wcsncpy_s(info->achName, L"In", _TRUNCATE);
        info->pFilter = filter;
        filter->AddRef();
        return S_OK;
    }

    HRESULT SinkPin::Receive(IMediaSample* media) noexcept
    {
        if (flushing)
            return S_FALSE;
        if (filter->state == State_Stopped)
            return VFW_E_WRONG_STATE;
        // The driver may switch formats on the fly, e.g. when the console does.
        AM_MEDIA_TYPE* changed = nullptr;
        if (media->GetMediaType(&changed) == S_OK && changed)
        {
            const bool ok = sink.accept(*changed);
            if (ok)
                sink.connected(*changed);
            DeleteType(changed);
            if (!ok)
                return VFW_E_TYPE_NOT_ACCEPTED;
        }
        BYTE* data = nullptr;
        const long size = media->GetActualDataLength();
        if (SUCCEEDED(media->GetPointer(&data)) && data && size > 0)
        {
            try
            {
                sink.sample(data, size_t(size));
            }
            catch (...)
            {
                return E_OUTOFMEMORY;
            }
        }
        return S_OK;
    }

    std::vector<winrt::com_ptr<IPin>> OutputPins(IBaseFilter* filter)
    {
        std::vector<winrt::com_ptr<IPin>> pins;
        winrt::com_ptr<IEnumPins> list;
        if (FAILED(filter->EnumPins(list.put())))
            return pins;
        ULONG fetched = 0; // Some drivers insist on it
        for (winrt::com_ptr<IPin> pin; list->Next(1, pin.put(), &fetched) == S_OK; pin = nullptr)
        {
            PIN_DIRECTION direction{};
            if (SUCCEEDED(pin->QueryDirection(&direction)) && direction == PINDIR_OUTPUT)
                pins.push_back(pin);
        }
        return pins;
    }

    bool Offers(IPin* pin, const GUID& major)
    {
        winrt::com_ptr<IEnumMediaTypes> types;
        if (FAILED(pin->EnumMediaTypes(types.put())) || !types)
            return false;
        AM_MEDIA_TYPE* mt = nullptr;
        ULONG fetched = 0;
        bool found = false;
        while (!found && types->Next(1, &mt, &fetched) == S_OK)
        {
            found = mt->majortype == major;
            DeleteType(mt);
            mt = nullptr;
        }
        return found;
    }

    bool IsStereoPcm(const AM_MEDIA_TYPE& mt)
    {
        if (mt.majortype != MEDIATYPE_Audio || mt.formattype != FORMAT_WaveFormatEx || !mt.pbFormat || mt.cbFormat < sizeof(WAVEFORMATEX) - 2)
            return false;
        auto* f = reinterpret_cast<const WAVEFORMATEX*>(mt.pbFormat);
        return f->nSamplesPerSec == 48000 && f->wBitsPerSample == 16 && f->nChannels >= 1 && f->nChannels <= 8 &&
               (mt.subtype == MEDIASUBTYPE_PCM || f->wFormatTag == WAVE_FORMAT_PCM);
    }

    template <typename F>
    void ForEachDevice(F&& visit)
    {
        winrt::com_ptr<ICreateDevEnum> devices;
        winrt::com_ptr<IEnumMoniker> monikers;
        if (FAILED(CoCreateInstance(CLSID_SystemDeviceEnum, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(devices.put()))) ||
            devices->CreateClassEnumerator(CLSID_VideoInputDeviceCategory, monikers.put(), 0) != S_OK)
            return;
        for (winrt::com_ptr<IMoniker> moniker; monikers->Next(1, moniker.put(), nullptr) == S_OK; moniker = nullptr)
        {
            CardDevice device;
            LPOLESTR path = nullptr;
            if (SUCCEEDED(moniker->GetDisplayName(nullptr, nullptr, &path)) && path)
                device.path = path;
            CoTaskMemFree(path);
            winrt::com_ptr<IPropertyBag> bag;
            if (SUCCEEDED(moniker->BindToStorage(nullptr, nullptr, IID_PPV_ARGS(bag.put()))))
            {
                VARIANT name;
                VariantInit(&name);
                if (SUCCEEDED(bag->Read(L"FriendlyName", &name, nullptr)) && name.vt == VT_BSTR && name.bstrVal)
                    device.name = name.bstrVal;
                VariantClear(&name);
            }
            if (!device.name.empty() && !visit(device, moniker.get()))
                return;
        }
    }
}

struct CardCapture::Impl
{
    winrt::com_ptr<IGraphBuilder> graph;
    winrt::com_ptr<IMediaControl> control;
    winrt::com_ptr<IMediaEventEx> events;
    winrt::com_ptr<IBaseFilter> source;
    winrt::com_ptr<SinkFilter> videoSink, audioSink;
    std::vector<CardMode> modes;
    CardMode mode;
    CardSignal signal = CardSignal::Auto;
    std::atomic<bool> hdr = false;
    std::string* report = nullptr; // Only while opening
    std::shared_ptr<AudioFeed> audio;
    std::function<void()> onFrame;

    // Driver thread only.
    VideoType type;
    CardFrame writing;
    UINT audioChannels = 2;

    std::mutex mutex;
    CardFrame ready;
    bool fresh = false;
    // UI thread only.
    CardFrame reading;

    void Note(const char* format, ...)
    {
        char line[512];
        va_list args;
        va_start(args, format);
        vsnprintf(line, sizeof(line), format, args);
        va_end(args);
        *report += line;
        *report += "\r\n";
    }

    void SetVideoType(const AM_MEDIA_TYPE& mt)
    {
        VideoType next;
        if (!ReadVideoType(mt, next))
            return;
        type = next;
        const UINT transfer = next.colorFlags >> 27;
        hdr = signal == CardSignal::Hdr ||
              (signal == CardSignal::Auto && next.mode.format == CardFormat::P010 && (transfer == 0 || transfer == kTransferPq));
    }

    void OnVideo(const BYTE* data, size_t size)
    {
        const size_t bytes = CardFrameBytes(type.mode.format, type.stride, type.mode.height);
        if (bytes == 0 || size < bytes)
            return;
        writing.format = type.mode.format;
        writing.width = type.mode.width & ~1u;
        writing.height = type.mode.height & ~1u;
        writing.stride = type.stride;
        writing.hdr = hdr;
        writing.data.assign(data, data + bytes);
        {
            std::lock_guard lock(mutex);
            std::swap(writing, ready);
            fresh = true;
        }
        onFrame();
    }

    void OnAudio(const BYTE* data, size_t size)
    {
        auto* in = reinterpret_cast<const int16_t*>(data);
        const size_t frames = size / 2 / audioChannels;
        std::vector<float> out(frames * 2);
        for (size_t i = 0; i < frames; ++i)
        {
            out[i * 2] = in[i * audioChannels] / 32768.f;
            out[i * 2 + 1] = in[i * audioChannels + (audioChannels > 1 ? 1 : 0)] / 32768.f;
        }
        audio->Push(out);
    }

    // Finds the video output, picks a mode and connects it.
    void ConnectVideo(const CardRequest& request)
    {
        for (auto& pin : OutputPins(source.get()))
        {
            auto config = pin.try_as<IAMStreamConfig>();
            Note("output pin: %s", config ? "configurable" : "fixed");
            if (!config)
                continue;

            VideoType current;
            AM_MEDIA_TYPE* mt = nullptr;
            HRESULT formatResult = config->GetFormat(&mt);
            if (SUCCEEDED(formatResult) && mt)
            {
                ReadVideoType(*mt, current);
                Note("type %s, format %s, %lu bytes", GuidText(mt->majortype).c_str(), GuidText(mt->formattype).c_str(), mt->cbFormat);
                DeleteType(mt);
            }
            Note("current %ux%u %.2f fps %s", current.mode.width, current.mode.height, current.mode.fps, FormatName(current.mode.format));
            Note("GetFormat %08X", unsigned(formatResult));

            int count = 0, capsSize = 0;
            HRESULT countResult = config->GetNumberOfCapabilities(&count, &capsSize);
            Note("%d modes, %d bytes, %08X", count, capsSize, unsigned(countResult));
            std::vector<BYTE> caps(size_t(std::max<int>(capsSize, sizeof(VIDEO_STREAM_CONFIG_CAPS))));
            std::vector<int> indexes;
            modes.clear();
            for (int i = 0; i < count; ++i)
            {
                mt = nullptr;
                HRESULT capsResult = config->GetStreamCaps(i, &mt, caps.data());
                if (FAILED(capsResult) || !mt)
                {
                    Note("mode %d: %08X", i, unsigned(capsResult));
                    continue;
                }
                VideoType offered;
                const bool readable = ReadVideoType(*mt, offered);
                auto* c = reinterpret_cast<const VIDEO_STREAM_CONFIG_CAPS*>(caps.data());
                if (c->MinFrameInterval > 0)
                    offered.mode.fps = std::max(offered.mode.fps, 1e7f / float(c->MinFrameInterval));
                if (readable)
                    Note("mode %d: %ux%u %.2f fps %s flags %08X %s", i, offered.mode.width, offered.mode.height, offered.mode.fps,
                         FormatName(offered.mode.format), offered.colorFlags, GuidText(mt->subtype).c_str());
                if (readable && offered.mode.format != CardFormat::None)
                {
                    modes.push_back(offered.mode);
                    indexes.push_back(i);
                }
                DeleteType(mt);
            }

            const int pick = PickCardMode(modes, current.mode, request.signal, request.width, request.height);
            if (pick < 0)
            {
                Note("no usable video mode for signal %d", int(request.signal));
                continue;
            }
            mt = nullptr;
            winrt::check_hresult(config->GetStreamCaps(indexes[size_t(pick)], &mt, caps.data()));
            mode = modes[size_t(pick)];
            HRESULT hr = S_OK;
            if (mode.fps > 0.f)
            {
                auto* c = reinterpret_cast<const VIDEO_STREAM_CONFIG_CAPS*>(caps.data());
                VideoType offered;
                ReadVideoType(*mt, offered);
                if (c->MinFrameInterval > 0 && offered.mode.fps < mode.fps)
                    SetInterval(*mt, c->MinFrameInterval);
            }
            hr = config->SetFormat(mt);
            Note("chosen %ux%u %.2f fps %s, SetFormat %08X", mode.width, mode.height, mode.fps, FormatName(mode.format), unsigned(hr));

            Sink sink;
            sink.accept = [](const AM_MEDIA_TYPE& t) {
                VideoType v;
                return ReadVideoType(t, v) && v.mode.format != CardFormat::None;
            };
            sink.connected = [this](const AM_MEDIA_TYPE& t) { SetVideoType(t); };
            sink.sample = [this](const BYTE* data, size_t size) { OnVideo(data, size); };
            videoSink = winrt::make_self<SinkFilter>(std::move(sink));
            winrt::check_hresult(graph->AddFilter(videoSink.get(), L"MajinStream video"));
            hr = graph->ConnectDirect(pin.get(), videoSink->pin.as<IPin>().get(), mt);
            if (FAILED(hr))
                hr = graph->ConnectDirect(pin.get(), videoSink->pin.as<IPin>().get(), nullptr);
            DeleteType(mt);
            Note("connect %08X: %ux%u %s flags %08X, %s", unsigned(hr), type.mode.width, type.mode.height, FormatName(type.mode.format),
                 type.colorFlags, hdr ? "HDR" : "SDR");
            winrt::check_hresult(hr);
            return;
        }
        throw winrt::hresult_error(E_FAIL, request.signal == CardSignal::Hdr
                                               ? L"La capturadora no ofrece vídeo HDR (P010) ahora mismo."
                                               : L"Este dispositivo no ofrece un formato de vídeo compatible.");
    }

    // Some cards carry sound on the same device. Optional: no sound is not an error.
    void ConnectAudio()
    {
        for (auto& pin : OutputPins(source.get()))
        {
            if (!Offers(pin.get(), MEDIATYPE_Audio))
                continue;
            audio = std::make_shared<AudioFeed>();
            Sink sink;
            sink.accept = IsStereoPcm;
            sink.connected = [this](const AM_MEDIA_TYPE& t) { audioChannels = reinterpret_cast<const WAVEFORMATEX*>(t.pbFormat)->nChannels; };
            sink.sample = [this](const BYTE* data, size_t size) { OnAudio(data, size); };
            audioSink = winrt::make_self<SinkFilter>(std::move(sink));
            HRESULT hr = graph->AddFilter(audioSink.get(), L"MajinStream audio");
            // Smaller buffers than the default half second keep the sound in sync.
            if (auto negotiation = pin.try_as<IAMBufferNegotiation>())
            {
                ALLOCATOR_PROPERTIES wanted{ -1, 48000 * 4 / 50, -1, -1 };
                negotiation->SuggestAllocatorProperties(&wanted);
            }
            if (SUCCEEDED(hr))
                hr = graph->ConnectDirect(pin.get(), audioSink->pin.as<IPin>().get(), nullptr);
            Note("audio on the same device: connect %08X, %u channels", unsigned(hr), audioChannels);
            if (SUCCEEDED(hr))
                return;
            graph->RemoveFilter(audioSink.get());
            audioSink = nullptr;
            audio = nullptr;
        }
        Note("no usable audio on the video device");
    }

    void Close()
    {
        if (events)
            events->SetNotifyWindow(0, 0, 0);
        if (control)
            control->Stop(); // Returns once the driver's threads are out of our sinks
        if (graph)
            for (IBaseFilter* f : { static_cast<IBaseFilter*>(videoSink.get()), static_cast<IBaseFilter*>(audioSink.get()), source.get() })
                if (f)
                    graph->RemoveFilter(f);
        events = nullptr;
        control = nullptr;
        source = nullptr;
        videoSink = nullptr;
        audioSink = nullptr;
        graph = nullptr;
    }

    ~Impl() { Close(); }
};

std::vector<CardDevice> CardCapture::Enumerate()
{
    std::vector<CardDevice> devices;
    ForEachDevice([&](const CardDevice& device, IMoniker*) {
        devices.push_back(device);
        return true;
    });
    return devices;
}

CardCapture::CardCapture(const CardDevice& device, const CardRequest& request, std::function<void()> onFrame, HWND window, UINT eventMessage,
                         std::string* report)
    : m(std::make_unique<Impl>())
{
    std::string unused;
    m->report = report ? report : &unused;
    m->onFrame = std::move(onFrame);
    m->signal = request.signal;
    m->Note("device %s", WindowUtil::Utf8(device.name).c_str());
    ForEachDevice([&](const CardDevice& found, IMoniker* moniker) {
        if (found.path != device.path)
            return true;
        winrt::check_hresult(moniker->BindToObject(nullptr, nullptr, IID_PPV_ARGS(m->source.put())));
        return false;
    });
    if (!m->source)
        throw winrt::hresult_error(E_FAIL, L"La capturadora ya no está conectada.");

    winrt::check_hresult(CoCreateInstance(CLSID_FilterGraph, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(m->graph.put())));
    winrt::check_hresult(m->graph->AddFilter(m->source.get(), L"Card"));
    m->ConnectVideo(request);
    m->ConnectAudio();
    m->graph.as<IMediaFilter>()->SetSyncSource(nullptr); // Live: show each frame when it arrives
    m->events = m->graph.as<IMediaEventEx>();
    if (window)
        m->events->SetNotifyWindow(reinterpret_cast<OAHWND>(window), LONG(eventMessage), 0);
    m->control = m->graph.as<IMediaControl>();
    HRESULT hr = m->control->Run();
    m->Note("run %08X", unsigned(hr));
    if (FAILED(hr))
        throw winrt::hresult_error(hr, L"La capturadora no arranca. Puede que otro programa la esté usando: cierra Elgato Studio u OBS y prueba otra vez.");
}

CardCapture::~CardCapture() = default;

const CardFrame* CardCapture::TakeFrame()
{
    std::lock_guard lock(m->mutex);
    if (!m->fresh)
        return nullptr;
    std::swap(m->ready, m->reading);
    m->fresh = false;
    return &m->reading;
}

bool CardCapture::Lost()
{
    bool lost = false;
    long code = 0;
    LONG_PTR a = 0, b = 0;
    while (m->events && m->events->GetEvent(&code, &a, &b, 0) == S_OK)
    {
        lost |= code == EC_ERRORABORT || code == EC_USERABORT || (code == EC_DEVICE_LOST && b == 0);
        m->events->FreeEventParams(code, a, b);
    }
    return lost;
}

const CardMode& CardCapture::Mode() const { return m->mode; }
const std::vector<CardMode>& CardCapture::Modes() const { return m->modes; }
bool CardCapture::Hdr() const { return m->hdr; }
std::shared_ptr<AudioFeed> CardCapture::Audio() const { return m->audio; }
