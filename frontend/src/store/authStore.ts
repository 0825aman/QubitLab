import { create } from 'zustand'
import * as authApi from '../api/authApi'
import { AuthApiError } from '../api/authApi'
import type { AuthProviders, AuthUser } from '../types/auth'

export type AuthStatus = 'checking' | 'authenticated' | 'unauthenticated'

let inflightInitAuth: Promise<void> | null = null

interface AuthState {
  status: AuthStatus
  user: AuthUser | null
  providers: AuthProviders | null
  pendingVerificationEmail: string | null
  devVerificationCode: string | null
  deliveryMode: string | null
  infoMessage: string | null
  error: string | null
  isSubmitting: boolean

  initAuth: () => Promise<void>
  register: (fullName: string, email: string, password: string) => Promise<void>
  verifyEmail: (payload: { email?: string; code?: string; token?: string }) => Promise<void>
  resendVerification: (email: string) => Promise<void>
  login: (email: string, password: string) => Promise<void>
  joinAsGuest: () => Promise<void>
  logout: () => Promise<void>
  completeOnboarding: () => Promise<void>
  setPendingVerificationEmail: (email: string | null) => void
  clearError: () => void
  clearMessages: () => void
}

export const useAuthStore = create<AuthState>((set, get) => ({
  status: 'checking',
  user: null,
  providers: null,
  pendingVerificationEmail: null,
  devVerificationCode: null,
  deliveryMode: null,
  infoMessage: null,
  error: null,
  isSubmitting: false,

  initAuth: async () => {
    if (inflightInitAuth) {
      return inflightInitAuth
    }
    inflightInitAuth = (async () => {
      set({ status: 'checking', error: null })
      try {
        const providers = await authApi.getAuthProviders().catch(() => null)
        if (providers) {
          set({ providers })
        }

        // Check URL query params for email verification token or OAuth callback errors
        if (typeof window !== 'undefined') {
          const params = new URLSearchParams(window.location.search)
          const verifyToken = params.get('verify_token')
          const authError = params.get('auth_error')
          if (authError) {
            params.delete('auth_error')
            const next = params.toString()
            window.history.replaceState({}, '', `${window.location.pathname}${next ? `?${next}` : ''}`)
            set({ status: 'unauthenticated', error: authError })
            return
          }
          if (verifyToken) {
            params.delete('verify_token')
            const next = params.toString()
            window.history.replaceState({}, '', `${window.location.pathname}${next ? `?${next}` : ''}`)
            try {
              const session = await authApi.verifyEmail({ token: verifyToken })
              set({
                status: 'authenticated',
                user: session.user,
                pendingVerificationEmail: null,
                devVerificationCode: null,
                error: null,
                infoMessage: 'Email verified successfully.',
              })
              return
            } catch (err) {
              set({
                status: 'unauthenticated',
                error: err instanceof Error ? err.message : 'Email verification link expired or invalid.',
              })
              return
            }
          }
        }

        const me = await authApi.getCurrentUser()
        set({
          status: 'authenticated',
          user: me.user,
          pendingVerificationEmail: null,
          devVerificationCode: null,
          error: null,
        })
      } catch {
        set({ status: 'unauthenticated', user: null })
      } finally {
        inflightInitAuth = null
      }
    })()
    return inflightInitAuth
  },

  register: async (fullName, email, password) => {
    set({ isSubmitting: true, error: null, infoMessage: null })
    try {
      const res = await authApi.registerAccount({
        full_name: fullName,
        email,
        password,
      })
      set({
        isSubmitting: false,
        pendingVerificationEmail: res.email,
        devVerificationCode: res.dev_verification_code ?? null,
        deliveryMode: res.delivery_mode,
        infoMessage: res.message,
      })
    } catch (err) {
      set({
        isSubmitting: false,
        error: err instanceof Error ? err.message : 'Unable to register account.',
      })
      throw err
    }
  },

  verifyEmail: async (payload) => {
    set({ isSubmitting: true, error: null, infoMessage: null })
    try {
      const res = await authApi.verifyEmail(payload)
      set({
        status: 'authenticated',
        user: res.user,
        pendingVerificationEmail: null,
        devVerificationCode: null,
        deliveryMode: null,
        infoMessage: null,
        error: null,
        isSubmitting: false,
      })
    } catch (err) {
      set({
        isSubmitting: false,
        error: err instanceof Error ? err.message : 'Email verification failed.',
      })
      throw err
    }
  },

  resendVerification: async (email) => {
    set({ isSubmitting: true, error: null, infoMessage: null })
    try {
      const res = await authApi.resendVerification(email)
      set({
        isSubmitting: false,
        pendingVerificationEmail: res.email,
        devVerificationCode: res.dev_verification_code ?? null,
        deliveryMode: res.delivery_mode,
        infoMessage: res.message,
      })
    } catch (err) {
      set({
        isSubmitting: false,
        error: err instanceof Error ? err.message : 'Unable to resend verification email.',
      })
      throw err
    }
  },

  login: async (email, password) => {
    set({ isSubmitting: true, error: null, infoMessage: null })
    try {
      const res = await authApi.loginWithEmail({ email, password })
      set({
        status: 'authenticated',
        user: res.user,
        pendingVerificationEmail: null,
        devVerificationCode: null,
        error: null,
        isSubmitting: false,
      })
    } catch (err) {
      if (err instanceof AuthApiError && err.code === 'EMAIL_NOT_VERIFIED') {
        set({
          isSubmitting: false,
          pendingVerificationEmail: err.email ?? email.trim().toLowerCase(),
          error: err.message,
        })
      } else {
        set({
          isSubmitting: false,
          error: err instanceof Error ? err.message : 'Sign in failed.',
        })
      }
      throw err
    }
  },

  joinAsGuest: async () => {
    set({ isSubmitting: true, error: null, infoMessage: null })
    try {
      const res = await authApi.joinAsGuest()
      set({
        status: 'authenticated',
        user: res.user,
        pendingVerificationEmail: null,
        devVerificationCode: null,
        error: null,
        isSubmitting: false,
      })
    } catch (err) {
      set({
        isSubmitting: false,
        error: err instanceof Error ? err.message : 'Unable to start guest session.',
      })
      throw err
    }
  },

  logout: async () => {
    try {
      await authApi.logout()
    } finally {
      set({
        status: 'unauthenticated',
        user: null,
        pendingVerificationEmail: null,
        devVerificationCode: null,
        deliveryMode: null,
        infoMessage: null,
        error: null,
      })
    }
  },

  completeOnboarding: async () => {
    const targetUserId = get().user?.user_id ?? null
    set((s) => ({
      user: s.user ? { ...s.user, has_completed_onboarding: true } : s.user,
    }))

    const retryDelaysMs = [1500, 4000, 8000]
    for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
      try {
        const res = await authApi.completeOnboarding()
        if (targetUserId && get().user?.user_id && get().user?.user_id !== targetUserId) return
        set((s) => ({
          user: s.user ? { ...s.user, ...res.user, has_completed_onboarding: true } : res.user,
        }))
        return
      } catch {
        if (attempt >= retryDelaysMs.length) return
        await new Promise((resolve) => setTimeout(resolve, retryDelaysMs[attempt]))
        const { status, user } = get()
        if (status !== 'authenticated') return
        if (targetUserId && user?.user_id !== targetUserId) return
      }
    }
  },

  setPendingVerificationEmail: (email) => set({ pendingVerificationEmail: email, error: null }),
  clearError: () => set({ error: null }),
  clearMessages: () => set({ error: null, infoMessage: null }),
}))
