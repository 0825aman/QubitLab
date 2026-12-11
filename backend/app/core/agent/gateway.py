"""
Server-side LLM Gateway — Phase 4.

Responsibilities:
  1. Select primary configured provider (Groq default) and optional fallback (watsonx).
  2. Enforce per-user hourly rate limits and global daily request/token budgets in SQLite.
  3. Retry transient failures (429 / 503 / timeouts) with exponential back-off.
  4. Record structured usage telemetry (tokens, latency, status) without logging secrets.
  5. Return graceful degradation errors when quotas are exhausted or providers unavailable.
"""

from __future__ import annotations

import re
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Generic, Optional, TypeVar

import structlog
from langchain_core.language_models.chat_models import BaseChatModel
from sqlalchemy.orm import Session

from app.config import Settings, settings
from app.core.agent.providers import (
    PROVIDER_CATALOG,
    ProviderConfigurationError,
    ProviderFactory,
    redact_secrets,
)
from app.db import repositories as repo

logger = structlog.get_logger(__name__)

T = TypeVar("T")

GRACEFUL_QUOTA_MESSAGE = (
    "AI assistance is temporarily unavailable. The request quota has been reached. "
    "Please try again later. The circuit editor and simulator continue to work normally."
)

GRACEFUL_UNAVAILABLE_MESSAGE = (
    "AI assistance is temporarily unavailable. No LLM provider is currently configured "
    "or reachable. The circuit editor and simulator continue to work normally."
)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


_RETRY_AFTER_RE = re.compile(r"try again in\s+([0-9]+(?:\.[0-9]+)?)s", re.IGNORECASE)


def _extract_retry_after_seconds(exc: Exception) -> Optional[float]:
    match = _RETRY_AFTER_RE.search(str(exc))
    if not match:
        return None
    try:
        return float(match.group(1))
    except ValueError:
        return None


def _is_tool_format_error(exc: Exception) -> bool:
    """Detect provider-side JSON/XML tool-call schema validation failures."""
    msg = str(exc).lower()
    return "tool_use_failed" in msg or "tool call validation failed" in msg


def _is_transient_error(exc: Exception) -> bool:
    """Detect HTTP 429, 503, rate-limit, transient network, and Groq tool-format errors."""
    status_code = getattr(exc, "status_code", None) or getattr(
        getattr(exc, "response", None), "status_code", None
    )
    if status_code in (429, 500, 502, 503, 504):
        return True
    msg = str(exc).lower()
    return any(
        needle in msg
        for needle in (
            "429",
            "503",
            "rate limit",
            "rate_limit",
            "too many requests",
            "service unavailable",
            "temporarily unavailable",
            "timeout",
            "timed out",
            "connection error",
            "tool_use_failed",
            "tool call validation failed",
        )
    )


def _is_quota_or_rate_error(exc: Exception) -> bool:
    status_code = getattr(exc, "status_code", None) or getattr(
        getattr(exc, "response", None), "status_code", None
    )
    if status_code == 429:
        return True
    msg = str(exc).lower()
    return any(needle in msg for needle in ("429", "rate limit", "rate_limit", "quota"))


class RateLimitExceededError(Exception):
    """Raised when per-user hourly limit or global daily budget is exceeded."""

    def __init__(self, code: str, message: str = GRACEFUL_QUOTA_MESSAGE) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


