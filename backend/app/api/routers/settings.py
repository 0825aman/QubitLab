"""
Settings & Session Lifecycle REST router — Phase 4, 5 & 6.

Exposes strictly non-secret application settings, LLM connectivity check,
and stateful session issuance / revocation backed by `user_sessions`.
API keys are NEVER returned or accepted from the frontend.
"""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.dependencies import (
    SESSION_COOKIE_NAME,
    extract_presented_session_id,
    generate_session_id,
    require_authenticated_user,
    resolve_effective_llm_for_session,
)
from app.config import settings
from app.core.agent.gateway import build_token_usage_summary
from app.core.agent.guardrails import build_guardrail_posture
from app.core.agent.providers import SUPPORTED_PROVIDERS, ProviderFactory
from app.db import repositories as repo
from app.db.database import get_db

router = APIRouter(prefix="/settings", tags=["settings"])


class LLMModelOption(BaseModel):
    id: str
    label: str


class QuantumModelCardProfile(BaseModel):
    runtime_role: str
    deployment_scope: str
    tool_calling_rating: str
    tool_calling_note: str
    math_formatting_rating: str
    math_formatting_note: str
    latency_quota_profile: str
    best_quantum_tasks: str
    trust_caveat: str


class LLMProviderOption(BaseModel):
    provider: str
    label: str
    description: str
    default_model: str
    configured: bool
    models: list[LLMModelOption] = Field(default_factory=list)
    quantum_profile: Optional[QuantumModelCardProfile] = None


class GuardrailPostureResponse(BaseModel):
    enabled: bool = True
    prompt_injection_blocking: bool = True
    cross_circuit_isolation: bool = True
    human_in_the_loop_required: bool = True
    secret_dlp_redaction: bool = True
    quantum_grounding_checks: bool = True
    markdown_xss_sanitization: bool = True
    max_output_tokens: int = 2048
    max_tool_calls_per_turn: int = 5
    max_staged_ops_per_turn: int = 25
    max_circuit_qubits: int = 12
    max_circuit_gates: int = 500
    max_circuit_step: int = 200


class ModelTokenUsageResponse(BaseModel):
    id: str
    label: str
    tokens_used: int = 0
    requests_used: int = 0
    provider_token_limit: Optional[int] = None
    share_of_provider_pct: float = 0.0


class ProviderTokenUsageResponse(BaseModel):
    provider: str
    label: str
    configured: bool
    tokens_used: int = 0
    token_limit: Optional[int] = None
    remaining_tokens: Optional[int] = None
    utilization_pct: float = 0.0
    requests_used: int = 0
    request_limit: int = 200
    is_exhausted: bool = False
    quota_scope: str = "provider_daily_utc"
    models: list[ModelTokenUsageResponse] = Field(default_factory=list)


class UserHourlyUsageResponse(BaseModel):
    requests_used: int = 0
    request_limit: int = 30


class TokenUsageSummaryResponse(BaseModel):
    window: str = "utc_daily"
    resets_at: str
    user_hourly: UserHourlyUsageResponse
    providers: list[ProviderTokenUsageResponse] = Field(default_factory=list)


class PublicSettingsResponse(BaseModel):
    llm_provider: str
    llm_model: str
    default_llm_provider: str
    default_llm_model: str
    agent_enabled: bool
    auto_simulate_threshold: int
    simulation_debounce_ms: int
    configured_providers: list[str]
    available_llms: list[LLMProviderOption] = Field(default_factory=list)
    guardrails: Optional[GuardrailPostureResponse] = None
    token_usage: Optional[TokenUsageSummaryResponse] = None
    max_requests_per_user_per_hour: int
    max_requests_per_day_global: int
    max_circuit_qubits: int
    max_simulation_shots: int
    max_simulation_memory_mb: float


class LLMHealthCheckRequest(BaseModel):
    provider: Optional[str] = None
    model: Optional[str] = None


class LLMHealthCheckResponse(BaseModel):
    provider: str
    reachable: bool
    model: str
    latency_ms: int
    message: str


