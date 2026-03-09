import asyncio
import logging
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.base import BaseHTTPMiddleware

from backend.config import get_settings
from backend.db import init_db
from backend.logging_config import setup_logging
from backend.middleware.auth import get_current_user
from backend.models import (
    GenerateRequest,
    GenerationResult,
    HealthResponse,
    HistoryItem,
    JobResponse,
    JobStatus,
)
from backend.services import job_manager
from backend.services.enhancer import enhance_prompt, enhance_vocals_prompt
from backend.services.evaluator import evaluate_variations
from backend.services.replicate_service import generate_variations, generate_vocal_variations

setup_logging()
logger = logging.getLogger(__name__)

# Keep references to background tasks so they aren't garbage-collected
_background_tasks: set[asyncio.Task] = set()


# ── Lifespan ─────────────────────────────────────────────────────────


@asynccontextmanager
async def lifespan(app: FastAPI):
    from backend.db import close_db

    await init_db()

    async def cleanup_loop():
        while True:
            await asyncio.sleep(600)  # every 10 minutes
            removed = await job_manager.cleanup_old_jobs()
            if removed:
                logger.info("Cleaned up %d old jobs", removed)

    task = asyncio.create_task(cleanup_loop())
    _background_tasks.add(task)
    task.add_done_callback(_background_tasks.discard)

    yield

    await close_db()


app = FastAPI(title="MunoAI — AI Music Generation", version="1.0.0", lifespan=lifespan)


# ── Security Headers Middleware ───────────────────────────────────────


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; "
            "script-src 'self' https://cdn.jsdelivr.net; "
            "connect-src 'self' https://*.clerk.accounts.dev; "
            "style-src 'self' https://fonts.googleapis.com 'unsafe-inline'; "
            "font-src https://fonts.gstatic.com; "
            "img-src 'self' data: https://img.clerk.com"
        )
        return response


app.add_middleware(SecurityHeadersMiddleware)


# ── Exception handler — don't leak internal errors ────────────────────


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.error("Unhandled error on %s %s: %s", request.method, request.url.path, exc)
    return JSONResponse(status_code=500, content={"detail": "Internal server error"})


# ── CORS (only if origins configured, otherwise same-origin only) ─────

_settings = get_settings()
if _settings.cors_origins:
    _cors_origins = [o.strip() for o in _settings.cors_origins.split(",") if o.strip()]
    app.add_middleware(
        CORSMiddleware,
        allow_origins=_cors_origins,
        allow_methods=["*"],
        allow_headers=["*"],
    )


# ── Pipeline ─────────────────────────────────────────────────────────


async def run_pipeline(job_id: str) -> None:
    """Generation pipeline: optionally enhance → generate → optionally evaluate."""
    try:
        job = job_manager.get_raw_job(job_id)
        if not job:
            logger.error("Job %s not found in store", job_id)
            return

        num_variations = job.get("num_variations", 1)
        model_quality = job.get("model_quality", "large")
        do_enhance = job.get("enhance_prompt", True)
        music_mode = job.get("music_mode", "instrumental")

        if music_mode == "vocals":
            # ── Vocals pipeline (MiniMax Music 2.5) ──
            if do_enhance:
                await job_manager.update_job(job_id, status=JobStatus.ENHANCING_PROMPT)
                if job_manager.is_cancelled(job_id):
                    return

                style_prompt, final_lyrics = await enhance_vocals_prompt(
                    user_prompt=job["prompt"],
                    lyrics=job.get("lyrics"),
                    genre=job["genre"],
                    mood=job["mood"],
                    duration=job["duration"],
                )
                enhanced = f"{style_prompt}\n---\n{final_lyrics[:80]}..."
                await job_manager.update_job(job_id, enhanced_prompt=enhanced)
            else:
                style_prompt = job["prompt"]
                final_lyrics = (job.get("lyrics") or "").strip()
                if not final_lyrics:
                    raise RuntimeError("Vocals mode requires lyrics when prompt enhancement is disabled")
                enhanced = style_prompt

            if job_manager.is_cancelled(job_id):
                return

            await job_manager.update_job(job_id, status=JobStatus.GENERATING)
            variations = await generate_vocal_variations(
                prompt=style_prompt,
                lyrics=final_lyrics,
            )
        else:
            # ── Instrumental pipeline (MusicGen) ──
            if do_enhance:
                await job_manager.update_job(job_id, status=JobStatus.ENHANCING_PROMPT)
                if job_manager.is_cancelled(job_id):
                    return

                enhanced = await enhance_prompt(
                    user_prompt=job["prompt"],
                    genre=job["genre"],
                    mood=job["mood"],
                    duration=job["duration"],
                )
                await job_manager.update_job(job_id, enhanced_prompt=enhanced)
            else:
                enhanced = job["prompt"]

            if job_manager.is_cancelled(job_id):
                return

            await job_manager.update_job(job_id, status=JobStatus.GENERATING)
            variations = await generate_variations(
                prompt=enhanced,
                duration=job["duration"],
                num_variations=num_variations,
                model_quality=model_quality,
            )

        if job_manager.is_cancelled(job_id):
            return

        if not variations:
            raise RuntimeError("All music generation attempts failed")

        # Step 3: Evaluate (LLM + audio analysis)
        await job_manager.update_job(job_id, status=JobStatus.EVALUATING)
        scored = await evaluate_variations(
            original_prompt=job["prompt"],
            enhanced_prompt=enhanced,
            variations=variations,
            requested_duration=float(job["duration"]) if music_mode != "vocals" else None,
        )

        if job_manager.is_cancelled(job_id):
            return

        # Build result
        best = scored[0]
        alternatives = scored[1:] if len(scored) > 1 else []
        # Vocals always produces 1 variation by design (no knobs to vary)
        effective_requested = 1 if music_mode == "vocals" else num_variations
        result = GenerationResult(
            best=best,
            alternatives=alternatives,
            requested_variations=effective_requested,
            failed_count=max(0, effective_requested - len(variations)),
        )

        await job_manager.update_job(
            job_id,
            status=JobStatus.COMPLETE,
            result=result,
            completed_at=datetime.now(timezone.utc),
        )
        logger.info("Job %s completed successfully", job_id)

    except Exception as e:
        if job_manager.is_cancelled(job_id):
            return
        # Don't overwrite if already in terminal state (e.g. cancelled concurrently)
        raw = job_manager.get_raw_job(job_id)
        if raw and raw["status"] in (JobStatus.COMPLETE, JobStatus.FAILED):
            return
        logger.error("Job %s failed: %s", job_id, e)
        # Sanitize error message — don't expose internal details to user
        user_error = "Generation failed. Please try again."
        if isinstance(e, RuntimeError):
            user_error = str(e)  # RuntimeError messages are intentional user-facing messages
        await job_manager.update_job(
            job_id,
            status=JobStatus.FAILED,
            error=user_error,
            completed_at=datetime.now(timezone.utc),
        )


