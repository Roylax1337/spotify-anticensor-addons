#define NOMINMAX
#include <windows.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <audiopolicy.h>
#include <endpointvolume.h>
#include <wrl/client.h>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstring>
#include <iterator>
#include <stdexcept>
#include <vector>
#include "Engine.h"

// Some MinGW versions only forward-declare this Windows SDK interface.
#ifndef __IAudioMeterInformation_INTERFACE_DEFINED__
struct IAudioMeterInformation : IUnknown {
    virtual HRESULT STDMETHODCALLTYPE GetPeakValue(float*) = 0;
    virtual HRESULT STDMETHODCALLTYPE GetMeteringChannelCount(UINT*) = 0;
    virtual HRESULT STDMETHODCALLTYPE GetChannelsPeakValues(UINT,float*) = 0;
    virtual HRESULT STDMETHODCALLTYPE QueryHardwareSupport(DWORD*) = 0;
};
__CRT_UUID_DECL(IAudioMeterInformation,0xc02216f6,0x8c67,0x4b5b,0x9d,0x00,0xd0,0x08,0xe7,0x3e,0x00,0x64)
#endif

using Microsoft::WRL::ComPtr;

namespace {
void check(HRESULT result) {
    if (FAILED(result)) throw std::runtime_error("WASAPI error " + std::to_string(result));
}

struct Event {
    HANDLE value = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    Event() { if (!value) throw std::runtime_error("Cannot create event"); }
    Event(const Event&) = delete;
    ~Event() { CloseHandle(value); }
};

// Only the Spotify audio session on the default media endpoint is eligible.
// Never fall back to recording the endpoint mix or a microphone.
DWORD spotifySession(IMMDevice* endpoint) {
    ComPtr<IAudioSessionManager2> manager;
    check(endpoint->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr,
                             reinterpret_cast<void**>(manager.GetAddressOf())));
    ComPtr<IAudioSessionEnumerator> sessions;
    check(manager->GetSessionEnumerator(&sessions));
    int count = 0;
    check(sessions->GetCount(&count));
    DWORD selected=0;
    float loudest=-1;
    for (int i=0; i<count; ++i) {
        ComPtr<IAudioSessionControl> control;
        ComPtr<IAudioSessionControl2> session;
        AudioSessionState state;
        DWORD pid;
        if (FAILED(sessions->GetSession(i,&control)) || FAILED(control.As(&session)) ||
            FAILED(session->GetState(&state)) || state!=AudioSessionStateActive ||
            FAILED(session->GetProcessId(&pid)) || !pid) continue;
        HANDLE process=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,FALSE,pid);
        if (!process) continue;
        wchar_t path[32768];
        DWORD length=static_cast<DWORD>(std::size(path));
        bool found=QueryFullProcessImageNameW(process,0,path,&length)!=FALSE;
        CloseHandle(process);
        auto base=found ? wcsrchr(path,L'\\') : nullptr;
        if (!base || _wcsicmp(base+1,L"Spotify.exe")) continue;
        // A shared session can return AUDCLNT_S_NO_SINGLE_PROCESS with a valid PID.
        ComPtr<IAudioMeterInformation> meter;
        float peak=0;
        if (SUCCEEDED(control.As(&meter))) meter->GetPeakValue(&peak);
        if (peak>loudest) { selected=pid; loudest=peak; }
    }
    return selected;
}

// Device notifications only flip a flag. COM, reactivation and cleanup stay
// on the playback worker; no device enumeration inside the render loop.
class OutputChanges final : public IMMNotificationClient {
    std::atomic<ULONG> references{1};
public:
    std::atomic<bool> changed{false};
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id,void** out) override {
        if (!out) return E_POINTER;
        *out=nullptr;
        if (id!=__uuidof(IUnknown) && id!=__uuidof(IMMNotificationClient)) return E_NOINTERFACE;
        *out=static_cast<IMMNotificationClient*>(this);
        AddRef();
        return S_OK;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return ++references; }
    ULONG STDMETHODCALLTYPE Release() override {
        auto n=--references;
        if (!n) delete this;
        return n;
    }
    HRESULT STDMETHODCALLTYPE OnDefaultDeviceChanged(EDataFlow flow,ERole role,LPCWSTR) override {
        if (flow==eRender && role==eMultimedia) changed=true;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE OnDeviceStateChanged(LPCWSTR,DWORD) override { return S_OK; }
    HRESULT STDMETHODCALLTYPE OnDeviceAdded(LPCWSTR) override { return S_OK; }
    HRESULT STDMETHODCALLTYPE OnDeviceRemoved(LPCWSTR) override { return S_OK; }
    HRESULT STDMETHODCALLTYPE OnPropertyValueChanged(LPCWSTR,const PROPERTYKEY) override { return S_OK; }
};

