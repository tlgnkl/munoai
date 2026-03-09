"""Audio analysis utilities for post-generation validation.

Downloads generated audio and checks:
- Actual duration vs requested duration
- Suspiciously small file size (potential silence indicator)
"""

import io
import logging
from dataclasses import dataclass

import httpx
from mutagen.mp3 import MP3

logger = logging.getLogger(__name__)

# Minimum expected bytes per second for a valid MP3 (~64kbps minimum)
MIN_BYTES_PER_SECOND = 8000


@dataclass
class AudioAnalysis:
    actual_duration: float | None = None
    requested_duration: float | None = None
    duration_match: float = 1.0  # 0.0-1.0 how close actual is to requested
    silence_suspect: bool = False  # True if file size suggests silence
    error: str | None = None


async def analyze_audio(url: str, requested_duration: float | None = None) -> AudioAnalysis:
    """Download audio from URL and analyze duration and basic quality signals."""
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            audio_data = resp.content

        file_size = len(audio_data)
        mp3 = MP3(io.BytesIO(audio_data))
        actual_duration = mp3.info.length

        # Duration match: 1.0 = perfect, lower = worse
        duration_match = 1.0
        if requested_duration and requested_duration > 0:
            ratio = actual_duration / requested_duration
            if ratio < 0.5 or ratio > 2.0:
                duration_match = 0.3
            elif ratio < 0.8 or ratio > 1.3:
                duration_match = 0.7
            else:
                duration_match = 1.0

        # Silence detection: check bytes-per-second ratio
        bytes_per_second = file_size / actual_duration if actual_duration > 0 else 0
        silence_suspect = bytes_per_second < MIN_BYTES_PER_SECOND

        return AudioAnalysis(
            actual_duration=round(actual_duration, 1),
            requested_duration=requested_duration,
            duration_match=duration_match,
            silence_suspect=silence_suspect,
        )
    except Exception as e:
        logger.warning("Audio analysis failed for %s: %s", url[:80], e)
        return AudioAnalysis(error=str(e))
