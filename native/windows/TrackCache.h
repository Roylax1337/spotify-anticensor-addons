#pragma once
#include <windows.h>
#include <algorithm>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <vector>
#include "tracks.h"

// Decoder threads only. Cache compressed community replacements, never
// loopback buffers. No file names or paths are accepted from the client.
class TrackCache {
    using Path=std::filesystem::path;
    static constexpr uint64_t limit=256ull*1024*1024;
    Path folder;
    std::mutex guard;

    bool ready() const {
        if (folder.empty()) return false;
        const DWORD attr=GetFileAttributesW(folder.c_str());
        return attr!=INVALID_FILE_ATTRIBUTES && (attr&FILE_ATTRIBUTE_DIRECTORY) &&
               !(attr&FILE_ATTRIBUTE_REPARSE_POINT);
    }
    static bool regular(const Path& file) {
        const DWORD attr=GetFileAttributesW(file.c_str());
        return attr!=INVALID_FILE_ATTRIBUTES &&
               !(attr&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT));
    }
    bool makeRoom(uint64_t bytes) {
        using namespace std::filesystem;
        struct Entry { Path file; file_time_type modified; uint64_t size; };
        std::vector<Entry> list;
        uint64_t used=0;
        for (const auto& entry: directory_iterator(folder)) {
            const auto& file=entry.path();
            if ((file.extension()!=L".ac2" && file.extension()!=L".partial") ||
                !validSource(file.stem().string()) || !regular(file)) continue;
            const auto size=entry.file_size();
            list.push_back({file,entry.last_write_time(),size});
            used+=size;
        }
        std::sort(list.begin(),list.end(),[](const Entry& a,const Entry& b){return a.modified<b.modified;});
        for (const auto& e:list) {
            if (used+bytes<=limit && bytes) break;
            if (DeleteFileW(e.file.c_str())) used-=e.size;
        }
        return bytes ? used+bytes<=limit : used==0;
    }
public:
    void init(const std::wstring& directory) { folder=Path(directory)/L"replacements-v1"; }

    std::vector<BYTE> read(const std::string& key) try {
        std::lock_guard lock(guard);
        if (!validSource(key) || !ready()) return {};
        const auto file=folder/(key+".ac2");
        if (!regular(file)) return {};
        const auto size=std::filesystem::file_size(file);
        if (!size || size>40*1024*1024) return {};
        std::ifstream input(file,std::ios::binary);
        std::vector<BYTE> bytes(size);
        if (!input.read(reinterpret_cast<char*>(bytes.data()),size)) return {};
        input.close();
        std::error_code ec;
        std::filesystem::last_write_time(file,std::filesystem::file_time_type::clock::now(),ec);
        return bytes;
    } catch (const std::exception&) { return {}; }

    void store(const std::string& key,const std::vector<BYTE>& bytes,
               const std::function<bool()>& persist) try {
        std::lock_guard lock(guard);
        if (!persist() || folder.empty() || !validSource(key) || bytes.empty() || bytes.size()>40*1024*1024) return;
        CreateDirectoryW(folder.c_str(),nullptr);
        if (!ready() || !makeRoom(bytes.size())) return;
        const auto temp=folder/(key+".partial"), file=folder/(key+".ac2");
        if (regular(temp)) DeleteFileW(temp.c_str());
        HANDLE out=CreateFileW(temp.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);
        if (out==INVALID_HANDLE_VALUE) return;
        DWORD written=0;
        bool ok=WriteFile(out,bytes.data(),static_cast<DWORD>(bytes.size()),&written,nullptr) && written==bytes.size();
        CloseHandle(out);
        if (!ok || !MoveFileExW(temp.c_str(),file.c_str(),MOVEFILE_REPLACE_EXISTING))
            DeleteFileW(temp.c_str());
    } catch (const std::exception&) { /* Playback is independent of disk space. */ }

    void clear() try {
        std::lock_guard lock(guard);
        if (ready()) makeRoom(0);
    } catch (const std::exception&) {}
};
