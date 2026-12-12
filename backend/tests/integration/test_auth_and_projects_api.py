"""Integration tests for Login Portal auth, email verification, Google OAuth, project isolation, and deletions."""

from __future__ import annotations

from urllib.parse import parse_qs, urlparse
from unittest.mock import patch
import uuid

from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage
import pytest

from app.config import settings
from app.core.auth.security import sign_oauth_state
from app.main import app


def _register_and_verify(
    client: TestClient,
    *,
    email: str,
    full_name: str = "Quantum User",
    password: str = "Quantum123",
) -> dict[str, str]:
    reg = client.post(
        "/api/v1/auth/register",
        json={"full_name": full_name, "email": email, "password": password},
    )
    assert reg.status_code == 201, reg.text
    code = reg.json().get("dev_verification_code")
    assert code and len(code) == 6

    ver = client.post(
        "/api/v1/auth/verify-email",
        json={"email": email, "code": code},
    )
    assert ver.status_code == 200, ver.text
    return {"X-Session-ID": ver.json()["session_id"]}


class _StubModel:
    def bind_tools(self, _tools):
        return self

    def invoke(self, _messages):
        return AIMessage(
            content="Scoped Bell state explanation inside this project.",
            usage_metadata={"input_tokens": 20, "output_tokens": 10, "total_tokens": 30},
        )


def test_public_health_docs_and_auth_gate():
    with TestClient(app) as anon:
        assert anon.get("/health/live").status_code == 200
        assert anon.get("/health/ready").status_code == 200
        assert anon.get("/docs").status_code == 200
        assert anon.get("/api/v1/auth/providers").status_code == 200

        # Protected account/project/circuit/simulation/agent/export endpoints require login
        assert anon.get("/api/v1/projects").status_code == 401
        assert anon.post("/api/v1/auth/onboarding/complete").status_code == 401
        assert anon.post("/api/v1/projects", json={"name": "Nope"}).status_code == 401
        assert anon.post("/api/v1/circuit", json={"name": "Nope", "num_qubits": 1}).status_code == 401
        assert anon.post("/api/v1/simulation/single-qubit", json={"gate_type": "H"}).status_code == 401


def test_register_email_verification_and_login_flow():
    email = f"verify_{uuid.uuid4().hex[:8]}@example.com"
    with TestClient(app) as client:
        reg = client.post(
            "/api/v1/auth/register",
            json={"full_name": "Ada Byron", "email": email, "password": "Password1"},
        )
        assert reg.status_code == 201
        body = reg.json()
        assert body["requires_verification"] is True
        otp = body["dev_verification_code"]
        assert otp and len(otp) == 6

        # Cannot log in before verifying email ID
        unverified_login = client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": "Password1"},
        )
        assert unverified_login.status_code == 403
        assert unverified_login.json()["detail"]["error"] == "EMAIL_NOT_VERIFIED"

        # Wrong code fails cleanly
        bad_verify = client.post(
            "/api/v1/auth/verify-email",
            json={"email": email, "code": "000000" if otp != "000000" else "111111"},
        )
        assert bad_verify.status_code == 400

        # Valid code verifies email and opens authenticated session
        ok_verify = client.post(
            "/api/v1/auth/verify-email",
            json={"email": email, "code": otp},
        )
        assert ok_verify.status_code == 200
        vdata = ok_verify.json()
        assert vdata["authenticated"] is True
        assert vdata["user"]["email"] == email
        assert vdata["user"]["is_email_verified"] is True
        assert vdata["user"]["has_completed_onboarding"] is False

        # Authenticated session passes /me, completes onboarding, logout revokes it
        me_before = client.get("/api/v1/auth/me")
        assert me_before.status_code == 200
        assert me_before.json()["user"]["has_completed_onboarding"] is False

        done_res = client.post("/api/v1/auth/onboarding/complete")
        assert done_res.status_code == 200
        assert done_res.json()["has_completed_onboarding"] is True
        assert done_res.json()["user"]["has_completed_onboarding"] is True
        # Idempotent second call
        assert client.post("/api/v1/auth/onboarding/complete").status_code == 200

        assert client.get("/api/v1/auth/me").json()["user"]["has_completed_onboarding"] is True
        assert client.post("/api/v1/auth/logout").status_code == 200
        assert client.get("/api/v1/auth/me").status_code == 401

        # Password login succeeds after verification and retains has_completed_onboarding = True
        ok_login = client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": "Password1"},
        )
        assert ok_login.status_code == 200
        assert ok_login.json()["user"]["has_completed_onboarding"] is True
        assert client.get("/api/v1/auth/me").json()["user"]["email"] == email


