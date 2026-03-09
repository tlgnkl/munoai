# MunoAI — AI Music Generation Service

AI-powered music generation service. Describe the sound you want, and the system enhances your prompt via LLM, generates multiple variations through MusicGen/MiniMax, evaluates quality (LLM + audio analysis), and returns the best result.

## How It Works

```
User prompt → LLM Enhancement → Music Generation → Evaluation → Best result
                (OpenRouter)       (Replicate)     (LLM + Audio)
```

1. **Sign in** via Clerk and describe a track (genre, mood, free-text)
2. **Prompt enhancement** — LLM expands casual description into a MusicGen-optimized prompt with instruments, tempo, production style
3. **Generation** — 1–3 variations with different parameters via Replicate GPU infrastructure
4. **Evaluation** — hybrid scoring: LLM rates parameter-to-prompt alignment + audio analyzer checks duration match and silence detection
5. **Result** — best track with score, reasoning, and all alternatives available for playback

Two pipelines:
- **Instrumental** — Meta MusicGen stereo-large (3.3B params)
- **Vocals** — MiniMax Music 2.5 (prompt + structured lyrics, AI-written or user-provided)

## Quick Start

### Prerequisites

- Python 3.11+
- API keys: [Replicate](https://replicate.com/account/api-tokens), [OpenRouter](https://openrouter.ai/keys), [Clerk](https://clerk.com)

### Local Development

```bash
git clone <repo-url> && cd munoai

# Install dependencies
pip install -r requirements.txt

# Configure environment
cp .env.example .env
# Open .env and fill in your API keys (4 required values)

# Start dev server
uvicorn backend.main:app --reload
```

Open **http://localhost:8000** — sign in via Clerk, describe a track, generate.

### Docker

```bash
cp .env.example .env
# Fill in .env with your API keys

docker compose up --build
```

Open **http://localhost:8080**.

Data persists in a Docker volume (`app-data`). To reset: `docker compose down -v`.

### Replit

1. Import repo into Replit
2. Add the 4 required env vars in **Secrets** tab
3. Click **Run** — dependencies install automatically via `replit.nix`

## Environment Variables

```bash
# ── Required ──────────────────────────────────────────────
REPLICATE_API_TOKEN=r8_...        # replicate.com/account/api-tokens
OPENROUTER_API_KEY=sk-or-v1-...   # openrouter.ai/keys
CLERK_SECRET_KEY=sk_test_...      # clerk.com dashboard
CLERK_PUBLISHABLE_KEY=pk_test_... # clerk.com dashboard

# ── Optional ──────────────────────────────────────────────
OPENROUTER_MODEL=anthropic/claude-sonnet-4  # LLM model (default)
RATE_LIMIT_PER_USER=10                       # Max generations/hour/user
CORS_ORIGINS=                                # Comma-separated origins (empty = same-origin)
LOG_FORMAT=json                              # "json" for structured logs, omit for console
```

All optional vars have sensible defaults. See `.env.example` for full documentation.

## Running Tests

```bash
# Install dev dependencies
pip install -r requirements-dev.txt

# Run unit + integration tests with coverage
pytest tests/unit tests/integration --cov=backend --cov-fail-under=80 -q

# Run E2E tests (no external dependencies needed — mocks built in)
pytest tests/e2e -q

# Run everything
pytest --cov=backend --cov-fail-under=80 -q
```

Current: **158 tests, 85% coverage**.

### Lint

```bash
ruff check backend/       # lint
ruff format backend/      # auto-format
ruff format --check backend/  # check without modifying
```

### Verify app loads

```bash
python -c "from backend.main import app; print(app.title)"
```

## API Endpoints

Interactive docs at `/docs` (Swagger UI) when the server is running.

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/health` | No | Service health + dependency status |
| `POST` | `/api/generate` | JWT | Submit generation request (rate-limited) |
| `GET` | `/api/jobs/{job_id}` | JWT | Poll job status and result |
| `POST` | `/api/jobs/{job_id}/cancel` | JWT | Cancel in-progress generation |
| `GET` | `/api/history?limit=50&offset=0` | JWT | Paginated generation history |
| `GET` | `/api/config` | No | Clerk publishable key for frontend |
| `GET` | `/api/pricing` | No | Cost estimation constants |

### Example: Generate Request

```json
POST /api/generate
{
  "prompt": "Dreamy lo-fi with vinyl crackle and soft piano",
  "music_mode": "instrumental",
  "duration": 15,
  "genre": "lo-fi",
  "mood": "relaxing",
  "num_variations": 2,
  "model_quality": "large",
  "enhance_prompt": true
}
```

### Example: Job Response (complete)

```json
{
  "job_id": "a1b2c3d4e5f6",
  "status": "complete",
  "enhanced_prompt": "Downtempo lo-fi hip-hop, 75 BPM, warm Rhodes piano...",
  "result": {
    "best": {
      "url": "https://replicate.delivery/...",
      "score": 8.5,
      "reasoning": "Warm and cohesive with strong genre fit"
    },
    "alternatives": [...]
  }
}
```

## Project Structure

```
munoai/
├── backend/
│   ├── main.py                    # FastAPI app, routes, pipeline, security middleware
│   ├── config.py                  # Pydantic Settings (env vars, validation)
│   ├── models.py                  # Pydantic schemas (request/response)
│   ├── db.py                      # Async SQLite (aiosqlite, WAL mode, singleton conn)
│   ├── logging_config.py          # Structured logging (structlog, JSON/console)
│   ├── services/
│   │   ├── enhancer.py            # Prompt enhancement (instrumental + vocals)
│   │   ├── evaluator.py           # Hybrid scoring: LLM + audio analysis
│   │   ├── audio_analyzer.py      # Duration validation + silence detection (mutagen)
│   │   ├── replicate_service.py   # MusicGen + MiniMax generation via Replicate
│   │   └── job_manager.py         # Job lifecycle, rate limiting (memory + DB), cancel
│   └── middleware/
│       └── auth.py                # Clerk JWT/JWKS (TTL cache, key rotation, issuer check)
├── frontend/
│   ├── index.html                 # SPA entry point (ARIA, semantic HTML)
│   ├── js/                        # 12 ES modules (no build step)
│   │   ├── main.js                # Init, event wiring
│   │   ├── auth.js                # Clerk init, sign in/out
│   │   ├── api.js                 # apiFetch with AbortController timeout
│   │   ├── views.js               # View transitions
│   │   ├── generation.js          # Submit, poll, pipeline visualization
│   │   ├── results.js             # Score gauge, variation cards, prompt comparison
│   │   ├── history.js             # Track cards, expandable details, "Generate Again"
│   │   ├── player.js              # Mini audio player, pause-all
│   │   ├── ui.js                  # Pills, segments, modal, toast, cost estimate
│   │   ├── celebration.js         # Completion particle animation
│   │   ├── constants.js           # SVGs, step order, poll config
│   │   └── state.js               # Shared mutable state
│   └── style.css                  # Dark theme (CSS variables, responsive, a11y)
├── tests/
│   ├── conftest.py                # Shared fixtures (mock settings, DB, job store)
│   ├── unit/                      # 7 unit test files
│   ├── integration/               # 2 integration test files
│   └── e2e/                       # Playwright-based E2E tests
├── requirements.txt               # Production dependencies
├── requirements-dev.txt           # Dev: pytest, ruff, coverage
├── pyproject.toml                 # pytest + ruff + coverage config
├── Dockerfile                     # python:3.11-slim
├── docker-compose.yml             # With persistent volume
├── .dockerignore
├── .pre-commit-config.yaml        # ruff + whitespace + yaml checks
├── .github/workflows/ci.yml       # Lint gate → test gate (80% coverage)
└── .env.example                   # All env vars documented
```

## Architecture Decisions

| Decision | Chosen | Why |
|----------|--------|-----|
| Music model | MusicGen via Replicate | Replicate = managed GPU farm; fine-tuning impractical for test assignment scope |
| Vocals model | MiniMax Music 2.5 | Best vocal quality available on Replicate |
| LLM provider | OpenRouter | Model flexibility with single API key; can swap Claude/GPT/Gemini |
| Evaluation | LLM + audio analysis | Hybrid: LLM scores parameter alignment, audio_analyzer validates duration + silence |
| Auth | Clerk JWT with JWKS | Production-grade; issuer auto-derived from publishable key |
| Frontend | Vanilla ES modules | No build step; 12 modules with shared state; no framework needed at this scale |
| Database | SQLite via aiosqlite | Zero-config async persistence; WAL mode for concurrent reads |
| Security | CSP + CORS lockdown + error sanitization | SecurityHeadersMiddleware; CORS disabled by default; internal errors never leaked |
| Logging | structlog | JSON in production (`LOG_FORMAT=json`), colored console in dev |
| CI | GitHub Actions | Lint gate (ruff) → test gate (pytest, 80% coverage minimum) |

### Honest Limitations

- **Evaluator** scores parameter-to-prompt alignment + audio duration/silence, but does not "listen" to the music. Users can compare alternatives themselves.
- **Replicate URLs expire** after ~1 hour. Old history tracks show "expired" in the player.
- **Single-worker only** — `uvicorn --workers N` would break in-memory job store. Use one worker.
- **MiniMax cold start** can take 5+ minutes on first call. Subsequent calls: ~30–90s.

## What I Would Do With More Time

1. **Gemini 2.0 Flash audio evaluation** — pass generated MP3 to Gemini for genuine audio quality assessment
2. **User feedback loop** — let users rate tracks to improve prompt enhancement over time
3. **WebSocket progress** — replace polling with SSE/WebSocket for real-time pipeline updates
4. **S3 audio proxy** — persist generated audio to avoid Replicate URL expiration
5. **PostgreSQL + Redis** — for multi-instance deployment with shared state
6. **Streaming preview** — start playback before full generation completes
