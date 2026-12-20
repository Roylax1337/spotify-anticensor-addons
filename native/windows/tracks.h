#pragma once
#include "StereoStream.h"
#include <memory>
#include <string>

constexpr unsigned sampleRate = 48000;
// "h-1234" or "19-1234". The bridge never accepts a URL or a file name.
bool validSource(const std::string& key);
std::unique_ptr<StereoStream> loadTrack(const std::string& key);