def test_google_oauth_start_and_callback(monkeypatch):
    monkeypatch.setattr(settings, "google_client_id", "google-client-123")
    monkeypatch.setattr(settings, "google_client_secret", "google-secret-456")

    google_email = f"guser_{uuid.uuid4().hex[:8]}@gmail.com"
    google_sub = f"sub_{uuid.uuid4().hex[:12]}"

    class _FakeHttpResp:
        def __init__(self, status_code: int, payload: dict):
            self.status_code = status_code
            self._payload = payload

        def json(self):
            return self._payload

    class _FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def post(self, url, **kwargs):
            return _FakeHttpResp(200, {"access_token": "ya29.fake-access-token"})

        async def get(self, url, **kwargs):
            return _FakeHttpResp(
                200,
                {
                    "sub": google_sub,
                    "email": google_email,
                    "email_verified": True,
                    "name": "Google Researcher",
                    "picture": "https://example.com/avatar.png",
                },
            )

    with TestClient(app) as client:
        start = client.get("/api/v1/auth/google/start", follow_redirects=False)
        assert start.status_code == 302
        loc = start.headers["location"]
        parsed = urlparse(loc)
        assert parsed.netloc == "accounts.google.com"
        state = parse_qs(parsed.query)["state"][0]

        with patch("app.api.routers.auth.httpx.AsyncClient", _FakeAsyncClient):
            cb = client.get(
                f"/api/v1/auth/google/callback?code=auth_code_xyz&state={state}",
                follow_redirects=False,
            )
        assert cb.status_code == 302
        me = client.get("/api/v1/auth/me")
        assert me.status_code == 200
        assert me.json()["user"]["email"] == google_email
        assert me.json()["user"]["auth_provider"] == "google"
        assert me.json()["user"]["is_email_verified"] is True
        assert me.json()["user"]["has_completed_onboarding"] is False

        done_g = client.post("/api/v1/auth/onboarding/complete")
        assert done_g.status_code == 200
        assert client.get("/api/v1/auth/me").json()["user"]["has_completed_onboarding"] is True

        # Forged state without matching cookie is rejected cleanly
        bad_state = sign_oauth_state(settings.effective_auth_secret, origin="http://localhost:5174")
        bad_cb = client.get(
            f"/api/v1/auth/google/callback?code=auth_code_xyz&state={bad_state}",
            follow_redirects=False,
        )
        assert bad_cb.status_code == 302
        assert "auth_error=" in bad_cb.headers["location"]


