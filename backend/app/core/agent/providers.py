"""
LLM Provider Factory — Phase 4.

Provides a provider-independent abstraction returning LangChain `BaseChatModel`
instances. All credentials are read strictly from server-side Settings; API keys
are never returned to callers, included in responses, or written to logs.

Supported providers:
  - groq        (primary production provider)
  - watsonx     (secondary fallback, activated only when configured)
  - openrouter  (optional adapter)
  - ollama      (development-only local runtime)
"""

from __future__ import annotations

import re
import time
from typing import Any, Optional

import httpx
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_groq import ChatGroq
from langchain_ibm import ChatWatsonx
from langchain_ollama import ChatOllama
from langchain_openai import ChatOpenAI

from app.config import Settings, settings

SUPPORTED_PROVIDERS: tuple[str, ...] = ("groq", "watsonx", "openrouter", "ollama")
EXCLUDED_PROVIDERS: tuple[str, ...] = ("gemini", "google", "openai")

DEFAULT_MODELS: dict[str, str] = {
    "groq": "qwen/qwen3.8-27b",
    "watsonx": "ibm/granite-4-h-small",
    "openrouter": "qwen/qwen-2.5-72b-instruct",
    "ollama": "qwen2.5:7b",
}

_SAFE_MODEL_RE = re.compile(r"^[A-Za-z0-9._:/-]{1,128}$")

