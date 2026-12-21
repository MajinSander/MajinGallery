#pragma once
#include "pch.h"

#include <deque>
#include <mutex>

// Sound handed over by a capture card's own driver: 48 kHz stereo, written by the
// card's thread and read by the audio thread.
class AudioFeed
{
public:
    void Push(const std::vector<float>& samples)
    {
        std::lock_guard lock(m_mutex);
        m_queue.insert(m_queue.end(), samples.begin(), samples.end());
        if (std::ptrdiff_t(m_queue.size()) > kMax) // Nobody is reading: keep only what's recent
            m_queue.erase(m_queue.begin(), m_queue.end() - kMax);
    }

    std::vector<float> Take()
    {
        std::lock_guard lock(m_mutex);
        std::vector<float> out(m_queue.begin(), m_queue.end());
        m_queue.clear();
        return out;
    }

private:
    static constexpr std::ptrdiff_t kMax = 48000 / 5 * 2; // 200 ms

    std::mutex m_mutex;
    std::deque<float> m_queue;
};
