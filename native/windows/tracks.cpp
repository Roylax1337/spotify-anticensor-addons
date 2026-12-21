#define NOMINMAX
#include <windows.h>
#include <winhttp.h>
#include <shlwapi.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <wrl/client.h>
#include <stdexcept>
#include <cstring>
#include "tracks.h"
#include "TrackCache.h"

#ifdef __MINGW32__
extern "C" HRESULT WINAPI MFCreateMFByteStreamOnStream(IStream*, IMFByteStream**);
#endif
using Microsoft::WRL::ComPtr;

bool validSource(const std::string& key) {
    auto dash = key.find('-');
    if (dash == std::string::npos || key.size() <= dash+1 || key.size() > dash+16) return false;
    if (key.substr(0, dash) != "h" &&
        (dash < 1 || dash > 3 || key.find_first_not_of("0123456789") != dash)) return false;
    return key.find_first_not_of("0123456789", dash+1) == std::string::npos;
}

namespace {
struct Http {
    HINTERNET handle;
    explicit Http(HINTERNET h) : handle(h) {
        if (!h) throw std::runtime_error("WinHTTP failed");
    }
    Http(const Http&) = delete;
    ~Http() { WinHttpCloseHandle(handle); }
};

std::vector<BYTE> download(const std::string& key, const std::function<bool()>& selected) {
    if (!validSource(key)) throw std::invalid_argument("Invalid track key");
    const auto dash = key.find('-');
    std::string path = key[0] == 'h' ? "/Hazzz895/FckCensorData" :
        "/fcensor-data/FkCensorData_" + key.substr(0, dash);
    path += "/refs/heads/main/tracks/" + key.substr(dash+1);
    std::wstring url(path.begin(), path.end());
    Http session(WinHttpOpen(L"AntiCensor/1.0", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                             nullptr, nullptr, 0));
    WinHttpSetTimeouts(session.handle, 4000, 4000, 6000, 8000);
    Http connection(WinHttpConnect(session.handle, L"raw.githubusercontent.com", 443, 0));
    Http request(WinHttpOpenRequest(connection.handle, L"GET", url.c_str(), nullptr,
                                   nullptr, nullptr, WINHTTP_FLAG_SECURE));
    DWORD block = WINHTTP_DISABLE_REDIRECTS | WINHTTP_DISABLE_COOKIES;
    if (!WinHttpSetOption(request.handle, WINHTTP_OPTION_DISABLE_FEATURE, &block, sizeof(block)) ||
        !WinHttpSendRequest(request.handle, nullptr, 0, nullptr, 0, 0, 0) ||
        !WinHttpReceiveResponse(request.handle, nullptr)) throw TemporaryDownloadError("Download failed");
    DWORD status = 0, len = sizeof(status);
    if (!WinHttpQueryHeaders(request.handle, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                             nullptr, &status, &len, nullptr) || status==408 || status==429 || status>=500)
        throw TemporaryDownloadError("Server temporarily unavailable");
    if (status!=200) throw std::runtime_error("Track unavailable");
    std::vector<BYTE> bytes;
    BYTE buf[32768];
    DWORD read;
    const auto deadline = GetTickCount64() + 30000;
    for (;;) {
        if (!selected()) throw std::runtime_error("Queue changed");
        if (GetTickCount64() > deadline || !WinHttpReadData(request.handle, buf, sizeof(buf), &read))
            throw TemporaryDownloadError("Track read failed");
        if (!read) break;
        if (bytes.size()+read > 40*1024*1024) throw std::runtime_error("Track too large");
        bytes.insert(bytes.end(), buf, buf+read);
    }
    if (bytes.empty()) throw std::runtime_error("Empty track");
    return bytes;
}

void check(HRESULT hr) {
    if (FAILED(hr)) throw std::runtime_error("Media Foundation decode failed: " + std::to_string(hr));
}
}

static TrackCache disk;
void initTrackCache(const std::wstring& directory) { disk.init(directory); }
void clearTrackCache() { disk.clear(); }

static std::unique_ptr<StereoStream> decode(const std::vector<BYTE>& bytes, const std::function<bool()>& selected) {
    ComPtr<IStream> memory;
    memory.Attach(SHCreateMemStream(bytes.data(),static_cast<UINT>(bytes.size())));
    if (!memory) throw std::bad_alloc();
    ComPtr<IMFByteStream> stream;
    check(MFCreateMFByteStreamOnStream(memory.Get(), &stream));
    ComPtr<IMFSourceReader> reader;
    check(MFCreateSourceReaderFromByteStream(stream.Get(), nullptr, &reader));
    const DWORD audio = MF_SOURCE_READER_FIRST_AUDIO_STREAM;
    check(reader->SetStreamSelection(MF_SOURCE_READER_ALL_STREAMS, FALSE));
    check(reader->SetStreamSelection(audio, TRUE));
    ComPtr<IMFMediaType> type;
    check(MFCreateMediaType(&type));
    WAVEFORMATEX format = {WAVE_FORMAT_PCM, 2, sampleRate, sampleRate*4, 4, 16, 0};
    check(MFInitMediaTypeFromWaveFormatEx(type.Get(), &format, sizeof(format)));
    check(reader->SetCurrentMediaType(audio, nullptr, type.Get()));
    std::vector<int16_t> pcm;
    unsigned blocks=0;
    for (;;) {
        if (blocks++%32==0 && !selected()) throw std::runtime_error("Queue changed");
        ComPtr<IMFSample> sample;
        DWORD flags = 0;
        check(reader->ReadSample(audio, 0, nullptr, &flags, nullptr, &sample));
        if (flags & (MF_SOURCE_READERF_ERROR | MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED))
            throw std::runtime_error("Unsupported audio format");
        if (flags & MF_SOURCE_READERF_ENDOFSTREAM) break;
        if (!sample) continue;
        ComPtr<IMFMediaBuffer> buffer;
        check(sample->ConvertToContiguousBuffer(&buffer));
        DWORD size;
        check(buffer->GetCurrentLength(&size));
        const auto oldSize = pcm.size();
        if (size % 4 || oldSize + size/2 > sampleRate*2*60*15)
            throw std::runtime_error("Invalid PCM or track over 15 minutes");
        if (!size) continue;
        pcm.resize(oldSize + size/2);
        BYTE* data;
        check(buffer->Lock(&data, nullptr, nullptr));
        std::memcpy(pcm.data()+oldSize, data, size);
        check(buffer->Unlock());
    }
    return std::make_unique<StereoStream>(std::move(pcm), sampleRate);
}

std::unique_ptr<StereoStream> loadTrack(const std::string& key, const std::function<bool()>& selected,
                                       const std::function<bool()>& persist) {
    if (persist()) {
        auto bytes=disk.read(key);
        if (!bytes.empty()) {
            try { return decode(bytes,selected); }
            catch (const std::exception&) { if (!selected()) throw; }
        }
    }
    auto bytes=download(key,selected);
    auto track=decode(bytes,selected);
    if (selected()) disk.store(key,bytes,persist);
    return track;
}
