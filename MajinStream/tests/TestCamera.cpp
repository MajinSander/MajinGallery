// A DirectShow capture card made of code: 640x360 at 60 fps (CI has no GPU), HDR10 in P010 or
// SDR in NV12, a grey field at 100 nits with a 600-nit block. Registered with
// regsvr32 so CI can run MajinStream against a real capture device.
#include "pch.h"

#define NO_DSHOW_STRSAFE
#include <dshow.h>
#include <dvdmedia.h>
#include <thread>

namespace winrt
{
    template <> inline bool is_guid_of<IBaseFilter>(guid const& id) noexcept
    {
        return is_guid_of<IBaseFilter, IMediaFilter, IPersist>(id);
    }
}

namespace
{
    // {6F0B7C52-3B0E-4C7B-9C35-4D535443414D}
    constexpr GUID kCamera{ 0x6f0b7c52, 0x3b0e, 0x4c7b, { 0x9c, 0x35, 0x4d, 0x53, 0x54, 0x43, 0x41, 0x4d } };
    constexpr GUID kP010{ 0x30313050, 0x0000, 0x0010, { 0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71 } };
    constexpr wchar_t kName[] = L"MajinStream Test Card";
    constexpr LONG kWidth = 640, kHeight = 360;
    constexpr REFERENCE_TIME kInterval = 166667;
    HMODULE g_module = nullptr;

    LONG FrameBytes(bool hdr) { return kWidth * kHeight * 3 / 2 * (hdr ? 2 : 1); }

    AM_MEDIA_TYPE* MakeType(bool hdr)
    {
        auto* mt = static_cast<AM_MEDIA_TYPE*>(CoTaskMemAlloc(sizeof(AM_MEDIA_TYPE)));
        auto* v = static_cast<VIDEOINFOHEADER*>(CoTaskMemAlloc(sizeof(VIDEOINFOHEADER)));
        *mt = {};
        *v = {};
        v->AvgTimePerFrame = kInterval;
        v->bmiHeader = { sizeof(BITMAPINFOHEADER), kWidth, kHeight, 1, WORD(hdr ? 24 : 12), hdr ? kP010.Data1 : MEDIASUBTYPE_NV12.Data1, DWORD(FrameBytes(hdr)), 0, 0, 0, 0 };
        mt->majortype = MEDIATYPE_Video;
        mt->subtype = hdr ? kP010 : MEDIASUBTYPE_NV12;
        mt->bFixedSizeSamples = TRUE;
        mt->lSampleSize = ULONG(FrameBytes(hdr));
        mt->formattype = FORMAT_VideoInfo;
        mt->cbFormat = sizeof(VIDEOINFOHEADER);
        mt->pbFormat = reinterpret_cast<BYTE*>(v);
        return mt;
    }