def test_project_scoping_chat_isolation_and_cascade_deletions(monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "gsk_test_key")
    monkeypatch.setattr(settings, "agent_enabled", True)

    email_a = f"usera_{uuid.uuid4().hex[:8]}@example.com"
    email_b = f"userb_{uuid.uuid4().hex[:8]}@example.com"

    with TestClient(app) as client_a, TestClient(app) as client_b:
        headers_a = _register_and_verify(client_a, email=email_a, full_name="User Alpha")
        headers_b = _register_and_verify(client_b, email=email_b, full_name="User Beta")

        # User A creates two isolated projects
        p1 = client_a.post(
            "/api/v1/projects",
            json={"name": "Project One", "description": "Bell research"},
            headers=headers_a,
        ).json()
        p2 = client_a.post(
            "/api/v1/projects",
            json={"name": "Project Two", "description": "Teleportation"},
            headers=headers_a,
        ).json()

        # User B must not see User A's projects
        assert client_b.get("/api/v1/projects", headers=headers_b).json() == []
        assert client_b.get(f"/api/v1/projects/{p1['project_id']}", headers=headers_b).status_code == 403
        assert client_b.delete(f"/api/v1/projects/{p1['project_id']}", headers=headers_b).status_code == 403

        # User A creates circuits in Project One & Project Two
        c1 = client_a.post(
            "/api/v1/circuit",
            json={"name": "P1 Circuit", "num_qubits": 2, "project_id": p1["project_id"]},
            headers=headers_a,
        ).json()
        c2 = client_a.post(
            "/api/v1/circuit",
            json={"name": "P2 Circuit", "num_qubits": 1, "project_id": p2["project_id"]},
            headers=headers_a,
        ).json()

        # Mutate c1 (H + CNOT) and simulate inside Project One
        client_a.post(
            f"/api/v1/circuit/{c1['circuit_id']}/gates",
            json={"gate_type": "H", "target_qubit_id": "q0", "step": 0, "circuit_version": 1},
            headers=headers_a,
        )
        client_a.post(
            f"/api/v1/circuit/{c1['circuit_id']}/gates",
            json={
                "gate_type": "CNOT",
                "target_qubit_id": "q1",
                "control_qubit_id": "q0",
                "step": 1,
                "circuit_version": 2,
            },
            headers=headers_a,
        )
        sim_res = client_a.post(
            "/api/v1/simulation/run",
            json={"circuit_id": c1["circuit_id"]},
            headers=headers_a,
        )
        assert sim_res.status_code == 200
        run_id = sim_res.json()["run_id"]

        # Chat inside Project One only; mismatched project_id must be rejected with 409
        with patch("app.core.agent.providers.ProviderFactory.create_chat_model", return_value=_StubModel()):
            mismatch = client_a.post(
                "/api/v1/agent/chat",
                json={
                    "circuit_id": c1["circuit_id"],
                    "project_id": p2["project_id"],
                    "message": "Should fail project check",
                },
                headers=headers_a,
            )
            assert mismatch.status_code == 409

            ok_chat = client_a.post(
                "/api/v1/agent/chat",
                json={
                    "circuit_id": c1["circuit_id"],
                    "project_id": p1["project_id"],
                    "message": "Explain P1 Bell state",
                },
                headers=headers_a,
            )
            assert ok_chat.status_code == 200

        # Project One overview contains ONLY P1's circuit + conversation, never P2's
        detail_p1 = client_a.get(f"/api/v1/projects/{p1['project_id']}", headers=headers_a).json()
        assert [c["circuit_id"] for c in detail_p1["circuits"]] == [c1["circuit_id"]]
        assert len(detail_p1["conversations"]) == 2
        detail_p2 = client_a.get(f"/api/v1/projects/{p2['project_id']}", headers=headers_a).json()
        assert [c["circuit_id"] for c in detail_p2["circuits"]] == [c2["circuit_id"]]
        assert detail_p2["conversations"] == []

        # Delete individual history entry + individual simulation run inside Project One
        hist = client_a.get(f"/api/v1/circuit/{c1['circuit_id']}/history", headers=headers_a).json()
        assert len(hist) == 2
        del_hist = client_a.delete(
            f"/api/v1/circuit/{c1['circuit_id']}/history/{hist[0]['mutation_id']}",
            headers=headers_a,
        )
        assert del_hist.status_code == 200
        assert len(client_a.get(f"/api/v1/circuit/{c1['circuit_id']}/history", headers=headers_a).json()) == 1

        del_run = client_a.delete(f"/api/v1/simulation/run/{run_id}", headers=headers_a)
        assert del_run.status_code == 200
        assert client_a.get(f"/api/v1/simulation/{c1['circuit_id']}/runs", headers=headers_a).json() == []

        # Run another simulation then delete all simulation data for c1
        client_a.post("/api/v1/simulation/run", json={"circuit_id": c1["circuit_id"]}, headers=headers_a)
        assert client_a.delete(f"/api/v1/simulation/{c1['circuit_id']}", headers=headers_a).status_code == 200
        assert client_a.get(f"/api/v1/simulation/{c1['circuit_id']}/latest", headers=headers_a).status_code == 404

        # Delete individual circuit inside Project One -> Project One still exists without c1
        assert client_a.delete(f"/api/v1/circuit/{c1['circuit_id']}", headers=headers_a).status_code == 200
        assert client_a.get(f"/api/v1/circuit/{c1['circuit_id']}", headers=headers_a).status_code == 404
        assert client_a.get(f"/api/v1/projects/{p1['project_id']}/circuits", headers=headers_a).json() == []

        # Delete Project Two -> cascades c2 and removes Project Two cleanly
        assert client_a.delete(f"/api/v1/projects/{p2['project_id']}", headers=headers_a).status_code == 200
        assert client_a.get(f"/api/v1/circuit/{c2['circuit_id']}", headers=headers_a).status_code == 404
        remaining = client_a.get("/api/v1/projects", headers=headers_a).json()
        assert [p["project_id"] for p in remaining] == [p1["project_id"]]