PROVIDER_CATALOG: tuple[dict[str, Any], ...] = (
    {
        "provider": "groq",
        "label": "Groq Cloud",
        "description": "Fast cloud LPU inference for open-weight tool-calling models",
        "models": [
            {"id": "qwen/qwen3.8-27b", "label": "Qwen 3.8 27B (Default)"},
            {"id": "openai/gpt-oss-120b", "label": "GPT-OSS 120B (Reasoning)"},
            {"id": "openai/gpt-oss-20b", "label": "GPT-OSS 20B (High Free Quota)"},
        ],
        "quantum_profile": {
            "runtime_role": "Primary Cloud Runtime",
            "deployment_scope": "Cloud LPU API · Ready for multi-user deployment",
            "tool_calling_rating": "High",
            "tool_calling_note": "Reliably emits parallel add_qubit / add_gate batches and parameterized rotation JSON ({theta, phi, lam}).",
            "math_formatting_rating": "Strong",
            "math_formatting_note": "Produces aligned Markdown gate-evolution tables, Dirac kets, and LaTeX amplitudes cleanly.",
            "latency_quota_profile": "Sub-second LPU streaming · Free tier 1K RPD / 200K TPD",
            "best_quantum_tasks": "Interactive Composer circuit synthesis, live gate debugging, and Bell/GHZ walkthroughs.",
            "trust_caveat": "Use 27B–120B presets for deeper multi-step QFT/entanglement math; 20B maximizes free-tier throughput.",
        },
    },
    {
        "provider": "openrouter",
        "label": "OpenRouter",
        "description": "Multi-model router supporting OpenAI, Qwen & NVIDIA Nemotron models",
        "models": [
            {"id": "qwen/qwen-2.5-72b-instruct", "label": "Qwen 2.5 72B Instruct"},
            {"id": "openai/gpt-4o-mini", "label": "OpenAI GPT-4o Mini"},
            {"id": "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", "label": "Nemotron 3 Nano 30B (Free)"},
            {"id": "nvidia/nemotron-3.5-super-vl:free", "label": "Nemotron 3.5 Super (Free)"},
        ],
        "quantum_profile": {
            "runtime_role": "Deep Reasoning & Math Router",
            "deployment_scope": "Cloud Multi-Provider Gateway",
            "tool_calling_rating": "High",
            "tool_calling_note": "72B, GPT-4o Mini, and Nemotron tool presets handle multi-qubit decompositions, swap/CNOT wiring, and parameter edits cleanly.",
            "math_formatting_rating": "Very Strong",
            "math_formatting_note": "Strongest clarity on QFT phase kickback, interference tables, QAOA ansatz logic, and reduced Bloch states.",
            "latency_quota_profile": "Moderate cloud latency · Upstream limits depend on :free vs paid routes",
            "best_quantum_tasks": "3–12 qubit entanglement diagnosis, Deutsch–Jozsa phase explanations, and circuit verification.",
            "trust_caveat": ":free community tiers may queue or return 429 under load; reasoning <think> blocks are stripped automatically before display.",
        },
    },
    {
        "provider": "watsonx",
        "label": "IBM watsonx.ai",
        "description": "Enterprise IBM Granite, Llama, Mistral & GPT-OSS foundation models",
        "models": [
            {"id": "ibm/granite-4-h-small", "label": "IBM Granite 4 H Small (Default)"},
            {"id": "meta-llama/llama-3-3-70b-instruct", "label": "Llama 3.3 70B Instruct"},
            {"id": "mistralai/mistral-small-3-1-24b-instruct-2503", "label": "Mistral Small 3.1 24B"},
            {"id": "openai/gpt-oss-120b", "label": "OpenAI GPT-OSS 120B"},
        ],
        "quantum_profile": {
            "runtime_role": "Enterprise Governed Fallback",
            "deployment_scope": "IBM Cloud watsonx.ai · Auditable project endpoint",
            "tool_calling_rating": "High",
            "tool_calling_note": "Granite 4 H Small, Llama 3.3 70B, Mistral Small 3.1, and GPT-OSS 120B all emit verified circuit inspection and mutation tool calls.",
            "math_formatting_rating": "Structured & Conservative",
            "math_formatting_note": "Concise step explanations with low speculation; relies closely on inspect_circuit and Qiskit evidence outputs.",
            "latency_quota_profile": "Consistent enterprise cloud latency · Governed IBM Cloud quota",
            "best_quantum_tasks": "Enterprise-governed quantum workflows, circuit auditing, and production fallback continuity.",
            "trust_caveat": "Requires both WATSONX_API_KEY and WATSONX_PROJECT_ID; prefer Llama 3.3 70B or GPT-OSS 120B for deeper multi-qubit math.",
        },
    },
    {
        "provider": "ollama",
        "label": "Ollama (Local Dev)",
        "description": "Local self-hosted models via Ollama HTTP runtime",
        "models": [
            {"id": "qwen3.5:4b", "label": "Qwen 3.5 4B (Local)"},
            {"id": "gemma4:12b", "label": "Gemma 4 12B (Local)"},
            {"id": "qwen2.5:7b", "label": "Qwen 2.5 7B"},
            {"id": "llama3.1:8b", "label": "Llama 3.1 8B"},
        ],
        "quantum_profile": {
            "runtime_role": "Local Offline Development Runtime",
            "deployment_scope": "Localhost only (automatically disabled in production)",
            "tool_calling_rating": "Basic–Moderate",
            "tool_calling_note": "7B–8B local weights handle single-gate edits and inspections, but may split 3+ qubit batch circuits across turns.",
            "math_formatting_rating": "Adequate (1–2 Qubits)",
            "math_formatting_note": "Clear on H/X/Y/Z and Bell pairs; more prone to symbolic phase mistakes on deep circuits without tool verification.",
            "latency_quota_profile": "Hardware-bound (fast on GPU, slower on CPU) · Zero external API quota",
            "best_quantum_tasks": "Offline laptop experiments and air-gapped local testing where prompts stay on your machine.",
            "trust_caveat": "Not deployed to public cloud production; always verify multi-qubit statevector math via Qiskit simulation.",
        },
    },
)

class ProviderConfigurationError(Exception):
    """Raised when the requested LLM provider is misconfigured or unsupported."""


class ProviderUnavailableError(Exception):
    """Raised when an LLM provider cannot be reached or fails at runtime."""


def redact_secrets(text: str, app_settings: Optional[Settings] = None) -> str:
    """Scrub API keys, internal secrets, JWTs, private keys, and credentials before logging or returning."""
    from app.core.agent.guardrails import redact_sensitive_data

    sanitized, _ = redact_sensitive_data(text, app_settings or settings)
    return sanitized


