from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import pytest

from backend.models import JobStatus
from backend.services import job_manager


@pytest.fixture(autouse=True)
def clean_jobs():
    job_manager._jobs.clear()
    yield
    job_manager._jobs.clear()


class TestCreateJob:
    def test_creates_job(self):
        job_id = job_manager.create_job(
            prompt="test prompt",
            duration=10,
            genre="jazz",
            mood="happy",
            user_id="user_123",
        )
        assert len(job_id) == 12
        job = job_manager.get_raw_job(job_id)
        assert job is not None
        assert job["prompt"] == "test prompt"
        assert job["user_id"] == "user_123"
        assert job["status"] == JobStatus.PENDING
        assert job["cancelled"] is False

    def test_creates_job_with_all_params(self):
        job_id = job_manager.create_job(
            prompt="test",
            duration=20,
            genre="rock",
            mood="energetic",
            user_id="u1",
            num_variations=3,
            model_quality="medium",
            enhance_prompt=False,
            music_mode="vocals",
            lyrics="[Verse]\nHello",
        )
        job = job_manager.get_raw_job(job_id)
        assert job["num_variations"] == 3
        assert job["model_quality"] == "medium"
        assert job["enhance_prompt"] is False
        assert job["music_mode"] == "vocals"
        assert job["lyrics"] == "[Verse]\nHello"


class TestGetJob:
    def test_returns_job_response(self):
        job_id = job_manager.create_job(prompt="test", duration=10, genre=None, mood=None, user_id="u1")
        resp = job_manager.get_job(job_id)
        assert resp is not None
        assert resp.job_id == job_id
        assert resp.status == JobStatus.PENDING
        assert resp.prompt == "test"

    def test_returns_none_for_missing(self):
        assert job_manager.get_job("nonexistent") is None


class TestJobBelongsToUser:
    def test_correct_user(self):
        job_id = job_manager.create_job(prompt="test", duration=10, genre=None, mood=None, user_id="u1")
        assert job_manager.job_belongs_to_user(job_id, "u1") is True

    def test_wrong_user(self):
        job_id = job_manager.create_job(prompt="test", duration=10, genre=None, mood=None, user_id="u1")
        assert job_manager.job_belongs_to_user(job_id, "u2") is False

    def test_missing_job(self):
        assert job_manager.job_belongs_to_user("nonexistent", "u1") is False


class TestCancelJob:
    @patch("backend.services.job_manager.save_job", new_callable=AsyncMock)
    async def test_cancel_pending(self, mock_save):
        job_id = job_manager.create_job(prompt="test", duration=10, genre=None, mood=None, user_id="u1")
        result = await job_manager.cancel_job(job_id)
        assert result is True
        job = job_manager.get_raw_job(job_id)
        assert job["status"] == JobStatus.FAILED
        assert job["error"] == "Cancelled by user"
        assert job["cancelled"] is True
        mock_save.assert_called_once()

    @patch("backend.services.job_manager.save_job", new_callable=AsyncMock)
    async def test_cancel_completed_fails(self, mock_save):
        job_id = job_manager.create_job(prompt="test", duration=10, genre=None, mood=None, user_id="u1")
        job_manager._jobs[job_id]["status"] = JobStatus.COMPLETE
        result = await job_manager.cancel_job(job_id)
        assert result is False

    @patch("backend.services.job_manager.save_job", new_callable=AsyncMock)
    async def test_cancel_nonexistent(self, mock_save):
        result = await job_manager.cancel_job("nonexistent")
        assert result is False


class TestIsCancelled:
    def test_not_cancelled(self):
        job_id = job_manager.create_job(prompt="test", duration=10, genre=None, mood=None, user_id="u1")
        assert job_manager.is_cancelled(job_id) is False

    def test_nonexistent(self):
        assert job_manager.is_cancelled("nonexistent") is False


class TestUpdateJob:
    @patch("backend.services.job_manager.save_job", new_callable=AsyncMock)
    async def test_update_status(self, mock_save):
        job_id = job_manager.create_job(prompt="test", duration=10, genre=None, mood=None, user_id="u1")
        await job_manager.update_job(job_id, status=JobStatus.GENERATING)
        assert job_manager._jobs[job_id]["status"] == JobStatus.GENERATING
        mock_save.assert_not_called()  # Not terminal state

    @patch("backend.services.job_manager.save_job", new_callable=AsyncMock)
    async def test_update_persists_on_complete(self, mock_save):
        job_id = job_manager.create_job(prompt="test", duration=10, genre=None, mood=None, user_id="u1")
        await job_manager.update_job(job_id, status=JobStatus.COMPLETE)
        mock_save.assert_called_once()

    @patch("backend.services.job_manager.save_job", new_callable=AsyncMock)
    async def test_update_persists_on_failed(self, mock_save):
        job_id = job_manager.create_job(prompt="test", duration=10, genre=None, mood=None, user_id="u1")
        await job_manager.update_job(job_id, status=JobStatus.FAILED, error="Something broke")
        mock_save.assert_called_once()

    @patch("backend.services.job_manager.save_job", new_callable=AsyncMock)
    async def test_update_nonexistent_noop(self, mock_save):
        await job_manager.update_job("nonexistent", status=JobStatus.GENERATING)
        mock_save.assert_not_called()


