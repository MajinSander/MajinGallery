#pragma once
#include "pch.h"
#include "Display.h"
#include "Settings.h"
#include "Tonemapper.h"

// Decides how a picture is converted from the user's settings, the display the
// game is on and whether the game has shown HDR brightness.

// Paper white of the picture, in nits, which becomes SDR 100% white.
float PictureWhite(const Settings& settings, const DisplayInfo& display, bool contentIsHdr);

// Brightest level the picture can reach, in nits.
float PicturePeak(const Settings& settings, const DisplayInfo& display, bool contentIsHdr);

TonemapParams PictureParams(const Settings& settings, const DisplayInfo& display, bool contentIsHdr);
