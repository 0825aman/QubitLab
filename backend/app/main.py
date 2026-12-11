"""
QubitLab FastAPI application entry point — Phase 6 Production Hardened.

Features:
  - Structured logging configuration + X-Request-ID correlation middleware
  - Security headers, payload size guard, and HTTP rate limiting
  - Liveness (/health/live), Readiness (/health/ready), Health (/health), Metrics (/api/v1/metrics)
  - Optional built frontend SPA static serving (single-container Render / Docker mode)
"""

from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
import structlog
from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy.orm import Session

from app.api.middleware.security import SecurityAndObservabilityMiddleware
from app.api.routers import (
    agent,
    auth as auth_router,
    circuit,
    export as export_router,
    projects,
    settings as settings_router,
    simulation,
)
from app.api.ws import manager as ws_manager
from app.config import settings
from app.core.observability.logging_config import configure_logging
from app.core.observability.metrics import metrics
from app.db import repositories as repo
from app.db.database import create_tables, get_db, ping_database

logger = structlog.get_logger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):  # type: ignore[type-arg]
    configure_logging(settings)
    data_dir = Path("data")
    data_dir.mkdir(exist_ok=True)
    create_tables()

    if settings.is_production and "*" in settings.cors_origins:
        logger.warning(
            "config.wildcard_cors_ignored_in_production",
            cors_origins=settings.cors_origins_list,
        )
    if settings.is_production and not settings.auth_secret.strip():
        logger.warning("config.auth_secret_not_set_using_ephemeral_fallback")
    logger.info(
        "app.startup_complete",
        environment=settings.environment,
        max_circuit_qubits=settings.max_circuit_qubits,
        max_simulation_memory_mb=settings.max_simulation_memory_mb,
    )
    yield
    logger.info("app.shutdown_complete")


app = FastAPI(
    title="QubitLab API",
    description="Agentic Quantum Circuit Design, Simulation & Debugging Environment",
    version="0.2.0",
    docs_url="/docs" if settings.enable_api_docs else None,
    redoc_url="/redoc" if settings.enable_api_docs else None,
    openapi_url="/openapi.json" if settings.enable_api_docs else None,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(SecurityAndObservabilityMiddleware)

PREFIX = "/api/v1"
app.include_router(auth_router.router,     prefix=PREFIX)
app.include_router(simulation.router,      prefix=PREFIX)
app.include_router(circuit.router,         prefix=PREFIX)
app.include_router(projects.router,        prefix=PREFIX)
app.include_router(agent.router,           prefix=PREFIX)
app.include_router(settings_router.router, prefix=PREFIX)
app.include_router(export_router.router,   prefix=PREFIX)


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "phase": 6, "version": "0.2.0"}


@app.get("/health/live")
def health_live() -> dict:
    return {"status": "live"}


@app.get("/health/ready")
def health_ready():
    db_ok = ping_database()
    qiskit_ok = False
    try:
        from qiskit import QuantumCircuit
        qc = QuantumCircuit(1)
        qc.h(0)
        qiskit_ok = len(qc.data) == 1
    except Exception:
        qiskit_ok = False

    ready = db_ok and qiskit_ok
    payload = {
        "status": "ready" if ready else "degraded",
        "checks": {
            "database": "ok" if db_ok else "unavailable",
            "quantum_engine": "ok" if qiskit_ok else "unavailable",
            "agent_enabled": settings.agent_enabled,
        },
    }
    return JSONResponse(status_code=200 if ready else 503, content=payload)


@app.get(f"{PREFIX}/metrics")
def get_metrics(db: Session = Depends(get_db)) -> dict:
    active_sessions = 0
    try:
        active_sessions = repo.count_active_user_sessions(db)
    except Exception:
        metrics.record_db_error()
    return metrics.snapshot(
        active_websockets=ws_manager.total_connections(),
        active_sessions=active_sessions,
    )


# ── Optional single-container SPA frontend static serving ─────────────────────
if settings.frontend_dist_dir:
    _dist_path = Path(settings.frontend_dist_dir)
    if _dist_path.is_dir():
        _assets_path = _dist_path / "assets"
        if _assets_path.is_dir():
            app.mount("/assets", StaticFiles(directory=str(_assets_path)), name="assets")

        @app.get("/{full_path:path}", include_in_schema=False)
        def serve_spa(full_path: str):
            if full_path == "api" or full_path.startswith("api/"):
                return JSONResponse(status_code=404, content={"error": "NOT_FOUND"})
            target = _dist_path / full_path
            if full_path and target.is_file() and _dist_path.resolve() in target.resolve().parents:
                return FileResponse(target)
            index_file = _dist_path / "index.html"
            if index_file.is_file():
                return FileResponse(index_file)
            return JSONResponse(status_code=404, content={"error": "NOT_FOUND"})