class UpdateLLMSettingsRequest(BaseModel):
    provider: str
    model: Optional[str] = None


class SimulationSettingsUpdate(BaseModel):
    auto_simulate_threshold: int = Field(ge=1, le=20)


class SessionInfoResponse(BaseModel):
    session_id: str
    authenticated: bool = True
    expires_at: Optional[datetime] = None


class SessionRevokeResponse(BaseModel):
    revoked: bool
    session_id: Optional[str] = None


def _ensure_active_session(
    request: Request,
    response: Response,
    db: Session,
) -> tuple[str, object]:
    existing = extract_presented_session_id(request)
    session_id = existing or generate_session_id()

    if existing:
        existing_row = repo.get_user_session(db, existing)
        if existing_row is not None and existing_row.revoked_at is not None:
            session_id = generate_session_id()

    sess_row = repo.create_or_touch_user_session(
        db,
        session_id,
        ttl_hours=settings.session_ttl_hours,
        user_agent=request.headers.get("user-agent"),
    )
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=session_id,
        httponly=True,
        secure=settings.effective_cookie_secure,
        samesite="lax",
        max_age=settings.session_ttl_hours * 3600,
        path="/",
    )
    return session_id, sess_row


def _build_public_settings(db: Session, session_id: Optional[str]) -> PublicSettingsResponse:
    active_provider, active_model = resolve_effective_llm_for_session(db, session_id, settings)
    usage = build_token_usage_summary(db, session_id=session_id, app_settings=settings)
    return PublicSettingsResponse(
        llm_provider=active_provider,
        llm_model=active_model,
        default_llm_provider=settings.llm_provider,
        default_llm_model=settings.llm_model,
        agent_enabled=settings.agent_enabled,
        auto_simulate_threshold=settings.auto_simulate_threshold,
        simulation_debounce_ms=settings.simulation_debounce_ms,
        configured_providers=ProviderFactory.configured_providers(settings),
        available_llms=[LLMProviderOption(**item) for item in ProviderFactory.provider_catalog(settings)],
        guardrails=GuardrailPostureResponse(**build_guardrail_posture(settings)),
        token_usage=TokenUsageSummaryResponse(**usage),
        max_requests_per_user_per_hour=settings.agent_max_requests_per_user_per_hour,
        max_requests_per_day_global=settings.agent_max_requests_per_day_global,
        max_circuit_qubits=settings.max_circuit_qubits,
        max_simulation_shots=settings.max_simulation_shots,
        max_simulation_memory_mb=settings.max_simulation_memory_mb,
    )


