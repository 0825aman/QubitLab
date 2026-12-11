"""Unit tests for Phase 4 LLMGateway rate limiting, retries, fallback, and quota handling."""

from __future__ import annotations

import logging
from unittest.mock import MagicMock

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.config import Settings
from app.core.agent.gateway import (
    GRACEFUL_QUOTA_MESSAGE,
    GRACEFUL_UNAVAILABLE_MESSAGE,
    GatewayUnavailableError,
    LLMGateway,
    RateLimitExceededError,
)
from app.db.database import Base
from app.db import repositories as repo

TEST_DB_URL = "sqlite:///:memory:"


@pytest.fixture
def db():
    engine = create_engine(TEST_DB_URL, connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


def test_rate_limiter_per_user_hourly_limit(db):
    cfg = Settings(
        llm_provider="ollama",
        llm_model="qwen2.5:7b",
        agent_max_requests_per_user_per_hour=2,
        agent_max_requests_per_day_global=50,
    )
    gw = LLMGateway(db, app_settings=cfg, sleep_fn=lambda _: None)

    for _ in range(2):
        repo.record_agent_usage(db, session_id="user-1", provider="ollama", model="qwen2.5:7b", tokens_used=100)

    with pytest.raises(RateLimitExceededError) as exc_info:
        gw.check_rate_limits("user-1")
    assert exc_info.value.code == "user_rate_limit_exceeded"
    assert exc_info.value.message == GRACEFUL_QUOTA_MESSAGE

    # Another user is unaffected
    gw.check_rate_limits("user-2")


def test_rate_limiter_global_daily_limit(db):
    cfg = Settings(
        llm_provider="ollama",
        llm_model="qwen2.5:7b",
        agent_max_requests_per_user_per_hour=10,
        agent_max_requests_per_day_global=3,
    )
    gw = LLMGateway(db, app_settings=cfg, sleep_fn=lambda _: None)

    for i in range(3):
        repo.record_agent_usage(db, session_id=f"user-{i}", provider="ollama", model="qwen2.5:7b", tokens_used=50)

    with pytest.raises(RateLimitExceededError) as exc_info:
        gw.check_rate_limits("user-new")
    assert exc_info.value.code == "global_daily_limit_exceeded"
    assert exc_info.value.message == GRACEFUL_QUOTA_MESSAGE


def test_rate_limiter_global_token_budget(db):
    cfg = Settings(
        llm_provider="groq",
        llm_model="qwen/qwen3.8-27b",
        agent_global_daily_token_budget=500,
    )
    gw = LLMGateway(db, app_settings=cfg)
    repo.record_agent_usage(db, session_id="u1", provider="groq", model="qwen/qwen3.8-27b", tokens_used=500)

    with pytest.raises(RateLimitExceededError) as exc_info:
        gw.check_rate_limits("u2")
    assert exc_info.value.code == "global_token_budget_exceeded"

    # Exhausting Groq must never lock out unused providers.
    gw.check_rate_limits("u2", provider="openrouter")
    gw.check_rate_limits("u2", provider="watsonx")
    gw.check_rate_limits("u2", provider="ollama")


def test_gateway_retries_transient_then_succeeds(db):
    cfg = Settings(llm_provider="groq", llm_model="qwen/qwen3.8-27b", groq_api_key="gsk_fake_test_key")
    mock_factory = MagicMock()
    mock_factory.default_model_for.return_value = "qwen/qwen3.8-27b"
    mock_factory.is_provider_configured.return_value = False
    mock_factory.create_chat_model.return_value = MagicMock()

    gw = LLMGateway(db, app_settings=cfg, factory=mock_factory, sleep_fn=lambda _: None)

    attempts = {"count": 0}

    def flaky_fn(_model, _prov, _mname):
        attempts["count"] += 1
        if attempts["count"] < 3:
            raise RuntimeError("HTTP 503 service unavailable")
        return "ok-response", 321

    result = gw.execute(flaky_fn, session_id="sess-1", base_backoff_sec=0.0)
    assert result.value == "ok-response"
    assert result.tokens_used == 321
    assert attempts["count"] == 3


def test_gateway_fallback_to_watsonx_on_groq_quota_exhausted(db):
    cfg = Settings(
        llm_provider="groq",
        llm_model="qwen/qwen3.8-27b",
        groq_api_key="gsk_fake_key",
        watsonx_api_key="wx_fake_key",
        watsonx_project_id="proj-1",
    )
    groq_model = MagicMock(name="groq_model")
    wx_model = MagicMock(name="wx_model")

    mock_factory = MagicMock()
    mock_factory.default_model_for.side_effect = lambda p: "mistral-large-instruct-2411" if p == "watsonx" else "qwen/qwen3.8-27b"
    mock_factory.is_provider_configured.side_effect = lambda p, _cfg: p in ("groq", "watsonx")
    mock_factory.create_chat_model.side_effect = lambda p, _m, _cfg: groq_model if p == "groq" else wx_model

    gw = LLMGateway(db, app_settings=cfg, factory=mock_factory, sleep_fn=lambda _: None)

    def run_fn(_chat_model, provider, _model):
        if provider == "groq":
            raise RuntimeError("429 Too Many Requests: rate_limit exceeded")
        return "watsonx-answer", 150

    res = gw.execute(run_fn, session_id="sess-fb", base_backoff_sec=0.0)
    assert res.provider == "watsonx"
    assert res.value == "watsonx-answer"


def test_quota_exhausted_returns_graceful_message_and_no_secret_in_logs(db, caplog):
    secret = "gsk_super_secret_token_xyz"
    cfg = Settings(
        llm_provider="groq",
        llm_model="qwen/qwen3.8-27b",
        groq_api_key=secret,
    )
    mock_factory = MagicMock()
    mock_factory.default_model_for.return_value = "qwen/qwen3.8-27b"
    mock_factory.is_provider_configured.return_value = False
    mock_factory.create_chat_model.return_value = MagicMock()

    gw = LLMGateway(db, app_settings=cfg, factory=mock_factory, sleep_fn=lambda _: None)

    def fail_429(_m, _p, _mn):
        raise RuntimeError(f"429 rate limit for key {secret}")

    with caplog.at_level(logging.WARNING):
        with pytest.raises(GatewayUnavailableError) as exc_info:
            gw.execute(fail_429, session_id="s1", base_backoff_sec=0.0)

    assert exc_info.value.code == "quota_exceeded"
    assert exc_info.value.message == GRACEFUL_QUOTA_MESSAGE
    assert secret not in caplog.text


def test_unconfigured_providers_return_graceful_unavailable(db):
    cfg = Settings(llm_provider="groq", groq_api_key="", watsonx_api_key="")
    gw = LLMGateway(db, app_settings=cfg, sleep_fn=lambda _: None)

    with pytest.raises(GatewayUnavailableError) as exc_info:
        gw.execute(lambda _m, _p, _mn: ("never", 0), session_id="s1", base_backoff_sec=0.0)
    assert exc_info.value.code == "unavailable"
    assert exc_info.value.message == GRACEFUL_UNAVAILABLE_MESSAGE


def test_gateway_switches_immediately_on_tool_use_failed(db):
    cfg = Settings(
        llm_provider="groq",
        llm_model="qwen/qwen3.8-27b",
        groq_api_key="gsk_fake_key",
    )
    mock_factory = MagicMock()
    mock_factory.is_provider_configured.return_value = False
    mock_factory.create_chat_model.return_value = MagicMock()

    gw = LLMGateway(db, app_settings=cfg, factory=mock_factory, sleep_fn=lambda _: None)
    calls: list[str] = []

    def fn(_chat, _prov, model):
        calls.append(model)
        if model == "qwen/qwen3.8-27b":
            raise RuntimeError("400 tool_use_failed: missing properties 'gate_type'")
        return "staged-ghz", 200

    res = gw.execute(fn, session_id="sess-tool-fb", base_backoff_sec=0.0)
    assert res.model == "openai/gpt-oss-20b"
    assert res.value == "staged-ghz"
    assert calls == ["qwen/qwen3.8-27b", "openai/gpt-oss-20b"]


def test_rate_limiter_isolates_providers_and_exempts_ollama_tokens(db):
    cfg = Settings(
        llm_provider="groq",
        llm_model="qwen/qwen3.8-27b",
        agent_max_requests_per_user_per_hour=50,
        agent_max_requests_per_day_global=2,
        agent_global_daily_token_budget=500,
    )
    gw = LLMGateway(db, app_settings=cfg)
    repo.record_agent_usage(db, session_id="u1", provider="groq", model="qwen/qwen3.8-27b", tokens_used=300)
    repo.record_agent_usage(db, session_id="u2", provider="groq", model="openai/gpt-oss-20b", tokens_used=300)

    with pytest.raises(RateLimitExceededError):
        gw.check_rate_limits("u3", provider="groq")

    # Unused cloud providers remain unaffected
    gw.check_rate_limits("u3", provider="openrouter")
    gw.check_rate_limits("u3", provider="watsonx")

    # Local Ollama ignores cloud token budget (10,000 tokens still allowed under 500 token cloud cap)
    repo.record_agent_usage(db, session_id="u4", provider="ollama", model="qwen2.5:7b", tokens_used=10_000)
    gw.check_rate_limits("u3", provider="ollama")


def test_gateway_execute_skips_budget_exhausted_primary_to_fallback(db):
    cfg = Settings(
        llm_provider="groq",
        llm_model="qwen/qwen3.8-27b",
        groq_api_key="gsk_fake_key",
        watsonx_api_key="wx_fake_key",
        watsonx_project_id="proj-1",
        agent_max_requests_per_user_per_hour=20,
        agent_max_requests_per_day_global=50,
        agent_global_daily_token_budget=500,
    )
    repo.record_agent_usage(db, session_id="u1", provider="groq", model="qwen/qwen3.8-27b", tokens_used=600)

    wx_model = MagicMock(name="wx_model")
    mock_factory = MagicMock()
    mock_factory.default_model_for.side_effect = (
        lambda p: "ibm/granite-4-h-small" if p == "watsonx" else "qwen/qwen3.8-27b"
    )
    mock_factory.is_provider_configured.side_effect = lambda p, _cfg: p in ("groq", "watsonx")
    mock_factory.create_chat_model.side_effect = lambda p, _m, _cfg: wx_model

    gw = LLMGateway(db, app_settings=cfg, factory=mock_factory, sleep_fn=lambda _: None)
    seen_providers: list[str] = []

    def fn(_chat, prov, _model):
        seen_providers.append(prov)
        return "watsonx-ok", 250

    res = gw.execute(fn, session_id="u2", base_backoff_sec=0.0)
    assert res.provider == "watsonx"
    assert res.value == "watsonx-ok"
    assert seen_providers == ["watsonx"]


def test_build_token_usage_summary_reports_provider_and_model_exhaustion(db):
    from app.core.agent.gateway import build_token_usage_summary

    cfg = Settings(
        llm_provider="groq",
        groq_api_key="gsk_fake",
        openrouter_api_key="sk-or-fake",
        agent_max_requests_per_user_per_hour=10,
        agent_max_requests_per_day_global=50,
        agent_global_daily_token_budget=1000,
    )
    repo.record_agent_usage(db, session_id="s1", provider="groq", model="qwen/qwen3.8-27b", tokens_used=750)
    repo.record_agent_usage(db, session_id="s1", provider="groq", model="openai/gpt-oss-20b", tokens_used=250)
    repo.record_agent_usage(db, session_id="s2", provider="openrouter", model="qwen/qwen-2.5-72b-instruct", tokens_used=120)
    # Failed invocations (0 tokens, error) must not consume successful token budget
    repo.record_agent_usage(db, session_id="s1", provider="groq", model="qwen/qwen3.8-27b", tokens_used=500, status="error")

    summary = build_token_usage_summary(db, session_id="s1", app_settings=cfg)
    assert summary["user_hourly"] == {"requests_used": 2, "request_limit": 10}
    by_prov = {p["provider"]: p for p in summary["providers"]}

    groq = by_prov["groq"]
    assert groq["tokens_used"] == 1000
    assert groq["token_limit"] == 1000
    assert groq["remaining_tokens"] == 0
    assert groq["utilization_pct"] == 100.0
    assert groq["is_exhausted"] is True
    groq_models = {m["id"]: m for m in groq["models"]}
    assert groq_models["qwen/qwen3.8-27b"]["tokens_used"] == 750
    assert groq_models["qwen/qwen3.8-27b"]["share_of_provider_pct"] == 75.0
    assert groq_models["openai/gpt-oss-20b"]["tokens_used"] == 250

    openrouter = by_prov["openrouter"]
    assert openrouter["tokens_used"] == 120
    assert openrouter["remaining_tokens"] == 880
    assert openrouter["is_exhausted"] is False

    ollama = by_prov["ollama"]
    assert ollama["token_limit"] is None
    assert ollama["remaining_tokens"] is None
    assert ollama["is_exhausted"] is False