struct OutputWatch {
    IMMDeviceEnumerator* devices;
    ComPtr<OutputChanges> observer;
    explicit OutputWatch(IMMDeviceEnumerator* enumerator):devices(enumerator) {
        observer.Attach(new OutputChanges);
        check(devices->RegisterEndpointNotificationCallback(observer.Get()));
    }
    ~OutputWatch() { devices->UnregisterEndpointNotificationCallback(observer.Get()); }
};

class Activation final : public IActivateAudioInterfaceCompletionHandler, public IAgileObject {
    std::atomic<ULONG> references{1};
public:
    Event done;
    HRESULT result=E_PENDING;
    ComPtr<IAudioClient> client;
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id,void** out) override {
        if (!out) return E_POINTER;
        *out=nullptr;
        if (id==__uuidof(IUnknown) || id==__uuidof(IActivateAudioInterfaceCompletionHandler))
            *out=static_cast<IActivateAudioInterfaceCompletionHandler*>(this);
        else if (id==__uuidof(IAgileObject)) *out=static_cast<IAgileObject*>(this);
        else return E_NOINTERFACE;
        AddRef();
        return S_OK;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return ++references; }
    ULONG STDMETHODCALLTYPE Release() override {
        auto n=--references;
        if (!n) delete this;
        return n;
    }
    HRESULT STDMETHODCALLTYPE ActivateCompleted(IActivateAudioInterfaceAsyncOperation* operation) override {
        ComPtr<IUnknown> obj;
        HRESULT hr=operation->GetActivateResult(&result,&obj);
        if (FAILED(hr)) result=hr;
        else if (SUCCEEDED(result)) result=obj ? obj.As(&client) : E_FAIL;
        SetEvent(done.value);
        return S_OK;
    }
};

ComPtr<IAudioClient> processAudio(DWORD pid) {
    // AUDIOCLIENT_ACTIVATION_PARAMS layout (Windows build 20348+).
    // Type 1 = PROCESS_LOOPBACK, mode 0 = INCLUDE_TARGET_PROCESS_TREE.
    // Older MinGW headers do not yet define audioclientactivationparams.h.
    struct Params { DWORD type, target, mode; } params{1,pid,0};
    PROPVARIANT arg{};
    arg.vt=VT_BLOB;
    arg.blob={sizeof(params),reinterpret_cast<BYTE*>(&params)};
    ComPtr<Activation> handler;
    handler.Attach(new Activation());
    ComPtr<IActivateAudioInterfaceAsyncOperation> operation;
    check(ActivateAudioInterfaceAsync(L"VAD\\Process_Loopback",__uuidof(IAudioClient),
                                     &arg,handler.Get(),&operation));
    if (WaitForSingleObject(handler->done.value,4000)!=WAIT_OBJECT_0)
        throw std::runtime_error("Process audio unavailable");
    check(handler->result);
    return handler->client;
}

int64_t now100ns() {
    LARGE_INTEGER ticks,frequency;
    QueryPerformanceCounter(&ticks);
    QueryPerformanceFrequency(&frequency);
    return static_cast<int64_t>(ticks.QuadPart*(10000000.0/frequency.QuadPart));
}

struct Client {
    Event signal;
    ComPtr<IAudioClient> audio;
    void init(ComPtr<IAudioClient> device,bool input) {
        audio=device;
        WAVEFORMATEX format=input ? WAVEFORMATEX{WAVE_FORMAT_PCM,2,sampleRate,sampleRate*4,4,16,0}
                                  : WAVEFORMATEX{WAVE_FORMAT_IEEE_FLOAT,2,sampleRate,sampleRate*8,8,32,0};
        DWORD flags=AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM;
        if (input) flags|=AUDCLNT_STREAMFLAGS_LOOPBACK;
        check(audio->Initialize(AUDCLNT_SHAREMODE_SHARED,flags,input?0:300000,0,&format,nullptr));
        check(audio->SetEventHandle(signal.value));
    }
    ~Client() { if (audio) audio->Stop(); }
};
}