    struct Types : winrt::implements<Types, IEnumMediaTypes>
    {
        ULONG next = 0;
        HRESULT STDMETHODCALLTYPE Next(ULONG count, AM_MEDIA_TYPE** out, ULONG* fetched) noexcept override
        {
            ULONG n = 0;
            for (; n < count && next < 2; ++n, ++next)
                out[n] = MakeType(next == 1);
            if (fetched)
                *fetched = n;
            return n == count ? S_OK : S_FALSE;
        }
        HRESULT STDMETHODCALLTYPE Skip(ULONG count) noexcept override
        {
            next += count;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE Reset() noexcept override
        {
            next = 0;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE Clone(IEnumMediaTypes** out) noexcept override
        {
            winrt::make<Types>().copy_to(out);
            return S_OK;
        }
    };

    struct Camera;

    struct CameraPin : winrt::implements<CameraPin, IPin, IAMStreamConfig>
    {
        Camera* camera;
        bool hdr = false;
        winrt::com_ptr<IPin> peer;
        winrt::com_ptr<IMemInputPin> input;
        winrt::com_ptr<IMemAllocator> allocator;
        std::thread thread;
        std::atomic<bool> stop = false;

        explicit CameraPin(Camera* owner) : camera(owner) {}
        ~CameraPin() { StopFrames(); }

        void StartFrames()
        {
            if (!input || thread.joinable())
                return;
            allocator->Commit();
            stop = false;
            thread = std::thread([this] { Frames(); });
        }
        void StopFrames()
        {
            stop = true;
            if (allocator)
                allocator->Decommit();
            if (thread.joinable())
                thread.join();
        }
        void Frames()
        {
            // Limited-range luma codes of 100 and 600 nits in PQ, or two SDR greys.
            const int field = hdr ? 509 : 120, block = hdr ? 675 : 220, neutral = hdr ? 512 : 128;
            auto next = std::chrono::steady_clock::now();
            while (!stop)
            {
                next += std::chrono::nanoseconds(kInterval * 100);
                std::this_thread::sleep_until(next);
                winrt::com_ptr<IMediaSample> sample;
                if (FAILED(allocator->GetBuffer(sample.put(), nullptr, nullptr, 0)))
                    continue;
                BYTE* data = nullptr;
                sample->GetPointer(&data);
                const LONG pixels = kWidth * kHeight;
                for (LONG i = 0; i < pixels * 3 / 2; ++i)
                {
                    const LONG x = i % kWidth, y = i / kWidth;
                    const int v = i >= pixels ? neutral : (x > 200 && x < 400 && y > 100 && y < 250) ? block : field;
                    if (hdr)
                        reinterpret_cast<uint16_t*>(data)[i] = uint16_t(v << 6);
                    else
                        data[i] = BYTE(v);
                }
                sample->SetActualDataLength(FrameBytes(hdr));
                input->Receive(sample.get());
            }
        }

        HRESULT STDMETHODCALLTYPE Connect(IPin* to, const AM_MEDIA_TYPE* wanted) noexcept override
        {
            if (wanted && wanted->majortype != GUID_NULL)
                hdr = wanted->subtype == kP010;
            AM_MEDIA_TYPE* mt = MakeType(hdr);
            HRESULT hr = to->ReceiveConnection(this, mt);
            CoTaskMemFree(mt->pbFormat);
            CoTaskMemFree(mt);
            if (FAILED(hr))
                return hr;
            hr = to->QueryInterface(IID_PPV_ARGS(input.put()));
            if (SUCCEEDED(hr))
                hr = CoCreateInstance(CLSID_MemoryAllocator, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(allocator.put()));
            ALLOCATOR_PROPERTIES asked{ 4, FrameBytes(hdr), 1, 0 }, got{};
            if (SUCCEEDED(hr))
                hr = allocator->SetProperties(&asked, &got);
            if (SUCCEEDED(hr))
                hr = input->NotifyAllocator(allocator.get(), FALSE);
            if (SUCCEEDED(hr))
                peer.copy_from(to);
            return hr;
        }
        HRESULT STDMETHODCALLTYPE ReceiveConnection(IPin*, const AM_MEDIA_TYPE*) noexcept override { return E_UNEXPECTED; }
        HRESULT STDMETHODCALLTYPE Disconnect() noexcept override
        {
            StopFrames();
            peer = nullptr;
            input = nullptr;
            allocator = nullptr;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE ConnectedTo(IPin** out) noexcept override
        {
            peer.copy_to(out);
            return peer ? S_OK : VFW_E_NOT_CONNECTED;
        }
        HRESULT STDMETHODCALLTYPE ConnectionMediaType(AM_MEDIA_TYPE* out) noexcept override
        {
            AM_MEDIA_TYPE* mt = MakeType(hdr);
            *out = *mt;
            CoTaskMemFree(mt);
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE QueryPinInfo(PIN_INFO* info) noexcept override;
        HRESULT STDMETHODCALLTYPE QueryDirection(PIN_DIRECTION* direction) noexcept override
        {
            *direction = PINDIR_OUTPUT;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE QueryId(LPWSTR* id) noexcept override
        {
            *id = static_cast<LPWSTR>(CoTaskMemAlloc(8));
            wcscpy_s(*id, 4, L"Out");
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE QueryAccept(const AM_MEDIA_TYPE*) noexcept override { return S_OK; }
        HRESULT STDMETHODCALLTYPE EnumMediaTypes(IEnumMediaTypes** out) noexcept override
        {
            winrt::make<Types>().copy_to(out);
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE QueryInternalConnections(IPin**, ULONG*) noexcept override { return E_NOTIMPL; }
        HRESULT STDMETHODCALLTYPE EndOfStream() noexcept override { return E_UNEXPECTED; }
        HRESULT STDMETHODCALLTYPE BeginFlush() noexcept override { return E_UNEXPECTED; }
        HRESULT STDMETHODCALLTYPE EndFlush() noexcept override { return E_UNEXPECTED; }
        HRESULT STDMETHODCALLTYPE NewSegment(REFERENCE_TIME, REFERENCE_TIME, double) noexcept override { return S_OK; }

        HRESULT STDMETHODCALLTYPE SetFormat(AM_MEDIA_TYPE* mt) noexcept override
        {
            if (mt)
                hdr = mt->subtype == kP010;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE GetFormat(AM_MEDIA_TYPE** mt) noexcept override
        {
            *mt = MakeType(hdr);
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE GetNumberOfCapabilities(int* count, int* size) noexcept override
        {
            *count = 2;
            *size = sizeof(VIDEO_STREAM_CONFIG_CAPS);
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE GetStreamCaps(int index, AM_MEDIA_TYPE** mt, BYTE* caps) noexcept override
        {
            if (index < 0 || index > 1)
                return S_FALSE;
            *mt = MakeType(index == 1);
            auto* c = reinterpret_cast<VIDEO_STREAM_CONFIG_CAPS*>(caps);
            *c = {};
            c->guid = FORMAT_VideoInfo;
            c->MinFrameInterval = c->MaxFrameInterval = kInterval;
            return S_OK;
        }
    };

    struct Pins : winrt::implements<Pins, IEnumPins>
    {
        winrt::com_ptr<IPin> pin;
        bool done = false;
        HRESULT STDMETHODCALLTYPE Next(ULONG count, IPin** out, ULONG* fetched) noexcept override
        {
            const bool give = !done && count > 0;
            if (give)
                pin.copy_to(out);
            done = true;
            if (fetched)
                *fetched = give ? 1 : 0;
            return give && count == 1 ? S_OK : S_FALSE;
        }
        HRESULT STDMETHODCALLTYPE Skip(ULONG) noexcept override
        {
            done = true;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE Reset() noexcept override
        {
            done = false;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE Clone(IEnumPins** out) noexcept override
        {
            auto copy = winrt::make_self<Pins>();
            copy->pin = pin;
            copy->done = done;
            copy.as<IEnumPins>().copy_to(out);
            return S_OK;
        }
    };

    struct Camera : winrt::implements<Camera, IBaseFilter>
    {
        winrt::com_ptr<CameraPin> pin = winrt::make_self<CameraPin>(this);
        FILTER_STATE state = State_Stopped;
        IFilterGraph* graph = nullptr;

        HRESULT STDMETHODCALLTYPE GetClassID(CLSID* id) noexcept override
        {
            *id = kCamera;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE Stop() noexcept override
        {
            pin->StopFrames();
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
            pin->StartFrames();
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE GetState(DWORD, FILTER_STATE* out) noexcept override
        {
            *out = state;
            return state == State_Paused ? VFW_S_CANT_CUE : S_OK;
        }
        HRESULT STDMETHODCALLTYPE SetSyncSource(IReferenceClock*) noexcept override { return S_OK; }
        HRESULT STDMETHODCALLTYPE GetSyncSource(IReferenceClock** out) noexcept override
        {
            *out = nullptr;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE EnumPins(IEnumPins** out) noexcept override
        {
            auto list = winrt::make_self<Pins>();
            list->pin = pin.as<IPin>();
            list.as<IEnumPins>().copy_to(out);
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE FindPin(LPCWSTR, IPin** out) noexcept override
        {
            pin.as<IPin>().copy_to(out);
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE QueryFilterInfo(FILTER_INFO* info) noexcept override
        {
            wcscpy_s(info->achName, kName);
            info->pGraph = graph;
            if (graph)
                graph->AddRef();
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE JoinFilterGraph(IFilterGraph* g, LPCWSTR) noexcept override
        {
            graph = g;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE QueryVendorInfo(LPWSTR*) noexcept override { return E_NOTIMPL; }
    };

    HRESULT CameraPin::QueryPinInfo(PIN_INFO* info) noexcept
    {
        info->dir = PINDIR_OUTPUT;
        wcscpy_s(info->achName, L"Out");
        info->pFilter = camera;
        camera->AddRef();
        return S_OK;
    }

    struct Factory : winrt::implements<Factory, IClassFactory>
    {
        HRESULT STDMETHODCALLTYPE CreateInstance(::IUnknown* outer, REFIID id, void** out) noexcept override
        {
            *out = nullptr;
            return outer ? CLASS_E_NOAGGREGATION : winrt::make<Camera>()->QueryInterface(id, out);
        }
        HRESULT STDMETHODCALLTYPE LockServer(BOOL) noexcept override { return S_OK; }
    };
}

BOOL WINAPI DllMain(HINSTANCE module, DWORD, void*)
{
    g_module = module;
    return TRUE;
}

STDAPI DllGetClassObject(REFCLSID id, REFIID iid, void** out)
{
    *out = nullptr;
    return id == kCamera ? winrt::make<Factory>()->QueryInterface(iid, out) : CLASS_E_CLASSNOTAVAILABLE;
}

STDAPI DllCanUnloadNow() { return S_FALSE; }

STDAPI DllRegisterServer()
{
    wchar_t path[MAX_PATH] = {}, id[40] = {};
    GetModuleFileNameW(g_module, path, MAX_PATH);
    StringFromGUID2(kCamera, id, 40);
    const std::wstring key = L"Software\\Classes\\CLSID\\" + std::wstring(id);
    RegSetKeyValueW(HKEY_LOCAL_MACHINE, key.c_str(), nullptr, REG_SZ, kName, sizeof(kName));
    RegSetKeyValueW(HKEY_LOCAL_MACHINE, (key + L"\\InprocServer32").c_str(), nullptr, REG_SZ, path, DWORD((wcslen(path) + 1) * 2));
    RegSetKeyValueW(HKEY_LOCAL_MACHINE, (key + L"\\InprocServer32").c_str(), L"ThreadingModel", REG_SZ, L"Both", 10);

    CoInitialize(nullptr);
    winrt::com_ptr<IFilterMapper2> mapper;
    HRESULT hr = CoCreateInstance(CLSID_FilterMapper2, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(mapper.put()));
    REGPINTYPES types{ &MEDIATYPE_Video, &MEDIASUBTYPE_NV12 };
    REGFILTERPINS2 pin{};
    pin.dwFlags = REG_PINFLAG_B_OUTPUT;
    pin.cInstances = 1;
    pin.nMediaTypes = 1;
    pin.lpMediaType = &types;
    REGFILTER2 filter{};
    filter.dwVersion = 2;
    filter.dwMerit = MERIT_DO_NOT_USE;
    filter.cPins2 = 1;
    filter.rgPins2 = &pin;
    if (SUCCEEDED(hr))
        hr = mapper->RegisterFilter(kCamera, kName, nullptr, &CLSID_VideoInputDeviceCategory, kName, &filter);
    mapper = nullptr;
    CoUninitialize();
    return hr;
}
