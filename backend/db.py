import asyncio
import json
import logging
from datetime import datetime
from pathlib import Path
from typing import Optional

import aiosqlite

logger = logging.getLogger(__name__)

DB_PATH = Path(__file__).parent.parent / "data" / "munoai.db"

_db_conn: Optional[aiosqlite.Connection] = None
_write_lock = asyncio.Lock()


async def _get_conn() -> aiosqlite.Connection:
    """Get or create a singleton database connection."""
    global _db_conn
    if _db_conn is None:
        DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        _db_conn = await aiosqlite.connect(str(DB_PATH))
        _db_conn.row_factory = aiosqlite.Row
        await _db_conn.execute("PRAGMA journal_mode=WAL")
    return _db_conn


async def close_db() -> None:
    """Close the database connection (call on shutdown)."""
    global _db_conn
    if _db_conn is not None:
        await _db_conn.close()
        _db_conn = None


async def init_db() -> None:
    conn = await _get_conn()
    async with _write_lock:
        await conn.execute("""
            CREATE TABLE IF NOT EXISTS history (
                job_id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                prompt TEXT NOT NULL,
                enhanced_prompt TEXT,
                status TEXT NOT NULL,
                result_json TEXT,
                error TEXT,
                score REAL,
                created_at TEXT NOT NULL,
                completed_at TEXT,
                music_mode TEXT DEFAULT 'instrumental',
                duration INTEGER,
                genre TEXT,
                mood TEXT
            )
        """)
        await conn.execute("CREATE INDEX IF NOT EXISTS idx_history_user ON history(user_id)")

        # Add columns if they don't exist (migration for existing DBs)
        cursor = await conn.execute("PRAGMA table_info(history)")
        rows = await cursor.fetchall()
        existing_cols = {row[1] for row in rows}
        for col, col_type, default in [
            ("music_mode", "TEXT", "'instrumental'"),
            ("duration", "INTEGER", "NULL"),
            ("genre", "TEXT", "NULL"),
            ("mood", "TEXT", "NULL"),
            ("lyrics", "TEXT", "NULL"),
        ]:
            if col not in existing_cols:
                await conn.execute(f"ALTER TABLE history ADD COLUMN {col} {col_type} DEFAULT {default}")
        await conn.commit()


async def save_job(job: dict) -> None:
    """Persist a completed/failed job to SQLite."""
    result_json = None
    score = None
    result = job.get("result")

    if result is not None:
        if hasattr(result, "model_dump"):
            result_json = json.dumps(result.model_dump())
            score = result.best.score
        elif isinstance(result, dict):
            result_json = json.dumps(result)
            score = result.get("best", {}).get("score")

    status = job["status"]
    status_str = status.value if hasattr(status, "value") else str(status)

    created_at = job["created_at"]
    created_str = created_at.isoformat() if isinstance(created_at, datetime) else str(created_at)

    completed_at = job.get("completed_at")
    completed_str = completed_at.isoformat() if isinstance(completed_at, datetime) else None

    conn = await _get_conn()
    async with _write_lock:
        await conn.execute(
            """
            INSERT OR REPLACE INTO history
            (job_id, user_id, prompt, enhanced_prompt, status, result_json, error, score,
             created_at, completed_at, music_mode, duration, genre, mood, lyrics)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
            (
                job["job_id"],
                job["user_id"],
                job["prompt"],
                job.get("enhanced_prompt"),
                status_str,
                result_json,
                job.get("error"),
                score,
                created_str,
                completed_str,
                job.get("music_mode", "instrumental"),
                job.get("duration"),
                job.get("genre"),
                job.get("mood"),
                job.get("lyrics"),
            ),
        )
        await conn.commit()


async def count_user_recent_jobs(user_id: str, since_iso: str) -> int:
    """Count completed/failed jobs for a user since the given ISO timestamp."""
    conn = await _get_conn()
    cursor = await conn.execute(
        "SELECT COUNT(*) FROM history WHERE user_id = ? AND created_at > ?",
        (user_id, since_iso),
    )
    row = await cursor.fetchone()
    return row[0] if row else 0


async def get_user_history(user_id: str, limit: int = 50, offset: int = 0) -> list[dict]:
    """Load persisted history for a user."""
    conn = await _get_conn()
    cursor = await conn.execute(
        "SELECT * FROM history WHERE user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?",
        (user_id, limit, offset),
    )
    rows = await cursor.fetchall()

    items = []
    for row in rows:
        result_url = None
        score = row["score"]
        reasoning = None
        alternatives = []
        if row["result_json"]:
            try:
                result = json.loads(row["result_json"])
                best = result.get("best", {})
                result_url = best.get("url")
                reasoning = best.get("reasoning")
                for alt in result.get("alternatives", []):
                    alternatives.append(
                        {
                            "url": alt.get("url", ""),
                            "score": alt.get("score", 0),
                            "reasoning": alt.get("reasoning", ""),
                        }
                    )
            except json.JSONDecodeError:
                pass

        items.append(
            {
                "job_id": row["job_id"],
                "prompt": row["prompt"],
                "status": row["status"],
                "result_url": result_url,
                "score": score,
                "created_at": row["created_at"],
                "music_mode": row["music_mode"] if "music_mode" in row.keys() else "instrumental",
                "duration": row["duration"] if "duration" in row.keys() else None,
                "genre": row["genre"] if "genre" in row.keys() else None,
                "mood": row["mood"] if "mood" in row.keys() else None,
                "enhanced_prompt": row["enhanced_prompt"] if "enhanced_prompt" in row.keys() else None,
                "reasoning": reasoning,
                "alternatives": alternatives,
                "error": row["error"] if "error" in row.keys() else None,
                "lyrics": row["lyrics"] if "lyrics" in row.keys() else None,
            }
        )
    return items
