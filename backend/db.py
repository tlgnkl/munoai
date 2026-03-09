import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

DB_PATH = Path(__file__).parent.parent / "data" / "munoai.db"


def _get_conn() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


def init_db() -> None:
    conn = _get_conn()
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
            completed_at TEXT
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_history_user ON history(user_id)")
    conn.commit()
    conn.close()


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

    conn = _get_conn()
    conn.execute("""
        INSERT OR REPLACE INTO history
        (job_id, user_id, prompt, enhanced_prompt, status, result_json, error, score, created_at, completed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
    ))
    conn.commit()
    conn.close()


def get_user_history(user_id: str, limit: int = 50) -> list[dict]:
    """Load persisted history for a user."""
    conn = _get_conn()
    rows = conn.execute(
        "SELECT * FROM history WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
        (user_id, limit),
    ).fetchall()
    conn.close()

    items = []
    for row in rows:
        result_url = None
        score = row["score"]
        if row["result_json"]:
            try:
                result = json.loads(row["result_json"])
                result_url = result.get("best", {}).get("url")
            except json.JSONDecodeError:
                pass

        items.append({
            "job_id": row["job_id"],
            "prompt": row["prompt"],
            "status": row["status"],
            "result_url": result_url,
            "score": score,
            "created_at": row["created_at"],
        })
    return items
