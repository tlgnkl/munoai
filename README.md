# MunoAI — AI Music Generation Service

Generate music from natural language descriptions. Type what you want to hear, and MunoAI enhances your prompt, generates multiple variations via Meta's MusicGen, and uses AI evaluation to pick the best result.

## Architecture

```
User → Frontend (Vanilla HTML/JS) → FastAPI Backend
                                         ├── Clerk (JWT auth)
                                         ├── OpenRouter → LLM (prompt enhancement + evaluation)
                                         └── Replicate API (MusicGen stereo-large on GPU)
```

**Request flow:** Authenticate → Submit description → LLM enhances prompt (via OpenRouter) → MusicGen generates 3 variations (parallel GPU instances) → LLM evaluates & ranks → Best result returned with alternatives.

## Architecture Decisions

### Why Replicate instead of self-hosted GPU?
Replicate is architecturally equivalent to a custom GPU farm — on-demand GPU allocation, model deployment, auto-scaling from 0 to N. Building custom infrastructure would take weeks and add operational complexity with zero quality improvement. Using Replicate is the same engineering decision as using AWS instead of buying servers.

### Why MusicGen + prompt enhancement instead of fine-tuning?
Fine-tuning MusicGen to match Suno requires massive proprietary training data, hundreds of GPU-hours, and specialized ML research expertise. Instead, we maximize MusicGen's existing quality through intelligent prompt engineering — converting casual descriptions like "happy jazz" into detailed MusicGen-optimized prompts with specific instruments, BPM, production style. This is the same approach that makes foundation models dramatically more useful via better prompting.

### Why LLM-as-Judge for evaluation?
CLAP (the standard text-audio similarity model) requires ~600MB + PyTorch — too heavy for Replit. Instead, we use an LLM-as-judge (via OpenRouter, any model) to score variations based on how well generation parameters (temperature, top_k) align with the musical characteristics requested. This produces meaningful differentiation between variations and provides human-readable reasoning for the selection.

## API Documentation

Interactive Swagger docs available at `/docs` when the server is running.

| Endpoint | Method | Auth | Description |
|---|---|---|---|
| `/api/health` | GET | No | Service status |
| `/api/generate` | POST | Yes | Submit generation request |
| `/api/jobs/{job_id}` | GET | Yes | Poll job status/result |
| `/api/history` | GET | Yes | User's generation history |

## Setup & Run

### Prerequisites
- Python 3.11+
- [Replicate API token](https://replicate.com/account/api-tokens)
- [OpenRouter API key](https://openrouter.ai/keys)
- [Clerk account](https://clerk.com/) with a project configured

### Local Development

```bash
# Clone and install
git clone <repo-url> && cd munoai
pip install -r requirements.txt

# Configure environment
cp .env.example .env
# Edit .env with your API keys

# Run
uvicorn backend.main:app --reload
# Open http://localhost:8000
```

### Replit
1. Import the repo into Replit
2. Add environment variables in Replit Secrets
3. Click Run — dependencies install automatically

### Clerk Setup
1. Create a Clerk application at clerk.com
2. Copy the publishable and secret keys to `.env`
3. In Clerk Dashboard → Sessions, note the default token lifetime (~60s)
4. The frontend auto-handles token refresh

## With More Time

- **Fine-tune MusicGen** on specific genre datasets via Replicate's Training API for higher quality in target genres
- **Add vocal generation** via Bark model, composited with instrumental tracks
- **User feedback loop** — let users rate generations to improve prompt enhancement over time
- **Caching layer** — similar prompts could reuse existing generations
- **Dedicated GPU deployment** via Replicate Deployments for sub-10s latency (eliminates cold starts)
- **WebSocket status updates** instead of polling for real-time progress
- **Persistent storage** (PostgreSQL) for cross-session history