class GatewayUnavailableError(Exception):
    """Raised when no LLM provider can fulfill the request."""

    def __init__(self, code: str, message: str, detail: Optional[str] = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.detail = detail


@dataclass
class GatewayInvocationResult(Generic[T]):
    value: T
    provider: str
    model: str
    tokens_used: int
    latency_ms: int


class LLMGateway:
    """Coordinates provider selection, rate limiting, retries, fallback, and telemetry."""

    def __init__(
        self,
        db: Session,
        app_settings: Optional[Settings] = None,
        factory: type[ProviderFactory] = ProviderFactory,
        sleep_fn: Callable[[float], None] = time.sleep,
    ) -> None:
        self._db = db
        self._settings = app_settings or settings
        self._factory = factory
        self._sleep = sleep_fn

    def check_rate_limits(self, session_id: str, provider: Optional[str] = None) -> None:
        """Verify per-user hourly limit and per-provider daily request/token budgets."""
        now = _utcnow()
        one_hour_ago = now - timedelta(hours=1)
        utc_day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        active_provider = (provider or self._settings.llm_provider).lower().strip()

        user_count = repo.count_user_requests_since(self._db, session_id, one_hour_ago)
        if user_count >= self._settings.agent_max_requests_per_user_per_hour:
            raise RateLimitExceededError("user_rate_limit_exceeded", GRACEFUL_QUOTA_MESSAGE)

        provider_count = repo.count_provider_requests_since(self._db, active_provider, utc_day_start)
        if provider_count >= self._settings.agent_max_requests_per_day_global:
            raise RateLimitExceededError("global_daily_limit_exceeded", GRACEFUL_QUOTA_MESSAGE)

        # Local Ollama runs on localhost hardware with no external cloud token quota.
        if active_provider != "ollama":
            provider_tokens = repo.sum_provider_tokens_since(self._db, active_provider, utc_day_start)
            if provider_tokens >= self._settings.agent_global_daily_token_budget:
                raise RateLimitExceededError("global_token_budget_exceeded", GRACEFUL_QUOTA_MESSAGE)

    def get_candidate_providers(self) -> list[tuple[str, str]]:
        """
        Return ordered (provider, model) candidates:
          1. Configured primary provider + model.
          2. Groq secondary free-tier model (`openai/gpt-oss-20b`) when primary is `groq`
             on `qwen/qwen3.8-27b` (separate per-model ITPM bucket per ADR-020).
          3. Secondary fallback: watsonx (only if configured and not already primary).
        """
        primary_provider = self._settings.llm_provider.lower().strip()
        primary_model = (
            self._settings.llm_model.strip()
            or self._factory.default_model_for(primary_provider)
        )
        candidates: list[tuple[str, str]] = [(primary_provider, primary_model)]

        if primary_provider == "groq" and primary_model == "qwen/qwen3.8-27b":
            candidates.append(("groq", "openai/gpt-oss-20b"))

        if (
            primary_provider != "watsonx"
            and self._factory.is_provider_configured("watsonx", self._settings)
        ):
            candidates.append(("watsonx", self._factory.default_model_for("watsonx")))

        return candidates

    def execute(
        self,
        fn: Callable[[BaseChatModel, str, str], tuple[T, int]],
        *,
        session_id: str,
        circuit_id: Optional[str] = None,
        max_attempts: int = 3,
        base_backoff_sec: float = 0.5,
    ) -> GatewayInvocationResult[T]:
        """
        Execute `fn(chat_model, provider, model) -> (result, tokens_used)` through
        the rate-limited gateway with exponential backoff retries and fallback.
        """
        if not self._settings.agent_enabled:
            raise GatewayUnavailableError("unavailable", GRACEFUL_UNAVAILABLE_MESSAGE)

        raw_candidates = self.get_candidate_providers()
        primary_provider = raw_candidates[0][0]
        checked_providers: dict[str, Optional[RateLimitExceededError]] = {}
        last_rate_limit_exc: Optional[RateLimitExceededError] = None
        candidates: list[tuple[str, str]] = []

        for cand_provider, cand_model in raw_candidates:
            if cand_provider not in checked_providers:
                try:
                    if cand_provider == primary_provider:
                        self.check_rate_limits(session_id)
                    else:
                        self.check_rate_limits(session_id, provider=cand_provider)
                    checked_providers[cand_provider] = None
                except RateLimitExceededError as exc:
                    if exc.code == "user_rate_limit_exceeded":
                        raise
                    checked_providers[cand_provider] = exc
                    last_rate_limit_exc = exc

            if checked_providers[cand_provider] is None:
                candidates.append((cand_provider, cand_model))

        if not candidates:
            if last_rate_limit_exc is not None:
                raise last_rate_limit_exc
            raise RateLimitExceededError("global_daily_limit_exceeded", GRACEFUL_QUOTA_MESSAGE)

        saw_quota_error = False
        last_error: Optional[Exception] = None

        for provider, model in candidates:
            try:
                chat_model = self._factory.create_chat_model(provider, model, self._settings)
            except ProviderConfigurationError as exc:
                safe_err = redact_secrets(str(exc), self._settings)
                logger.warning("agent.provider_unconfigured", provider=provider, reason=safe_err)
                last_error = exc
                continue
            except Exception as exc:
                safe_err = redact_secrets(str(exc), self._settings)
                logger.warning("agent.provider_init_failed", provider=provider, model=model, reason=safe_err)
                last_error = exc
                continue

            for attempt in range(1, max_attempts + 1):
                start = time.perf_counter()
                try:
                    value, tokens_used = fn(chat_model, provider, model)
                    latency_ms = int((time.perf_counter() - start) * 1000)

                    repo.record_agent_usage(
                        self._db,
                        session_id=session_id,
                        circuit_id=circuit_id,
                        provider=provider,
                        model=model,
                        tokens_used=max(0, int(tokens_used)),
                        latency_ms=latency_ms,
                        status="success",
                    )
                    logger.info(
                        "agent.gateway_success",
                        provider=provider,
                        model=model,
                        tokens_used=tokens_used,
                        latency_ms=latency_ms,
                    )
                    return GatewayInvocationResult(
                        value=value,
                        provider=provider,
                        model=model,
                        tokens_used=max(0, int(tokens_used)),
                        latency_ms=latency_ms,
                    )
                except Exception as exc:
                    latency_ms = int((time.perf_counter() - start) * 1000)
                    last_error = exc
                    if _is_quota_or_rate_error(exc):
                        saw_quota_error = True
                    safe_err = redact_secrets(str(exc), self._settings)
                    logger.warning(
                        "agent.gateway_attempt_failed",
                        provider=provider,
                        model=model,
                        attempt=attempt,
                        max_attempts=max_attempts,
                        latency_ms=latency_ms,
                        error=safe_err,
                    )

                    # If the model malformed a tool call and fallback candidates exist,
                    # switch immediately rather than burning more ITPM on the same model.
                    if _is_tool_format_error(exc) and len(candidates) > 1 and (provider, model) != candidates[-1]:
                        repo.record_agent_usage(
                            self._db,
                            session_id=session_id,
                            circuit_id=circuit_id,
                            provider=provider,
                            model=model,
                            tokens_used=0,
                            latency_ms=latency_ms,
                            status="error",
                            error_message=safe_err,
                        )
                        break

                    if attempt < max_attempts and _is_transient_error(exc):
                        if base_backoff_sec > 0:
                            retry_after = _extract_retry_after_seconds(exc)
                            # If server specifies a short wait (<= 6s), wait once; if longer, move to fallback
                            if retry_after is not None:
                                if retry_after <= 6.0:
                                    self._sleep(retry_after + 0.4)
                                    continue
                                break
                            backoff = base_backoff_sec * (2 ** (attempt - 1))
                            self._sleep(backoff)
                        continue

                    # Record failed provider invocation once retries exhaust or error is non-transient
                    repo.record_agent_usage(
                        self._db,
                        session_id=session_id,
                        circuit_id=circuit_id,
                        provider=provider,
                        model=model,
                        tokens_used=0,
                        latency_ms=latency_ms,
                        status="error",
                        error_message=safe_err,
                    )
                    break

        detail = redact_secrets(str(last_error), self._settings) if last_error is not None else None
        if saw_quota_error:
            raise GatewayUnavailableError("quota_exceeded", GRACEFUL_QUOTA_MESSAGE, detail=detail)
        if last_error is not None:
            raise GatewayUnavailableError("unavailable", GRACEFUL_UNAVAILABLE_MESSAGE, detail=detail)
        raise GatewayUnavailableError("unavailable", GRACEFUL_UNAVAILABLE_MESSAGE)


def build_token_usage_summary(
    db: Session,
    *,
    session_id: Optional[str] = None,
    app_settings: Optional[Settings] = None,
) -> dict[str, Any]:
    """
    Build per-provider and per-model token & request exhaustion stats for the current UTC day.
    Cloud providers share a configured daily token budget (`agent_global_daily_token_budget`)
    per provider; local Ollama has no external token limit (`token_limit = None`).
    """
    cfg = app_settings or settings
    now = _utcnow()
    utc_day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    resets_at = (utc_day_start + timedelta(days=1)).isoformat() + "Z"
    one_hour_ago = now - timedelta(hours=1)

    usage_rows = repo.get_daily_usage_by_provider_and_model(db, utc_day_start)
    by_provider: dict[str, dict[str, tuple[int, int]]] = {}
    for prov, model_id, reqs, toks in usage_rows:
        by_provider.setdefault(prov, {})[model_id] = (reqs, toks)

    user_hourly_used = (
        repo.count_user_requests_since(db, session_id, one_hour_ago) if session_id else 0
    )

    provider_entries: list[dict[str, Any]] = []
    for entry in PROVIDER_CATALOG:
        provider = str(entry["provider"]).lower().strip()
        is_cloud = provider != "ollama"
        token_limit: Optional[int] = int(cfg.agent_global_daily_token_budget) if is_cloud else None
        request_limit = int(cfg.agent_max_requests_per_day_global)

        configured = ProviderFactory.is_provider_configured(provider, cfg)
        if (
            provider == "ollama"
            and cfg.is_production
            and ProviderFactory._is_localhost_url(cfg.ollama_base_url)
        ):
            configured = False

        model_usage_map = by_provider.get(provider, {})
        provider_requests_used = sum(reqs for reqs, _ in model_usage_map.values())
        provider_tokens_used = sum(toks for _, toks in model_usage_map.values())

        if token_limit is not None:
            remaining_tokens: Optional[int] = max(0, token_limit - provider_tokens_used)
            utilization_pct = (
                min(100.0, round((provider_tokens_used / token_limit) * 100.0, 1))
                if token_limit > 0
                else 100.0
            )
            token_exhausted = provider_tokens_used >= token_limit
        else:
            remaining_tokens = None
            utilization_pct = 0.0
            token_exhausted = False

        is_exhausted = token_exhausted or (provider_requests_used >= request_limit)

        models_out: list[dict[str, Any]] = []
        seen_model_ids: set[str] = set()
        for m in entry.get("models", []):
            mid = str(m["id"])
            seen_model_ids.add(mid)
            m_reqs, m_toks = model_usage_map.get(mid, (0, 0))
            share_pct = (
                min(100.0, round((m_toks / token_limit) * 100.0, 1))
                if (token_limit is not None and token_limit > 0)
                else 0.0
            )
            models_out.append({
                "id": mid,
                "label": str(m["label"]),
                "tokens_used": m_toks,
                "requests_used": m_reqs,
                "provider_token_limit": token_limit,
                "share_of_provider_pct": share_pct,
            })

        # Include any custom model ID invoked today that isn't in the static catalog
        for extra_mid, (m_reqs, m_toks) in sorted(model_usage_map.items()):
            if extra_mid in seen_model_ids:
                continue
            share_pct = (
                min(100.0, round((m_toks / token_limit) * 100.0, 1))
                if (token_limit is not None and token_limit > 0)
                else 0.0
            )
            models_out.append({
                "id": extra_mid,
                "label": extra_mid,
                "tokens_used": m_toks,
                "requests_used": m_reqs,
                "provider_token_limit": token_limit,
                "share_of_provider_pct": share_pct,
            })

        provider_entries.append({
            "provider": provider,
            "label": str(entry["label"]),
            "configured": configured,
            "tokens_used": provider_tokens_used,
            "token_limit": token_limit,
            "remaining_tokens": remaining_tokens,
            "utilization_pct": utilization_pct,
            "requests_used": provider_requests_used,
            "request_limit": request_limit,
            "is_exhausted": is_exhausted,
            "quota_scope": "provider_daily_utc" if is_cloud else "local_unlimited_tokens",
            "models": models_out,
        })

    return {
        "window": "utc_daily",
        "resets_at": resets_at,
        "user_hourly": {
            "requests_used": int(user_hourly_used),
            "request_limit": int(cfg.agent_max_requests_per_user_per_hour),
        },
        "providers": provider_entries,
    }
