# MunoAI — AI Music Generation Service

An AI-powered music generation service that transforms natural language descriptions into high-quality audio tracks. Users describe the sound they imagine, and the system enhances their prompt through an LLM, generates multiple variations via state-of-the-art music AI models, evaluates quality, and returns the best result.

## How It Works

```
User prompt → LLM Enhancement → Multi-generation → Evaluation → Best result
                 (OpenRouter)       (Replicate)      (LLM-as-Judge)
```

1. **User** signs in via Clerk and describes a track: genre, mood, free-text description
2. **Prompt Enhancement** — an LLM (via OpenRouter) expands the casual description into a MusicGen-optimized prompt with specific instruments, tempo, production style
3. **Multi-generation** — 1–3 variations generated in parallel with different parameters (temperature, top_k) via Replicate's GPU infrastructure
4. **Evaluation** — LLM-as-Judge scores each variation on genre fit, mood accuracy, and coherence
5. **Result** — best track returned with quality score, reasoning, and access to alternatives

Two generation pipelines:
- **Instrumental** — Meta MusicGen stereo-large (3.3B params) via Replicate
- **Vocals** — MiniMax Music 2.5 via Replicate (prompt + structured lyrics with AI-written or user-provided text)

## Architecture Decisions

### Why Replicate instead of self-hosted GPU?

Replicate is architecturally equivalent to a custom GPU farm — it provisions GPU instances on demand, deploys models, runs inference, and scales to zero when idle. Building custom GPU infrastructure would add weeks of DevOps work and operational complexity with zero quality improvement to the generated music. This is the same engineering decision as using managed cloud services instead of rack-mounting servers.

### Why MusicGen + prompt enhancement instead of fine-tuning?

Fine-tuning MusicGen to match Suno's quality requires: (a) massive proprietary training datasets that Suno has spent $125M+ acquiring, (b) hundreds of GPU-hours of training, (c) deep ML research expertise in audio diffusion models. This is not achievable in a test assignment timeframe — and attempting it would demonstrate poor engineering judgment, not ambition.

Instead, we maximize MusicGen's existing quality through **intelligent prompt engineering**. MusicGen is extremely sensitive to prompt quality — "happy jazz" produces mediocre output, while "Upbeat smooth jazz, 120 BPM, walking bass, brush drums, Rhodes piano, warm coffee-shop ambiance" produces significantly better results. The LLM enhancement layer bridges this gap automatically.

### Why OpenRouter instead of direct Anthropic API?

OpenRouter provides an OpenAI-compatible API that routes to any LLM provider (Anthropic, Google, OpenAI, etc.) with a single API key. This gives flexibility to switch models without code changes — useful for cost optimization and when newer models become available.

### Why LLM-as-Judge evaluation?

Generating multiple candidates and selecting the best is how professional AI music tools work internally. Our evaluator scores variations based on how well their generation parameters (temperature, top_k) match the requested genre/mood/style.

**Honest limitation:** The current evaluator analyzes generation *parameters*, not the audio itself. It predicts quality based on how appropriate the config is for the requested style (e.g., lower temperature for structured genres like classical, higher for ambient/experimental). This is a heuristic, not true audio analysis.

For real audio evaluation, two approaches were considered:
- **CLAP score** — text-audio similarity scoring (requires ~600MB PyTorch dependency, impractical for Replit)
- **Gemini 2.0 Flash with audio input** — genuine audio understanding, but adds significant API cost and latency

The current approach was chosen as a pragmatic tradeoff. Users can also listen to all alternatives and choose their preferred variation themselves.

### Why vanilla JS instead of React?

The brief didn't specify a framework requirement. Vanilla JS avoids build steps, keeps the deployment simple on Replit, and reduces the dependency surface. The frontend is ~1400 lines — manageable without a framework. For a production app with a growing team, React/Vue would be the right choice.

### Why SQLite for persistence?

In-memory job storage is lost on server restart. SQLite (WAL mode) provides persistence with zero infrastructure — no database server to configure. Perfect for a single-instance deployment on Replit. PostgreSQL would be the right choice for multi-instance production deployment.

## API Documentation

Interactive Swagger UI available at `/docs` when the server is running.

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/health` | No | Service health + dependency status |
| `POST` | `/api/generate` | JWT | Submit music generation request |
| `GET` | `/api/jobs/{job_id}` | JWT | Poll job status and result |
| `POST` | `/api/jobs/{job_id}/cancel` | JWT | Cancel an in-progress generation |
| `GET` | `/api/history` | JWT | User's generation history with metadata |
| `GET` | `/api/config` | No | Clerk publishable key for frontend |

### Generation Request

```json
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

