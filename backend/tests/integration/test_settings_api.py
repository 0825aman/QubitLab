"""Integration tests for Phase 4 /api/v1/settings endpoints and secret safety."""

from __future__ import annotations

from unittest.mock import patch
import uuid

from fastapi.testclient import TestClient

from app.config import settings
from app.main import app

client = TestClient(app)


def _auth_session(tc: TestClient, tag: str) -> None:
    email = f"settings_{tag}_{uuid.uuid4().hex[:8]}@example.com"
    reg = tc.post(
        "/api/v1/auth/register",
        json={"full_name": f"User {tag}", "email": email, "password": "Password1"},
    )
    assert reg.status_code == 201
    code = reg.json()["dev_verification_code"]
    ver = tc.post("/api/v1/auth/verify-email", json={"email": email, "code": code})
    assert ver.status_code == 200


def test_get_settings_returns_no_secrets(monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "gsk_secret_should_never_leak")
    monkeypatch.setattr(settings, "watsonx_api_key", "wx_secret_should_never_leak")
    monkeypatch.setattr(settings, "openrouter_api_key", "sk-or-secret-never-leak")

    res = client.get("/api/v1/settings")
    assert res.status_code == 200
    raw = res.text
    assert "gsk_secret_should_never_leak" not in raw
    assert "wx_secret_should_never_leak" not in raw
    assert "sk-or-secret-never-leak" not in raw

    data = res.json()
    assert "llm_provider" in data
    assert "llm_model" in data
    assert "agent_enabled" in data
    assert "auto_simulate_threshold" in data
    assert "groq_api_key" not in data


def test_settings_llm_check_endpoint():
    authed = TestClient(app)
    _auth_session(authed, "chk")
    mock_result = {
        "provider": "groq",
        "reachable": True,
        "model": "qwen/qwen3.8-27b",
        "latency_ms": 120,
        "message": "Groq API is reachable.",
    }
    with patch("app.core.agent.providers.ProviderFactory.check_connectivity", return_value=mock_result):
        res = authed.post("/api/v1/settings/llm/check")

    assert res.status_code == 200
    data = res.json()
    assert data["provider"] == "groq"
    assert data["reachable"] is True
    assert data["latency_ms"] == 120


def test_health_endpoint_reports_phase_6():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok", "phase": 6, "version": "0.2.0"}