@router.post("/session", response_model=SessionInfoResponse)
@router.get("/session", response_model=SessionInfoResponse)
def ensure_session_cookie(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> SessionInfoResponse:
    """
    Issue or renew a server-tracked HttpOnly session cookie with configured TTL.
    If the presented session has been revoked or expired, mints a fresh session.
    """
    session_id, sess_row = _ensure_active_session(request, response, db)
    return SessionInfoResponse(
        session_id=session_id,
        authenticated=bool(getattr(sess_row, "user_id", None)),
        expires_at=sess_row.expires_at,
    )


@router.post("/session/revoke", response_model=SessionRevokeResponse)
def revoke_current_session(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> SessionRevokeResponse:
    """Revoke the caller's session server-side and clear the session cookie."""
    presented = extract_presented_session_id(request)
    if presented:
        repo.revoke_user_session(db, presented)
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/")
    return SessionRevokeResponse(revoked=bool(presented), session_id=presented)


@router.get("", response_model=PublicSettingsResponse)
def get_public_settings(
    request: Request,
    db: Session = Depends(get_db),
) -> PublicSettingsResponse:
    """Return non-sensitive application, limit, and effective session LLM settings."""
    return _build_public_settings(db, extract_presented_session_id(request))


@router.put("/llm", response_model=PublicSettingsResponse)
def update_llm_settings(
    body: UpdateLLMSettingsRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> PublicSettingsResponse:
    """Persist a session-scoped LLM provider and model selection (never stores API keys)."""
    session_id, _ = require_authenticated_user(db, extract_presented_session_id(request))
    provider = body.provider.lower().strip()
    if provider not in SUPPORTED_PROVIDERS:
        raise HTTPException(
            status_code=422,
            detail={
                "error": "INVALID_LLM_PROVIDER",
                "message": f"Unsupported LLM provider '{body.provider}'.",
            },
        )

    ollama_prod_blocked = (
        provider == "ollama"
        and settings.is_production
        and ProviderFactory._is_localhost_url(settings.ollama_base_url)
    )
    if ollama_prod_blocked or not ProviderFactory.is_provider_configured(provider, settings):
        raise HTTPException(
            status_code=422,
            detail={
                "error": "PROVIDER_NOT_CONFIGURED",
                "message": f"Provider '{provider}' is not configured on the backend server.",
            },
        )

    model = (body.model or "").strip() or ProviderFactory.default_model_for(provider)
    if not ProviderFactory.is_valid_model_name(model):
        raise HTTPException(
            status_code=422,
            detail={
                "error": "INVALID_LLM_MODEL",
                "message": "Model identifier contains invalid characters or exceeds length bounds.",
            },
        )

    repo.update_user_session_llm(
        db,
        session_id,
        provider=provider,
        model=model,
        ttl_hours=settings.session_ttl_hours,
        user_agent=request.headers.get("user-agent"),
    )
    return _build_public_settings(db, session_id)


@router.delete("/llm", response_model=PublicSettingsResponse)
def reset_llm_settings(
    request: Request,
    db: Session = Depends(get_db),
) -> PublicSettingsResponse:
    """Reset the caller's session LLM preference back to the server default."""
    session_id, _ = require_authenticated_user(db, extract_presented_session_id(request))
    repo.update_user_session_llm(
        db,
        session_id,
        provider=None,
        model=None,
        ttl_hours=settings.session_ttl_hours,
    )
    return _build_public_settings(db, session_id)


@router.post("/llm/check", response_model=LLMHealthCheckResponse)
def check_llm_connectivity(
    request: Request,
    body: Optional[LLMHealthCheckRequest] = Body(default=None),
    db: Session = Depends(get_db),
) -> LLMHealthCheckResponse:
    """Test connectivity to the active session LLM or an explicitly specified candidate."""
    session_id, _ = require_authenticated_user(db, extract_presented_session_id(request))
    active_provider, active_model = resolve_effective_llm_for_session(
        db, session_id, settings
    )
    target_provider = (body.provider if body and body.provider else active_provider).lower().strip()
    target_model = (
        body.model.strip()
        if body and body.model and body.model.strip()
        else (
            active_model
            if target_provider == active_provider
            else ProviderFactory.default_model_for(target_provider)
        )
    )
    result = ProviderFactory.check_connectivity(
        provider=target_provider,
        model=target_model,
        app_settings=settings,
    )
    return LLMHealthCheckResponse(**result)


@router.get("/llm/usage", response_model=TokenUsageSummaryResponse)
def get_llm_token_usage(
    request: Request,
    db: Session = Depends(get_db),
) -> TokenUsageSummaryResponse:
    """Return daily per-provider and per-model token exhaustion stats."""
    sid = extract_presented_session_id(request)
    usage = build_token_usage_summary(db, session_id=sid, app_settings=settings)
    return TokenUsageSummaryResponse(**usage)


@router.put("/simulation", response_model=PublicSettingsResponse)
def update_simulation_settings(
    body: SimulationSettingsUpdate,
    request: Request,
    db: Session = Depends(get_db),
) -> PublicSettingsResponse:
    """Update auto-simulation qubit threshold clamped to configured hardware limit."""
    session_id, _ = require_authenticated_user(db, extract_presented_session_id(request))
    settings.auto_simulate_threshold = min(body.auto_simulate_threshold, settings.max_circuit_qubits)
    return _build_public_settings(db, session_id)
