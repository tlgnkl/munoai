# MunoAI — AI Music Generation Service

AI-сервис для генерации музыки по текстовому описанию. Пользователь описывает желаемый трек, система улучшает промпт через LLM, генерирует несколько вариаций через MusicGen (Replicate), оценивает качество через LLM-as-judge и возвращает лучший результат.

## Tech Stack

- **Language:** Python 3.11+
- **Framework:** FastAPI 0.115 (async)
- **LLM:** OpenRouter (OpenAI-compatible API) — промпт-энхансмент + оценка
- **Music Gen:** Replicate API (Meta MusicGen stereo-large + MiniMax Music 2.5 for vocals)
- **Auth:** Clerk (JWT, JWKS validation via PyJWT)
- **Frontend:** Vanilla HTML/JS/CSS (served by FastAPI StaticFiles)
- **DB:** SQLite (WAL mode) via aiosqlite — async job history persistence
- **Config:** pydantic-settings + .env

## Project Structure

```
munoai/
├── backend/
│   ├── main.py              # FastAPI app, routes, pipeline orchestration
│   ├── config.py             # Pydantic Settings (env vars)
│   ├── models.py             # Pydantic schemas (request/response)
│   ├── services/
│   │   ├── enhancer.py       # Prompt enhancement via OpenRouter
│   │   ├── evaluator.py      # LLM-as-judge scoring via OpenRouter
│   │   ├── replicate_service.py  # MusicGen + MiniMax generation via Replicate
│   │   └── job_manager.py    # Job store (in-memory + SQLite history)
│   ├── db.py                 # SQLite init & connection (WAL mode)
│   └── middleware/
│       └── auth.py           # Clerk JWT validation
├── frontend/
│   ├── index.html            # SPA entry point
│   ├── js/
│   │   ├── main.js           # DOMContentLoaded, init, event wiring
│   │   ├── auth.js           # Clerk init, sign in/out
│   │   ├── api.js            # apiFetch, token handling
│   │   ├── views.js          # showView, view transitions
│   │   ├── generation.js     # submitGeneration, pollJob, pipeline, elapsed timer
│   │   ├── results.js        # showResult, score gauge, variation cards
│   │   ├── history.js        # loadHistory, switchTab, track cards
│   │   ├── player.js         # createMiniPlayer, pauseAllAudio
│   │   ├── ui.js             # pills, segments, modal, toast, char counter
│   │   ├── celebration.js    # particle animation
│   │   ├── constants.js      # SVG templates, step order, poll config
│   │   └── state.js          # shared mutable state object
│   └── style.css             # Dark theme styles
├── tests/
│   ├── conftest.py           # Shared fixtures (mock settings, DB, etc.)
│   ├── unit/                 # Unit tests (models, evaluator, enhancer, etc.)
│   └── integration/          # API + pipeline integration tests
├── requirements.txt
├── requirements-dev.txt       # Dev dependencies (pytest, ruff, coverage)
├── pyproject.toml             # pytest + ruff config
├── Dockerfile
├── docker-compose.yml
├── .dockerignore
├── .pre-commit-config.yaml
├── .github/workflows/ci.yml  # CI: lint + test
├── .env.example
├── .replit / replit.nix       # Replit deployment config
└── PROJECT_PLAN.md            # Detailed project plan & architecture decisions
```

## Commands

```bash
# Dev server (hot reload)
uvicorn backend.main:app --reload

# Production (Replit)
uvicorn backend.main:app --host 0.0.0.0 --port 8080

# Production (Docker)
docker compose up --build

# Install dependencies
pip install -r requirements.txt        # production
pip install -r requirements-dev.txt    # dev (includes pytest, ruff)

# Run tests (unit + integration)
pytest tests/unit tests/integration --cov=backend --cov-fail-under=80 -q

# Run E2E tests (requires playwright: python -m playwright install chromium)
pytest tests/e2e -q

# Lint & format
ruff check backend/
ruff format backend/

# Verify imports
python -c "from backend.main import app; print(app.title)"
```