def test_join_as_guest_creates_isolated_dashboard_session():
    with TestClient(app) as guest_a, TestClient(app) as guest_b:
        providers = guest_a.get("/api/v1/auth/providers")
        assert providers.status_code == 200
        assert providers.json()["guest_enabled"] is True

        res_a = guest_a.post("/api/v1/auth/guest")
        assert res_a.status_code == 200
        data_a = res_a.json()
        assert data_a["authenticated"] is True
        assert data_a["user"]["auth_provider"] == "guest"
        assert data_a["user"]["full_name"] == "Guest"
        assert data_a["user"]["is_email_verified"] is True
        assert data_a["user"]["has_completed_onboarding"] is False

        # Completing onboarding persists for the guest session
        done_a = guest_a.post("/api/v1/auth/onboarding/complete")
        assert done_a.status_code == 200
        assert done_a.json()["has_completed_onboarding"] is True
        assert guest_a.get("/api/v1/auth/me").json()["user"]["has_completed_onboarding"] is True

        me_a = guest_a.get("/api/v1/auth/me")
        assert me_a.status_code == 200
        assert me_a.json()["user"]["user_id"] == data_a["user"]["user_id"]

        # Guest cannot use email password login endpoint
        bad_pw = guest_a.post(
            "/api/v1/auth/login",
            json={"email": data_a["user"]["email"], "password": "Password1"},
        )
        assert bad_pw.status_code == 401

        # Guest A creates an isolated project & circuit in one session
        proj_a = guest_a.post("/api/v1/projects", json={"name": "Guest Sandbox"}).json()
        circ_a = guest_a.post(
            "/api/v1/circuit",
            json={"name": "Guest Bell", "num_qubits": 2, "project_id": proj_a["project_id"]},
        )
        assert circ_a.status_code == 201

        # Guest B receives a separate isolated workspace and cannot access Guest A's project
        res_b = guest_b.post("/api/v1/auth/guest")
        assert res_b.status_code == 200
        assert res_b.json()["user"]["user_id"] != data_a["user"]["user_id"]
        assert guest_b.get("/api/v1/projects").json() == []
        assert guest_b.get(f"/api/v1/projects/{proj_a['project_id']}").status_code == 403

        # Signing out revokes the guest session
        assert guest_a.post("/api/v1/auth/logout").status_code == 200
        assert guest_a.get("/api/v1/auth/me").status_code == 401
