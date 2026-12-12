import { useState, type FormEvent } from 'react'
import { getGoogleLoginUrl } from '../../api/authApi'
import { docsUrl } from '../../api/base'
import { useAuthStore } from '../../store/authStore'
import { useUIStore, type ThemeMode } from '../../store/uiStore'

type PortalMode = 'login' | 'register'

const NEXT_THEME: Record<ThemeMode, ThemeMode> = {
  system: 'light',
  light: 'dark',
  dark: 'system',
}

const THEME_LABEL: Record<ThemeMode, string> = {
  light: '☀ Light',
  dark: '☾ Dark',
  system: '◐ System',
}

export default function LoginPortal() {
  const {
    providers,
    pendingVerificationEmail,
    devVerificationCode,
    infoMessage,
    error,
    isSubmitting,
    login,
    joinAsGuest,
    register,
    verifyEmail,
    resendVerification,
    setPendingVerificationEmail,
    clearMessages,
  } = useAuthStore()

  const { themeMode, setThemeMode } = useUIStore()

  const [mode, setMode] = useState<PortalMode>('login')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [otpCode, setOtpCode] = useState('')
  const [oauthNote, setOauthNote] = useState<string | null>(null)

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setOauthNote(null)
    try {
      await login(email, password)
    } catch {
      // handled in authStore
    }
  }

  const handleRegisterSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setOauthNote(null)
    try {
      await register(fullName, email, password)
      setOtpCode('')
    } catch {
      // handled in authStore
    }
  }

  const handleVerifySubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!pendingVerificationEmail) return
    try {
      await verifyEmail({ email: pendingVerificationEmail, code: otpCode })
    } catch {
      // handled in authStore
    }
  }

  const handleGoogleContinue = () => {
    if (providers && !providers.google_enabled) {
      setOauthNote(
        'Google Sign-In is ready once GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are added in backend/.env.',
      )
      return
    }
    window.location.assign(getGoogleLoginUrl())
  }

  const handleGuestJoin = async () => {
    setOauthNote(null)
    try {
      await joinAsGuest()
    } catch {
      // handled in authStore
    }
  }

  return (
    <div
      data-testid="login-portal-scroll"
      className="h-full w-full bg-ql-bg text-ql-text flex flex-col overflow-y-auto overflow-x-hidden overscroll-y-contain"
    >
      {/* Minimal Portal Top Bar */}
      <header className="sticky top-0 z-10 h-12 border-b border-ql-border bg-ql-surface/95 backdrop-blur-sm px-3 sm:px-6 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className="text-ql-accent shrink-0"
          >
            <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.75" />
            <ellipse
              cx="12"
              cy="12"
              rx="9"
              ry="3.6"
              stroke="currentColor"
              strokeWidth="1.25"
              opacity="0.65"
            />
            <line
              x1="12"
              y1="12"
              x2="17"
              y2="6.5"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <circle cx="12" cy="12" r="2" fill="currentColor" />
          </svg>
          <span className="font-semibold text-xs sm:text-sm tracking-tight text-ql-text truncate">
            QubitLab Quantum Platform
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <a
            href={docsUrl()}
            target="_blank"
            rel="noreferrer"
            className="nav-btn text-xs"
          >
            API Docs
          </a>
          <button
            type="button"
            onClick={() => setThemeMode(NEXT_THEME[themeMode])}
            className="nav-btn text-xs"
            aria-label={`Switch appearance theme (current: ${themeMode})`}
          >
            {THEME_LABEL[themeMode]}
          </button>
        </div>
      </header>

      {/* Main Centered Login Portal */}
      <main className="flex-1 flex items-start lg:items-center justify-center px-3 py-5 sm:p-8">
        <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-center my-auto">
          {/* Left Hero Column */}
          <section className="lg:col-span-6 space-y-3 sm:space-y-4">
            <div className="space-y-2.5">
              <h1 className="text-2xl sm:text-4xl font-normal tracking-tight text-ql-text">
                Sign in to QubitLab
              </h1>
              <p className="text-sm sm:text-base text-ql-text leading-relaxed font-normal">
                An agentic quantum computing platform for designing, simulating, and verifying
                multi-qubit circuits through tool-grounded LangGraph workflows and deterministic
                Qiskit execution.
              </p>
            </div>
            <p className="text-xs sm:text-sm text-ql-text-muted leading-relaxed">
              Every quantum project, circuit revision, statevector simulation, and guarded AI Agent
              conversation persists independently inside its own isolated workspace.
            </p>
            <div className="pt-3.5 border-t border-ql-border/70">
              <p className="text-xs text-ql-text-muted leading-snug">
                Developed by{' '}
                <span className="font-medium text-ql-text">Aman Shrivastava</span>
                <span className="block font-mono text-[11px] text-ql-text-muted/85 mt-0.5">
                  AI Engineer and Researcher
                </span>
              </p>
            </div>
          </section>

          {/* Right Auth Card */}
          <section className="lg:col-span-6 min-w-0">
            <div
              className="bg-ql-surface border border-ql-border rounded-md p-4 sm:p-7 space-y-5"
              style={{ boxShadow: 'var(--shadow-card)' }}
            >
              {pendingVerificationEmail ? (
                /* ── Email ID Verification View ── */
                <div className="space-y-4">
                  <div className="space-y-1">
                    <h2 className="text-lg font-semibold text-ql-text">Verify your email ID</h2>
                    <p className="text-xs text-ql-text-muted">
                      Enter the 6-digit verification code sent to{' '}
                      <span className="font-mono text-ql-text font-medium">
                        {pendingVerificationEmail}
                      </span>
                      .
                    </p>
                  </div>

                  {devVerificationCode && (
                    <div
                      role="status"
                      className="rounded border border-ql-yellow/50 bg-ql-yellow/10 px-3 py-2 text-xs text-ql-text space-y-1"
                    >
                      <div className="font-semibold">
                        Development Email Preview (SMTP not configured)
                      </div>
                      <div className="text-ql-text-muted">
                        Verification code:{' '}
                        <code className="font-mono font-bold text-ql-text select-all">
                          {devVerificationCode}
                        </code>
                      </div>
                    </div>
                  )}

                  {infoMessage && (
                    <div className="rounded border border-ql-green/40 bg-ql-green/10 px-3 py-2 text-xs text-ql-green">
                      {infoMessage}
                    </div>
                  )}

                  {error && (
                    <div
                      role="alert"
                      className="rounded border border-ql-red/40 bg-ql-red/10 px-3 py-2 text-xs text-ql-red"
                    >
                      {error}
                    </div>
                  )}

                  <form onSubmit={handleVerifySubmit} className="space-y-3">
                    <div>
                      <label htmlFor="verify-otp-code" className="block text-xs text-ql-text-muted mb-1">
                        6-digit verification code
                      </label>
                      <input
                        id="verify-otp-code"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        required
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                        placeholder="000000"
                        className="w-full h-10 px-3 rounded bg-ql-bg border border-ql-border text-sm font-mono tracking-widest text-ql-text focus:outline-none focus:border-ql-accent"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={isSubmitting || otpCode.trim().length < 6}
                      className="nav-btn-primary w-full h-10 text-xs font-semibold"
                    >
                      {isSubmitting ? 'Verifying…' : 'Verify Email & Enter QubitLab'}
                    </button>
                  </form>

                  <div className="flex items-center justify-between pt-2 border-t border-ql-border text-xs">
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() =>
                        pendingVerificationEmail &&
                        resendVerification(pendingVerificationEmail).catch(() => {})
                      }
                      className="text-ql-accent hover:underline"
                    >
                      Resend verification code
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingVerificationEmail(null)
                        clearMessages()
                      }}
                      className="text-ql-text-muted hover:text-ql-text"
                    >
                      ← Back to Sign In
                    </button>
                  </div>
                </div>
              ) : (
                /* ── Sign In / Create Account View ── */
                <>
                  {/* Mode Switcher */}
                  <div
                    role="tablist"
                    aria-label="Authentication mode"
                    className="grid grid-cols-2 border-b border-ql-border -mx-4 px-4 sm:-mx-7 sm:px-7 -mt-2"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mode === 'login'}
                      onClick={() => {
                        setMode('login')
                        clearMessages()
                        setOauthNote(null)
                      }}
                      className={`pb-3 text-xs font-semibold border-b-2 transition-colors ${
                        mode === 'login'
                          ? 'border-ql-accent text-ql-text'
                          : 'border-transparent text-ql-text-muted hover:text-ql-text'
                      }`}
                    >
                      Sign In
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mode === 'register'}
                      onClick={() => {
                        setMode('register')
                        clearMessages()
                        setOauthNote(null)
                      }}
                      className={`pb-3 text-xs font-semibold border-b-2 transition-colors ${
                        mode === 'register'
                          ? 'border-ql-accent text-ql-text'
                          : 'border-transparent text-ql-text-muted hover:text-ql-text'
                      }`}
                    >
                      Create Account
                    </button>
                  </div>

                  {/* Continue with Google */}
                  <button
                    type="button"
                    onClick={handleGoogleContinue}
                    className="w-full h-10 px-4 rounded border border-ql-border bg-ql-bg hover:bg-ql-surface-2 text-xs font-medium text-ql-text flex items-center justify-center gap-2.5 transition-colors"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                      />
                    </svg>
                    <span>Continue with Google</span>
                  </button>

                  {oauthNote && (
                    <div
                      role="status"
                      className="rounded border border-ql-yellow/50 bg-ql-yellow/10 px-3 py-2 text-[11px] text-ql-text"
                    >
                      {oauthNote}
                    </div>
                  )}

                  <div className="flex items-center gap-3">
                    <div className="h-px flex-1 bg-ql-border" />
                    <span className="text-[11px] uppercase tracking-wider text-ql-text-muted">
                      or with email
                    </span>
                    <div className="h-px flex-1 bg-ql-border" />
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="rounded border border-ql-red/40 bg-ql-red/10 px-3 py-2 text-xs text-ql-red"
                    >
                      {error}
                    </div>
                  )}

                  {mode === 'login' ? (
                    <form onSubmit={handleLoginSubmit} className="space-y-3">
                      <div>
                        <label htmlFor="login-email" className="block text-xs text-ql-text-muted mb-1">
                          Email address
                        </label>
                        <input
                          id="login-email"
                          type="email"
                          autoComplete="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="researcher@example.com"
                          className="w-full h-10 px-3 rounded bg-ql-bg border border-ql-border text-xs text-ql-text focus:outline-none focus:border-ql-accent"
                        />
                      </div>

                      <div>
                        <label htmlFor="login-password" className="block text-xs text-ql-text-muted mb-1">
                          Password
                        </label>
                        <input
                          id="login-password"
                          type="password"
                          autoComplete="current-password"
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Enter your password"
                          className="w-full h-10 px-3 rounded bg-ql-bg border border-ql-border text-xs text-ql-text focus:outline-none focus:border-ql-accent"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={isSubmitting}
                        className="nav-btn-primary w-full h-10 text-xs font-semibold"
                      >
                        {isSubmitting ? 'Signing in…' : 'Sign In'}
                      </button>
                    </form>
                  ) : (
                    <form onSubmit={handleRegisterSubmit} className="space-y-3">
                      <div>
                        <label htmlFor="register-name" className="block text-xs text-ql-text-muted mb-1">
                          Full name
                        </label>
                        <input
                          id="register-name"
                          type="text"
                          autoComplete="name"
                          required
                          minLength={2}
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="Ada Lovelace"
                          className="w-full h-10 px-3 rounded bg-ql-bg border border-ql-border text-xs text-ql-text focus:outline-none focus:border-ql-accent"
                        />
                      </div>

                      <div>
                        <label htmlFor="register-email" className="block text-xs text-ql-text-muted mb-1">
                          Email ID (verification required)
                        </label>
                        <input
                          id="register-email"
                          type="email"
                          autoComplete="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="you@domain.com"
                          className="w-full h-10 px-3 rounded bg-ql-bg border border-ql-border text-xs text-ql-text focus:outline-none focus:border-ql-accent"
                        />
                      </div>

                      <div>
                        <label htmlFor="register-password" className="block text-xs text-ql-text-muted mb-1">
                          Password (8+ chars, include a letter &amp; number)
                        </label>
                        <input
                          id="register-password"
                          type="password"
                          autoComplete="new-password"
                          required
                          minLength={8}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Create a strong password"
                          className="w-full h-10 px-3 rounded bg-ql-bg border border-ql-border text-xs text-ql-text focus:outline-none focus:border-ql-accent"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={isSubmitting}
                        className="nav-btn-primary w-full h-10 text-xs font-semibold"
                      >
                        {isSubmitting ? 'Creating account…' : 'Create Account & Send Verification'}
                      </button>
                    </form>
                  )}

                  {providers?.guest_enabled !== false && (
                    <div className="pt-3 border-t border-ql-border space-y-2">
                      <button
                        type="button"
                        onClick={handleGuestJoin}
                        disabled={isSubmitting}
                        className="w-full h-10 px-4 rounded border border-ql-border bg-ql-bg hover:bg-ql-surface-2 text-xs font-medium text-ql-text flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                      >
                        <span>{isSubmitting ? 'Entering dashboard…' : 'Join as a guest'}</span>
                      </button>
                      <p className="text-[11px] text-center text-ql-text-muted">
                        One-click access to enter the dashboard immediately in an isolated guest workspace.
                      </p>
                    </div>
                  )}
                </>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  )
}
