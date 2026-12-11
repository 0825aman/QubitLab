"""
Authentication, Email ID Verification, and Google OAuth 2.0 router.

Endpoints:
  GET  /api/v1/auth/providers            Public auth capability flags
  POST /api/v1/auth/register             Create account & dispatch email OTP/link verification
  POST /api/v1/auth/verify-email         Verify email via 6-digit OTP or verification token & sign in
  POST /api/v1/auth/resend-verification  Resend email verification code/link
  POST /api/v1/auth/login                Authenticate verified user with email + password
  POST /api/v1/auth/guest                Create a one-click isolated guest session
  POST /api/v1/auth/logout               Revoke server session & clear session cookie
  GET  /api/v1/auth/me                   Return current authenticated user profile
  POST /api/v1/auth/onboarding/complete  Mark interactive onboarding tour completed
  GET  /api/v1/auth/google/start         Initiate Google OAuth 2.0 consent flow
  GET  /api/v1/auth/google/callback      Complete Google OAuth callback, verify email & issue session
"""

from __future__ import annotations

from datetime import datetime, timezone
import hmac
from typing import Optional
from urllib.parse import urlencode, urlparse

import httpx
import structlog
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.dependencies import (
    SESSION_COOKIE_NAME,
    extract_presented_session_id,
    require_authenticated_user,
)
from app.config import settings
from app.core.auth.email import EmailDeliveryError, send_verification_email
from app.core.auth.security import (
    generate_otp_and_token,
    hash_password,
    hash_verification_secret,
    normalize_email,
    sign_oauth_state,
    validate_password_strength,
    verify_oauth_state,
    verify_password,
)
from app.db import repositories as repo
from app.db.database import get_db
from app.db.models import EmailVerificationTokenModel, UserModel

logger = structlog.get_logger(__name__)

router = APIRouter(prefix="/auth", tags=["auth"])

OAUTH_STATE_COOKIE_NAME = "qubitlab_oauth_state"
_MAX_VERIFICATION_ATTEMPTS = 5
_GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
_GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
_GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"


# ── Schemas ───────────────────────────────────────────────────────────────────

class AuthProvidersResponse(BaseModel):
    email_password: bool = True
    google_enabled: bool
    guest_enabled: bool = True
    smtp_configured: bool
    verification_required: bool = True


class UserProfileResponse(BaseModel):
    user_id: str
    email: str
    full_name: str
    auth_provider: str
    avatar_url: Optional[str] = None
    is_email_verified: bool
    has_completed_onboarding: bool
    created_at: datetime


class AuthSessionResponse(BaseModel):
    authenticated: bool = True
    session_id: str
    expires_at: datetime
    user: UserProfileResponse


class RegisterRequest(BaseModel):
    full_name: str
    email: str
    password: str


class RegisterResponse(BaseModel):
    requires_verification: bool = True
    email: str
    message: str
    delivery_mode: str
    expires_in_minutes: int
    dev_verification_code: Optional[str] = None


class VerifyEmailRequest(BaseModel):
    email: Optional[str] = None
    code: Optional[str] = None
    token: Optional[str] = None


class ResendVerificationRequest(BaseModel):
    email: str


class LoginRequest(BaseModel):
    email: str
    password: str


class LogoutResponse(BaseModel):
    logged_out: bool = True


class OnboardingCompleteResponse(BaseModel):
    has_completed_onboarding: bool = True
    user: UserProfileResponse


# ── Helpers ───────────────────────────────────────────────────────────────────

def _utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _serialize_user(user: UserModel) -> UserProfileResponse:
    return UserProfileResponse(
        user_id=user.user_id,
        email=user.email,
        full_name=user.full_name,
        auth_provider=user.auth_provider,
        avatar_url=user.avatar_url,
        is_email_verified=bool(user.is_email_verified),
        has_completed_onboarding=bool(user.has_completed_onboarding),
        created_at=user.created_at,
    )


def _set_session_cookie(response: Response, session_id: str) -> None:
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=session_id,
        httponly=True,
        secure=settings.effective_cookie_secure,
        samesite="lax",
        max_age=settings.session_ttl_hours * 3600,
        path="/",
    )


def _allowed_origin_hosts() -> set[str]:
    hosts: set[str] = set()
    for raw in [*settings.cors_origins_list, settings.app_base_url]:
        parsed = urlparse(raw)
        if parsed.netloc:
            hosts.add(parsed.netloc.lower())
    return hosts