## API Endpoints

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/health` | No | Service health check + dependency status |
| POST | `/api/generate` | Yes | Submit music generation request (rate-limited) |
| GET | `/api/jobs/{job_id}` | Yes | Poll job status/result |
| POST | `/api/jobs/{job_id}/cancel` | Yes | Cancel in-progress generation |
| GET | `/api/history` | Yes | User's generation history (paginated: `?limit=50&offset=0`) |
| GET | `/api/config` | No | Clerk publishable key for frontend |
| GET | `/api/pricing` | No | Cost estimation constants for frontend |
| GET | `/docs` | No | Swagger UI |

## Code Style

- Python: 4 spaces, double quotes for strings, ruff for lint + format
- Imports: stdlib -> third-party -> local (grouped, enforced by ruff isort)
- Type hints: используем везде, `Optional[X]` для nullable
- Async: все I/O операции async (Replicate, OpenRouter, JWKS fetch, SQLite via aiosqlite)
- Frontend JS: vanilla ES modules (no build step), camelCase, single quotes
- Tests: pytest + pytest-asyncio, 80%+ coverage required

## Architecture Decisions

- **OpenRouter** вместо прямого Anthropic API — гибкость в выборе модели, один ключ для всех провайдеров
- **In-memory job store + SQLite history** — active jobs in memory, completed jobs persisted to SQLite
- **asyncio.create_task + polling** — стандартный паттерн для long-running tasks в FastAPI
- **Adaptive polling** — 1s for first 30s, 3s after 30s, 5s after 2min (reduces load for long MiniMax runs)
- **StaticFiles mount ПОСЛЕ API routes** — иначе catch-all `"/"` перехватывает API запросы. Uses absolute path via `Path(__file__)`
- **JWKS cache с TTL + asyncio.Lock** — ротация ключей Clerk не сломает auth, рефреш раз в час, Lock предотвращает race condition
- **Rate limiting** — in-memory per-user rate limit (configurable via `RATE_LIMIT_PER_USER` env var)
- **Job cancellation** — cancel endpoint + `is_cancelled()` checks between pipeline stages
- **DOM API вместо innerHTML** — защита от XSS через данные LLM/Replicate
- **Genre/mood как Literal enums** — защита от prompt injection через API
- **Variation cards instead of tabs** — all variations shown as cards with score + reasoning + player; best highlighted with badge/border
- **Rich history cards** — expandable cards with enhanced prompt, reasoning, alternatives with mini players, download + "Generate Again" buttons
- **HistoryItem extended** — backend returns `enhanced_prompt`, `reasoning`, `alternatives[]`, `error` for rich frontend display
- **Sequential variation generation** — Replicate limits concurrent predictions; variations generated one-by-one with retry on failure
- **Generation failure tracking** — `GenerationResult.requested_variations` + `failed_count` propagated to frontend; warning banner when some variations fail
- **lastGenerationParams persisted to localStorage** — "Generate Again" works after page refresh
- **Security headers** — CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy via middleware
- **CORS lockdown** — disabled by default (same-origin); set `CORS_ORIGINS` to enable cross-origin
- **JWT issuer verification** — auto-derived from Clerk publishable key or set via `CLERK_EXPECTED_ISSUER`
- **Error sanitization** — internal errors logged but not exposed to clients; global exception handler
- **Async SQLite** — aiosqlite with singleton connection + asyncio.Lock for writes
- **Evaluator honesty** — scores reflect parameter-to-prompt alignment, not audio quality (labeled "Prompt match")
- **ES modules frontend** — 12 modules in `frontend/js/`, no build step, native `import/export`
- **CI/CD** — GitHub Actions: ruff lint + format check + pytest with 80% coverage gate
- **Audio analysis in evaluator** — downloads generated MP3 via httpx, checks actual duration vs requested (mutagen), detects silence via bytes-per-second ratio; adjusts LLM scores with penalties. Runs concurrently with LLM evaluation via asyncio.gather
- **Structured logging** — structlog with JSON (LOG_FORMAT=json) or colored console output; configured in `backend/logging_config.py`
- **Rate limit from SQLite** — `count_recent_jobs()` is async, combines in-memory active jobs + persisted SQLite history with overlap deduction; survives server restarts
- **Lyrics persistence** — `lyrics` column in SQLite history; saved/returned in HistoryItem; "Generate Again" from vocals history restores lyrics
- **Pricing endpoint** — `/api/pricing` serves cost constants; frontend fetches once and caches; replaces hardcoded prices in JS
- **Dynamic suggestion chips** — change based on selected genre/mood, defined in SUGGESTION_MAP in ui.js
- **Elapsed timer resume** — `resumeActiveJob()` fetches job `created_at` from server and calculates real elapsed time
- **Unified client pattern** — all services (enhancer, evaluator, replicate_service) use `@lru_cache` for client initialization
- **E2E tests** — Playwright-based: starts real FastAPI server with mocked externals, tests full generation flow + frontend serving

## Environment Variables

Копируй `.env.example` → `.env` и заполни:
- `REPLICATE_API_TOKEN` — replicate.com/account/api-tokens
- `OPENROUTER_API_KEY` — openrouter.ai/keys
- `OPENROUTER_MODEL` — дефолт `anthropic/claude-sonnet-4`
- `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY` — clerk.com dashboard
- `CLERK_EXPECTED_ISSUER` — (optional) override JWT issuer check, auto-derived from publishable key
- `CORS_ORIGINS` — (optional) comma-separated allowed origins; empty = same-origin only
- `LOG_FORMAT` — (optional) set to `json` for structured JSON logs; default = colored console

## Gotchas

- Replicate cold start ~60s при первом вызове, далее 15-30s
- Clerk tokens expire ~60s — фронтенд вызывает `getToken()` перед каждым запросом
- Один uvicorn worker = один in-memory store; `--workers N` сломает job polling
- `replicate.async_run()` а не `replicate.run()` в async контексте
- **Replicate SDK 1.0+ требует полную ссылку с хешем версии** для `async_run()` — без хеша даёт 404. Пример: `"meta/musicgen:671ac6..."` вместо `"meta/musicgen"`. Хеши зафиксированы в `MUSICGEN_REF` и `MINIMAX_REF` в `replicate_service.py`
- MiniMax Music 2.5 cold start на Replicate может занять 5+ минут; duration определяется длиной lyrics, не параметром
- `uvicorn --reload` перезапускает сервер при изменении файлов — wipes in-memory jobs mid-generation
- Clerk auth listener fires on every token refresh (~60s) — `appInitialized` flag prevents re-init

## Notes

### Changelog
* **2026-03** — (uncommitted) 10/10 push: Audio analysis in evaluator (duration validation + silence detection via mutagen), Playwright E2E tests (7 tests with real server), rate limiting from SQLite (persists across restarts), unified @lru_cache client pattern, lyrics saved in HistoryItem (Generate Again restores vocals lyrics), structured logging (structlog with JSON/console modes), /api/pricing endpoint (replaces hardcoded frontend prices), dynamic suggestion chips (change by genre/mood), elapsed timer resume with real server time. 158 tests at 85% coverage.
* **2026-03** — (uncommitted) Full project overhaul: Security (JWT issuer verification, CORS lockdown, CSP headers, error sanitization), async SQLite (aiosqlite with singleton connection), honest evaluator labels ("Prompt match"), 123 tests at 83% coverage (unit + integration), frontend modularized into 12 ES modules, CI/CD (GitHub Actions, Dockerfile, docker-compose, pre-commit), history pagination, ruff lint/format, dead CSS cleanup.
* **2026-03** — Sequential variations + Generate Again fix (c69de02): replicate_service generates variations sequentially (Replicate concurrent prediction limit), retry on failure. GenerationResult tracks requested_variations/failed_count, frontend shows warning banner. Fixed isGenerating not reset on complete (broke Generate Again). lastGenerationParams saved to localStorage. Char counter updates on programmatic prompt set.
* **2026-03** — Fix Replicate 404 + enrich all views (6b3e645): pin MUSICGEN_REF/MINIMAX_REF with version hashes (SDK 1.0+ requires explicit version for async_run). Input view: config summary tags. Generation view: context panel with prompt + settings. Results view: metadata bar (model, time, variations) + prompt comparison (original vs enhanced side by side). Mini player: 20px seek area, error state for expired URLs, currentTime/duration display.
* **2026-03** — UX overhaul: variation cards + rich history + vocals hint (777bb9b). Results: replaced alt tabs with variation cards (best badge + score + reasoning + player per card). History: rich expandable cards with enhanced prompt, LLM reasoning, alternatives with mini players, download + "Generate Again" buttons. Backend: HistoryItem extended with enhanced_prompt, reasoning, alternatives[], error; db.py/job_manager.py parse full result_json. Vocals: duration hint in UI. Removed main player (all tracks use mini players). Added pauseAllAudio() on tab switch.
* **2026-03** — Second audit (aa38bf6): replicate_service.py (removed SHA hardcode for MusicGen, safe FileOutput URL extraction), job_manager.py (stuck timeout 600→900s for MiniMax), main.py (vocals pipeline respects enhance_prompt flag, lyrics guard), models.py (model_validator: vocals needs lyrics or enhancement enabled), config.py (rate_limit_per_user ge=1), app.js (apiFetch 30s AbortController timeout, HTTP status-based 404 detection, empty prompt toast, canvas resize handler, Clerk CDN pinned to @5, ARIA roles on alt tabs, modal focus trap with restore)
* **2026-03** — Full diagnostic audit: auth.py (httpx timeout + asyncio.Lock), evaluator.py (regex parsing), enhancer.py (safe STYLE:/LYRICS: parsing), db.py (context manager, migration for metadata columns), config.py (env var validation), main.py (lifespan instead of on_event, absolute StaticFiles path, rate limiting, cancel endpoint), job_manager.py (cancellation, rate counting, metadata in history), models.py (HistoryItem metadata), frontend (adaptive polling, cancel button, history metadata tags, ARIA attributes, focus-visible, prefers-reduced-motion, modal responsive), README.md rewrite with architecture decisions
* **2026-03** — Vocals support + UI stability (1ce27cc): MiniMax Music 2.5 for vocal generation (prompt+lyrics), enhance_vocals_prompt() for style/lyrics LLM enhancement, instrumental/vocals mode toggle, SQLite persistence for job history, appInitialized flag to prevent Clerk token refresh re-init, CORS fixes (removed crossOrigin from mini players, fallback for main player), sign-out cleanup (stop polling), hide duration/variations/quality for vocals mode
* **2026-03** — Full frontend redesign v2 (1662903): removed all backdrop-filter (was 8), removed filter:blur(80px), removed animated filter:drop-shadow. New 3-view flow (input→generation→results): genre/mood pill chips, duration segment control, advanced settings modal, pipeline stages with elapsed timer, alternatives as tabs, expandable history cards. shadcn dark design system
* **2026-03** — Initial commit (0a4d3cf): MVP with MusicGen, OpenRouter enhancer/evaluator, Clerk auth, vanilla frontend
