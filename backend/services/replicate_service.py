import asyncio
import logging

import replicate as replicate_sdk

from backend.config import get_settings

logger = logging.getLogger(__name__)

_client: replicate_sdk.Client | None = None

MODEL_VERSION_MAP = {
    "large": "stereo-large",
    "medium": "large",
}

# Replicate requires explicit version for async_run in SDK 1.0+
MUSICGEN_REF = "meta/musicgen:671ac645ce5e552cc63a54a2bbff63fcf798043055d2dac5fc9e36a837eedcfb"
MINIMAX_REF = "minimax/music-2.5:671479498076193e8197f6c906cc2ea24daf83412e177144d4c678f47066290f"


def _get_client() -> replicate_sdk.Client:
    global _client
    if _client is None:
        settings = get_settings()
        _client = replicate_sdk.Client(api_token=settings.replicate_api_token)
    return _client


async def generate_music(
    prompt: str,
    duration: int = 10,
    temperature: float = 1.0,
    top_k: int = 250,
    model_quality: str = "large",
) -> str:
    """Generate a single music track via MusicGen on Replicate. Returns audio URL."""
    client = _get_client()
    model_version = MODEL_VERSION_MAP.get(model_quality, "stereo-large")
    try:
        output = await asyncio.wait_for(
            client.async_run(
                MUSICGEN_REF,
                input={
                    "prompt": prompt,
                    "model_version": model_version,
                    "output_format": "mp3",
                    "duration": duration,
                    "temperature": temperature,
                    "top_k": top_k,
                    "normalization_strategy": "peak",
                },
            ),
            timeout=120,
        )
    except asyncio.TimeoutError:
        logger.error("Replicate generation timed out after 120s for prompt: %s", prompt[:50])
        return ""
    except Exception as e:
        logger.error("Replicate generation error: %s %s", type(e).__name__, e)
        return ""
    url = (output.url if hasattr(output, "url") else None) or str(output)
    logger.info("Generated audio (%s): %s", model_version, url)
    return url


async def generate_music_minimax(
    prompt: str,
    lyrics: str,
) -> str:
    """Generate a song with vocals via MiniMax Music 2.5 on Replicate."""
    client = _get_client()
    try:
        output = await asyncio.wait_for(
            client.async_run(
                MINIMAX_REF,
                input={
                    "prompt": prompt,
                    "lyrics": lyrics,
                    "audio_format": "mp3",
                    "sample_rate": 44100,
                    "bitrate": 256000,
                },
            ),
            timeout=600,  # MiniMax cold start can take 5+ minutes
        )
        url = (output.url if hasattr(output, "url") else None) or str(output)
        logger.info("Generated vocal track (MiniMax): %s", url)
        return url
    except asyncio.TimeoutError:
        logger.error("MiniMax generation timed out after 600s")
        return ""


async def generate_vocal_variations(
    prompt: str,
    lyrics: str,
    num_variations: int = 1,
) -> list[dict]:
    """Generate vocal track variations. MiniMax has no temp/top_k knobs,
    so we vary the style prompt slightly for multiple variations."""
    # For vocals, always generate 1 variation (model is deterministic with same lyrics)
    try:
        url = await generate_music_minimax(prompt=prompt, lyrics=lyrics)
        if url:
            return [{"url": url, "params": {"model": "minimax-music-2.5", "type": "vocals"}}]
    except Exception as e:
        logger.error("Vocal generation failed: %s", e)
    return []


async def generate_variations(
    prompt: str,
    duration: int = 10,
    num_variations: int = 1,
    model_quality: str = "large",
) -> list[dict]:
    """Generate variations sequentially (Replicate limits concurrent predictions).
    Retries each failed variation once before moving on."""
    param_sets = [
        {"temperature": 1.0, "top_k": 250},
        {"temperature": 0.8, "top_k": 150},
        {"temperature": 1.2, "top_k": 250},
    ][:num_variations]

    results = []
    for params in param_sets:
        url = await generate_music(
            prompt=prompt,
            duration=duration,
            temperature=params["temperature"],
            top_k=params["top_k"],
            model_quality=model_quality,
        )
        if not url:
            logger.warning("Variation %s failed, retrying in 3s...", params)
            await asyncio.sleep(3)
            url = await generate_music(
                prompt=prompt,
                duration=duration,
                temperature=params["temperature"],
                top_k=params["top_k"],
                model_quality=model_quality,
            )
        if url:
            results.append({"url": url, "params": params})
        else:
            logger.error("Variation %s failed after retry", params)

    return results
