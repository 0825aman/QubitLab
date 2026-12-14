"""Unit tests for Phase 4 ProviderFactory and secret redaction."""

from __future__ import annotations

from unittest.mock import MagicMock, patch

import pytest
from langchain_groq import ChatGroq
from langchain_ibm import ChatWatsonx
from langchain_ollama import ChatOllama
from langchain_openai import ChatOpenAI

from app.config import Settings
from app.core.agent.providers import (
    ProviderConfigurationError,
    ProviderFactory,
    redact_secrets,
)


def test_provider_factory_groq():
    cfg = Settings(llm_provider="groq", llm_model="qwen/qwen3.8-27b", groq_api_key="gsk_test_secret_12345")
    model = ProviderFactory.create_chat_model(app_settings=cfg)
    assert isinstance(model, ChatGroq)
    assert model.model_name == "qwen/qwen3.8-27b"


def test_provider_factory_ollama():
    cfg = Settings(llm_provider="ollama", llm_model="qwen2.5:7b", ollama_base_url="http://localhost:11434")
    model = ProviderFactory.create_chat_model(app_settings=cfg)
    assert isinstance(model, ChatOllama)
    assert model.model == "qwen2.5:7b"


def test_provider_factory_watsonx():
    cfg = Settings(
        llm_provider="watsonx",
        llm_model="mistral-large-instruct-2411",
        watsonx_api_key="wx_secret_key_value",
        watsonx_project_id="proj-123",
        watsonx_url="https://us-south.ml.cloud.ibm.com",
    )
    with patch("app.core.agent.providers.ChatWatsonx", return_value=MagicMock(spec=ChatWatsonx)) as mock_wx:
        model = ProviderFactory.create_chat_model(app_settings=cfg)
        assert model is mock_wx.return_value
        mock_wx.assert_called_once()


def test_provider_factory_openrouter():
    cfg = Settings(
        llm_provider="openrouter",
        llm_model="qwen/qwen-2.5-72b-instruct",
        openrouter_api_key="sk-or-test-key-987654",
    )
    model = ProviderFactory.create_chat_model(app_settings=cfg)
    assert isinstance(model, ChatOpenAI)


def test_provider_factory_missing_key_raises():
    cfg = Settings(llm_provider="groq", groq_api_key="")
    with pytest.raises(ProviderConfigurationError, match="GROQ_API_KEY"):
        ProviderFactory.create_chat_model(app_settings=cfg)


def test_provider_factory_excluded_and_unknown_providers_raise():
    for name in ("gemini", "openai", "nonexistent"):
        cfg = Settings(llm_provider=name)
        with pytest.raises(ProviderConfigurationError):
            ProviderFactory.create_chat_model(app_settings=cfg)


def test_redact_secrets_scrubs_keys_and_patterns():
    cfg = Settings(groq_api_key="gsk_supersecretkey999", openrouter_api_key="sk-or-secret123456")
    raw = "Failed auth with gsk_supersecretkey999 and Bearer tok_123456789 and sk-abc123456789"
    cleaned = redact_secrets(raw, cfg)
    assert "gsk_supersecretkey999" not in cleaned
    assert "tok_123456789" not in cleaned
    assert "sk-abc123456789" not in cleaned
    assert "[REDACTED]" in cleaned


def test_check_connectivity_unconfigured_provider():
    cfg = Settings(llm_provider="groq", llm_model="qwen/qwen3.8-27b", groq_api_key="")
    status = ProviderFactory.check_connectivity(app_settings=cfg)
    assert status["provider"] == "groq"
    assert status["reachable"] is False
    assert status["latency_ms"] == 0


def test_check_connectivity_ollama_mock():
    cfg = Settings(llm_provider="ollama", llm_model="qwen2.5:7b", ollama_base_url="http://localhost:11434")
    mock_resp = MagicMock()
    mock_resp.json.return_value = {"models": [{"name": "qwen2.5:7b"}]}
    mock_resp.raise_for_status.return_value = None
    with patch("app.core.agent.providers.httpx.get", return_value=mock_resp) as mock_get:
        status = ProviderFactory.check_connectivity(app_settings=cfg)
    assert status["reachable"] is True
    assert status["provider"] == "ollama"
    assert "available" in status["message"]
    assert mock_get.call_args.kwargs.get("trust_env") is False


def test_provider_factory_watsonx_no_duplicate_max_tokens():
    cfg = Settings(
        llm_provider="watsonx",
        llm_model="ibm/granite-4-h-small",
        watsonx_api_key="wx_secret_key_value",
        watsonx_project_id="proj-123",
        watsonx_url="https://us-south.ml.cloud.ibm.com",
        agent_max_output_tokens=1024,
    )
    with patch("app.core.agent.providers.ChatWatsonx", return_value=MagicMock(spec=ChatWatsonx)) as mock_wx:
        ProviderFactory.create_chat_model(app_settings=cfg)
        kwargs = mock_wx.call_args.kwargs
        assert "max_tokens" not in kwargs
        assert kwargs["params"]["max_tokens"] == 1024


def test_provider_factory_ollama_localhost_bypasses_proxy_and_sets_thinking_flag():
    cfg = Settings(
        llm_provider="ollama",
        llm_model="qwen3.5:4b",
        ollama_base_url="http://localhost:11434",
        llm_request_timeout_seconds=30.0,
    )
    model = ProviderFactory.create_chat_model(app_settings=cfg)
    assert isinstance(model, ChatOllama)
    assert model.client_kwargs["trust_env"] is False
    assert model.client_kwargs["timeout"] >= 120.0
    assert model.reasoning is False


def test_check_connectivity_flags_retired_groq_model():
    cfg = Settings(
        llm_provider="groq",
        llm_model="qwen/qwen3-32b",
        groq_api_key="gsk_test_secret_12345",
    )
    mock_resp = MagicMock()
    mock_resp.json.return_value = {"data": [{"id": "qwen/qwen3.8-27b"}, {"id": "openai/gpt-oss-120b"}]}
    mock_resp.raise_for_status.return_value = None
    with patch("app.core.agent.providers.httpx.get", return_value=mock_resp):
        status = ProviderFactory.check_connectivity(app_settings=cfg)
    assert status["reachable"] is False
    assert "unavailable or retired" in status["message"]


def test_provider_catalog_merges_local_ollama_models():
    cfg = Settings(llm_provider="ollama", ollama_base_url="http://localhost:11434")
    mock_resp = MagicMock()
    mock_resp.json.return_value = {"models": [{"name": "gemma4:12b"}, {"name": "qwen3.5:4b"}]}
    mock_resp.raise_for_status.return_value = None
    with patch("app.core.agent.providers.httpx.get", return_value=mock_resp):
        catalog = {item["provider"]: item for item in ProviderFactory.provider_catalog(cfg)}
    ollama_entry = catalog["ollama"]
    assert ollama_entry["default_model"] == "qwen3.5:4b"
    assert [m["id"] for m in ollama_entry["models"][:2]] == ["gemma4:12b", "qwen3.5:4b"]