void render(StereoStream& stream, Command command, const Poll& update, ResumeState& saved) {
    ComPtr<IMMDeviceEnumerator> devices;
    check(CoCreateInstance(__uuidof(MMDeviceEnumerator),nullptr,CLSCTX_ALL,IID_PPV_ARGS(&devices)));
    OutputWatch watch(devices.Get());
    auto poll=[&](Command& cmd, Status state) {
        if (!watch.observer->changed) return update(cmd,state);
        saved={};
        update(cmd,Status::outputChanged);
        return false;
    };
    ComPtr<IMMDevice> endpoint;
    check(devices->GetDefaultAudioEndpoint(eRender,eMultimedia,&endpoint));
    LPWSTR rawId=nullptr;
    check(endpoint->GetId(&rawId));
    std::unique_ptr<wchar_t,decltype(&CoTaskMemFree)> deviceId(rawId,CoTaskMemFree);
    const std::wstring outputId(deviceId.get());
    // Same opt-in as EACCatalog: verified Kaifograd ID/source pair and
    // duration only. A title hit cannot enable the transient verifier.
    const bool transients=command.transientPair &&
        command.source.substr(command.source.find('-')+1)=="117219738" &&
        std::abs(double(stream.length())/sampleRate-153.6)<=.25;
    DWORD pid=0;
    for (int retry=0; !pid && retry<20; ++retry) {
        if (!poll(command,Status::searching)) return;
        pid=spotifySession(endpoint.Get());
        if (!pid) Sleep(100);
    }
    if (!pid) { poll(command,Status::noSession); return; }

    Client input,output;
    input.init(processAudio(pid),true);
    ComPtr<IAudioCaptureClient> capture;
    check(input.audio->GetService(IID_PPV_ARGS(&capture)));
    ComPtr<IAudioClient> playback;
    check(endpoint->Activate(__uuidof(IAudioClient),CLSCTX_ALL,nullptr,
                             reinterpret_cast<void**>(playback.GetAddressOf())));
    output.init(playback,false);
    ComPtr<IAudioRenderClient> sink;
    check(output.audio->GetService(IID_PPV_ARGS(&sink)));
    UINT32 capacity=0;
    check(output.audio->GetBufferSize(&capacity));
    std::vector<float> scratch(2*StereoStream::maxFrames);
    check(input.audio->Start());

    bool reset=true, trackOpening=true;
    int64_t matchedAt=0, readySince=0;
    const auto start=GetTickCount64();
    const auto deadline=start+8500;
    bool packets=false,signal=false;
    for (;;) {
        if (!poll(command,matchedAt?Status::ready:Status::searching)) return;
        if (matchedAt) {
            if (command.muted) break;
            if (now100ns()-readySince>15000000) { poll(command,Status::handoffError); return; }
        } else {
            if (GetTickCount64()>deadline) { poll(command,Status::unavailable); return; }
            if (!signal && GetTickCount64()-start>3000) {
                poll(command,packets?Status::silent:Status::noSamples);
                return;
            }
        }
        // While waiting for the mute ACK, let the mobile gain probe see
        // real samples, including any fade-in, never a fabricated reference.
        if (WaitForSingleObject(input.signal.value,matchedAt?2:20)==WAIT_FAILED) {
            poll(command,Status::captureError); return;
        }
        UINT32 frames;
        check(capture->GetNextPacketSize(&frames));
        while (frames) {
            BYTE* bytes=nullptr;
            DWORD flags=0;
            UINT64 stamp=0;
            check(capture->GetBuffer(&bytes,&frames,&flags,nullptr,&stamp));
            const bool valid=bytes && frames>=64 && frames<=StereoStream::maxFrames &&
                             !(flags & AUDCLNT_BUFFERFLAGS_SILENT);
            packets=true;
            if (valid) {
                const auto* samples=reinterpret_cast<const int16_t*>(bytes);
                for (unsigned i=0;i<frames*2;++i) {
                    scratch[i]=samples[i]/32768.f;
                    if (std::abs(static_cast<int>(samples[i]))>2) signal=true;
                }
            }
            check(capture->ReleaseBuffer(frames));
            const bool gap=!valid || (flags & AUDCLNT_BUFFERFLAGS_DATA_DISCONTINUITY);
            const int64_t now=now100ns();
            const auto time=static_cast<int64_t>(stamp);
            const bool reliable=!(flags&AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR) && time>0 &&
                                std::abs(now-time)<1000000;
            const auto end=reliable ? time+frames*10000000LL/sampleRate : now;
            if (matchedAt) {
                if (gap) trackOpening=false;
                if (trackOpening && stream.process(scratch.data(),frames)) matchedAt=end;
            } else if (valid) {
                if (reset || gap) {
                    // Estimate the *beginning* of this packet, not when it was read.
                    const int64_t elapsed=GetTickCount64()-command.received;
                    const int64_t age=reliable ? (now-time)*sampleRate/10000000 : frames;
                    const auto frame=std::max<int64_t>(0,(command.positionMs+elapsed)*sampleRate/1000-age);
                    const bool same=command.session && saved.session==command.session &&
                        saved.source==command.source && saved.endpoint==outputId &&
                        command.reference>0 && std::abs(saved.reference-command.reference)<.0001f;
                    stream.reset(frame,same?saved.point:EACResume{},command.warm,transients);
                    reset=false;
                }
                if (stream.matchCapture(scratch.data(),frames)) {
                    matchedAt=end;
                    readySince=now;
                }
            } else reset=true;
            if (!poll(command,matchedAt?Status::ready:Status::searching)) return;
            if (command.muted || (matchedAt && now-readySince>15000000) ||
                (!matchedAt && GetTickCount64()>deadline)) break;
            check(capture->GetNextPacketSize(&frames));
        }
    }
    check(input.audio->Stop());
    if (!poll(command,Status::ready) || !command.muted) return;
    const int64_t delay=std::max<int64_t>(0,now100ns()-matchedAt);
    if (!stream.advanceLocked(delay*sampleRate/10000000)) { poll(command,Status::ended); return; }
    ResumeState playing{command.session,command.source,outputId,command.reference,{}};
    bool started=false;
    float level=0;
    while (poll(command,started?Status::live:Status::ready) && command.muted) {
        UINT32 padding=0;
        check(output.audio->GetCurrentPadding(&padding));
        const UINT32 room=std::min<UINT32>(capacity-padding,StereoStream::maxFrames);
        if (stream.position()>=stream.length()) {
            if (!padding) { saved={}; poll(command,Status::ended); return; }
        } else if (room>=64) {
            const unsigned frames=stream.renderLocked(scratch.data(),room);
            if (!frames) { poll(command,Status::ended); return; }
            BYTE* buffer;
            check(sink->GetBuffer(frames,&buffer));
            float* samples=reinterpret_cast<float*>(buffer);
            // Bound sudden level changes and fade in over the first 5 ms.
            const auto ramp=std::min<UINT32>(frames,sampleRate/200);
            const float step=(command.level-level)/ramp;
            for (unsigned i=0;i<frames;++i) {
                if (i<ramp) level+=step;
                const auto remaining=stream.length()-stream.position()+frames-i-1;
                const float amplitude=level*std::min(1.f,float(remaining)/(sampleRate/200));
                samples[2*i]=std::clamp(scratch[2*i]*amplitude,-1.f,1.f);
                samples[2*i+1]=std::clamp(scratch[2*i+1]*amplitude,-1.f,1.f);
            }
            level=command.level;
            check(sink->ReleaseBuffer(frames,0));
            if (!started) {
                check(output.audio->Start());
                started=true;
                saved=std::move(playing);
            }
            // Do not save an unconfirmed candidate or the unplayed queue.
            const auto point=stream.bookmark(padding+frames);
            if (point.frame>0) saved.point=point;
        }
        if (WaitForSingleObject(output.signal.value,120)!=WAIT_OBJECT_0)
            throw std::runtime_error("Output device lost");
    }
}