class ProviderFactory:
    """Factory that instantiates `BaseChatModel` from server-side configuration."""

    @staticmethod
    def default_model_for(provider: str) -> str:
        return DEFAULT_MODELS.get(provider.lower().strip(), "qwen/qwen3.8-27b")

    @staticmethod
    def is_provider_configured(provider: str, app_settings: Optional[Settings] = None) -> bool:
        cfg = app_settings or settings
        p = provider.lower().strip()
        if p == "groq":
            return bool(cfg.groq_api_key.strip())
        if p == "watsonx":
            return bool(cfg.watsonx_api_key.strip() and cfg.watsonx_project_id.strip())
        if p == "openrouter":
            return bool(cfg.openrouter_api_key.strip())
        if p == "ollama":
            return bool(cfg.ollama_base_url.strip())
        return False

    @staticmethod
    def configured_providers(app_settings: Optional[Settings] = None) -> list[str]:
        cfg = app_settings or settings
        return [p for p in SUPPORTED_PROVIDERS if ProviderFactory.is_provider_configured(p, cfg)]

    @staticmethod
    def is_valid_model_name(model_name: str) -> bool:
        return bool(_SAFE_MODEL_RE.fullmatch(model_name.strip()))

    @staticmethod
    def _is_localhost_url(url: str) -> bool:
        lower = url.lower().strip()
        return "localhost" in lower or "127.0.0.1" in lower

    @staticmethod
    def _list_local_ollama_models(base_url: str, timeout: float = 0.6) -> list[str]:
        if not base_url.strip():
            return []
        try:
            url = f"{base_url.strip().rstrip('/')}/api/tags"
            resp = httpx.get(
                url,
                timeout=timeout,
                trust_env=not ProviderFactory._is_localhost_url(base_url),
            )
            resp.raise_for_status()
            payload = resp.json()
            raw_models = payload.get("models", []) if isinstance(payload, dict) else []
            return [m["name"] for m in raw_models if isinstance(m, dict) and isinstance(m.get("name"), str)]
        except Exception:
            return []

    @staticmethod
    def provider_catalog(app_settings: Optional[Settings] = None) -> list[dict[str, Any]]:
        cfg = app_settings or settings
        items: list[dict[str, Any]] = []
        for entry in PROVIDER_CATALOG:
            provider = entry["provider"]
            configured = ProviderFactory.is_provider_configured(provider, cfg)
            if (
                provider == "ollama"
                and cfg.is_production
                and ProviderFactory._is_localhost_url(cfg.ollama_base_url)
            ):
                configured = False

            default_model = ProviderFactory.default_model_for(provider)
            models = list(entry["models"])

            if provider == "ollama" and configured:
                installed = ProviderFactory._list_local_ollama_models(cfg.ollama_base_url)
                if installed:
                    label_map = {m["id"]: m["label"] for m in models}
                    ordered: list[dict[str, str]] = []
                    seen: set[str] = set()
                    for name in installed:
                        if name not in seen:
                            seen.add(name)
                            ordered.append({
                                "id": name,
                                "label": label_map.get(name, f"{name} (Installed)"),
                            })
                    for m in models:
                        if m["id"] not in seen:
                            seen.add(m["id"])
                            ordered.append(m)
                    models = ordered
                    for preferred in ("qwen3.5:4b", "qwen2.5:7b", "gemma4:12b"):
                        if preferred in installed:
                            default_model = preferred
                            break
                    else:
                        default_model = installed[0]

            items.append(
                {
                    "provider": provider,
                    "label": entry["label"],
                    "description": entry["description"],
                    "default_model": default_model,
                    "configured": configured,
                    "models": models,
                    "quantum_profile": dict(entry.get("quantum_profile", {})),
                }
            )
        return items

    @staticmethod
    def create_chat_model(
        provider: Optional[str] = None,
        model: Optional[str] = None,
        app_settings: Optional[Settings] = None,
    ) -> BaseChatModel:
        cfg = app_settings or settings
        active_provider = (provider or cfg.llm_provider).lower().strip()
        active_model = (model or cfg.llm_model).strip() or ProviderFactory.default_model_for(active_provider)

        if active_provider == "groq":
            if not cfg.groq_api_key.strip():
                raise ProviderConfigurationError(
                    "Groq provider selected, but GROQ_API_KEY is not configured."
                )
            return ChatGroq(
                model=active_model,
                api_key=cfg.groq_api_key.strip(),
                temperature=0.0,
                max_tokens=cfg.agent_max_output_tokens,
                max_retries=0,
                request_timeout=cfg.llm_request_timeout_seconds,
            )

        if active_provider == "watsonx":
            if not cfg.watsonx_api_key.strip() or not cfg.watsonx_project_id.strip():
                raise ProviderConfigurationError(
                    "watsonx provider selected, but WATSONX_API_KEY or WATSONX_PROJECT_ID is missing."
                )
            # Keep max_tokens inside `params` only; passing both top-level and params raises ValueError in langchain-ibm.
            return ChatWatsonx(
                model_id=active_model,
                url=cfg.watsonx_url.strip(),
                api_key=cfg.watsonx_api_key.strip(),
                project_id=cfg.watsonx_project_id.strip(),
                params={"temperature": 0.0, "max_tokens": cfg.agent_max_output_tokens},
            )

        if active_provider == "openrouter":
            if not cfg.openrouter_api_key.strip():
                raise ProviderConfigurationError(
                    "OpenRouter provider selected, but OPENROUTER_API_KEY is not configured."
                )
            return ChatOpenAI(
                model=active_model,
                base_url="https://openrouter.ai/api/v1",
                api_key=cfg.openrouter_api_key.strip(),
                temperature=0.0,
                max_tokens=cfg.agent_max_output_tokens,
                max_retries=0,
                request_timeout=cfg.llm_request_timeout_seconds,
            )

        if active_provider == "ollama":
            ollama_url = cfg.ollama_base_url.strip()
            client_kwargs: dict[str, Any] = {
                "timeout": max(float(cfg.llm_request_timeout_seconds), 120.0),
            }
            if ProviderFactory._is_localhost_url(ollama_url):
                # Bypass system HTTP_PROXY for loopback Ollama calls (prevents proxy 403s on :11434)
                client_kwargs["trust_env"] = False
            ollama_kwargs: dict[str, Any] = {
                "model": active_model,
                "base_url": ollama_url,
                "temperature": 0.0,
                "num_predict": cfg.agent_max_output_tokens,
                "client_kwargs": client_kwargs,
            }
            lower_model = active_model.lower()
            if any(prefix in lower_model for prefix in ("qwen3", "gemma4", "deepseek-r", "qwq")):
                # Disable implicit thinking trace on thinking-capable Ollama models so tool calls stay fast
                ollama_kwargs["reasoning"] = False
            return ChatOllama(**ollama_kwargs)

        if active_provider in EXCLUDED_PROVIDERS:
            raise ProviderConfigurationError(
                f"Provider '{active_provider}' is not enabled in QubitLab Phase 4."
            )

        raise ProviderConfigurationError(f"Unknown LLM provider: '{active_provider}'")

    @staticmethod
    def check_connectivity(
        provider: Optional[str] = None,
        model: Optional[str] = None,
        app_settings: Optional[Settings] = None,
    ) -> dict[str, Any]:
        """
        Test connectivity to the configured LLM provider without exposing secrets.
        Returns {provider, model, reachable, latency_ms, message}.
        """
        cfg = app_settings or settings
        active_provider = (provider or cfg.llm_provider).lower().strip()
        active_model = (model or cfg.llm_model).strip() or ProviderFactory.default_model_for(active_provider)

        if active_provider not in SUPPORTED_PROVIDERS:
            return {
                "provider": active_provider,
                "model": active_model,
                "reachable": False,
                "latency_ms": 0,
                "message": f"Unsupported provider '{active_provider}'.",
            }

        if not ProviderFactory.is_provider_configured(active_provider, cfg):
            return {
                "provider": active_provider,
                "model": active_model,
                "reachable": False,
                "latency_ms": 0,
                "message": f"Provider '{active_provider}' is not configured on the server.",
            }

        start = time.perf_counter()
        try:
            if active_provider == "ollama":
                url = f"{cfg.ollama_base_url.strip().rstrip('/')}/api/tags"
                resp = httpx.get(
                    url,
                    timeout=5.0,
                    trust_env=not ProviderFactory._is_localhost_url(cfg.ollama_base_url),
                )
                resp.raise_for_status()
                latency_ms = int((time.perf_counter() - start) * 1000)
                data = resp.json()
                models = [m.get("name", "") for m in data.get("models", []) if m.get("name")]
                model_found = any(
                    m == active_model or m.split(":")[0] == active_model.split(":")[0]
                    for m in models
                )
                if model_found:
                    msg = f"Ollama is reachable and model '{active_model}' is available."
                elif models:
                    msg = (
                        f"Ollama is reachable, but '{active_model}' is not pulled locally "
                        f"(installed: {', '.join(models)})."
                    )
                else:
                    msg = f"Ollama is reachable, but model '{active_model}' was not found locally."
                return {
                    "provider": active_provider,
                    "model": active_model,
                    "reachable": model_found or not models,
                    "latency_ms": latency_ms,
                    "message": msg,
                }

            if active_provider == "groq":
                resp = httpx.get(
                    "https://api.groq.com/openai/v1/models",
                    headers={"Authorization": f"Bearer {cfg.groq_api_key.strip()}"},
                    timeout=8.0,
                )
                resp.raise_for_status()
                latency_ms = int((time.perf_counter() - start) * 1000)
                payload = resp.json()
                raw_list = payload.get("data") if isinstance(payload, dict) else None
                if isinstance(raw_list, list) and raw_list:
                    model_ids = {m.get("id") for m in raw_list if isinstance(m, dict)}
                    if active_model not in model_ids:
                        return {
                            "provider": active_provider,
                            "model": active_model,
                            "reachable": False,
                            "latency_ms": latency_ms,
                            "message": (
                                f"Groq API is reachable, but model '{active_model}' is unavailable or retired. "
                                f"Try '{DEFAULT_MODELS['groq']}'."
                            ),
                        }
                return {
                    "provider": active_provider,
                    "model": active_model,
                    "reachable": True,
                    "latency_ms": latency_ms,
                    "message": f"Groq API is reachable ({active_model}).",
                }

            if active_provider == "openrouter":
                resp = httpx.get(
                    "https://openrouter.ai/api/v1/models",
                    headers={"Authorization": f"Bearer {cfg.openrouter_api_key.strip()}"},
                    timeout=8.0,
                )
                resp.raise_for_status()
                latency_ms = int((time.perf_counter() - start) * 1000)
                payload = resp.json()
                raw_list = payload.get("data") if isinstance(payload, dict) else None
                if isinstance(raw_list, list) and raw_list:
                    model_ids = {m.get("id") for m in raw_list if isinstance(m, dict)}
                    if active_model not in model_ids:
                        return {
                            "provider": active_provider,
                            "model": active_model,
                            "reachable": False,
                            "latency_ms": latency_ms,
                            "message": (
                                f"OpenRouter API is reachable, but model '{active_model}' is unavailable. "
                                f"Try '{DEFAULT_MODELS['openrouter']}'."
                            ),
                        }
                return {
                    "provider": active_provider,
                    "model": active_model,
                    "reachable": True,
                    "latency_ms": latency_ms,
                    "message": f"OpenRouter API is reachable ({active_model}).",
                }

            # watsonx fallback check via model instantiation + lightweight ping
            chat_model = ProviderFactory.create_chat_model(active_provider, active_model, cfg)
            chat_model.invoke("ping")
            latency_ms = int((time.perf_counter() - start) * 1000)
            return {
                "provider": active_provider,
                "model": active_model,
                "reachable": True,
                "latency_ms": latency_ms,
                "message": f"Provider '{active_provider}' is reachable.",
            }
        except Exception as exc:
            latency_ms = int((time.perf_counter() - start) * 1000)
            safe_msg = redact_secrets(str(exc), cfg)
            return {
                "provider": active_provider,
                "model": active_model,
                "reachable": False,
                "latency_ms": latency_ms,
                "message": f"Cannot reach '{active_provider}': {safe_msg}",
            }
