import type {
  AuthProviders,
  AuthSessionResponse,
  OnboardingCompleteResponse,
  RegisterResponse,
} from '../types/auth'
import { apiUrl } from './base'

const BASE = apiUrl('/api/v1/auth')

export class AuthApiError extends Error {
  status: number
  code: string
  email?: string

  constructor(message: string, status: number, code = 'AUTH_ERROR', email?: string) {
    super(message)
    this.name = 'AuthApiError'
    this.status = status
    this.code = code
    this.email = email
  }
}

async function parseError(res: Response): Promise<never> {
  const body = (await res.json().catch(() => ({}))) as {
    detail?: { error?: string; message?: string; email?: string } | string
    message?: string
    error?: string
  }
  if (body?.detail && typeof body.detail === 'object') {
    throw new AuthApiError(
      body.detail.message ?? `HTTP ${res.status}`,
      res.status,
      body.detail.error ?? 'AUTH_ERROR',
      body.detail.email,
    )
  }
  const msg =
    (typeof body?.detail === 'string' ? body.detail : undefined) ??
    body?.message ??
    body?.error ??
    `HTTP ${res.status}`
  throw new AuthApiError(msg, res.status)
}

export async function getAuthProviders(): Promise<AuthProviders> {
  const res = await fetch(`${BASE}/providers`, { credentials: 'include' })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<AuthProviders>
}

export async function getCurrentUser(): Promise<AuthSessionResponse> {
  const res = await fetch(`${BASE}/me`, { credentials: 'include' })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<AuthSessionResponse>
}

export async function registerAccount(payload: {
  full_name: string
  email: string
  password: string
}): Promise<RegisterResponse> {
  const res = await fetch(`${BASE}/register`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<RegisterResponse>
}

export async function verifyEmail(payload: {
  email?: string
  code?: string
  token?: string
}): Promise<AuthSessionResponse> {
  const res = await fetch(`${BASE}/verify-email`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<AuthSessionResponse>
}

export async function resendVerification(email: string): Promise<RegisterResponse> {
  const res = await fetch(`${BASE}/resend-verification`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<RegisterResponse>
}

export async function loginWithEmail(payload: {
  email: string
  password: string
}): Promise<AuthSessionResponse> {
  const res = await fetch(`${BASE}/login`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<AuthSessionResponse>
}

export async function joinAsGuest(): Promise<AuthSessionResponse> {
  const res = await fetch(`${BASE}/guest`, {
    method: 'POST',
    credentials: 'include',
  })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<AuthSessionResponse>
}

export async function logout(): Promise<void> {
  await fetch(`${BASE}/logout`, {
    method: 'POST',
    credentials: 'include',
  })
}

export async function completeOnboarding(): Promise<OnboardingCompleteResponse> {
  const res = await fetch(`${BASE}/onboarding/complete`, {
    method: 'POST',
    credentials: 'include',
  })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<OnboardingCompleteResponse>
}

export function getGoogleLoginUrl(): string {
  return `${BASE}/google/start`
}
