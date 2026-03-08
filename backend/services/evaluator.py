import logging

from openai import AsyncOpenAI

from backend.config import get_settings
from backend.models import GenerationVariant

logger = logging.getLogger(__name__)

_client: AsyncOpenAI | None = None


def _get_client() -> AsyncOpenAI:
    global _client
    if _client is None:
        settings = get_settings()
        _client = AsyncOpenAI(
            base_url="https://openrouter.ai/api/v1",
            api_key=settings.openrouter_api_key,
        )
    return _client

MULTI_EVALUATION_PROMPT = """\
You are a music quality evaluator. You will be given a music generation prompt and \
a list of generation variations with their parameters (temperature, top_k).

Your job is to predict which variation likely produced the best result based on the \
relationship between the prompt's musical characteristics and the generation parameters.

Guidelines:
- Lower temperature (0.8) produces more coherent, predictable music — better for \
  structured genres (classical, jazz standards, pop), calm/relaxing moods, and simple arrangements
- Medium temperature (1.0) is balanced — good default for most genres
- Higher temperature (1.2) produces more creative/experimental output — better for \
  ambient, experimental, psychedelic, or when the prompt asks for something unusual
- Lower top_k (150) constrains choices more — better for focused, genre-specific music
- Higher top_k (250) allows more variety — better for eclectic or fusion styles

For each variation, provide:
1. A score from 1-10 (integer)
2. A brief reasoning (one sentence)

Respond in this exact format (one line per variation, no other text):
VARIATION_0: score=N reasoning=Your one sentence here
VARIATION_1: score=N reasoning=Your one sentence here
VARIATION_2: score=N reasoning=Your one sentence here\
"""

SINGLE_EVALUATION_PROMPT = """\
You are a music quality evaluator. You will be given a user's original music request, \
the enhanced MusicGen prompt that was generated from it, and the generation parameters used.

Evaluate how well the enhanced prompt and parameters match the user's intent. Consider:
- Does the enhanced prompt faithfully capture the user's desired genre, mood, and style?
- Are the generation parameters (temperature, top_k) appropriate for this type of music?
- How likely is the output to satisfy the user's request?

Provide:
1. A score from 1-10 (integer)
2. A brief reasoning (one sentence explaining the score)

Respond in this exact format (one line, no other text):
VARIATION_0: score=N reasoning=Your one sentence here\
"""


async def evaluate_variations(
    original_prompt: str,
    enhanced_prompt: str,
    variations: list[dict],
) -> list[GenerationVariant]:
    """Score variations using LLM-as-judge via OpenRouter."""
    settings = get_settings()
    is_single = len(variations) == 1

    system_prompt = SINGLE_EVALUATION_PROMPT if is_single else MULTI_EVALUATION_PROMPT

    user_message = f"Original user prompt: {original_prompt}\n"
    user_message += f"Enhanced MusicGen prompt: {enhanced_prompt}\n\n"
    user_message += "Variations:\n"
    for i, v in enumerate(variations):
        user_message += f"VARIATION_{i}: temperature={v['params']['temperature']}, top_k={v['params']['top_k']}\n"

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
        evaluation_text = response.choices[0].message.content.strip()
        return _parse_evaluation(evaluation_text, variations)
    except Exception as e:
        logger.warning("Evaluation failed, returning variations with default scores: %s", e)
        return _default_scoring(variations)


def _parse_evaluation(text: str, variations: list[dict]) -> list[GenerationVariant]:
    """Parse the LLM evaluation response into scored variants."""
    scored = []
    lines = text.strip().split("\n")

    for i, v in enumerate(variations):
        score = 5.0
        reasoning = "Default score"

        for line in lines:
            if f"VARIATION_{i}" in line:
                try:
                    score_part = line.split("score=")[1]
                    score = max(1.0, min(10.0, float(score_part.split()[0].strip(","))))
                    reasoning_part = line.split("reasoning=")[1] if "reasoning=" in line else ""
                    reasoning = reasoning_part.strip()
                except (IndexError, ValueError):
                    pass
                break

        scored.append(
            GenerationVariant(
                url=v["url"],
                score=score,
                reasoning=reasoning,
                params=v["params"],
            )
        )

    scored.sort(key=lambda x: x.score, reverse=True)
    return scored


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
