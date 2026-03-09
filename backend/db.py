import json
import logging
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

logger = logging.getLogger(__name__)

DB_PATH = Path(__file__).parent.parent / "data" / "munoai.db"


@contextmanager
def _get_conn():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    with _get_conn() as conn:
        conn.execute("""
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
        conn.execute("CREATE INDEX IF NOT EXISTS idx_history_user ON history(user_id)")

        # Add columns if they don't exist (migration for existing DBs)
        existing_cols = {row[1] for row in conn.execute("PRAGMA table_info(history)").fetchall()}
        for col, col_type, default in [
            ("music_mode", "TEXT", "'instrumental'"),
            ("duration", "INTEGER", "NULL"),
            ("genre", "TEXT", "NULL"),
            ("mood", "TEXT", "NULL"),
        ]:
            if col not in existing_cols:
                conn.execute(f"ALTER TABLE history ADD COLUMN {col} {col_type} DEFAULT {default}")


def save_job(job: dict) -> None:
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

    with _get_conn() as conn:
        conn.execute("""
            INSERT OR REPLACE INTO history
            (job_id, user_id, prompt, enhanced_prompt, status, result_json, error, score,
             created_at, completed_at, music_mode, duration, genre, mood)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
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
        ))


def get_user_history(user_id: str, limit: int = 50) -> list[dict]:
    """Load persisted history for a user."""
    with _get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM history WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
            (user_id, limit),
        ).fetchall()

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
                    alternatives.append({
                        "url": alt.get("url", ""),
                        "score": alt.get("score", 0),
                        "reasoning": alt.get("reasoning", ""),
                    })
            except json.JSONDecodeError:
                pass

        items.append({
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
        })
    return items
