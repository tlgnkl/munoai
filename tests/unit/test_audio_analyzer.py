from unittest.mock import AsyncMock, MagicMock, patch

from backend.services.audio_analyzer import AudioAnalysis, analyze_audio


def _make_mp3_info(length: float, bitrate: int = 128000) -> MagicMock:
    """Create a mock MP3 info object."""
    info = MagicMock()
    info.length = length
    info.bitrate = bitrate
    return info


class TestAnalyzeAudio:
    @patch("backend.services.audio_analyzer.MP3")
    @patch("backend.services.audio_analyzer.httpx.AsyncClient")
    async def test_perfect_duration_match(self, mock_client_cls, mock_mp3_cls):
        mock_resp = MagicMock()
        mock_resp.content = b"\x00" * 100_000  # ~100KB
        mock_resp.raise_for_status = MagicMock()

        mock_client = AsyncMock()
        mock_client.get.return_value = mock_resp
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)
        mock_client_cls.return_value = mock_client

        mp3_instance = MagicMock()
        mp3_instance.info.length = 10.0
        mock_mp3_cls.return_value = mp3_instance

        result = await analyze_audio("https://example.com/a.mp3", requested_duration=10.0)

        assert result.actual_duration == 10.0
        assert result.requested_duration == 10.0
        assert result.duration_match == 1.0
        assert result.silence_suspect is False
        assert result.error is None

    @patch("backend.services.audio_analyzer.MP3")
    @patch("backend.services.audio_analyzer.httpx.AsyncClient")
    async def test_short_duration_penalty(self, mock_client_cls, mock_mp3_cls):
        mock_resp = MagicMock()
        mock_resp.content = b"\x00" * 50_000
        mock_resp.raise_for_status = MagicMock()

        mock_client = AsyncMock()
        mock_client.get.return_value = mock_resp
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)
        mock_client_cls.return_value = mock_client

        mp3_instance = MagicMock()
        mp3_instance.info.length = 3.0  # Very short vs 10s requested
        mock_mp3_cls.return_value = mp3_instance

        result = await analyze_audio("https://example.com/a.mp3", requested_duration=10.0)

        assert result.actual_duration == 3.0
        assert result.duration_match == 0.3  # ratio 0.3 < 0.5

    @patch("backend.services.audio_analyzer.MP3")
    @patch("backend.services.audio_analyzer.httpx.AsyncClient")
    async def test_moderate_duration_mismatch(self, mock_client_cls, mock_mp3_cls):
        mock_resp = MagicMock()
        mock_resp.content = b"\x00" * 80_000
        mock_resp.raise_for_status = MagicMock()

        mock_client = AsyncMock()
        mock_client.get.return_value = mock_resp
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)
        mock_client_cls.return_value = mock_client

        mp3_instance = MagicMock()
        mp3_instance.info.length = 7.0  # 70% of 10s requested
        mock_mp3_cls.return_value = mp3_instance

        result = await analyze_audio("https://example.com/a.mp3", requested_duration=10.0)

        assert result.duration_match == 0.7

    @patch("backend.services.audio_analyzer.MP3")
    @patch("backend.services.audio_analyzer.httpx.AsyncClient")
    async def test_silence_detection(self, mock_client_cls, mock_mp3_cls):
        mock_resp = MagicMock()
        mock_resp.content = b"\x00" * 500  # Very small file
        mock_resp.raise_for_status = MagicMock()

        mock_client = AsyncMock()
        mock_client.get.return_value = mock_resp
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)
        mock_client_cls.return_value = mock_client

        mp3_instance = MagicMock()
        mp3_instance.info.length = 10.0
        mock_mp3_cls.return_value = mp3_instance

        result = await analyze_audio("https://example.com/a.mp3", requested_duration=10.0)

        assert result.silence_suspect is True  # 500 / 10 = 50 bytes/sec

    @patch("backend.services.audio_analyzer.httpx.AsyncClient")
    async def test_network_error_returns_error(self, mock_client_cls):
        mock_client = AsyncMock()
        mock_client.get.side_effect = Exception("Network error")
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)
        mock_client_cls.return_value = mock_client

        result = await analyze_audio("https://example.com/a.mp3", requested_duration=10.0)

        assert result.error is not None
        assert "Network error" in result.error

    @patch("backend.services.audio_analyzer.MP3")
    @patch("backend.services.audio_analyzer.httpx.AsyncClient")
    async def test_no_requested_duration(self, mock_client_cls, mock_mp3_cls):
        mock_resp = MagicMock()
        mock_resp.content = b"\x00" * 100_000
        mock_resp.raise_for_status = MagicMock()

        mock_client = AsyncMock()
        mock_client.get.return_value = mock_resp
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)
        mock_client_cls.return_value = mock_client

        mp3_instance = MagicMock()
        mp3_instance.info.length = 10.0
        mock_mp3_cls.return_value = mp3_instance

        result = await analyze_audio("https://example.com/a.mp3", requested_duration=None)

        assert result.duration_match == 1.0  # No requested duration = no penalty


class TestAudioAnalysisDataclass:
    def test_default_values(self):
        a = AudioAnalysis()
        assert a.actual_duration is None
        assert a.requested_duration is None
        assert a.duration_match == 1.0
        assert a.silence_suspect is False
        assert a.error is None

    def test_with_error(self):
        a = AudioAnalysis(error="Timeout")
        assert a.error == "Timeout"
