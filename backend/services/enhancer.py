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


VOCALS_SYSTEM_PROMPT = """\
You are a songwriter and music producer. Your job is to prepare a style description \
and structured lyrics for MiniMax Music AI, which generates songs with vocals.

You will receive a user's song description and optionally their draft lyrics.

Output format — respond with EXACTLY two sections separated by a blank line:
1. First line: STYLE: followed by a concise style description (genre, tempo, vocal style, \
instrumentation, mood — max 200 chars)
2. Then a blank line, then LYRICS: on its own line, then the structured lyrics using tags:
   [Intro], [Verse], [Chorus], [Bridge], [Outro]

Rules:
- If the user provides lyrics, format them with proper section tags and fix obvious issues
- If no lyrics provided, write original lyrics that match the described theme/mood/genre
- Match the language of the user's input (if Russian, write in Russian etc.)
- Keep lyrics under 3000 characters total
- For short songs (5-10s): just [Verse] or [Chorus] — 4-8 lines
- For medium songs (10-20s): [Verse] + [Chorus] — 8-16 lines
- For longer songs (20-30s): [Verse] + [Chorus] + [Verse] or add [Bridge]
- Output ONLY the two sections — no explanations\
"""


async def enhance_vocals_prompt(
    user_prompt: str,
    lyrics: Optional[str] = None,
    genre: Optional[str] = None,
    mood: Optional[str] = None,
    duration: int = 10,
) -> tuple[str, str]:
    """Enhance prompt for vocal generation. Returns (style_prompt, lyrics)."""
    settings = get_settings()

    user_message = f"Song description: {user_prompt}"
    if genre:
        user_message += f"\nGenre: {genre}"
    if mood:
        user_message += f"\nMood: {mood}"
    user_message += f"\nTarget duration: {duration} seconds"
    if lyrics:
        user_message += f"\n\nUser's draft lyrics:\n{lyrics}"
    else:
        user_message += "\n\nNo lyrics provided — please write original lyrics."

    try:
        client = _get_client()
        response = await client.chat.completions.create(
            model=settings.openrouter_model,
            max_tokens=800,
            messages=[
                {"role": "system", "content": VOCALS_SYSTEM_PROMPT},
                {"role": "user", "content": user_message},
            ],
        )
        text = response.choices[0].message.content.strip()

        # Parse STYLE: and LYRICS: sections with safe fallbacks
        style_prompt = user_prompt
        final_lyrics = lyrics or ""

        try:
            if "STYLE:" in text:
                style_line = text.split("STYLE:", 1)[1].split("\n")[0].strip()
                if style_line:
                    style_prompt = style_line
        except (IndexError, ValueError):
            logger.warning("Failed to parse STYLE: from vocals response, using raw prompt")

        try:
            if "LYRICS:" in text:
                lyrics_part = text.split("LYRICS:", 1)[1].strip()
                if lyrics_part:
                    final_lyrics = lyrics_part
        except (IndexError, ValueError):
            logger.warning("Failed to parse LYRICS: from vocals response, using user lyrics")

        logger.info("Vocals enhanced: style=%s, lyrics=%d chars",
                     style_prompt[:60], len(final_lyrics))
        return style_prompt, final_lyrics
    except Exception as e:
        logger.warning("Vocals enhancement failed: %s", e)
        default_lyrics = lyrics or f"[Verse]\n{user_prompt}"
        return user_prompt, default_lyrics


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
