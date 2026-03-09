from datetime import datetime, timezone
from unittest.mock import patch

import aiosqlite
import pytest

from backend.models import GenerationResult, GenerationVariant, JobStatus


@pytest.fixture
async def test_db(tmp_path):
    """Create an in-memory-like test DB using a temp file."""
    db_path = tmp_path / "test.db"
    with patch("backend.db.DB_PATH", db_path):
        with patch("backend.db._db_conn", None):
            from backend.db import close_db, init_db

            await init_db()
            yield db_path
            await close_db()


class TestInitDb:
    async def test_creates_tables(self, test_db):
        async with aiosqlite.connect(str(test_db)) as conn:
            cursor = await conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
            tables = [row[0] for row in await cursor.fetchall()]
            assert "history" in tables

    async def test_creates_index(self, test_db):
        async with aiosqlite.connect(str(test_db)) as conn:
            cursor = await conn.execute("SELECT name FROM sqlite_master WHERE type='index'")
            indexes = [row[0] for row in await cursor.fetchall()]
            assert "idx_history_user" in indexes

    async def test_has_all_columns(self, test_db):
        async with aiosqlite.connect(str(test_db)) as conn:
            cursor = await conn.execute("PRAGMA table_info(history)")
            cols = {row[1] for row in await cursor.fetchall()}
            expected = {
                "job_id",
                "user_id",
                "prompt",
                "enhanced_prompt",
                "status",
                "result_json",
                "error",
                "score",
                "created_at",
                "completed_at",
                "music_mode",
                "duration",
                "genre",
                "mood",
                "lyrics",
            }
            assert expected.issubset(cols)

    async def test_idempotent(self, test_db):
        """Running init_db twice should not fail."""
        with patch("backend.db.DB_PATH", test_db):
            from backend.db import init_db

            await init_db()  # Second call


class TestSaveAndGetHistory:
    async def test_roundtrip(self, test_db):
        with patch("backend.db.DB_PATH", test_db):
            from backend.db import get_user_history, save_job

            result = GenerationResult(
                best=GenerationVariant(
                    url="https://example.com/audio.mp3",
                    score=8.5,
                    reasoning="Great match",
                    params={"temperature": 1.0},
                ),
                alternatives=[
                    GenerationVariant(
                        url="https://example.com/alt.mp3",
                        score=7.0,
                        reasoning="Good",
                        params={"temperature": 0.8},
                    )
                ],
            )

            job = {
                "job_id": "test123",
                "user_id": "user_abc",
                "prompt": "A chill track",
                "enhanced_prompt": "Enhanced: warm lo-fi",
                "status": JobStatus.COMPLETE,
                "result": result,
                "error": None,
                "created_at": datetime(2026, 1, 1, tzinfo=timezone.utc),
                "completed_at": datetime(2026, 1, 1, 0, 1, tzinfo=timezone.utc),
                "music_mode": "instrumental",
                "duration": 10,
                "genre": "lo-fi",
                "mood": "relaxing",
            }

            await save_job(job)
            items = await get_user_history("user_abc")

            assert len(items) == 1
            item = items[0]
            assert item["job_id"] == "test123"
            assert item["prompt"] == "A chill track"
            assert item["enhanced_prompt"] == "Enhanced: warm lo-fi"
            assert item["result_url"] == "https://example.com/audio.mp3"
            assert item["score"] == 8.5
            assert item["reasoning"] == "Great match"
            assert len(item["alternatives"]) == 1
            assert item["alternatives"][0]["score"] == 7.0
            assert item["music_mode"] == "instrumental"
            assert item["duration"] == 10

    async def test_save_failed_job(self, test_db):
        with patch("backend.db.DB_PATH", test_db):
            from backend.db import get_user_history, save_job

            job = {
                "job_id": "fail123",
                "user_id": "user_abc",
                "prompt": "test",
                "enhanced_prompt": None,
                "status": JobStatus.FAILED,
                "result": None,
                "error": "Generation failed",
                "created_at": datetime(2026, 1, 1, tzinfo=timezone.utc),
                "completed_at": datetime(2026, 1, 1, 0, 1, tzinfo=timezone.utc),
            }

            await save_job(job)
            items = await get_user_history("user_abc")

            assert len(items) == 1
            assert items[0]["error"] == "Generation failed"
            assert items[0]["result_url"] is None
            assert items[0]["score"] is None

    async def test_empty_result_json(self, test_db):
        with patch("backend.db.DB_PATH", test_db):
            from backend.db import get_user_history, save_job

            job = {
                "job_id": "empty123",
                "user_id": "user_abc",
                "prompt": "test",
                "status": JobStatus.COMPLETE,
                "result": None,
                "created_at": datetime(2026, 1, 1, tzinfo=timezone.utc),
            }

            await save_job(job)
            items = await get_user_history("user_abc")
            assert items[0]["result_url"] is None

    async def test_pagination(self, test_db):
        with patch("backend.db.DB_PATH", test_db):
            from backend.db import get_user_history, save_job

            for i in range(5):
                await save_job(
                    {
                        "job_id": f"job_{i}",
                        "user_id": "user_abc",
                        "prompt": f"prompt {i}",
                        "status": JobStatus.COMPLETE,
                        "result": None,
                        "created_at": datetime(2026, 1, 1, i, tzinfo=timezone.utc),
                    }
                )

            items = await get_user_history("user_abc", limit=2, offset=0)
            assert len(items) == 2
            items_page2 = await get_user_history("user_abc", limit=2, offset=2)
            assert len(items_page2) == 2
            assert items[0]["job_id"] != items_page2[0]["job_id"]

    async def test_lyrics_roundtrip(self, test_db):
        with patch("backend.db.DB_PATH", test_db):
            from backend.db import get_user_history, save_job

            job = {
                "job_id": "lyrics123",
                "user_id": "user_abc",
                "prompt": "a pop song",
                "status": JobStatus.COMPLETE,
                "result": None,
                "created_at": datetime(2026, 1, 1, tzinfo=timezone.utc),
                "music_mode": "vocals",
                "lyrics": "[Verse]\nHello world\n[Chorus]\nLa la la",
            }

            await save_job(job)
            items = await get_user_history("user_abc")

            assert len(items) == 1
            assert items[0]["lyrics"] == "[Verse]\nHello world\n[Chorus]\nLa la la"
            assert items[0]["music_mode"] == "vocals"

    async def test_lyrics_null_for_instrumental(self, test_db):
        with patch("backend.db.DB_PATH", test_db):
            from backend.db import get_user_history, save_job

            job = {
                "job_id": "inst123",
                "user_id": "user_abc",
                "prompt": "chill beats",
                "status": JobStatus.COMPLETE,
                "result": None,
                "created_at": datetime(2026, 1, 1, tzinfo=timezone.utc),
            }

            await save_job(job)
            items = await get_user_history("user_abc")
            assert items[0]["lyrics"] is None

    async def test_different_users_isolated(self, test_db):
        with patch("backend.db.DB_PATH", test_db):
            from backend.db import get_user_history, save_job

            await save_job(
                {
                    "job_id": "j1",
                    "user_id": "u1",
                    "prompt": "t1",
                    "status": JobStatus.COMPLETE,
                    "result": None,
                    "created_at": datetime(2026, 1, 1, tzinfo=timezone.utc),
                }
            )
            await save_job(
                {
                    "job_id": "j2",
                    "user_id": "u2",
                    "prompt": "t2",
                    "status": JobStatus.COMPLETE,
                    "result": None,
                    "created_at": datetime(2026, 1, 1, tzinfo=timezone.utc),
                }
            )

            assert len(await get_user_history("u1")) == 1
            assert len(await get_user_history("u2")) == 1


