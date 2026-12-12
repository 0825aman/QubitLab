import { useEffect, useRef } from 'react'

interface WelcomeModalProps {
  userName: string
  totalSteps: number
  isSkipConfirmOpen: boolean
  onStart: () => void
  onSkip: () => void
  onCancelSkipConfirm: () => void
}

export default function WelcomeModal({
  userName,
  totalSteps,
  isSkipConfirmOpen,
  onStart,
  onSkip,
  onCancelSkipConfirm,
}: WelcomeModalProps) {
  const startButtonRef = useRef<HTMLButtonElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    startButtonRef.current?.focus()
  }, [])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || !containerRef.current) return
    const focusables = containerRef.current.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )
    if (focusables.length === 0) return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm transition-opacity duration-200 motion-reduce:transition-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tour-welcome-title"
      aria-describedby="tour-welcome-desc"
    >
      <div
        ref={containerRef}
        onKeyDown={handleKeyDown}
        className="w-full max-w-md max-h-[92dvh] overflow-y-auto rounded-md border border-ql-border bg-ql-surface text-ql-text p-5 sm:p-6 space-y-5 transition-transform duration-200 motion-reduce:transition-none"
        style={{ boxShadow: 'var(--shadow-dialog)' }}
      >
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-ql-text-muted">
            <span className="text-ql-accent font-semibold uppercase tracking-wider">
              Interactive Tour
            </span>
            <span>Step 1 of {totalSteps}</span>
          </div>
          <div className="h-1 w-full rounded bg-ql-surface-2 overflow-hidden">
            <div
              className="h-full bg-ql-accent transition-all duration-200 motion-reduce:transition-none"
              style={{ width: `${Math.round((1 / totalSteps) * 100)}%` }}
            />
          </div>
        </div>

        <div className="space-y-2">
          <h2 id="tour-welcome-title" className="text-xl font-semibold text-ql-text">
            Welcome to QubitLab, {userName}!
          </h2>
          <p id="tour-welcome-desc" className="text-xs text-ql-text-muted leading-relaxed">
            Take a quick guided tour to design quantum circuits, run deterministic Qiskit
            simulations, inspect 3D Bloch spheres, and collaborate safely with the AI assistant.
          </p>
        </div>

        {isSkipConfirmOpen ? (
          <div className="rounded border border-ql-border bg-ql-bg p-3 space-y-2.5 text-xs">
            <p className="text-ql-text">
              Skip the onboarding tour? You can take it again anytime from Settings or the top bar.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={onCancelSkipConfirm} className="nav-btn text-xs">
                Resume tour
              </button>
              <button
                type="button"
                onClick={onSkip}
                className="nav-btn-primary text-xs"
              >
                Skip tour
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button type="button" onClick={onSkip} className="nav-btn text-xs">
              Skip
            </button>
            <button
              ref={startButtonRef}
              type="button"
              onClick={onStart}
              className="nav-btn-primary px-4 py-1.5 text-xs font-semibold"
            >
              Start tour
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
