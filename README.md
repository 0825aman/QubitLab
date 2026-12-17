<div align="center">

<img src="./assets/project-hero.svg" width="100%" alt="QubitLab project banner">

</div>

# QubitLab

An AI-powered, agentic quantum computing playground.

> **Phase 6 Complete — Production-Hardened, Render/Docker Deployment-Ready Quantum Circuit & Agentic AI Platform**

## Quick Start (Local Development)

### Prerequisites

- Python 3.11+
- Node.js 20+
- Groq API key (free tier, server-side) **or** [Ollama](https://ollama.com/) for local development without API keys

### Backend

```bash
cd backend
python -m venv .venv

# Windows
.venv\Scripts\activate
# macOS/Linux
source .venv/bin/activate

pip install -r requirements.txt

# Copy environment file
cp .env.example .env

# Create data directory
mkdir -p data

# Start the server
uvicorn app.main:app --reload --port 8000
```

The backend API is available at `http://localhost:8000`.  
Interactive API docs: `http://localhost:8000/docs`

### Frontend

```bash
cd frontend
npm install
npm run dev
```

The frontend is available at `http://localhost:5173`.

### Running Tests

**Backend (offline unit + integration suite):**
```bash
cd backend
pytest tests/ -m "not agent_eval" -v
```

*(Note: On Windows with `qiskit-aer` in sandboxed/captured runners, add `-s -p no:faulthandler` if pytest fd capture interferes with DLL initialization.)*

**Backend Live-LLM Evaluation (10 Q&A tests):**
```bash
cd backend
RUN_AGENT_EVAL=1 pytest tests/evaluation/test_agent_qa.py -m agent_eval -v
```

**Frontend:**
```bash
cd frontend
npm test
npm run build
```

### Docker (Production Single-Container & Compose Split Mode)

```bash
# Single-container build (serves React SPA + FastAPI on port 8000, mirrors Render)
docker build -t qubitlab-prod .
docker run -p 8000:8000 -e COOKIE_SECURE=false -e CORS_ORIGINS=http://localhost:8000 qubitlab-prod

# Or multi-container Docker Compose (Nginx UI on :3000 + FastAPI API on :8000)
cp .env.example .env
docker compose up --build
```

Nginx Frontend (Compose): `http://localhost:3000`  
Backend API: `http://localhost:8000` (`/health/ready`, `/api/v1/metrics`)

---

## LLM Configuration (Server-Side Gateway)

All LLM credentials are configured strictly on the backend server in `backend/.env` and are **never** exposed to the frontend.

### Production Primary: Groq (Free Tier)

```env
LLM_PROVIDER=groq
LLM_MODEL=qwen/qwen3.8-27b
GROQ_API_KEY=gsk_...
```

### Secondary Fallback: IBM watsonx.ai (Optional)

Activated automatically as a fallback when configured:

```env
WATSONX_API_KEY=...
WATSONX_PROJECT_ID=...
WATSONX_URL=https://us-south.ml.cloud.ibm.com
```

### Local Development Only: Ollama (No API Key)

1. Install Ollama from https://ollama.com/
2. Pull a tool-calling model: `ollama pull qwen2.5:7b`
3. Set in `backend/.env`:

```env
LLM_PROVIDER=ollama
LLM_MODEL=qwen2.5:7b
OLLAMA_BASE_URL=http://localhost:11434
```

If no LLM provider is configured or quotas are reached, the AI assistant degrades gracefully while circuit editing and Qiskit simulation continue working normally.

---

## Project Structure

```
qubitlab/
├── frontend/       React + TypeScript + Vite + Tailwind CSS + React Flow + Three.js
├── backend/        Python + FastAPI + Pydantic + SQLAlchemy + Qiskit Aer + LangGraph
├── PHASE_*_ARCHITECTURE.md
└── docker-compose.yml
```

---

## Architecture, Roadmap & Production Docs

- [`ARCHITECTURE.md`](ARCHITECTURE.md) — Full system architecture (Phases 1–6)
- [`ROADMAP.md`](ROADMAP.md) — Phase-by-phase implementation roadmap
- [`DEPLOYMENT_GUIDE.md`](DEPLOYMENT_GUIDE.md) — Render Blueprint, persistent disk/Postgres, and Docker deployment guide
- [`SECURITY.md`](SECURITY.md) — Security headers, session lifecycle, secret isolation & audit notes
- [`MONITORING_AND_OBSERVABILITY.md`](MONITORING_AND_OBSERVABILITY.md) — `structlog` JSON correlation, health probes & `/api/v1/metrics`
- [`BACKUP_AND_RECOVERY.md`](BACKUP_AND_RECOVERY.md) — Online WAL-safe SQLite backups (`scripts/backup_db.py`) & recovery
- [`PERFORMANCE_REPORT.md`](PERFORMANCE_REPORT.md) — Measured 1–12 qubit benchmarks & frontend bundle splitting metrics
- [`TESTING_STRATEGY.md`](TESTING_STRATEGY.md) — Offline unit/integration tests, live eval gates & GitHub Actions CI
- [`ENVIRONMENT_VARIABLES.md`](ENVIRONMENT_VARIABLES.md) — Complete backend & frontend environment reference
- [`PHASE_6_IMPLEMENTATION_REPORT.md`](PHASE_6_IMPLEMENTATION_REPORT.md) — Final Phase 6 implementation & readiness report
- [`PHASE_5_ARCHITECTURE.md`](PHASE_5_ARCHITECTURE.md) — Phase 5 activity streaming, human approval, semantic diff, simulation evidence & exports
