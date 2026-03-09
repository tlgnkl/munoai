from unittest.mock import AsyncMock, MagicMock, patch

from backend.services.enhancer import enhance_prompt, enhance_vocals_prompt


class TestEnhancePrompt:
    @patch("backend.services.enhancer._get_client")
    async def test_returns_enhanced_text(self, mock_get_client):
        mock_client = AsyncMock()
        mock_response = MagicMock()
        mock_response.choices = [MagicMock()]
        mock_response.choices[0].message.content = "Enhanced: warm lo-fi beats with vinyl crackle"
        mock_client.chat.completions.create = AsyncMock(return_value=mock_response)
        mock_get_client.return_value = mock_client

        result = await enhance_prompt("chill beats", genre="lo-fi", mood="relaxing", duration=10)
        assert result == "Enhanced: warm lo-fi beats with vinyl crackle"

    @patch("backend.services.enhancer._get_client")
    async def test_fallback_on_error(self, mock_get_client):
        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(side_effect=Exception("API error"))
        mock_get_client.return_value = mock_client

        result = await enhance_prompt("chill beats")
        assert result == "chill beats"  # Falls back to raw prompt

    @patch("backend.services.enhancer._get_client")
    async def test_includes_genre_and_mood(self, mock_get_client):
        mock_client = AsyncMock()
        mock_response = MagicMock()
        mock_response.choices = [MagicMock()]
        mock_response.choices[0].message.content = "Enhanced prompt"
        mock_client.chat.completions.create = AsyncMock(return_value=mock_response)
        mock_get_client.return_value = mock_client

        await enhance_prompt("test", genre="jazz", mood="happy", duration=15)
        call_args = mock_client.chat.completions.create.call_args
        user_msg = call_args.kwargs["messages"][1]["content"]
        assert "jazz" in user_msg
        assert "happy" in user_msg
        assert "15" in user_msg


class TestEnhanceVocalsPrompt:
    @patch("backend.services.enhancer._get_client")
    async def test_parses_style_and_lyrics(self, mock_get_client):
        mock_client = AsyncMock()
        mock_response = MagicMock()
        mock_response.choices = [MagicMock()]
        mock_response.choices[0].message.content = (
            "STYLE: Upbeat pop with synth bass\n\nLYRICS:\n[Verse]\nHello world\n[Chorus]\nLa la la"
        )
        mock_client.chat.completions.create = AsyncMock(return_value=mock_response)
        mock_get_client.return_value = mock_client

        style, lyrics = await enhance_vocals_prompt("a pop song", genre="pop")
        assert style == "Upbeat pop with synth bass"
        assert "[Verse]" in lyrics
        assert "Hello world" in lyrics

    @patch("backend.services.enhancer._get_client")
    async def test_fallback_on_error(self, mock_get_client):
        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(side_effect=Exception("API error"))
        mock_get_client.return_value = mock_client

        style, lyrics = await enhance_vocals_prompt("a pop song", lyrics="my lyrics")
        assert style == "a pop song"
        assert lyrics == "my lyrics"

    @patch("backend.services.enhancer._get_client")
    async def test_fallback_no_lyrics(self, mock_get_client):
        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(side_effect=Exception("API error"))
        mock_get_client.return_value = mock_client

        style, lyrics = await enhance_vocals_prompt("a pop song")
        assert style == "a pop song"
        assert "[Verse]" in lyrics  # Default lyrics contain the prompt

    @patch("backend.services.enhancer._get_client")
    async def test_missing_style_section(self, mock_get_client):
        mock_client = AsyncMock()
        mock_response = MagicMock()
        mock_response.choices = [MagicMock()]
        mock_response.choices[0].message.content = "Just some text without sections"
        mock_client.chat.completions.create = AsyncMock(return_value=mock_response)
        mock_get_client.return_value = mock_client

        style, lyrics = await enhance_vocals_prompt("a pop song", lyrics="[Verse]\nHi")
        assert style == "a pop song"  # Falls back to user prompt
        assert lyrics == "[Verse]\nHi"  # Falls back to user lyrics

    @patch("backend.services.enhancer._get_client")
    async def test_empty_style_line(self, mock_get_client):
        mock_client = AsyncMock()
        mock_response = MagicMock()
        mock_response.choices = [MagicMock()]
        mock_response.choices[0].message.content = "STYLE:\n\nLYRICS:\n[Verse]\nTest"
        mock_client.chat.completions.create = AsyncMock(return_value=mock_response)
        mock_get_client.return_value = mock_client

        style, lyrics = await enhance_vocals_prompt("a pop song")
        assert style == "a pop song"  # Empty style line -> fallback