class TestCountRecentJobs:
    @patch("backend.services.job_manager.count_user_recent_jobs", new_callable=AsyncMock, return_value=0)
    async def test_counts_user_jobs(self, mock_db_count):
        job_manager.create_job(prompt="t1", duration=10, genre=None, mood=None, user_id="u1")
        job_manager.create_job(prompt="t2", duration=10, genre=None, mood=None, user_id="u1")
        job_manager.create_job(prompt="t3", duration=10, genre=None, mood=None, user_id="u2")
        assert await job_manager.count_recent_jobs("u1") == 2
        assert await job_manager.count_recent_jobs("u2") == 1

    @patch("backend.services.job_manager.count_user_recent_jobs", new_callable=AsyncMock, return_value=0)
    async def test_ignores_old_jobs(self, mock_db_count):
        job_id = job_manager.create_job(prompt="t", duration=10, genre=None, mood=None, user_id="u1")
        # Simulate old job
        job_manager._jobs[job_id]["created_at"] = datetime.now(timezone.utc) - timedelta(hours=2)
        assert await job_manager.count_recent_jobs("u1") == 0

    @patch("backend.services.job_manager.count_user_recent_jobs", new_callable=AsyncMock, return_value=5)
    async def test_includes_db_count(self, mock_db_count):
        """Jobs persisted to SQLite are included in the rate limit count."""
        job_manager.create_job(prompt="t1", duration=10, genre=None, mood=None, user_id="u1")
        # 1 in-memory (active) + 5 in DB = 6 total
        assert await job_manager.count_recent_jobs("u1") == 6

    @patch("backend.services.job_manager.count_user_recent_jobs", new_callable=AsyncMock, return_value=1)
    async def test_no_double_count_terminal_jobs(self, mock_db_count):
        """Terminal in-memory jobs that are also in DB should not be double-counted."""
        job_id = job_manager.create_job(prompt="t1", duration=10, genre=None, mood=None, user_id="u1")
        job_manager._jobs[job_id]["status"] = JobStatus.COMPLETE
        # 1 in-memory (complete, also in DB) + 1 in DB - 1 overlap = 1
        assert await job_manager.count_recent_jobs("u1") == 1


class TestCleanupOldJobs:
    @patch("backend.services.job_manager.save_job", new_callable=AsyncMock)
    async def test_removes_completed_old_jobs(self, mock_save):
        job_id = job_manager.create_job(prompt="t", duration=10, genre=None, mood=None, user_id="u1")
        job_manager._jobs[job_id]["status"] = JobStatus.COMPLETE
        job_manager._jobs[job_id]["created_at"] = datetime.now(timezone.utc) - timedelta(hours=2)
        removed = await job_manager.cleanup_old_jobs()
        assert removed == 1
        assert job_id not in job_manager._jobs

    @patch("backend.services.job_manager.save_job", new_callable=AsyncMock)
    async def test_removes_stuck_jobs(self, mock_save):
        job_id = job_manager.create_job(prompt="t", duration=10, genre=None, mood=None, user_id="u1")
        job_manager._jobs[job_id]["created_at"] = datetime.now(timezone.utc) - timedelta(seconds=1000)
        removed = await job_manager.cleanup_old_jobs()
        assert removed == 1
        mock_save.assert_called_once()  # Saved as failed before removing

    @patch("backend.services.job_manager.save_job", new_callable=AsyncMock)
    async def test_keeps_recent_active_jobs(self, mock_save):
        job_id = job_manager.create_job(prompt="t", duration=10, genre=None, mood=None, user_id="u1")
        removed = await job_manager.cleanup_old_jobs()
        assert removed == 0
        assert job_id in job_manager._jobs


class TestGetUserJobs:
    @patch("backend.services.job_manager.get_user_history", new_callable=AsyncMock)
    async def test_returns_memory_jobs(self, mock_history):
        mock_history.return_value = []
        job_id = job_manager.create_job(prompt="test", duration=10, genre="jazz", mood=None, user_id="u1")
        items = await job_manager.get_user_jobs("u1")
        assert len(items) == 1
        assert items[0].job_id == job_id
        assert items[0].genre == "jazz"

    @patch("backend.services.job_manager.get_user_history", new_callable=AsyncMock)
    async def test_merges_db_history(self, mock_history):
        mock_history.return_value = [
            {
                "job_id": "db_job_1",
                "prompt": "from db",
                "status": "complete",
                "result_url": "https://example.com/a.mp3",
                "score": 8.0,
                "created_at": "2026-01-01T00:00:00Z",
                "music_mode": "instrumental",
                "duration": 10,
                "genre": "jazz",
                "mood": None,
                "enhanced_prompt": "enhanced",
                "reasoning": "Good",
                "alternatives": [],
                "error": None,
            }
        ]
        items = await job_manager.get_user_jobs("u1")
        assert len(items) == 1
        assert items[0].job_id == "db_job_1"

    @patch("backend.services.job_manager.get_user_history", new_callable=AsyncMock)
    async def test_memory_overrides_db(self, mock_history):
        """In-memory job takes precedence over SQLite record with same ID."""
        job_id = job_manager.create_job(prompt="memory", duration=10, genre=None, mood=None, user_id="u1")
        mock_history.return_value = [
            {
                "job_id": job_id,
                "prompt": "from db",
                "status": "complete",
                "created_at": "2026-01-01T00:00:00Z",
            }
        ]
        items = await job_manager.get_user_jobs("u1")
        assert len(items) == 1
        assert items[0].prompt == "memory"  # Memory version wins

    @patch("backend.services.job_manager.get_user_history", new_callable=AsyncMock)
    async def test_sorted_newest_first(self, mock_history):
        mock_history.return_value = []
        job_manager.create_job(prompt="older", duration=10, genre=None, mood=None, user_id="u1")
        job_manager.create_job(prompt="newer", duration=10, genre=None, mood=None, user_id="u1")
        items = await job_manager.get_user_jobs("u1")
        assert items[0].prompt == "newer"
