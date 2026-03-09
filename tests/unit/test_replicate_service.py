from unittest.mock import AsyncMock, MagicMock, patch

from backend.services.replicate_service import (
    generate_music,
    generate_variations,
    generate_vocal_variations,
)


class TestGenerateMusic:
    @patch("backend.services.replicate_service._get_client")
    async def test_returns_url_string(self, mock_get_client):
        mock_client = MagicMock()
        mock_client.async_run = AsyncMock(return_value="https://example.com/audio.mp3")
        mock_get_client.return_value = mock_client

        url = await generate_music("test prompt", duration=10)
        assert url == "https://example.com/audio.mp3"

    @patch("backend.services.replicate_service._get_client")
    async def test_returns_url_from_file_output(self, mock_get_client):
        mock_output = MagicMock()
        mock_output.url = "https://replicate.delivery/audio.mp3"
        mock_client = MagicMock()
        mock_client.async_run = AsyncMock(return_value=mock_output)
        mock_get_client.return_value = mock_client

        url = await generate_music("test prompt")
        assert url == "https://replicate.delivery/audio.mp3"

    @patch("backend.services.replicate_service._get_client")
    async def test_timeout_returns_empty(self, mock_get_client):
        import asyncio

        mock_client = MagicMock()
        mock_client.async_run = AsyncMock(side_effect=asyncio.TimeoutError())
        mock_get_client.return_value = mock_client

        url = await generate_music("test prompt")
        assert url is None

    @patch("backend.services.replicate_service._get_client")
    async def test_error_returns_none(self, mock_get_client):
        mock_client = MagicMock()
        mock_client.async_run = AsyncMock(side_effect=Exception("API error"))
        mock_get_client.return_value = mock_client

        url = await generate_music("test prompt")
        assert url is None


class TestGenerateVariations:
    @patch("backend.services.replicate_service.generate_music", new_callable=AsyncMock)
    async def test_single_variation(self, mock_gen):
        mock_gen.return_value = "https://example.com/audio.mp3"

        results = await generate_variations("test", duration=10, num_variations=1)
        assert len(results) == 1
        assert results[0]["url"] == "https://example.com/audio.mp3"
        assert "temperature" in results[0]["params"]

    @patch("backend.services.replicate_service.generate_music", new_callable=AsyncMock)
    async def test_multiple_variations(self, mock_gen):
        mock_gen.return_value = "https://example.com/audio.mp3"

        results = await generate_variations("test", duration=10, num_variations=3)
        assert len(results) == 3

    @patch("backend.services.replicate_service.generate_music", new_callable=AsyncMock)
    async def test_retries_on_failure(self, mock_gen):
        # First call fails, retry succeeds
        mock_gen.side_effect = ["", "https://example.com/audio.mp3"]

        results = await generate_variations("test", duration=10, num_variations=1)
        assert len(results) == 1
        assert mock_gen.call_count == 2

    @patch("backend.services.replicate_service.generate_music", new_callable=AsyncMock)
    async def test_skip_permanently_failed(self, mock_gen):
        # Both attempts fail
        mock_gen.return_value = ""

        results = await generate_variations("test", duration=10, num_variations=1)
        assert len(results) == 0


class TestGenerateVocalVariations:
    @patch("backend.services.replicate_service.generate_music_minimax", new_callable=AsyncMock)
    async def test_success(self, mock_minimax):
        mock_minimax.return_value = "https://example.com/vocal.mp3"

        results = await generate_vocal_variations("style prompt", "[Verse]\nHello")
        assert len(results) == 1
        assert results[0]["url"] == "https://example.com/vocal.mp3"
        assert results[0]["params"]["model"] == "minimax-music-2.5"

    @patch("backend.services.replicate_service.generate_music_minimax", new_callable=AsyncMock)
    async def test_empty_url(self, mock_minimax):
        mock_minimax.return_value = ""

        results = await generate_vocal_variations("style", "lyrics")
        assert len(results) == 0

    @patch("backend.services.replicate_service.generate_music_minimax", new_callable=AsyncMock)
    async def test_error(self, mock_minimax):
        mock_minimax.side_effect = Exception("MiniMax error")

        results = await generate_vocal_variations("style", "lyrics")
        assert len(results) == 0
