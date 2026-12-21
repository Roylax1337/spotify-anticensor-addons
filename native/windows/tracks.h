#pragma once
#include "StereoStream.h"
#include <memory>
#include <functional>
#include <stdexcept>
#include <string>

constexpr unsigned sampleRate = 48000;
// "h-1234" or "19-1234". The bridge never accepts a URL or a file name.
bool validSource(const std::string& key);
struct TemporaryDownloadError : std::runtime_error {
    using std::runtime_error::runtime_error;
};
void initTrackCache(const std::wstring& directory);
void clearTrackCache();
std::unique_ptr<StereoStream> loadTrack(const std::string& key, const std::function<bool()>& selected,
                                       const std::function<bool()>& persist);
