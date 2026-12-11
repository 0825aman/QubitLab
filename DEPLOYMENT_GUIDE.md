# QubitLab Deployment Guide

This guide covers public cloud deployment on **Render** (zero-cost evaluation tier or Starter persistent-disk tier) as well as local **Docker** and **Docker Compose** deployments. Users access QubitLab through their browser with zero local setup (no Ollama or local Python/Qiskit installation required).

---

## 1. Deployment Modes Compared

| Mode | Architecture | Data Persistence | Cost | Best For |
|---|---|---|---|---|
| **Render Free Tier (Blueprint `render.yaml`)** | Single-container multi-stage Docker (`Dockerfile`) serving SPA + FastAPI | Ephemeral container disk (resets on redeploy/sleep) | **Free** | Public demos, evaluation, portfolio showcase |
| **Render Starter + Persistent Disk** | Single-container Docker + mounted `/var/data` disk (`1 GB`) | Durable SQLite + WAL + local backups across restarts | **\$7/mo** | Small public pilot with durable circuit history |
| **Container + External PostgreSQL** | Single-container Docker (`DATABASE_URL=postgresql+...`) | External managed DB (`Neon`, `Supabase`, Render Postgres) | Free tier / low cost | Multi-worker / zero-data-loss durability |
| **Local Docker Compose (`docker-compose.yml`)** | Nginx static frontend (`:3000`) + FastAPI backend (`:8000`) | Persistent Docker named volume `qubitlab-data` | Free (self-hosted) | Local full-stack testing & offline workflows |

> **Important Note on SQLite + Ephemeral Hosting:** Render's Free Web Service does not attach persistent disks. Circuit projects and chat history created on the Free plan live until container restart/spin-down. For durable cloud storage, either uncomment the `disk:` block in [`render.yaml`](render.yaml) on a paid Starter instance or point `DATABASE_URL` to a managed PostgreSQL database and run `alembic upgrade head`.

---

## 2. Public Render Deployment (`render.yaml` Single-Container)

[`Dockerfile`](Dockerfile) builds the Vite production UI (`frontend/dist`) in Stage 1 and packages Python 3.12 + Qiskit Aer + FastAPI (`backend/start.sh`) in Stage 2, serving both the React SPA and REST/WebSocket APIs from the same origin (`FRONTEND_DIST_DIR=/app/frontend/dist`).

### Step-by-Step Setup

1. Push the repository to GitHub (confirm `git status` shows no `.env` or `.db` files tracked; `.gitignore` and `.dockerignore` exclude them).
2. In Render Dashboard, select **New -> Blueprint** and connect your repository containing [`render.yaml`](render.yaml).
3. Configure secret environment variables in Render (**Environment** tab, marked `sync: false` in `render.yaml`, while `AUTH_SECRET` uses `generateValue: true` automatically):
   - `GROQ_API_KEY`: server-side Groq API key for the default `qwen/qwen3.8-27b` assistant.
   - *(Optional)* `WATSONX_API_KEY`, `WATSONX_PROJECT_ID`, `OPENROUTER_API_KEY`, Google OAuth (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`), and SMTP credentials (`SMTP_HOST`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM_EMAIL`).
   - Update `CORS_ORIGINS` and `APP_BASE_URL` to your provisioned public Render URL (for example, `https://your-service.onrender.com`). Wildcard `*` is automatically stripped when `ENVIRONMENT=production`.
4. *(Optional for Starter Durable Storage)* Upgrade `plan: free` to `plan: starter` in `render.yaml`, uncomment the `disk:` block mounted at `/var/data`, and set:
   ```env
   DATABASE_URL=sqlite:////var/data/qubitlab.db
   DB_BACKUP_DIR=/var/data/backups
   AGENT_CHECKPOINT_DB_PATH=/var/data/qubitlab.db
   ```
5. Render runs the Docker build, executes [`backend/start.sh`](backend/start.sh) (`alembic upgrade head` followed by `uvicorn` honoring dynamic `$PORT` with `--proxy-headers` and `--timeout-graceful-shutdown 15`), and polls `healthCheckPath: /health/ready`.

---

## 3. Production Docker Build & Split Compose Mode

### Single-Container Build (Mirrors Render)
```bash
docker build -t qubitlab-prod .
docker run -d \
  -p 8000:8000 \
  -e ENVIRONMENT=production \
  -e COOKIE_SECURE=false \
  -e CORS_ORIGINS=http://localhost:8000 \
  -e GROQ_API_KEY=your_key_here \
  qubitlab-prod
```
*(Set `COOKIE_SECURE=false` only when testing locally over HTTP `localhost:8000`; keep `COOKIE_SECURE=true` behind HTTPS reverse proxies.)*

### Docker Compose Split Mode (`frontend` Nginx + `backend` FastAPI)
```bash
cp .env.example .env
# Populate GROQ_API_KEY in root .env if AI assistant is desired
docker compose up --build
```
- UI & WebSocket proxy via Nginx: `http://localhost:3000`
- Direct FastAPI OpenAPI docs: `http://localhost:8000/docs`
- Optional local Ollama dev container (never required for production):
  ```bash
  docker compose --profile dev-ollama up --build
  ```

---

## 4. Database Migrations

Fresh deployments run Alembic migrations automatically via `backend/start.sh`:
```bash
cd backend
python -m alembic upgrade head
```
- **Single linear migration chain:** `<base> -> 0001 -> 0002_phase3_simulation -> 0003_phase4_agent -> 0004_phase5_agentic -> 0005_phase6_production -> 0006_session_llm_preferences -> 0007_auth_users_and_projects -> 0008_user_onboarding`.
- **Legacy local SQLite DB note:** If migrating an older pre-existing local development `backend/data/qubitlab.db` that was created via SQLAlchemy `create_tables()` without an `alembic_version` row, stamp the baseline schema first before upgrading:
  ```bash
  python -m alembic stamp head
  ```

---

## 5. Graceful AI Degradation Guarantees

If `GROQ_API_KEY` (and fallback provider keys) are unset, quotas are exhausted, or `AGENT_ENABLED=false`:
- `/health/ready` remains `200 OK` (`database: "ok"`, `quantum_engine: "ok"`, `agent_enabled: true/false`).
- Visual circuit editing, Qiskit Aer simulation, Bloch sphere 3D rendering, version history/compare/restore, and OpenQASM/JSON/CSV/Markdown exports continue working with zero degradation.

---

## 6. Post-Deployment Verification Checklist

1. `GET https://<domain>/health/live` returns `200 {"status": "live"}` with `X-Request-ID`, `CSP`, `HSTS`, and `X-Frame-Options: DENY`.
2. `GET https://<domain>/health/ready` returns `200 {"status": "ready", "checks": {"database": "ok", "quantum_engine": "ok"}}`.
3. Browser loads `/` cleanly, initializes an `HttpOnly` session cookie via `POST /api/v1/settings/session`, connects WebSocket `/api/v1/simulation/ws/{circuitId}`, adds gates, simulates, and exports OpenQASM 2.0.
4. `GET https://<domain>/api/v1/metrics` reports `http`, `simulation`, `agent`, `realtime`, and `process` RSS telemetry.
5. `backend/.venv` or container logs show structured JSON (`LOG_JSON=true`) with `request_id` correlation and **zero secrets**.