def _launch_pipeline(job_id: str) -> None:
    """Launch pipeline as background task with proper reference tracking."""
    task = asyncio.create_task(run_pipeline(job_id))
    _background_tasks.add(task)
    task.add_done_callback(_background_tasks.discard)


# ── API Routes ───────────────────────────────────────────────────────


@app.get("/api/health", response_model=HealthResponse)
async def health():
    settings = get_settings()
    return HealthResponse(
        status="ok",
        services={
            "replicate": bool(settings.replicate_api_token),
            "openrouter": bool(settings.openrouter_api_key),
            "clerk": bool(settings.clerk_secret_key),
        },
    )


@app.post("/api/generate", response_model=JobResponse)
async def generate(
    req: GenerateRequest,
    user_id: str = Depends(get_current_user),
):
    settings = get_settings()
    # Rate limiting
    recent_count = await job_manager.count_recent_jobs(user_id)
    if recent_count >= settings.rate_limit_per_user:
        raise HTTPException(
            status_code=429,
            detail=f"Rate limit exceeded. Max {settings.rate_limit_per_user} generations per hour.",
        )

    job_id = job_manager.create_job(
        prompt=req.prompt,
        duration=req.duration,
        genre=req.genre,
        mood=req.mood,
        user_id=user_id,
        num_variations=req.num_variations,
        model_quality=req.model_quality,
        enhance_prompt=req.enhance_prompt,
        music_mode=req.music_mode,
        lyrics=req.lyrics,
    )
    _launch_pipeline(job_id)
    return job_manager.get_job(job_id)


@app.get("/api/jobs/{job_id}", response_model=JobResponse)
async def get_job(
    job_id: str,
    user_id: str = Depends(get_current_user),
):
    if not job_manager.job_belongs_to_user(job_id, user_id):
        raise HTTPException(status_code=404, detail="Job not found")
    return job_manager.get_job(job_id)


@app.post("/api/jobs/{job_id}/cancel")
async def cancel_job(
    job_id: str,
    user_id: str = Depends(get_current_user),
):
    if not job_manager.job_belongs_to_user(job_id, user_id):
        raise HTTPException(status_code=404, detail="Job not found")
    cancelled = await job_manager.cancel_job(job_id)
    if not cancelled:
        raise HTTPException(status_code=400, detail="Job cannot be cancelled (already completed or not found)")
    return {"status": "cancelled"}


@app.get("/api/history", response_model=list[HistoryItem])
async def get_history(
    limit: int = 50,
    offset: int = 0,
    user_id: str = Depends(get_current_user),
):
    limit = max(1, min(100, limit))
    offset = max(0, offset)
    return await job_manager.get_user_jobs(user_id, limit=limit, offset=offset)


# ── Clerk publishable key endpoint (for frontend) ───────────────────


@app.get("/api/config")
async def get_config():
    settings = get_settings()
    return {"clerk_publishable_key": settings.clerk_publishable_key}


@app.get("/api/pricing")
async def get_pricing():
    """Return pricing constants for cost estimation in the frontend."""
    return {
        "vocals": {
            "replicate_cost": 0.02,
            "model_name": "MiniMax Music 2.5",
        },
        "instrumental": {
            "gpu_base_seconds": 15,
            "gpu_per_duration_second": 2.5,
            "cost_per_gpu_second": 0.0014,
            "model_name_prefix": "MusicGen stereo-",
        },
        "llm": {
            "enhance_cost": 0.003,
            "evaluate_single_cost": 0.003,
            "evaluate_multi_cost": 0.004,
        },
    }


# ── Static Files (MUST be last) ─────────────────────────────────────

_frontend_dir = Path(__file__).parent.parent / "frontend"
app.mount("/", StaticFiles(directory=str(_frontend_dir), html=True), name="frontend")
