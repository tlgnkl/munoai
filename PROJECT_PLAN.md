# AI Music Generation Service — Project Plan

## Context: What This Project Is

This is a test assignment for a vibe-coding position. The COO's original brief asks to:
- Pick a local model, fine-tune it so generated music is "no worse than Suno"
- Integrate with a GPU farm (spin up on demand, deploy model, generate track)
- Expose REST API with documentation
- Use Clerk for auth
- Deploy on Replit where possible
- Deliver: GitHub repo + demo video

**The brief explicitly states they're evaluating critical thinking and autonomous decision-making.** This is the most important line in the entire assignment. They don't want blind execution — they want to see smart engineering judgment.

## The Core Insight (Why We're Not Fine-Tuning Locally)

Suno has raised $125M+ and trained on massive proprietary datasets. Fine-tuning an open-source model on a laptop to match Suno's quality is not a realistic goal — it's a trap to see if you'll waste time on an impossible task or find a smarter path.

Our approach: **use the best available open model (MusicGen Large, 3.3B params by Meta) via Replicate API, and add an intelligent layer on top that improves output quality through prompt engineering and multi-generation evaluation.**

Replicate IS a GPU farm architecturally — it spins up GPU instances on demand, deploys the model, runs inference, and shuts down. This satisfies the "GPU farm integration" requirement with a production-grade solution instead of a DIY one.

## Architecture Overview

```
User → [Frontend (Replit)] → [Backend API (FastAPI on Replit)]
                                    │
                                    ├── Clerk (auth)
                                    ├── Replicate API (GPU farm + MusicGen)
                                    └── Anthropic API (prompt enhancement + evaluation)
```

### Request Flow

1. User authenticates via Clerk
2. User submits a music generation request: genre, mood, description in natural language
3. Backend sends the user's description to Claude (Anthropic API) to expand it into a detailed MusicGen-optimized prompt — with musical terminology, tempo hints, instrumentation details
4. Backend sends the enhanced prompt to Replicate API, requesting 2–3 variations with different generation parameters (temperature, top_k, etc.)
5. Backend sends the generated audio files back to Claude (using Gemini with audio input, OR uses CLAP-score as a simpler alternative) to evaluate which generation best matches the original intent
6. Best result is returned to the user with a quality score and explanation of why it was chosen
7. All generations are stored so user can also browse alternatives

### Why This Architecture Is Strong

- **Prompt Enhancement** solves the biggest MusicGen weakness — it's very sensitive to prompt quality. "Happy jazz" produces mediocre results. "Upbeat smooth jazz, 120 BPM, featuring walking bass, brush drums, Rhodes piano, warm and inviting atmosphere, coffee shop ambiance" produces much better ones.
- **Multi-generation + evaluation** is how professional AI music tools work internally. Generate several, pick the best. This is a legitimate technique, not a hack.
- **The LLM-as-Judge layer** is a genuinely novel addition that most candidates won't think of.

## Tech Stack

### Backend (Python, FastAPI)
- **FastAPI** — async, auto-generates OpenAPI docs (satisfies "REST service with description")
- **Replicate Python SDK** — for MusicGen inference
- **Anthropic Python SDK** — for prompt enhancement and evaluation
- **Clerk Python/JWT** — for authentication middleware
- Async job pattern: `POST /generate` returns a job_id, `GET /jobs/{id}` returns status/result

### Frontend (React or simple HTML)
- Clean single-page UI
- Clerk auth components (sign in/sign up)
- Music generation form: text input for description, dropdowns for genre/mood/duration
- Audio player for results
- History of past generations

### Infrastructure
- **Replit** for hosting (as requested)
- **Replicate** as GPU backend
- **Clerk** for auth (they hinted at this directly)

## API Design

```
POST   /api/generate
  body: { prompt: string, duration: 10|15|30, genre?: string, mood?: string }
  response: { job_id: string, status: "pending" }

GET    /api/jobs/{job_id}
  response: {
    status: "pending" | "enhancing_prompt" | "generating" | "evaluating" | "complete" | "failed",
    enhanced_prompt?: string,
    result?: {
      best: { url: string, score: number, reasoning: string },
      alternatives: [{ url: string, score: number }]
    }
  }

GET    /api/history
  response: [{ job_id, prompt, created_at, status, result_url }]

GET    /api/health
  response: { status: "ok", services: { replicate: bool, clerk: bool } }
```

All endpoints except `/health` require Clerk JWT in Authorization header.

## Key Implementation Details

### Prompt Enhancement (Claude)
The system prompt for the enhancer should explain that it's converting a casual user description into an optimized MusicGen prompt. MusicGen responds well to:
- Specific instrument names
- Tempo/BPM references
- Genre + subgenre
- Mood adjectives (not just "happy" but "warm, inviting, nostalgic")
- Production style references ("lo-fi", "polished studio", "live recording feel")
- Duration awareness (shorter tracks need simpler arrangements)

The enhancer should output ONLY the enhanced prompt — no explanations or markdown.

### Multi-Generation Strategy
For each request, generate 2–3 variations by varying:
- `temperature` (e.g., 0.8, 1.0, 1.2)
- `top_k` (e.g., 150, 250)
- Slight prompt variations (the LLM can produce 2–3 prompt variants)

This gives genuine variety without excessive API cost.

