import asyncio
import logging
import re
from functools import lru_cache

from openai import AsyncOpenAI

from backend.config import get_settings
from backend.models import GenerationVariant
from backend.services.audio_analyzer import AudioAnalysis, analyze_audio

logger = logging.getLogger(__name__)


@lru_cache
def _get_client() -> AsyncOpenAI:
    settings = get_settings()
    return AsyncOpenAI(
        base_url="https://openrouter.ai/api/v1",
        api_key=settings.openrouter_api_key,
    )


MULTI_EVALUATION_PROMPT = """\
You are an AI music generation parameter evaluator. Given a user's music request, the enhanced \
MusicGen prompt, and generation parameters for each variation, estimate which variation's \
parameters best match the user's intent.

IMPORTANT: You are evaluating parameter fitness, NOT actual audio quality. You cannot hear \
the generated audio. Your score reflects how well the generation settings align with the request.

How parameters affect output:
- Temperature 0.8: more coherent and predictable — suits structured genres (classical, jazz, pop)
- Temperature 1.0: balanced — good default
- Temperature 1.2: more creative/experimental — suits ambient, experimental, eclectic styles
- top_k 150: more focused — suits genre-specific music
- top_k 250: more variety — suits eclectic or fusion styles

Evaluate each variation on how well its parameters fit the requested genre, mood, and style. \
Write the reasoning as a short user-friendly explanation (no jargon, no mention of temperature/top_k). \
Focus on expected characteristics: coherence, energy, mood accuracy, genre fit.

Respond in this exact format (one line per variation, no other text):
VARIATION_0: score=N reasoning=Your one sentence here
VARIATION_1: score=N reasoning=Your one sentence here
VARIATION_2: score=N reasoning=Your one sentence here\
"""

SINGLE_EVALUATION_PROMPT = """\
You are an AI music generation parameter evaluator. Given a user's music request, the enhanced \
MusicGen prompt, and the generation parameters, estimate how well the output is likely to \
satisfy the user.

IMPORTANT: You are evaluating parameter fitness, NOT actual audio quality. You cannot hear \
the generated audio. Your score reflects how well the generation settings align with the request.

Consider:
- Does the enhanced prompt faithfully capture the desired genre, mood, and style?
- Are the generation parameters appropriate for this type of music?
- How likely is the result to sound as the user imagined?

Write the reasoning as a short user-friendly sentence (no technical jargon). \
Focus on expected characteristics: coherence, energy, mood accuracy, genre fit.

Respond in this exact format (one line, no other text):
VARIATION_0: score=N reasoning=Your one sentence here\
"""


_VARIATION_RE = re.compile(
    r"VARIATION_(\d+)\s*:\s*score\s*=\s*([0-9]+(?:\.[0-9]+)?)\s*(?:reasoning\s*=\s*(.+))?",
    re.IGNORECASE,
)


async def evaluate_variations(
    original_prompt: str,
    enhanced_prompt: str,
    variations: list[dict],
    requested_duration: float | None = None,
) -> list[GenerationVariant]:
    """Score variations using LLM-as-judge + audio analysis via OpenRouter.

    Combines parameter-to-prompt alignment (LLM) with actual audio validation
    (duration check, silence detection) for a hybrid score.
    """
    settings = get_settings()
    is_single = len(variations) == 1

    system_prompt = SINGLE_EVALUATION_PROMPT if is_single else MULTI_EVALUATION_PROMPT

    user_message = f"Original user prompt: {original_prompt}\n"
    user_message += f"Enhanced MusicGen prompt: {enhanced_prompt}\n\n"
    user_message += "Variations:\n"
    for i, v in enumerate(variations):
        params_str = ", ".join(f"{k}={val}" for k, val in v["params"].items())
        user_message += f"VARIATION_{i}: {params_str}\n"

    # Run LLM evaluation and audio analysis concurrently
    async def llm_evaluate():
        try:
            client = _get_client()
            response = await client.chat.completions.create(
                model=settings.openrouter_model,
                max_tokens=500,
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_message},
                ],
            )
            return response.choices[0].message.content.strip()
        except Exception as e:
            logger.warning("LLM evaluation failed: %s", e)
            return None

    async def analyze_all_audio():
        tasks = [analyze_audio(v["url"], requested_duration) for v in variations]
        return await asyncio.gather(*tasks)

    llm_result, analyses = await asyncio.gather(llm_evaluate(), analyze_all_audio())

    if llm_result:
        scored = _parse_evaluation(llm_result, variations)
    else:
        scored = _default_scoring(variations)

    # Apply audio analysis adjustments
    scored = _apply_audio_adjustments(scored, analyses)
    scored.sort(key=lambda x: x.score, reverse=True)
    return scored


def _parse_evaluation(text: str, variations: list[dict]) -> list[GenerationVariant]:
    """Parse the LLM evaluation response into scored variants."""
    # Parse all variation lines from the response
    parsed: dict[int, tuple[float, str]] = {}
    for line in text.strip().split("\n"):
        m = _VARIATION_RE.search(line)
        if m:
            idx = int(m.group(1))
            score = max(1.0, min(10.0, float(m.group(2))))
            reasoning = (m.group(3) or "").strip()
            parsed[idx] = (score, reasoning)

    scored = []
    for i, v in enumerate(variations):
        score, reasoning = parsed.get(i, (5.0, "Default score"))
        scored.append(
            GenerationVariant(
                url=v["url"],
                score=score,
                reasoning=reasoning or "Default score",
                params=v["params"],
            )
        )

    scored.sort(key=lambda x: x.score, reverse=True)
    return scored


def _apply_audio_adjustments(
    scored: list[GenerationVariant],
    analyses: list[AudioAnalysis],
) -> list[GenerationVariant]:
    """Adjust LLM scores based on actual audio analysis results."""
    adjusted = []
    for variant, analysis in zip(scored, analyses):
        score = variant.score
        reasoning_parts = [variant.reasoning]

        if analysis.error:
            # Can't analyze — keep LLM score as-is
            adjusted.append(variant)
            continue

        # Duration mismatch penalty (up to -2 points)
        if analysis.duration_match < 1.0:
            penalty = (1.0 - analysis.duration_match) * 2.0
            score -= penalty
            if analysis.actual_duration and analysis.requested_duration:
                reasoning_parts.append(
                    f"Duration: {analysis.actual_duration}s vs {analysis.requested_duration}s requested"
                )

        # Silence suspect penalty (-1.5 points)
        if analysis.silence_suspect:
            score -= 1.5
            reasoning_parts.append("Low audio density detected")

        score = max(1.0, min(10.0, round(score, 1)))
        adjusted.append(
            GenerationVariant(
                url=variant.url,
                score=score,
                reasoning=". ".join(reasoning_parts),
                params=variant.params,
            )
        )
    return adjusted


def _default_scoring(variations: list[dict]) -> list[GenerationVariant]:
    """Fallback: score by temperature proximity to 1.0 (balanced is best default)."""
    scored = []
    for v in variations:
        temp = v["params"].get("temperature", 1.0)
        score = 7.0 - abs(temp - 1.0) * 3
        scored.append(
            GenerationVariant(
                url=v["url"],
                score=round(score, 1),
                reasoning="Default scoring based on parameter balance",
                params=v["params"],
            )
        )
    scored.sort(key=lambda x: x.score, reverse=True)
    return scored
