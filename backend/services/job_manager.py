import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

from backend.db import count_user_recent_jobs, get_user_history, save_job
from backend.models import (
    GenerationResult,
    HistoryAlternative,
    HistoryItem,
    JobResponse,
    JobStatus,
)

logger = logging.getLogger(__name__)

_jobs: dict[str, dict] = {}


def create_job(
    prompt: str,
    duration: int,
    genre: Optional[str],
    mood: Optional[str],
    user_id: str,
    num_variations: int = 1,
    model_quality: str = "large",
    enhance_prompt: bool = True,
    music_mode: str = "instrumental",
    lyrics: Optional[str] = None,
) -> str:
    job_id = uuid.uuid4().hex[:12]
    _jobs[job_id] = {
        "job_id": job_id,
        "user_id": user_id,
        "prompt": prompt,
        "lyrics": lyrics,
        "music_mode": music_mode,
        "duration": duration,
        "genre": genre,
        "mood": mood,
        "num_variations": num_variations,
        "model_quality": model_quality,
        "enhance_prompt": enhance_prompt,
        "status": JobStatus.PENDING,
        "enhanced_prompt": None,
        "result": None,
        "error": None,
        "created_at": datetime.now(timezone.utc),
        "completed_at": None,
        "cancelled": False,
    }
    return job_id


def get_job(job_id: str) -> Optional[JobResponse]:
    job = _jobs.get(job_id)
    if not job:
        return None
    return JobResponse(
        job_id=job["job_id"],
        status=job["status"],
        prompt=job["prompt"],
        enhanced_prompt=job["enhanced_prompt"],
        result=job["result"],
        error=job["error"],
        created_at=job["created_at"],
        completed_at=job["completed_at"],
    )


def get_raw_job(job_id: str) -> Optional[dict]:
    return _jobs.get(job_id)


def job_belongs_to_user(job_id: str, user_id: str) -> bool:
    job = _jobs.get(job_id)
    return job is not None and job["user_id"] == user_id


def is_cancelled(job_id: str) -> bool:
    job = _jobs.get(job_id)
    return job is not None and job.get("cancelled", False)


async def cancel_job(job_id: str) -> bool:
    """Mark a job as cancelled. Returns True if the job was found and cancellable."""
    job = _jobs.get(job_id)
    if not job:
        return False
    if job["status"] in (JobStatus.COMPLETE, JobStatus.FAILED):
        return False
    job["cancelled"] = True
    job["status"] = JobStatus.FAILED
    job["error"] = "Cancelled by user"
    job["completed_at"] = datetime.now(timezone.utc)
    await save_job(job)
    return True


async def update_job(job_id: str, **kwargs) -> None:
    if job_id in _jobs:
        _jobs[job_id].update(kwargs)
        # Persist to SQLite when job reaches terminal state
        status = _jobs[job_id].get("status")
        if status in (JobStatus.COMPLETE, JobStatus.FAILED):
            await save_job(_jobs[job_id])


async def cleanup_old_jobs(max_age_seconds: int = 3600) -> int:
    now = datetime.now(timezone.utc)
    expired = []
    for jid, job in _jobs.items():
        age = (now - job["created_at"]).total_seconds()
        if age > max_age_seconds and job["status"] in (JobStatus.COMPLETE, JobStatus.FAILED):
            expired.append(jid)
        elif age > 900 and job["status"] not in (JobStatus.COMPLETE, JobStatus.FAILED):
            logger.warning("Removing stuck job %s (status=%s, age=%ds)", jid, job["status"], int(age))
            # Persist stuck job as failed before removing from memory
            job["status"] = JobStatus.FAILED
            job["error"] = "Timed out (stuck)"
            job["completed_at"] = now
            await save_job(job)
            expired.append(jid)
    for jid in expired:
        del _jobs[jid]
    return len(expired)


async def count_recent_jobs(user_id: str, window_seconds: int = 3600) -> int:
    """Count active/recent jobs for a user within the time window (in-memory + SQLite)."""
    now = datetime.now(timezone.utc)
    since = now - timedelta(seconds=window_seconds)

    # Count in-memory active jobs
    memory_ids: set[str] = set()
    memory_count = 0
    for job in _jobs.values():
        if job["user_id"] == user_id:
            age = (now - job["created_at"]).total_seconds()
            if age < window_seconds:
                memory_count += 1
                memory_ids.add(job["job_id"])

    # Count persisted jobs from SQLite (may overlap with memory)
    db_count = await count_user_recent_jobs(user_id, since.isoformat())

    # Jobs in memory that are also persisted (terminal state) would be double-counted
    # Persisted jobs not in memory are only in DB count
    # Active jobs not yet persisted are only in memory count
    # To avoid double-counting: total = memory_count + db_count - overlap
    # Overlap = in-memory jobs that are in terminal state (already persisted)
    overlap = sum(
        1
        for job in _jobs.values()
        if job["user_id"] == user_id
        and job["job_id"] in memory_ids
        and job["status"] in (JobStatus.COMPLETE, JobStatus.FAILED)
        and (now - job["created_at"]).total_seconds() < window_seconds
    )

    return memory_count + db_count - overlap


async def get_user_jobs(user_id: str, limit: int = 50, offset: int = 0) -> list[HistoryItem]:
    """Merge active in-memory jobs with persisted SQLite history."""
    # Active jobs from memory (not yet completed or recently completed)
    memory_items: dict[str, HistoryItem] = {}
    for job in _jobs.values():
        if job["user_id"] == user_id:
            result_url = None
            score = None
            reasoning = None
            alternatives = []
            result = job["result"]
            if result and isinstance(result, GenerationResult):
                result_url = result.best.url
                score = result.best.score
                reasoning = result.best.reasoning
                alternatives = [
                    HistoryAlternative(url=alt.url, score=alt.score, reasoning=alt.reasoning)
                    for alt in result.alternatives
                ]
            memory_items[job["job_id"]] = HistoryItem(
                job_id=job["job_id"],
                prompt=job["prompt"],
                status=job["status"],
                result_url=result_url,
                score=score,
                created_at=job["created_at"],
                music_mode=job.get("music_mode"),
                duration=job.get("duration"),
                genre=job.get("genre"),
                mood=job.get("mood"),
                enhanced_prompt=job.get("enhanced_prompt"),
                reasoning=reasoning,
                alternatives=alternatives,
                error=job.get("error"),
                lyrics=job.get("lyrics"),
            )

    # Persisted history from SQLite
    db_rows = await get_user_history(user_id, limit=limit, offset=offset)
    for row in db_rows:
        if row["job_id"] not in memory_items:
            memory_items[row["job_id"]] = HistoryItem(
                job_id=row["job_id"],
                prompt=row["prompt"],
                status=row["status"],
                result_url=row.get("result_url"),
                score=row.get("score"),
                created_at=row["created_at"],
                music_mode=row.get("music_mode"),
                duration=row.get("duration"),
                genre=row.get("genre"),
                mood=row.get("mood"),
                enhanced_prompt=row.get("enhanced_prompt"),
                reasoning=row.get("reasoning"),
                alternatives=[HistoryAlternative(**alt) for alt in (row.get("alternatives") or [])],
                error=row.get("error"),
                lyrics=row.get("lyrics"),
            )

    items = list(memory_items.values())
    items.sort(key=lambda x: x.created_at, reverse=True)
    return items
