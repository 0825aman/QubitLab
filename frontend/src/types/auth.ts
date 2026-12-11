export interface AuthProviders {
  email_password: boolean
  google_enabled: boolean
  guest_enabled?: boolean
  smtp_configured: boolean
  verification_required: boolean
}

export interface AuthUser {
  user_id: string
  email: string
  full_name: string
  auth_provider: string
  avatar_url?: string | null
  is_email_verified: boolean
  has_completed_onboarding: boolean
  created_at: string
}

export interface OnboardingCompleteResponse {
  has_completed_onboarding: boolean
  user: AuthUser
}

export interface AuthSessionResponse {
  authenticated: boolean
  session_id: string
  expires_at: string
  user: AuthUser
}

export interface RegisterResponse {
  requires_verification: boolean
  email: string
  message: string
  delivery_mode: string
  expires_in_minutes: number
  dev_verification_code?: string | null
}
