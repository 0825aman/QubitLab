"""
QubitLab backend configuration.
Values are loaded from environment variables / .env file.
"""

from functools import lru_cache
from pathlib import Path
import secrets
from typing import List
from pydantic_settings import BaseSettings, SettingsConfigDict

_BACKEND_ENV_FILE = Path(__file__).resolve().parent.parent / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(_BACKEND_ENV_FILE),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # Runtime Environment & Security (Phase 6)
    environment: str = "development"  # development | production | test
    enable_api_docs: bool = True
    cookie_secure: bool = False
    session_ttl_hours: int = 168
    max_request_body_bytes: int = 1_048_576
    http_rate_limit_per_minute: int = 240
    log_level: str = "INFO"
    log_json: bool = False

    # Server
    host: str = "0.0.0.0"
    port: int = 8000

    # Database & Backups
    database_url: str = "sqlite:///./data/qubitlab.db"
    db_backup_dir: str = "./data/backups"
    db_backup_retention: int = 5

    # CORS & Static SPA Serving
    cors_origins: str = "http://localhost:5173,http://localhost:5174,http://localhost:3000"
    frontend_dist_dir: str = ""
    app_base_url: str = "http://localhost:5174"

    # Authentication, Email Verification & Google OAuth 2.0
    auth_secret: str = ""
    verification_code_ttl_minutes: int = 15
    google_client_id: str = ""
    google_client_secret: str = ""
    google_redirect_uri: str = ""
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from_email: str = ""
    smtp_from_name: str = "QubitLab"
    smtp_use_tls: bool = True
    smtp_use_ssl: bool = False

    @property
    def is_production(self) -> bool:
        return self.environment.lower().strip() == "production"

    @property
    def effective_cookie_secure(self) -> bool:
        return self.cookie_secure or self.is_production

    @property
    def cors_origins_list(self) -> List[str]:
        origins = [o.strip() for o in self.cors_origins.split(",") if o.strip()]
        if self.is_production:
            # Disallow insecure wildcard origin when allow_credentials=True
            return [o for o in origins if o != "*"]
        return origins

    # Quantum Simulation Resource Limits (Phase 6)
    max_circuit_qubits: int = 12
    max_circuit_gates: int = 500
    max_simulation_memory_mb: float = 64.0
    max_simulation_shots: int = 20_000
    max_concurrent_simulations: int = 4
    simulation_timeout_seconds: float = 15.0

    # LLM provider (Phase 4 & 6 — Server-side Gateway; Groq primary, Ollama dev-only)
    llm_provider: str = "groq"
    llm_model: str = "qwen/qwen3.8-27b"
    llm_request_timeout_seconds: float = 25.0
    ollama_base_url: str = "http://localhost:11434"

    groq_api_key: str = ""
    watsonx_api_key: str = ""
    watsonx_project_id: str = ""
    watsonx_url: str = "https://us-south.ml.cloud.ibm.com"
    openrouter_api_key: str = ""
    openai_api_key: str = ""
    gemini_api_key: str = ""

    # Agent configuration & rate limiting
    agent_enabled: bool = True
    agent_guardrails_enabled: bool = True
    agent_block_prompt_injection: bool = True
    agent_max_requests_per_user_per_hour: int = 30
    agent_max_requests_per_day_global: int = 200
    agent_global_daily_token_budget: int = 200_000
    agent_context_token_budget: int = 2000
    agent_max_output_tokens: int = 2048
    agent_max_tool_calls: int = 5
    agent_max_staged_ops_per_turn: int = 25
    agent_max_circuit_step: int = 200
    agent_recursion_limit: int = 16
    agent_history_window: int = 8
    agent_checkpoint_db_path: str = "./data/qubitlab.db"

    @property
    def effective_auth_secret(self) -> str:
        secret = self.auth_secret.strip()
        if secret:
            return secret
        return _process_fallback_auth_secret()

    @property
    def google_oauth_enabled(self) -> bool:
        return bool(self.google_client_id.strip() and self.google_client_secret.strip())

    @property
    def smtp_configured(self) -> bool:
        return bool(self.smtp_host.strip() and (self.smtp_from_email.strip() or self.smtp_username.strip()))

    # Auto-simulation
    auto_simulate_threshold: int = 5
    simulation_debounce_ms: int = 500


@lru_cache(maxsize=1)
def _process_fallback_auth_secret() -> str:
    return secrets.token_urlsafe(48)


settings = Settings()