def test_put_and_delete_settings_llm_isolates_sessions(monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "gsk_test_groq_key")
    monkeypatch.setattr(settings, "openrouter_api_key", "sk-or-test-router-key")
    monkeypatch.setattr(settings, "watsonx_api_key", "")
    monkeypatch.setattr(settings, "watsonx_project_id", "")

    session_a = TestClient(app)
    session_b = TestClient(app)
    _auth_session(session_a, "a")
    _auth_session(session_b, "b")

    init_a = session_a.get("/api/v1/settings")
    assert init_a.status_code == 200
    body_a = init_a.json()
    assert body_a["default_llm_provider"] == settings.llm_provider
    providers = {item["provider"]: item for item in body_a["available_llms"]}
    assert set(providers.keys()) == {"groq", "openrouter", "watsonx", "ollama"}
    for provider_key, item in providers.items():
        qp = item.get("quantum_profile")
        assert qp is not None, f"Missing quantum_profile for {provider_key}"
        assert qp["tool_calling_rating"]
        assert qp["math_formatting_rating"]
        assert qp["best_quantum_tasks"]
        assert qp["trust_caveat"]
    assert providers["groq"]["configured"] is True
    assert providers["openrouter"]["configured"] is True
    assert providers["watsonx"]["configured"] is False

    # Session A switches to OpenRouter DeepSeek model
    upd = session_a.put(
        "/api/v1/settings/llm",
        json={"provider": "openrouter", "model": "deepseek/deepseek-chat-v3-0324:free"},
    )
    assert upd.status_code == 200
    assert upd.json()["llm_provider"] == "openrouter"
    assert upd.json()["llm_model"] == "deepseek/deepseek-chat-v3-0324:free"

    # Session B must remain isolated at server defaults
    res_b = session_b.get("/api/v1/settings")
    assert res_b.status_code == 200
    assert res_b.json()["llm_provider"] == settings.llm_provider
    assert res_b.json()["llm_model"] == settings.llm_model

    # Session A connectivity check defaults to Session A's chosen LLM
    with patch(
        "app.core.agent.providers.ProviderFactory.check_connectivity",
        return_value={
            "provider": "openrouter",
            "reachable": True,
            "model": "deepseek/deepseek-chat-v3-0324:free",
            "latency_ms": 42,
            "message": "OpenRouter API is reachable.",
        },
    ) as mock_check:
        chk = session_a.post("/api/v1/settings/llm/check")
        assert chk.status_code == 200
        mock_check.assert_called_once()
        assert mock_check.call_args.kwargs["provider"] == "openrouter"
        assert mock_check.call_args.kwargs["model"] == "deepseek/deepseek-chat-v3-0324:free"

    # Agent chat on Session A receives effective OpenRouter config without mutating global settings
    c_res = session_a.post("/api/v1/circuit", json={"name": "LLM Test", "num_qubits": 1})
    assert c_res.status_code == 201
    cid = c_res.json()["circuit_id"]

    captured: dict[str, str] = {}

    def _fake_turn(db, **kwargs):
        cfg = kwargs["app_settings"]
        captured["provider"] = cfg.llm_provider
        captured["model"] = cfg.llm_model
        from app.core.agent.graph import AgentRunResult
        return AgentRunResult(
            thread_id=f"circuit_{cid}",
            circuit_id=cid,
            circuit_version=1,
            response="ok",
            provider=cfg.llm_provider,
            model=cfg.llm_model,
            execution_id="exec-llm-test",
        )

    with patch("app.api.routers.agent.run_agent_turn", side_effect=_fake_turn):
        chat_res = session_a.post(
            "/api/v1/agent/chat",
            json={"circuit_id": cid, "message": "Inspect circuit"},
        )
    assert chat_res.status_code == 200
    assert captured == {
        "provider": "openrouter",
        "model": "deepseek/deepseek-chat-v3-0324:free",
    }
    assert settings.llm_provider == "groq"

    # Reset Session A back to default
    rst = session_a.delete("/api/v1/settings/llm")
    assert rst.status_code == 200
    assert rst.json()["llm_provider"] == settings.llm_provider


def test_put_settings_llm_validation_rejects_bad_inputs(monkeypatch):
    monkeypatch.setattr(settings, "watsonx_api_key", "")
    monkeypatch.setattr(settings, "watsonx_project_id", "")
    monkeypatch.setattr(settings, "groq_api_key", "gsk_test_groq_key")

    authed = TestClient(app)
    _auth_session(authed, "val")

    res_excluded = authed.put("/api/v1/settings/llm", json={"provider": "gemini"})
    assert res_excluded.status_code == 422
    assert res_excluded.json()["detail"]["error"] == "INVALID_LLM_PROVIDER"

    res_unconf = authed.put("/api/v1/settings/llm", json={"provider": "watsonx"})
    assert res_unconf.status_code == 422
    assert res_unconf.json()["detail"]["error"] == "PROVIDER_NOT_CONFIGURED"

    res_bad_model = authed.put(
        "/api/v1/settings/llm",
        json={"provider": "groq", "model": "bad model name!"},
    )
    assert res_bad_model.status_code == 422
    assert res_bad_model.json()["detail"]["error"] == "INVALID_LLM_MODEL"


def test_settings_and_usage_endpoint_report_token_quotas():
    res = client.get("/api/v1/settings")
    assert res.status_code == 200
    usage = res.json().get("token_usage")
    assert usage is not None
    assert usage["window"] == "utc_daily"
    assert len(usage["providers"]) == 4

    usage_res = client.get("/api/v1/settings/llm/usage")
    assert usage_res.status_code == 200
    udata = usage_res.json()
    providers = {p["provider"]: p for p in udata["providers"]}
    assert set(providers.keys()) == {"groq", "openrouter", "watsonx", "ollama"}
    assert providers["groq"]["token_limit"] == settings.agent_global_daily_token_budget
    assert providers["ollama"]["token_limit"] is None
    assert len(providers["groq"]["models"]) >= 3
    groq_model_ids = {m["id"] for m in providers["groq"]["models"]}
    assert {"qwen/qwen3.8-27b", "openai/gpt-oss-120b", "openai/gpt-oss-20b"}.issubset(groq_model_ids)