def _resolve_app_origin(request: Request) -> str:
    """Resolve user-facing origin safely across Vite dev proxy, Nginx Compose, and Render."""
    allowed_hosts = _allowed_origin_hosts()
    fwd_host = request.headers.get("x-forwarded-host", "").split(",")[0].strip()
    fwd_proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip() or "http"
    if fwd_host and (not allowed_hosts or fwd_host.lower() in allowed_hosts or not settings.is_production):
        return f"{fwd_proto}://{fwd_host}".rstrip("/")

    for hdr in ("origin", "referer"):
        raw_hdr = request.headers.get(hdr, "").strip()
        if raw_hdr:
            parsed = urlparse(raw_hdr)
            if parsed.scheme and parsed.netloc:
                if not allowed_hosts or parsed.netloc.lower() in allowed_hosts or not settings.is_production:
                    return f"{parsed.scheme}://{parsed.netloc}".rstrip("/")

    req_host = request.headers.get("host", "").strip()
    if req_host and (not allowed_hosts or req_host.lower() in allowed_hosts):
        return f"{request.url.scheme}://{req_host}".rstrip("/")

    return settings.app_base_url.rstrip("/")


def _resolve_google_redirect_uri(origin: str) -> str:
    configured = settings.google_redirect_uri.strip()
    if configured:
        return configured
    return f"{origin}/api/v1/auth/google/callback"


def _issue_and_send_verification(
    db: Session,
    *,
    user: UserModel,
    origin: str,
) -> RegisterResponse:
    otp_code, raw_token = generate_otp_and_token()
    secret = settings.effective_auth_secret
    code_hash = hash_verification_secret(otp_code, secret)
    token_hash = hash_verification_secret(raw_token, secret)
    ttl = settings.verification_code_ttl_minutes

    repo.create_email_verification_token(
        db,
        user_id=user.user_id,
        email=user.email,
        code_hash=code_hash,
        token_hash=token_hash,
        ttl_minutes=ttl,
    )
    verify_url = f"{origin}/?{urlencode({'verify_token': raw_token})}"
    try:
        delivery_mode = send_verification_email(
            to_email=user.email,
            full_name=user.full_name,
            otp_code=otp_code,
            verify_url=verify_url,
            ttl_minutes=ttl,
            app_settings=settings,
        )
    except EmailDeliveryError as exc:
        raise HTTPException(
            status_code=503,
            detail={"error": "EMAIL_DELIVERY_FAILED", "message": str(exc)},
        ) from exc

    dev_code = (
        otp_code
        if (delivery_mode == "dev_console" and not settings.is_production)
        else None
    )
    msg = (
        f"Verification code sent to {user.email}."
        if delivery_mode == "smtp"
        else (
            f"Verification generated for {user.email} in development mode "
            "(configure SMTP_* in backend/.env to send real emails)."
        )
    )
    return RegisterResponse(
        requires_verification=True,
        email=user.email,
        message=msg,
        delivery_mode=delivery_mode,
        expires_in_minutes=ttl,
        dev_verification_code=dev_code,
    )


def _issue_session_response(
    db: Session,
    *,
    user: UserModel,
    request: Request,
    response: Response,
) -> AuthSessionResponse:
    existing_sid = extract_presented_session_id(request)
    sess_row = repo.create_authenticated_user_session(
        db,
        user_id=user.user_id,
        ttl_hours=settings.session_ttl_hours,
        user_agent=request.headers.get("user-agent"),
        existing_session_id=existing_sid,
    )
    _set_session_cookie(response, sess_row.session_id)
    return AuthSessionResponse(
        authenticated=True,
        session_id=sess_row.session_id,
        expires_at=sess_row.expires_at,
        user=_serialize_user(user),
    )


# ── Endpoints ─────────────────────────────────────────────────────────────────

@router.get("/providers", response_model=AuthProvidersResponse)
def get_auth_providers() -> AuthProvidersResponse:
    """Return available login providers and verification configuration."""
    return AuthProvidersResponse(
        email_password=True,
        google_enabled=settings.google_oauth_enabled,
        guest_enabled=True,
        smtp_configured=settings.smtp_configured,
        verification_required=True,
    )


