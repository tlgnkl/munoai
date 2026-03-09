from unittest.mock import AsyncMock, patch

import pytest

from backend.models import GenerationVariant, JobStatus
from backend.services import job_manager


@pytest.fixture(autouse=True)
def clean_jobs():
    job_manager._jobs.clear()
    yield
    job_manager._jobs.clear()


@pytest.fixture(autouse=True)
def mock_db_save():
    """Mock save_job to avoid SQLite in tests."""
    with patch("backend.services.job_manager.save_job", new_callable=AsyncMock):
        yield


class TestInstrumentalPipeline:
    @patch("backend.main.evaluate_variations", new_callable=AsyncMock)
    @patch("backend.main.generate_variations", new_callable=AsyncMock)
    @patch("backend.main.enhance_prompt", new_callable=AsyncMock)
    async def test_full_pipeline(self, mock_enhance, mock_generate, mock_evaluate):
        from backend.main import run_pipeline

        mock_enhance.return_value = "Enhanced prompt"
        mock_generate.return_value = [
            {"url": "https://example.com/a.mp3", "params": {"temperature": 1.0, "top_k": 250}}
        ]
        mock_evaluate.return_value = [
            GenerationVariant(url="https://example.com/a.mp3", score=8.0, reasoning="Good", params={})
        ]

        job_id = job_manager.create_job(
            prompt="test prompt",
            duration=10,
            genre="jazz",
            mood="happy",
            user_id="user_1",
        )

        await run_pipeline(job_id)

        job = job_manager.get_raw_job(job_id)
        assert job["status"] == JobStatus.COMPLETE
        assert job["enhanced_prompt"] == "Enhanced prompt"
        assert job["result"] is not None
        assert job["result"].best.url == "https://example.com/a.mp3"

    @patch("backend.main.evaluate_variations", new_callable=AsyncMock)
    @patch("backend.main.generate_variations", new_callable=AsyncMock)
    async def test_pipeline_without_enhance(self, mock_generate, mock_evaluate):
        from backend.main import run_pipeline

        mock_generate.return_value = [{"url": "https://example.com/a.mp3", "params": {"temperature": 1.0}}]
        mock_evaluate.return_value = [
            GenerationVariant(url="https://example.com/a.mp3", score=7.0, reasoning="Ok", params={})
        ]

        job_id = job_manager.create_job(
            prompt="raw prompt",
            duration=10,
            genre=None,
            mood=None,
            user_id="user_1",
            enhance_prompt=False,
        )

        await run_pipeline(job_id)

        job = job_manager.get_raw_job(job_id)
        assert job["status"] == JobStatus.COMPLETE

    @patch("backend.main.generate_variations", new_callable=AsyncMock)
    @patch("backend.main.enhance_prompt", new_callable=AsyncMock)
    async def test_pipeline_all_variations_fail(self, mock_enhance, mock_generate):
        from backend.main import run_pipeline

        mock_enhance.return_value = "Enhanced"
        mock_generate.return_value = []  # All failed

        job_id = job_manager.create_job(
            prompt="test",
            duration=10,
            genre=None,
            mood=None,
            user_id="user_1",
        )

        await run_pipeline(job_id)

        job = job_manager.get_raw_job(job_id)
        assert job["status"] == JobStatus.FAILED

    async def test_pipeline_cancelled_before_start(self):
        from backend.main import run_pipeline

        job_id = job_manager.create_job(
            prompt="test",
            duration=10,
            genre=None,
            mood=None,
            user_id="user_1",
        )
        job_manager._jobs[job_id]["cancelled"] = True

        await run_pipeline(job_id)
        # Should still be in PENDING since pipeline exited early without changing status
        job = job_manager.get_raw_job(job_id)
        assert job["cancelled"] is True

    @patch("backend.main.evaluate_variations", new_callable=AsyncMock)
    @patch("backend.main.generate_variations", new_callable=AsyncMock)
    @patch("backend.main.enhance_prompt", new_callable=AsyncMock)
    async def test_pipeline_tracks_failed_count(self, mock_enhance, mock_generate, mock_evaluate):
        from backend.main import run_pipeline

        mock_enhance.return_value = "Enhanced"
        # Only 1 out of 2 requested succeeded
        mock_generate.return_value = [{"url": "https://example.com/a.mp3", "params": {"temperature": 1.0}}]
        mock_evaluate.return_value = [
            GenerationVariant(url="https://example.com/a.mp3", score=7.0, reasoning="Ok", params={})
        ]

        job_id = job_manager.create_job(
            prompt="test",
            duration=10,
            genre=None,
            mood=None,
            user_id="user_1",
            num_variations=2,
        )

        await run_pipeline(job_id)

        job = job_manager.get_raw_job(job_id)
        assert job["status"] == JobStatus.COMPLETE
        assert job["result"].failed_count == 1
        assert job["result"].requested_variations == 2


class TestVocalsPipeline:
    @patch("backend.main.evaluate_variations", new_callable=AsyncMock)
    @patch("backend.main.generate_vocal_variations", new_callable=AsyncMock)
    @patch("backend.main.enhance_vocals_prompt", new_callable=AsyncMock)
    async def test_vocals_pipeline(self, mock_enhance, mock_generate, mock_evaluate):
        from backend.main import run_pipeline

        mock_enhance.return_value = ("Pop style", "[Verse]\nHello world")
        mock_generate.return_value = [{"url": "https://example.com/vocal.mp3", "params": {"model": "minimax"}}]
        mock_evaluate.return_value = [
            GenerationVariant(url="https://example.com/vocal.mp3", score=8.0, reasoning="Good", params={})
        ]

        job_id = job_manager.create_job(
            prompt="a pop song",
            duration=10,
            genre="pop",
            mood=None,
            user_id="user_1",
            music_mode="vocals",
            lyrics="Hello world",
        )

        await run_pipeline(job_id)

        job = job_manager.get_raw_job(job_id)
        assert job["status"] == JobStatus.COMPLETE

    async def test_vocals_without_lyrics_and_enhance_fails(self):
        from backend.main import run_pipeline

        job_id = job_manager.create_job(
            prompt="a pop song",
            duration=10,
            genre=None,
            mood=None,
            user_id="user_1",
            music_mode="vocals",
            enhance_prompt=False,
            lyrics=None,
        )

        await run_pipeline(job_id)

        job = job_manager.get_raw_job(job_id)
        assert job["status"] == JobStatus.FAILED