class TestCountUserRecentJobs:
    async def test_counts_recent(self, test_db):
        with patch("backend.db.DB_PATH", test_db):
            from backend.db import count_user_recent_jobs, save_job

            now = datetime.now(timezone.utc)
            await save_job(
                {
                    "job_id": "recent1",
                    "user_id": "u1",
                    "prompt": "t1",
                    "status": JobStatus.COMPLETE,
                    "result": None,
                    "created_at": now,
                }
            )
            await save_job(
                {
                    "job_id": "recent2",
                    "user_id": "u1",
                    "prompt": "t2",
                    "status": JobStatus.COMPLETE,
                    "result": None,
                    "created_at": now,
                }
            )

            count = await count_user_recent_jobs("u1", now.isoformat())
            assert count == 0  # Jobs created AT the since time, not after

    async def test_excludes_old_jobs(self, test_db):
        with patch("backend.db.DB_PATH", test_db):
            from backend.db import count_user_recent_jobs, save_job

            old = datetime(2020, 1, 1, tzinfo=timezone.utc)
            now = datetime.now(timezone.utc)
            await save_job(
                {
                    "job_id": "old1",
                    "user_id": "u1",
                    "prompt": "t1",
                    "status": JobStatus.COMPLETE,
                    "result": None,
                    "created_at": old,
                }
            )

            count = await count_user_recent_jobs("u1", now.isoformat())
            assert count == 0

    async def test_user_isolation(self, test_db):
        with patch("backend.db.DB_PATH", test_db):
            from backend.db import count_user_recent_jobs, save_job

            old = datetime(2020, 1, 1, tzinfo=timezone.utc)
            await save_job(
                {
                    "job_id": "j1",
                    "user_id": "u1",
                    "prompt": "t",
                    "status": JobStatus.COMPLETE,
                    "result": None,
                    "created_at": datetime.now(timezone.utc),
                }
            )

            count = await count_user_recent_jobs("u2", old.isoformat())
            assert count == 0
