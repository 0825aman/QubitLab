"""
Lightweight Open-Source Process Telemetry & Metrics Collector — Phase 6.

Zero external paid monitoring dependencies. Thread-safe in-memory counters and
timing accumulators exposed via GET /api/v1/metrics.
"""

from __future__ import annotations

import threading
import time
from typing import Any

try:
    import psutil  # type: ignore[import-untyped]
except Exception:  # pragma: no cover
    psutil = None


class MetricsCollector:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._started_at = time.time()
        self._http_requests = 0
        self._http_errors_4xx = 0
        self._http_errors_5xx = 0
        self._http_duration_ms_sum = 0.0

        self._simulations_total = 0
        self._simulations_failed = 0
        self._simulation_duration_ms_sum = 0.0
        self._active_simulations = 0

        self._agent_turns_total = 0
        self._agent_turns_failed = 0
        self._agent_tokens_total = 0

        self._guardrail_checks_total = 0
        self._guardrail_blocked_total = 0
        self._guardrail_interventions_total = 0
        self._guardrail_by_category: dict[str, int] = {}

        self._db_errors_total = 0

    def reset(self) -> None:
        with self._lock:
            self._http_requests = 0
            self._http_errors_4xx = 0
            self._http_errors_5xx = 0
            self._http_duration_ms_sum = 0.0
            self._simulations_total = 0
            self._simulations_failed = 0
            self._simulation_duration_ms_sum = 0.0
            self._active_simulations = 0
            self._agent_turns_total = 0
            self._agent_turns_failed = 0
            self._agent_tokens_total = 0
            self._guardrail_checks_total = 0
            self._guardrail_blocked_total = 0
            self._guardrail_interventions_total = 0
            self._guardrail_by_category = {}
            self._db_errors_total = 0

    def record_http_request(self, status_code: int, duration_ms: float) -> None:
        with self._lock:
            self._http_requests += 1
            self._http_duration_ms_sum += max(0.0, duration_ms)
            if 400 <= status_code < 500:
                self._http_errors_4xx += 1
            elif status_code >= 500:
                self._http_errors_5xx += 1

    def simulation_started(self) -> None:
        with self._lock:
            self._active_simulations += 1

    def simulation_finished(self, *, duration_ms: float, success: bool) -> None:
        with self._lock:
            self._active_simulations = max(0, self._active_simulations - 1)
            self._simulations_total += 1
            self._simulation_duration_ms_sum += max(0.0, duration_ms)
            if not success:
                self._simulations_failed += 1

    def record_agent_turn(self, *, success: bool, tokens_used: int = 0) -> None:
        with self._lock:
            self._agent_turns_total += 1
            self._agent_tokens_total += max(0, tokens_used)
            if not success:
                self._agent_turns_failed += 1

    def record_guardrail_event(self, category: str, *, action: str = "checked") -> None:
        """Record guardrail checks, blocks, and sanitization/grounding interventions."""
        with self._lock:
            self._guardrail_checks_total += 1
            if action == "blocked":
                self._guardrail_blocked_total += 1
            elif action != "checked":
                self._guardrail_interventions_total += 1
            if category:
                key = f"{category}:{action}"
                self._guardrail_by_category[key] = self._guardrail_by_category.get(key, 0) + 1

    def record_db_error(self) -> None:
        with self._lock:
            self._db_errors_total += 1

    def snapshot(self, *, active_websockets: int = 0, active_sessions: int = 0) -> dict[str, Any]:
        with self._lock:
            avg_http = (
                round(self._http_duration_ms_sum / self._http_requests, 2)
                if self._http_requests
                else 0.0
            )
            avg_sim = (
                round(self._simulation_duration_ms_sum / self._simulations_total, 2)
                if self._simulations_total
                else 0.0
            )
            err_total = self._http_errors_4xx + self._http_errors_5xx
            err_rate = round(err_total / self._http_requests, 4) if self._http_requests else 0.0
            data: dict[str, Any] = {
                "uptime_seconds": round(time.time() - self._started_at, 2),
                "http": {
                    "requests_total": self._http_requests,
                    "errors_4xx": self._http_errors_4xx,
                    "errors_5xx": self._http_errors_5xx,
                    "error_rate": err_rate,
                    "avg_latency_ms": avg_http,
                },
                "simulation": {
                    "runs_total": self._simulations_total,
                    "failures_total": self._simulations_failed,
                    "active_simulations": self._active_simulations,
                    "avg_duration_ms": avg_sim,
                },
                "agent": {
                    "turns_total": self._agent_turns_total,
                    "failures_total": self._agent_turns_failed,
                    "tokens_total": self._agent_tokens_total,
                },
                "guardrails": {
                    "checks_total": self._guardrail_checks_total,
                    "blocked_total": self._guardrail_blocked_total,
                    "interventions_total": self._guardrail_interventions_total,
                    "by_category": dict(self._guardrail_by_category),
                },
                "realtime": {
                    "active_websocket_connections": active_websockets,
                    "active_sessions": active_sessions,
                },
                "database": {
                    "errors_total": self._db_errors_total,
                },
            }

        if psutil is not None:
            try:
                proc = psutil.Process()
                mem_info = proc.memory_info()
                data["process"] = {
                    "rss_memory_mb": round(mem_info.rss / (1024 * 1024), 2),
                    "cpu_percent": proc.cpu_percent(interval=None),
                    "num_threads": proc.num_threads(),
                }
            except Exception:
                pass

        return data


metrics = MetricsCollector()