@router.post("/register", response_model=RegisterResponse, status_code=201)
def register_account(
    body: RegisterRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> RegisterResponse:
    """Register an account and send a mandatory email ID verification OTP & link."""
    full_name = (body.full_name or "").strip()
    if len(full_name) < 2 or len(full_name) > 100:
        raise HTTPException(
            status_code=422,
            detail={
                "error": "INVALID_NAME",
                "message": "Full name must be between 2 and 100 characters.",
            },
        )
    try:
        email = normalize_email(body.email)
        validate_password_strength(body.password)
        if email.endswith("@guest.qubitlab.local"):
            raise ValueError("Reserved guest email domain.")
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail={"error": "INVALID_REGISTRATION", "message": str(exc)},
        ) from exc

    existing = repo.get_user_by_email(db, email)
    if existing is not None and existing.is_email_verified:
        if existing.auth_provider == "google" and not existing.password_hash:
            raise HTTPException(
                status_code=409,
                detail={
                    "error": "GOOGLE_ACCOUNT_ONLY",
                    "message": "This email is already registered with Google Sign-In. Click 'Continue with Google' to sign in.",
                },
            )
        raise HTTPException(
            status_code=409,
            detail={
                "error": "EMAIL_ALREADY_REGISTERED",
                "message": "An account with this email already exists. Please sign in.",
            },
        )

    pw_hash = hash_password(body.password)
    if existing is not None:
        user = repo.update_pending_user_registration(
            db, existing, full_name=full_name, password_hash=pw_hash
        )
    else:
        user = repo.create_user(
            db,
            email=email,
            full_name=full_name,
            password_hash=pw_hash,
            auth_provider="email",
            is_email_verified=False,
        )

    origin = _resolve_app_origin(request)
    return _issue_and_send_verification(db, user=user, origin=origin)


