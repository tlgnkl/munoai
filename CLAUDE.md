# MunoAI — AI Music Generation Service

AI-сервис для генерации музыки по текстовому описанию. Пользователь описывает желаемый трек, система улучшает промпт через LLM, генерирует несколько вариаций через MusicGen (Replicate), оценивает качество через LLM-as-judge и возвращает лучший результат.

## Tech Stack

- **Language:** Python 3.11+
- **Framework:** FastAPI 0.115 (async)
- **LLM:** OpenRouter (OpenAI-compatible API) — промпт-энхансмент + оценка
- **Music Gen:** Replicate API (Meta MusicGen stereo-large)
- **Auth:** Clerk (JWT, JWKS validation via PyJWT)
- **Frontend:** Vanilla HTML/JS/CSS (served by FastAPI StaticFiles)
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
│   │   ├── replicate_service.py  # MusicGen generation via Replicate
│   │   └── job_manager.py    # In-memory job store
│   └── middleware/
│       └── auth.py           # Clerk JWT validation
├── frontend/
│   ├── index.html            # SPA entry point
│   ├── app.js                # Clerk auth, API calls, UI logic
│   └── style.css             # Dark theme styles
├── requirements.txt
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

# Install dependencies
pip install -r requirements.txt

# Verify imports
python -c "from backend.main import app; print(app.title)"
```

## API Endpoints

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/health` | No | Service health check |
| POST | `/api/generate` | Yes | Submit music generation request |
| GET | `/api/jobs/{job_id}` | Yes | Poll job status/result |
| GET | `/api/history` | Yes | User's generation history |
| GET | `/api/config` | No | Clerk publishable key for frontend |
| GET | `/docs` | No | Swagger UI |

## Code Style

- Python: 4 spaces, double quotes for strings
- Imports: stdlib -> third-party -> local (grouped)
- Type hints: используем везде, `Optional[X]` для nullable
- Async: все I/O операции async (Replicate, OpenRouter, JWKS fetch)
- Frontend JS: vanilla, no build step, camelCase, double quotes

## Architecture Decisions

- **OpenRouter** вместо прямого Anthropic API — гибкость в выборе модели, один ключ для всех провайдеров
- **In-memory job store** — достаточно для демо, нет необходимости в БД
- **asyncio.create_task + polling** — стандартный паттерн для long-running tasks в FastAPI
- **StaticFiles mount ПОСЛЕ API routes** — иначе catch-all `"/"` перехватывает API запросы
- **JWKS cache с TTL** — ротация ключей Clerk не сломает auth, рефреш раз в час
- **DOM API вместо innerHTML** — защита от XSS через данные LLM/Replicate
- **Genre/mood как Literal enums** — защита от prompt injection через API

## Environment Variables

Копируй `.env.example` → `.env` и заполни:
- `REPLICATE_API_TOKEN` — replicate.com/account/api-tokens
- `OPENROUTER_API_KEY` — openrouter.ai/keys
- `OPENROUTER_MODEL` — дефолт `anthropic/claude-sonnet-4`
- `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY` — clerk.com dashboard

## Gotchas

- Replicate cold start ~60s при первом вызове, далее 15-30s
- Clerk tokens expire ~60s — фронтенд вызывает `getToken()` перед каждым запросом
- Один uvicorn worker = один in-memory store; `--workers N` сломает job polling
- `replicate.async_run()` а не `replicate.run()` в async контексте

## Notes

### Changelog
* **2026-03** — Full frontend redesign v2 (performance + UX): removed all backdrop-filter (was 8), removed filter:blur(80px) ambient bg (pre-soft radial-gradients, no filter), removed animated filter:drop-shadow logo (static SVG), button shimmer only on :hover. New 3-view flow (input→generation→results): genre/mood pill chips, duration segment control, advanced settings modal, vertical pipeline stages with elapsed timer, alternatives as tabs, expandable history cards. shadcn dark design system (solid backgrounds, 1px borders, 6px radius, no glass morphism)
* **2026-03** — Backend: `replicate_service.py` model map fix — "medium" now maps to "large" (stereo-medium model deprecated on Replicate)
* **2026-03** — Pre-demo polish: frontend redesign (CSS variables, progress indicator, animations, accordion, toasts, skeleton loading, download/copy/regenerate buttons, localStorage persistence, suggestion chips); backend resilience (Replicate 120s timeout, job_manager encapsulation, cleanup task, real health checks, CORS config); UX improvements (1s polling, retry logic, debounce, Ctrl+Enter, double-submit prevention)
