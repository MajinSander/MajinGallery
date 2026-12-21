#define main_unused
#include "../MajinStream/src/AudioPassthrough.cpp"
#include <endpointvolume.h>
#include <newdev.h>
#include <iostream>
#pragma comment(lib,"newdev")
#pragma comment(lib,"mmdevapi")
#pragma comment(lib,"ole32")
#pragma comment(lib,"user32")
#pragma comment(lib,"windowsapp")
static winrt::com_ptr<IMMDevice> Dev(const std::wstring& id){auto e=winrt::create_instance<IMMDeviceEnumerator>(__uuidof(MMDeviceEnumerator));winrt::com_ptr<IMMDevice> d;winrt::check_hresult(e->GetDevice(id.c_str(),d.put()));return d;}
static void Tone(const std::wstring& id){auto d=Dev(id);winrt::com_ptr<IAudioClient> r;winrt::check_hresult(d->Activate(__uuidof(IAudioClient),CLSCTX_ALL,nullptr,r.put_void()));auto f=FloatFormat();
 winrt::check_hresult(r->Initialize(AUDCLNT_SHAREMODE_SHARED,AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM|AUDCLNT_STREAMFLAGS_NOPERSIST,kBufferDuration,0,&f,nullptr));
 winrt::com_ptr<IAudioRenderClient> o;winrt::check_hresult(r->GetService(IID_PPV_ARGS(o.put())));UINT32 n;r->GetBufferSize(&n);r->Start();uint64_t s=0;for(auto t=GetTickCount64();GetTickCount64()-t<60000;Sleep(5)){UINT32 p;r->GetCurrentPadding(&p);BYTE*b;if(n>p&&SUCCEEDED(o->GetBuffer(n-p,&b))){auto q=(float*)b;for(UINT32 i=0;i<n-p;i++,s++)q[2*i]=q[2*i+1]=.1f*std::sin(float(s%48000)*440.f*6.2831853f/48000);o->ReleaseBuffer(n-p,0);}}}
static float Meas(ProcessCapture&c){float p=0;for(auto t=GetTickCount64();GetTickCount64()-t<2000;Sleep(5)){c.Drain();if(GetTickCount64()-t>700)for(float v:c.queue)p=std::max(p,std::abs(v));c.queue.clear();}return p;}
int wmain(int c,wchar_t**v){winrt::init_apartment(winrt::apartment_type::multi_threaded);try{
 if(c==3&&!wcscmp(v[1],L"tone")){Tone(v[2]);return 0;}
 if(c==3&&!wcscmp(v[1],L"install")){BOOL rb=0;BOOL ok=DiInstallDriverW(nullptr,v[2],0,&rb);std::wcout<<L"DiInstallDriver ok="<<ok<<L" err="<<std::hex<<GetLastError()<<L" reboot="<<rb<<std::endl;Sleep(6000);}
 for(auto&d:AudioPassthrough::EnumerateOutputDevices()){std::wcout<<L"DEVICE "<<d.name<<L" default="<<d.isDefault<<std::endl;
  auto dev=Dev(d.id);winrt::com_ptr<IPropertyStore> ps;dev->OpenPropertyStore(STGM_READ,ps.put());for(auto&k:{PKEY_AudioEndpoint_FormFactor}){PROPVARIANT p;PropVariantInit(&p);ps->GetValue(k,&p);std::wcout<<L"  form="<<p.uintVal<<std::endl;}
  PROPVARIANT p;PropVariantInit(&p);ps->GetValue(PKEY_Device_EnumeratorName,&p);std::wcout<<L"  enum="<<(p.vt==VT_LPWSTR?p.pwszVal:L"?")<<std::endl;
  std::wstring self(MAX_PATH,0);self.resize(GetModuleFileNameW(nullptr,self.data(),MAX_PATH));std::wstring cmd=L"\""+self+L"\" tone \""+d.id+L"\"";STARTUPINFOW si{sizeof si};PROCESS_INFORMATION pi{};winrt::check_bool(CreateProcessW(nullptr,cmd.data(),nullptr,nullptr,FALSE,CREATE_NO_WINDOW,nullptr,nullptr,&si,&pi));Sleep(1000);
  winrt::com_ptr<IAudioEndpointVolume> ev;dev->Activate(__uuidof(IAudioEndpointVolume),CLSCTX_ALL,nullptr,ev.put_void());winrt::com_ptr<IAudioMeterInformation> m;dev->Activate(__uuidof(IAudioMeterInformation),CLSCTX_ALL,nullptr,m.put_void());DWORD hw=0;if(ev)ev->QueryHardwareSupport(&hw);
  float vol=0;BOOL mu=0;if(ev){ev->GetMasterVolumeLevelScalar(&vol);ev->GetMute(&mu);}std::wcout<<L"  hw="<<hw<<L" vol="<<vol<<L" mute="<<mu<<std::endl;
  auto run=[&](const wchar_t*l){ProcessCapture pc;bool s=pc.Start(pi.dwProcessId);float mp=0;float pk=s?Meas(pc):-1;if(m)m->GetPeakValue(&mp);std::wcout<<L"  "<<l<<L": loopback="<<pk<<L" endpointmeter="<<mp<<std::endl;};
  if(ev)ev->SetMute(FALSE,nullptr);run(L"unmuted");if(ev){ev->SetMute(TRUE,nullptr);run(L"MUTED");ev->SetMute(FALSE,nullptr);ev->SetMasterVolumeLevelScalar(0,nullptr);run(L"VOL0");ev->SetMasterVolumeLevelScalar(vol,nullptr);}
  TerminateProcess(pi.hProcess,0);}
 return 0;}catch(winrt::hresult_error const&e){std::wcout<<L"ERR "<<std::hex<<unsigned(e.code())<<L" "<<e.message().c_str()<<std::endl;return 1;}}
