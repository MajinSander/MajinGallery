cmake_minimum_required(VERSION 3.20)
project(MajinStream VERSION 1.3.3 LANGUAGES CXX RC)

if(NOT MSVC)
    message(FATAL_ERROR "MajinStream uses C++/WinRT and needs the MSVC toolchain (Visual Studio 2022 or newer).")
endif()

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
# Static CRT so the .exe runs without the Visual C++ redistributable.
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

include(FetchContent)
FetchContent_Declare(imgui
    GIT_REPOSITORY https://github.com/ocornut/imgui.git
    GIT_TAG v1.91.9b
    GIT_SHALLOW TRUE)
FetchContent_MakeAvailable(imgui)

add_library(imgui STATIC
    ${imgui_SOURCE_DIR}/imgui.cpp
    ${imgui_SOURCE_DIR}/imgui_draw.cpp
    ${imgui_SOURCE_DIR}/imgui_tables.cpp
    ${imgui_SOURCE_DIR}/imgui_widgets.cpp
    ${imgui_SOURCE_DIR}/backends/imgui_impl_win32.cpp
    ${imgui_SOURCE_DIR}/backends/imgui_impl_dx11.cpp)
target_include_directories(imgui PUBLIC ${imgui_SOURCE_DIR} ${imgui_SOURCE_DIR}/backends)
target_compile_definitions(imgui PUBLIC IMGUI_DISABLE_OBSOLETE_FUNCTIONS UNICODE _UNICODE)

add_executable(MajinStream WIN32
    src/main.cpp
    src/App.cpp
    src/AudioPassthrough.cpp
    src/Capture.cpp
    src/CardCapture.cpp
    src/CardFrame.cpp
    src/Display.cpp
    src/Edid.cpp
    src/Gpu.cpp
    src/OutputWindow.cpp
    src/Panel.cpp
    src/Picture.cpp
    src/Settings.cpp
    src/SilentOutput.cpp
    src/Tonemapper.cpp
    src/app.rc
    src/app.manifest)

target_compile_definitions(MajinStream PRIVATE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN _WIN32_WINNT=0x0A00
    APP_VERSION="${PROJECT_VERSION}"
    APP_VERSION_NUMBERS=${PROJECT_VERSION_MAJOR},${PROJECT_VERSION_MINOR},${PROJECT_VERSION_PATCH},0)
target_compile_options(MajinStream PRIVATE /W4 /permissive- /utf-8 /EHsc /bigobj)
target_precompile_headers(MajinStream PRIVATE src/pch.h)
target_link_libraries(MajinStream PRIVATE
    imgui d3d11 dxgi d3dcompiler d2d1 dcomp dwrite dwmapi windowscodecs mmdevapi strmiids windowsapp shell32 user32 ole32 oleaut32 advapi32)

# Opt-in: requires Windows 11 and two active audio outputs; plays a quiet test tone.
option(HDR_HELPER_AUDIO_TESTS "Build the WASAPI hardware smoke test" OFF)
if(HDR_HELPER_AUDIO_TESTS)
    enable_testing()
    add_executable(AudioPassthroughSmoke tests/AudioPassthroughSmoke.cpp src/SilentOutput.cpp)
    target_compile_definitions(AudioPassthroughSmoke PRIVATE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN _WIN32_WINNT=0x0A00)
    target_compile_options(AudioPassthroughSmoke PRIVATE /W4 /permissive- /utf-8 /EHsc)
    target_link_libraries(AudioPassthroughSmoke PRIVATE mmdevapi windowsapp ole32 user32 advapi32 dwmapi)
    add_test(NAME AudioPassthroughSmoke COMMAND AudioPassthroughSmoke)
    set_tests_properties(AudioPassthroughSmoke PROPERTIES TIMEOUT 90)
    # The sound of a capture card, played by two virtual cables.
    add_executable(AudioCardTest tests/AudioCardTest.cpp src/AudioPassthrough.cpp src/SilentOutput.cpp)
    target_include_directories(AudioCardTest PRIVATE src)
    target_compile_definitions(AudioCardTest PRIVATE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN _WIN32_WINNT=0x0A00)
    target_compile_options(AudioCardTest PRIVATE /W4 /permissive- /utf-8 /EHsc)
    target_link_libraries(AudioCardTest PRIVATE mmdevapi windowsapp ole32 user32 advapi32 dwmapi)
    add_test(NAME AudioCardTest COMMAND AudioCardTest)
    set_tests_properties(AudioCardTest PROPERTIES TIMEOUT 60 RUN_SERIAL TRUE)
endif()

# Colour accuracy of the conversion, measured on real shader output (WARP is enough).
option(MAJINSTREAM_PICTURE_TESTS "Build the picture tests" OFF)
if(MAJINSTREAM_PICTURE_TESTS)
    enable_testing()
    add_executable(PictureTest tests/PictureTest.cpp src/CardFrame.cpp src/Display.cpp src/Edid.cpp src/Gpu.cpp src/Picture.cpp
        src/Settings.cpp src/Tonemapper.cpp)
    target_include_directories(PictureTest PRIVATE src)
    target_compile_definitions(PictureTest PRIVATE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN _WIN32_WINNT=0x0A00)
    target_compile_options(PictureTest PRIVATE /W4 /permissive- /utf-8 /EHsc /bigobj)
    target_precompile_headers(PictureTest PRIVATE src/pch.h)
    target_link_libraries(PictureTest PRIVATE d3d11 dxgi d3dcompiler windowsapp shell32 user32 ole32 advapi32)
    add_test(NAME PictureTest COMMAND PictureTest)
    set_tests_properties(PictureTest PROPERTIES TIMEOUT 90)
endif()

# A capture card made of code, for tests/CaptureSmoke.ps1.
option(MAJINSTREAM_TEST_CAMERA "Build the test capture card" OFF)
if(MAJINSTREAM_TEST_CAMERA)
    add_library(TestCamera SHARED tests/TestCamera.cpp tests/TestCamera.def)
    target_include_directories(TestCamera PRIVATE src)
    target_compile_definitions(TestCamera PRIVATE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN _WIN32_WINNT=0x0A00)
    target_compile_options(TestCamera PRIVATE /W4 /permissive- /utf-8 /EHsc /bigobj)
    target_precompile_headers(TestCamera PRIVATE src/pch.h)
    target_link_libraries(TestCamera PRIVATE strmiids windowsapp ole32 oleaut32 advapi32)
endif()