### Job Response (polling)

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

## Setup & Run

### Prerequisites
- Python 3.11+
- API keys: Replicate, OpenRouter, Clerk

### Quick Start

```bash
# Clone and install
git clone <repo-url> && cd munoai
pip install -r requirements.txt

# Configure environment
cp .env.example .env
# Edit .env with your API keys

# Run (development)
uvicorn backend.main:app --reload

# Run (production / Replit)
uvicorn backend.main:app --host 0.0.0.0 --port 8080
```

Open `http://localhost:8000` — sign in via Clerk, describe a track, generate.

### Replit

1. Import the repo into Replit
2. Add environment variables in Replit Secrets
3. Click Run — dependencies install automatically

### Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `REPLICATE_API_TOKEN` | Yes | [replicate.com/account/api-tokens](https://replicate.com) |
| `OPENROUTER_API_KEY` | Yes | [openrouter.ai/keys](https://openrouter.ai) |
| `OPENROUTER_MODEL` | No | Default: `anthropic/claude-sonnet-4` |
| `CLERK_SECRET_KEY` | Yes | [clerk.com](https://clerk.com) dashboard |
| `CLERK_PUBLISHABLE_KEY` | Yes | Clerk dashboard |
| `CORS_ORIGINS` | No | Comma-separated origins (default: `*`) |
| `RATE_LIMIT_PER_USER` | No | Max generations/hour/user (default: `10`) |

## Project Structure

```
munoai/
├── backend/
│   ├── main.py                   # FastAPI app, routes, pipeline, lifespan
│   ├── config.py                 # Pydantic Settings with validation
│   ├── models.py                 # Request/response schemas
│   ├── db.py                     # SQLite (WAL mode) with context manager
│   ├── services/
│   │   ├── enhancer.py           # Prompt enhancement (instrumental + vocals)
│   │   ├── evaluator.py          # LLM-as-Judge scoring (regex parsing)
│   │   ├── replicate_service.py  # MusicGen + MiniMax generation
│   │   └── job_manager.py        # Job lifecycle, rate limiting, cancellation
│   └── middleware/
│       └── auth.py               # Clerk JWT/JWKS validation (with Lock + timeout)
├── frontend/
│   ├── index.html                # SPA with ARIA attributes
│   ├── app.js                    # Auth, generation, adaptive polling, cancel
│   └── style.css                 # shadcn dark theme, reduced-motion, focus-visible
├── requirements.txt
└── PROJECT_PLAN.md
```

## What I Would Do With More Time

1. **Real audio evaluation** — integrate Gemini 2.0 Flash with audio input for genuine quality assessment, or implement CLAP scoring as a lighter alternative
2. **User feedback loop** — let users rate generations to build a dataset for improving prompt enhancement over time
3. **Fine-tuning pipeline** — use Replicate Training API to fine-tune MusicGen on genre-specific datasets for higher quality in target genres
4. **Caching layer** — cache similar prompts to avoid redundant generations (embedding similarity search)
5. **WebSocket for progress** — replace polling with server-sent events or WebSockets for real-time pipeline updates
6. **Streaming audio preview** — start playing audio before the full file is generated
7. **Prompt history & templates** — save and reuse successful prompts as templates
8. **Multi-language UI** — the LLM handles any input language, but the UI is English-only
9. **Content Security Policy** — add CSP headers to prevent XSS
10. **Pagination** — history endpoint returns all items; add cursor-based pagination for scale

## Tech Decisions Summary

| Decision | Chosen | Alternative Considered | Why |
|----------|--------|----------------------|-----|
| Music model | MusicGen via Replicate | Self-hosted fine-tuned model | Replicate = managed GPU farm; fine-tuning impractical |
| Vocals model | MiniMax Music 2.5 | Bark, SunoAI | Best quality for vocal generation available on Replicate |
| LLM provider | OpenRouter | Direct Anthropic SDK | Model flexibility, single API key |
| Evaluation | LLM parameter analysis | CLAP / Gemini audio | Pragmatic tradeoff; no heavy ML deps for Replit |
| Auth | Clerk JWT | Custom auth | Required by brief; production-grade |
| Frontend | Vanilla JS | React/Vue | No build step; simple Replit deployment |
| DB | SQLite WAL | PostgreSQL | Zero-config persistence; single instance |
| Hosting | Replit | AWS/GCP | Required by brief |