@router.post("/verify-email", response_model=AuthSessionResponse)
def verify_email(
    body: VerifyEmailRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> AuthSessionResponse:
    """Verify email ownership via 6-digit OTP code or clickable verification token."""
    secret = settings.effective_auth_secret
    now = _utcnow()
    token_row: Optional[EmailVerificationTokenModel] = None
    user: Optional[UserModel] = None

    if body.token and body.token.strip():
        token_hash = hash_verification_secret(body.token.strip(), secret)
        token_row = repo.get_verification_token_by_hash(db, token_hash)
        if token_row is None or token_row.expires_at < now:
            raise HTTPException(
                status_code=400,
                detail={
                    "error": "INVALID_OR_EXPIRED_TOKEN",
                    "message": "This verification link is invalid or has expired.",
                },
            )
        user = repo.get_user_by_id(db, token_row.user_id)
    elif body.email and body.code and body.code.strip():
        try:
            email = normalize_email(body.email)
        except ValueError as exc:
            raise HTTPException(
                status_code=422,
                detail={"error": "INVALID_EMAIL", "message": str(exc)},
            ) from exc

        token_row = repo.get_latest_active_verification_token(db, email)
        if token_row is None or token_row.expires_at < now:
            raise HTTPException(
                status_code=400,
                detail={
                    "error": "VERIFICATION_EXPIRED",
                    "message": "No active verification code found. Request a new code.",
                },
            )
        if int(token_row.attempts or 0) >= _MAX_VERIFICATION_ATTEMPTS:
            raise HTTPException(
                status_code=429,
                detail={
                    "error": "TOO_MANY_ATTEMPTS",
                    "message": "Maximum verification attempts reached. Request a new code.",
                },
            )
        expected_hash = hash_verification_secret(body.code.strip(), secret)
        if not hmac.compare_digest(token_row.code_hash, expected_hash):
            repo.increment_verification_attempts(db, token_row)
            raise HTTPException(
                status_code=400,
                detail={
                    "error": "INVALID_VERIFICATION_CODE",
                    "message": "Incorrect verification code.",
                },
            )
        user = repo.get_user_by_id(db, token_row.user_id)
    else:
        raise HTTPException(
            status_code=422,
            detail={
                "error": "MISSING_VERIFICATION_INPUT",
                "message": "Provide either email + 6-digit code or a verification token.",
            },
        )

    if user is None:
        raise HTTPException(
            status_code=404,
            detail={"error": "USER_NOT_FOUND", "message": "Account not found."},
        )

    repo.consume_verification_token(db, token_row)
    user = repo.mark_user_email_verified(db, user)
    logger.info("auth.email_verified", user_id=user.user_id, email=user.email)
    return _issue_session_response(db, user=user, request=request, response=response)


@router.post("/resend-verification", response_model=RegisterResponse)
def resend_verification(
    body: ResendVerificationRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> RegisterResponse:
    """Issue a new 6-digit verification code and email link for an unverified account."""
    try:
        email = normalize_email(body.email)
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail={"error": "INVALID_EMAIL", "message": str(exc)},
        ) from exc

    user = repo.get_user_by_email(db, email)
    if user is None:
        return RegisterResponse(
            requires_verification=True,
            email=email,
            message=f"If an unverified account exists for {email}, a verification code has been dispatched.",
            delivery_mode="smtp" if settings.smtp_configured else "dev_console",
            expires_in_minutes=settings.verification_code_ttl_minutes,
        )
    if user.is_email_verified:
        raise HTTPException(
            status_code=400,
            detail={
                "error": "ALREADY_VERIFIED",
                "message": "This email is already verified. Please sign in.",
            },
        )
    origin = _resolve_app_origin(request)
    return _issue_and_send_verification(db, user=user, origin=origin)


@router.post("/login", response_model=AuthSessionResponse)
def login_with_email(
    body: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> AuthSessionResponse:
    """Authenticate user with email & password and set stateful HttpOnly session cookie."""
    try:
        email = normalize_email(body.email)
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail={"error": "INVALID_EMAIL", "message": str(exc)},
        ) from exc

    user = repo.get_user_by_email(db, email)
    if user is None:
        raise HTTPException(
            status_code=401,
            detail={
                "error": "INVALID_CREDENTIALS",
                "message": "Invalid email or password.",
            },
        )

    if user.auth_provider == "google" and not user.password_hash:
        raise HTTPException(
            status_code=401,
            detail={
                "error": "GOOGLE_ACCOUNT_ONLY",
                "message": "This email is registered with Google Sign-In. Use Continue with Google.",
            },
        )
    if user.auth_provider == "guest" and not user.password_hash:
        raise HTTPException(
            status_code=401,
            detail={
                "error": "INVALID_CREDENTIALS",
                "message": "Invalid email or password.",
            },
        )

    if not verify_password(body.password, user.password_hash):
        raise HTTPException(
            status_code=401,
            detail={
                "error": "INVALID_CREDENTIALS",
                "message": "Invalid email or password.",
            },
        )

    if not user.is_email_verified:
        raise HTTPException(
            status_code=403,
            detail={
                "error": "EMAIL_NOT_VERIFIED",
                "message": "Please verify your email ID before signing in.",
                "email": user.email,
            },
        )

    logger.info("auth.login_success", user_id=user.user_id, auth_provider="email")
    return _issue_session_response(db, user=user, request=request, response=response)


@router.post("/guest", response_model=AuthSessionResponse)
def join_as_guest(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> AuthSessionResponse:
    """Create an isolated one-click guest session and enter the dashboard immediately."""
    user = repo.create_guest_user(db)
    logger.info("auth.guest_session_created", user_id=user.user_id)
    return _issue_session_response(db, user=user, request=request, response=response)


@router.post("/logout", response_model=LogoutResponse)
def logout(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> LogoutResponse:
    """Revoke current session server-side and clear session cookie."""
    presented = extract_presented_session_id(request)
    if presented:
        repo.revoke_user_session(db, presented)
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/")
    return LogoutResponse(logged_out=True)


@router.get("/me", response_model=AuthSessionResponse)
def get_current_user(
    request: Request,
    db: Session = Depends(get_db),
) -> AuthSessionResponse:
    """Return currently authenticated user profile and session metadata."""
    session_id, user = require_authenticated_user(db, extract_presented_session_id(request))
    sess_row = repo.get_user_session(db, session_id)
    assert sess_row is not None
    return AuthSessionResponse(
        authenticated=True,
        session_id=session_id,
        expires_at=sess_row.expires_at,
        user=_serialize_user(user),
    )


@router.post("/onboarding/complete", response_model=OnboardingCompleteResponse)
def complete_onboarding(
    request: Request,
    db: Session = Depends(get_db),
) -> OnboardingCompleteResponse:
    """Persist onboarding completion for the signed-in user (Finish or Skip)."""
    _, user = require_authenticated_user(db, extract_presented_session_id(request))
    if not user.has_completed_onboarding:
        user = repo.set_user_onboarding_completed(db, user, completed=True)
        logger.info("auth.onboarding_completed", user_id=user.user_id)
    return OnboardingCompleteResponse(
        has_completed_onboarding=True,
        user=_serialize_user(user),
    )


@router.get("/google/start")
def google_oauth_start(request: Request):
    """Redirect browser to Google OAuth 2.0 consent screen with HMAC-signed CSRF state."""
    if not settings.google_oauth_enabled:
        raise HTTPException(
            status_code=503,
            detail={
                "error": "GOOGLE_OAUTH_NOT_CONFIGURED",
                "message": (
                    "Google Sign-In is not configured on this server. "
                    "Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in backend/.env."
                ),
            },
        )
    origin = _resolve_app_origin(request)
    redirect_uri = _resolve_google_redirect_uri(origin)
    state = sign_oauth_state(settings.effective_auth_secret, origin=origin)
    params = urlencode(
        {
            "client_id": settings.google_client_id.strip(),
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": "openid email profile",
            "state": state,
            "access_type": "online",
            "prompt": "select_account",
        }
    )
    resp = RedirectResponse(url=f"{_GOOGLE_AUTH_URL}?{params}", status_code=302)
    resp.set_cookie(
        key=OAUTH_STATE_COOKIE_NAME,
        value=state,
        httponly=True,
        secure=settings.effective_cookie_secure,
        samesite="lax",
        max_age=600,
        path="/",
    )
    return resp


@router.get("/google/callback")
async def google_oauth_callback(
    request: Request,
    code: Optional[str] = Query(default=None),
    state: Optional[str] = Query(default=None),
    error: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    """Handle Google OAuth 2.0 callback, verify Google email, and issue QubitLab session."""
    cookie_state = request.cookies.get(OAUTH_STATE_COOKIE_NAME)
    origin = (
        verify_oauth_state(state, cookie_state, settings.effective_auth_secret)
        or _resolve_app_origin(request)
    )

    def _error_redirect(msg: str) -> RedirectResponse:
        err_resp = RedirectResponse(
            url=f"{origin}/?{urlencode({'auth_error': msg})}",
            status_code=302,
        )
        err_resp.delete_cookie(key=OAUTH_STATE_COOKIE_NAME, path="/")
        return err_resp

    if error:
        return _error_redirect(f"Google sign-in canceled or denied ({error}).")

    verified_origin = verify_oauth_state(state, cookie_state, settings.effective_auth_secret)
    if verified_origin is None or not code:
        return _error_redirect("Google OAuth state verification failed. Please try again.")

    if not settings.google_oauth_enabled:
        return _error_redirect("Google OAuth is not configured on the server.")

    redirect_uri = _resolve_google_redirect_uri(verified_origin)
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            token_res = await client.post(
                _GOOGLE_TOKEN_URL,
                data={
                    "code": code,
                    "client_id": settings.google_client_id.strip(),
                    "client_secret": settings.google_client_secret.strip(),
                    "redirect_uri": redirect_uri,
                    "grant_type": "authorization_code",
                },
            )
            if token_res.status_code != 200:
                logger.warning("auth.google_token_exchange_failed", status=token_res.status_code)
                return _error_redirect("Failed to exchange Google authorization code.")

            access_token = token_res.json().get("access_token")
            if not access_token:
                return _error_redirect("Google token response did not include an access token.")

            info_res = await client.get(
                _GOOGLE_USERINFO_URL,
                headers={"Authorization": f"Bearer {access_token}"},
            )
            if info_res.status_code != 200:
                return _error_redirect("Failed to retrieve verified profile from Google.")
            profile = info_res.json()
    except Exception as exc:
        logger.error("auth.google_callback_error", error=str(exc))
        return _error_redirect("Network error while communicating with Google OAuth.")

    google_sub = str(profile.get("sub") or "").strip()
    raw_email = str(profile.get("email") or "").strip().lower()
    email_verified = bool(profile.get("email_verified"))
    full_name = str(profile.get("name") or raw_email.split("@")[0] or "Google User").strip()
    avatar_url = profile.get("picture")

    if not google_sub or not raw_email or not email_verified:
        return _error_redirect("Google account must provide a verified email address.")

    user = repo.get_user_by_google_sub(db, google_sub)
    if user is None:
        user = repo.get_user_by_email(db, raw_email)
        if user is not None:
            user = repo.link_user_google_identity(
                db,
                user,
                google_sub=google_sub,
                full_name=full_name,
                avatar_url=avatar_url,
            )
        else:
            user = repo.create_user(
                db,
                email=raw_email,
                full_name=full_name,
                password_hash=None,
                auth_provider="google",
                google_sub=google_sub,
                avatar_url=avatar_url,
                is_email_verified=True,
            )
    else:
        if avatar_url and user.avatar_url != avatar_url:
            user = repo.link_user_google_identity(
                db, user, google_sub=google_sub, avatar_url=avatar_url
            )

    existing_sid = extract_presented_session_id(request)
    sess_row = repo.create_authenticated_user_session(
        db,
        user_id=user.user_id,
        ttl_hours=settings.session_ttl_hours,
        user_agent=request.headers.get("user-agent"),
        existing_session_id=existing_sid,
    )
    logger.info("auth.login_success", user_id=user.user_id, auth_provider="google")

    success_resp = RedirectResponse(url=f"{verified_origin}/", status_code=302)
    success_resp.delete_cookie(key=OAUTH_STATE_COOKIE_NAME, path="/")
    _set_session_cookie(success_resp, sess_row.session_id)
    return success_resp
