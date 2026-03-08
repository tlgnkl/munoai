import logging
from functools import lru_cache
from typing import Optional

from openai import AsyncOpenAI

from backend.config import get_settings

logger = logging.getLogger(__name__)


@lru_cache
def _get_client() -> AsyncOpenAI:
    settings = get_settings()
    return AsyncOpenAI(
        base_url="https://openrouter.ai/api/v1",
        api_key=settings.openrouter_api_key,
    )

SYSTEM_PROMPT = """\
You are a music prompt engineer. Your job is to convert casual user descriptions \
into optimized prompts for Meta's MusicGen AI model.

MusicGen responds best to prompts that include:
- Specific instrument names (e.g., "Rhodes piano", "fingerpicked acoustic guitar", "brush drums")
- Tempo/BPM references (e.g., "90 BPM", "slow tempo")
- Genre + subgenre (e.g., "downtempo chillhop", "progressive house")
- Rich mood adjectives (not just "happy" but "warm, inviting, nostalgic, sun-drenched")
- Production style references (e.g., "lo-fi with vinyl crackle", "polished studio mix", "live recording feel")
- Duration awareness (shorter tracks need simpler arrangements)

Rules:
- Output ONLY the enhanced prompt — no explanations, no markdown, no quotes
- Keep the enhanced prompt under 200 words
- Preserve the user's core intent — don't change the genre or mood they asked for
- If the user mentions specific instruments, keep them
- Add musical detail that makes the generation more specific and higher quality\
"""


async def enhance_prompt(
    user_prompt: str,
    genre: Optional[str] = None,
    mood: Optional[str] = None,
    duration: int = 10,
) -> str:
    """Enhance a casual user prompt into a MusicGen-optimized prompt via OpenRouter."""
    settings = get_settings()

    user_message = f"User request: {user_prompt}"
    if genre:
        user_message += f"\nGenre preference: {genre}"
    if mood:
        user_message += f"\nMood: {mood}"
    user_message += f"\nTrack duration: {duration} seconds"

    try:
        client = _get_client()
        response = await client.chat.completions.create(
            model=settings.openrouter_model,
            max_tokens=300,
            messages=[
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": user_message},
            ],
        )
        enhanced = response.choices[0].message.content.strip()
        logger.info("Enhanced prompt: %s -> %s", user_prompt[:50], enhanced[:80])
        return enhanced
    except Exception as e:
        logger.warning("Prompt enhancement failed, using raw prompt: %s", e)
        return user_prompt
