#define NOMINMAX
#include <winsock2.h>
#include <windows.h>
#include <mfapi.h>
#include <array>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <fstream>
#include <map>
#include <set>
#include <mutex>
#include <sstream>
#include <thread>
#include "Engine.h"

namespace {
constexpr unsigned port=43817;
constexpr uint64_t lease=1500;
std::mutex guard;
std::condition_variable changed;
Command current;
Status status=Status::idle;
std::map<std::string,std::shared_ptr<StereoStream>> cache;
bool stopping=false, clearRequested=false;
uint64_t cacheRevision=0;

bool fresh() {
    return !stopping && current.serial && GetTickCount64()-current.received<lease;
}

// Two bounded workers let a queue change start the new current request
// even if an obsolete prefetch is waiting on HTTP. Decode each key once.
std::set<std::string> loading;
struct Retry { unsigned count=0; uint64_t after=0; };
std::map<std::string,Retry> retries;
bool wanted(const std::string& key) {
    return !stopping && !key.empty() && ((fresh() && key==current.source) ||
        (key==current.next && GetTickCount64()-current.received<6500));
}

void decoder() {
    CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    std::unique_lock lock(guard);
    while (!stopping) {
        if (clearRequested) {
            clearRequested=false;
            lock.unlock();
            clearTrackCache();
            lock.lock();
            continue;
        }
        for (auto it=cache.begin(); it!=cache.end();) {
            if (!wanted(it->first)) it=cache.erase(it);
            else ++it;
        }
        for (auto it=retries.begin(); it!=retries.end();) {
            if (!wanted(it->first)) it=retries.erase(it);
            else ++it;
        }
        // Give the active track priority over speculative work.
        std::string key=fresh() && !current.source.empty() && !cache.count(current.source)
            ? current.source : current.next;
        auto retry=retries.find(key);
        if (!wanted(key) || cache.count(key) || loading.count(key) ||
            (retry!=retries.end() && GetTickCount64()<retry->second.after)) {
            changed.wait_for(lock,std::chrono::milliseconds(500));
            continue;
        }
        loading.insert(key);
        const auto revision=cacheRevision;
        lock.unlock();
        std::shared_ptr<StereoStream> song;
        bool temporary=false, cancelled=false;
        try {
            song=loadTrack(key,[&]{
                std::lock_guard check(guard);
                cancelled=!wanted(key);
                return !cancelled;
            },[&]{
                std::lock_guard check(guard);
                return current.diskCache && revision==cacheRevision && !clearRequested;
            });
        } catch (const TemporaryDownloadError&) { temporary=true; }
          catch (const std::exception&) {}
        lock.lock();
        loading.erase(key);
        if (!cancelled && wanted(key)) {
            auto& attempt=retries[key];
            constexpr unsigned delays[]={2000,8000,30000};
            if (temporary && attempt.count<3) {
                attempt.after=GetTickCount64()+delays[attempt.count++];
            } else {
                retries.erase(key);
                cache[key]=std::move(song);
            }
        }
        changed.notify_all();
    }
    lock.unlock();
    CoUninitialize();
}

void playback() {
    CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    std::unique_lock lock(guard);
    uint64_t processed=0;
    ResumeState saved;
    while (!stopping) {
        changed.wait(lock,[&]{
            return stopping || (fresh() && current.epoch!=processed && !current.source.empty()
                                && cache.count(current.source));
        });
        if (stopping) break;
        Command first=current;
        processed=first.epoch;
        auto stream=cache.at(first.source);
        if (!stream) { status=Status::decodeError; continue; }
        lock.unlock();
        Status phase=Status::searching;
        auto poll=[&](Command& command,Status next) {
            std::lock_guard update(guard);
            if (!fresh() || first.epoch!=current.epoch || first.source!=current.source) return false;
            command=current;
            phase=status=next;
            return true;
        };
        try { render(*stream,first,poll,saved); }
        catch (const std::exception&) {
            poll(first,phase==Status::searching ? Status::captureError : Status::deviceError);
        }
        lock.lock();
    }
    lock.unlock();
    CoUninitialize();
}

std::string handle(const std::string& body,const std::string& secret) {
    if (body==secret+" clear-cache") {
        std::lock_guard lock(guard);
        ++cacheRevision;
        clearRequested=true;
        changed.notify_all();
        return "queued";
    }
    std::istringstream input(body);
    Command cmd;
    std::string token,extra;
    if (!(input>>token>>cmd.serial>>cmd.epoch>>cmd.source>>cmd.next>>cmd.positionMs>>cmd.muted>>cmd.level)
        || token!=secret || !cmd.serial || !cmd.epoch || cmd.positionMs>86400000
        || !std::isfinite(cmd.level) || cmd.level<0 || cmd.level>4) return {};
    // Keep the original eight-field installer probe and old clients valid.
    if (input>>extra) {
        if (extra!="sync2" || !(input>>cmd.session>>cmd.reference>>cmd.transientPair) ||
            !std::isfinite(cmd.reference) || cmd.reference<0 || cmd.reference>1) return {};
        if (input>>extra) {
            if ((extra!="disk" && extra!="memory") || (cmd.source!="-" && !cmd.session)) return {};
            cmd.diskCache=extra=="disk";
            if (input>>extra) return {};
        }
    }
    for (auto key:{&cmd.source,&cmd.next}) {
        if (*key=="-") key->clear();
        else if (!validSource(*key)) return {};
    }
    cmd.received=GetTickCount64();
    std::lock_guard update(guard);
    if (cmd.serial<=current.serial && fresh()) return "stale";
    if (!fresh() || cmd.epoch!=current.epoch || cmd.source!=current.source) {
        if (cmd.muted || (cmd.epoch==current.epoch && !cmd.source.empty())) return "reset";
        status=cmd.source.empty()?Status::idle:Status::loading;
        auto found=cache.find(cmd.source);
        if (found!=cache.end()) {
            cmd.warm=bool(found->second);
            if (!cmd.warm) cache.erase(found); // A later explicit retry may fetch again.
        }
    } else {
        if (cmd.session!=current.session || cmd.transientPair!=current.transientPair) return "reset";
        cmd.warm=current.warm;
    }
    current=cmd;
    changed.notify_all();
    static const char* names[]={"idle","loading","searching","ready","live","unavailable","ended","error",
        "no-session","no-samples","silent","capture-error","device-error","decode-error","handoff-error","output-changed"};
    return names[static_cast<int>(status)];
}

struct Socket {
    SOCKET id;
    ~Socket() { if (id!=INVALID_SOCKET) closesocket(id); }
};

// Plain text, finite grammar, no file paths, URLs or recorded audio on the wire.
void serve(SOCKET client,const std::string& secret) {
    DWORD timeout=250;
    setsockopt(client,SOL_SOCKET,SO_RCVTIMEO,reinterpret_cast<char*>(&timeout),sizeof(timeout));
    setsockopt(client,SOL_SOCKET,SO_SNDTIMEO,reinterpret_cast<char*>(&timeout),sizeof(timeout));
    std::string data;
    auto read=[&] {
        char part[2048];
        int n=recv(client,part,sizeof(part),0);
        if (n<=0 || data.size()+n>8192) return false;
        data.append(part,n);
        return true;
    };
    while (data.find("\r\n\r\n")==std::string::npos) if (!read()) return;
    const auto start=data.find("\r\n\r\n")+4;
    std::istringstream lines(data.substr(0,start));
    std::string line,origin;
    std::getline(lines,line);
    const bool options=line=="OPTIONS /v1 HTTP/1.1\r";
    if (!options && line!="POST /v1 HTTP/1.1\r") return;
    size_t length=0;
    while (std::getline(lines,line)) {
        if (!line.empty() && line.back()=='\r') line.pop_back();
        if (!_strnicmp(line.c_str(),"Origin: ",8)) origin=line.substr(8);
        if (!_strnicmp(line.c_str(),"Content-Length: ",16)) length=std::stoul(line.substr(16));
    }
    if (origin!="https://xpui.app.spotify.com" && origin!="https://zlink.app.spotify.com" &&
        origin!="https://xpui.spotify.com") return;
    if (length>256) return;
    while (data.size()<start+length) if (!read()) return;
    auto reply=options?"ok":handle(data.substr(start,length),secret);
    if (reply.empty()) return;
    std::string response="HTTP/1.1 200 OK\r\nAccess-Control-Allow-Origin: "+origin+
        "\r\nAccess-Control-Allow-Methods: POST, OPTIONS\r\nAccess-Control-Allow-Private-Network: true"
        "\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: "+
        std::to_string(reply.size())+"\r\n\r\n"+reply;
    send(client,response.data(),static_cast<int>(response.size()),0);
}

int run() {
    wchar_t file[32768];
    const auto size=GetModuleFileNameW(nullptr,file,32768);
    if (!size || size>=32768) return 1;
    std::wstring path(file,size);
    path.resize(path.find_last_of(L'\\')+1);
    initTrackCache(path);
    std::ifstream config((path+L"pair.txt").c_str());
    std::string secret;
    if (!(config>>secret) || secret.size()!=32) return 2;
    config.close();
    Socket server{socket(AF_INET,SOCK_STREAM,IPPROTO_TCP)};
    BOOL exclusive=TRUE;
    setsockopt(server.id,SOL_SOCKET,SO_EXCLUSIVEADDRUSE,reinterpret_cast<char*>(&exclusive),sizeof(exclusive));
    sockaddr_in local{};
    local.sin_family=AF_INET;
    local.sin_port=htons(port);
    local.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
    if (bind(server.id,reinterpret_cast<sockaddr*>(&local),sizeof(local)) || listen(server.id,4)) return 3;
    std::thread loader(decoder),spare(decoder),audio(playback);
    for (;;) {
        Socket client{accept(server.id,nullptr,nullptr)};
        if (client.id==INVALID_SOCKET) break;
        try { serve(client.id,secret); } catch (const std::exception&) {}
    }
    { std::lock_guard lock(guard); stopping=true; }
    changed.notify_all();
    audio.join();
    loader.join();
    spare.join();
    return 0;
}
}

int WINAPI WinMain(HINSTANCE,HINSTANCE,LPSTR,int) {
    WSADATA data{};
    if (WSAStartup(MAKEWORD(2,2),&data)) return 1;
    if (FAILED(CoInitializeEx(nullptr,COINIT_MULTITHREADED))) return 1;
    if (FAILED(MFStartup(MF_VERSION))) return 1;
    int result=run();
    MFShutdown();
    CoUninitialize();
    WSACleanup();
    return result;
}