### Evaluation (LLM-as-Judge)
Two options, implement whichever is more practical:

**Option A — CLAP Score (simpler, deterministic)**
Use the `laion/clap` model to compute text-audio similarity between the original prompt and each generated track. Higher score = better match. This is fast and doesn't require another API call.

**Option B — Gemini with Audio Input (richer, more expensive)**
Send each audio file to Gemini 2.0 Flash (which accepts audio) and ask it to rate on:
- Relevance to original prompt (1–10)
- Musical coherence (1–10)
- Production quality (1–10)
Return structured JSON with scores and reasoning.

**Recommendation: start with Option A (CLAP), add Option B as a "premium evaluation" if time allows.** If neither is feasible quickly, even just generating 3 variants and letting the user pick is valuable — the architecture matters more than the specific evaluation method.

### Async Job Pattern
MusicGen generation takes 15–60 seconds. The API must be async:
1. `POST /generate` creates a job, stores it in memory (dict or SQLite), returns job_id
2. Background task runs the pipeline (enhance → generate → evaluate)
3. Client polls `GET /jobs/{id}` every 2–3 seconds
4. Frontend shows progress through stages: "Enhancing prompt…" → "Generating music (1/3)…" → "Evaluating quality…" → "Done!"

### Clerk Integration
- Frontend: use `@clerk/clerk-js` or `@clerk/clerk-react` for sign-in/sign-up components
- Backend: validate JWT from `Authorization: Bearer <token>` header
- Middleware that extracts user_id from Clerk JWT and attaches to request
- Protect all endpoints except `/health` and `/docs`

## Repository Structure

```
├── README.md              ← This is critical. See below.
├── backend/
│   ├── main.py            ← FastAPI app, routes, startup
│   ├── services/
│   │   ├── replicate_service.py   ← MusicGen generation via Replicate
│   │   ├── enhancer.py            ← Prompt enhancement via Claude
│   │   ├── evaluator.py           ← Quality evaluation (CLAP or LLM)
│   │   └── job_manager.py         ← Async job state management
│   ├── middleware/
│   │   └── auth.py                ← Clerk JWT validation
│   ├── models.py                  ← Pydantic schemas
│   └── config.py                  ← Environment variables
├── frontend/
│   ├── index.html
│   ├── app.js
│   └── style.css
├── .replit                        ← Replit config
├── replit.nix
├── requirements.txt
└── .env.example
```

## README.md — The Most Important File

The README is where you demonstrate critical thinking. Structure it as:

### 1. Project Overview
One paragraph: what this does, how to run it.

### 2. Architecture Decisions
Explain each major choice and why:

**"Why Replicate instead of self-hosted GPU?"**
Replicate is architecturally equivalent to a custom GPU farm — on-demand GPU allocation, model deployment, auto-scaling from 0 to N. Building custom infrastructure would take weeks and add operational complexity with zero quality improvement. Using Replicate is the same engineering decision as using AWS instead of buying servers.

**"Why MusicGen + prompt enhancement instead of raw fine-tuning?"**
Fine-tuning MusicGen to Suno's level requires: (a) massive proprietary training data Suno has and we don't, (b) hundreds of GPU-hours, (c) ML research expertise in audio generation. Instead, we maximize MusicGen's existing quality through intelligent prompt engineering — the same approach that turned GPT-3.5 into a much more useful tool via better prompting without retraining.

**"Why LLM-as-Judge evaluation pipeline?"**
Quality is subjective, but we can systematize it. Instead of hoping one generation is good, we generate multiple candidates and programmatically select the best. This is the same approach used in RLHF, constitutional AI, and professional music production (record multiple takes, pick the best).

### 3. API Documentation
Link to auto-generated Swagger at `/docs`.

### 4. What I Would Do With More Time
- Fine-tune MusicGen on specific genre datasets via Replicate Training API
- Add vocal generation via Bark model
- Implement user feedback loop to improve prompt enhancement
- Add caching layer for similar prompts
- Deploy on dedicated GPU via Replicate Deployments for lower latency

### 5. Setup & Run
Clear, copy-pasteable instructions.

## Environment Variables Needed

```
REPLICATE_API_TOKEN=...
ANTHROPIC_API_KEY=...
CLERK_SECRET_KEY=...
CLERK_PUBLISHABLE_KEY=...
```

## What "Done" Looks Like

A working demo where someone can:
1. Sign in via Clerk
2. Type "relaxing lo-fi beats for studying, with vinyl crackle and soft piano"
3. See the prompt get enhanced in real time
4. Wait 30–60 seconds while 2–3 tracks generate
5. Get back the best result with an audio player, quality score, and access to alternatives
6. See their generation history

The video should walk through this flow and briefly explain the architecture decisions (1–2 minutes max).

## Priority Order (If Time Is Short)

1. **Backend API working end-to-end** — generate music via Replicate from a prompt, return audio URL. Even without enhancement or evaluation, this is the core.
2. **Prompt enhancement** — add the Claude-powered prompt expansion. This visibly improves output quality and is the easiest wow-factor.
3. **Clerk auth** — they specifically asked for it.
4. **Frontend** — even a minimal HTML page is fine. The API is what matters.
5. **Multi-generation + evaluation** — cherry on top.
6. **Polish** — README, error handling, loading states.

Don't try to make everything perfect. A working pipeline with good README beats a half-finished over-engineered system.
