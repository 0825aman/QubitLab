import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuthStore } from '../../store/authStore'
import { useTourStore } from '../../store/tourStore'
import FinishModal from './FinishModal'
import TourTooltip from './TourTooltip'
import { TOUR_STEPS } from './tourSteps'
import WelcomeModal from './WelcomeModal'

interface TourOverlayProps {
  targetTimeoutMs?: number
}

const SPOTLIGHT_PADDING = 6

function isElementVisible(el: HTMLElement): boolean {
  if (typeof window === 'undefined') return true
  let node: HTMLElement | null = el
  while (node && node !== document.documentElement) {
    const style = window.getComputedStyle(node)
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false
    }
    node = node.parentElement
  }

  // In browsers with a layout engine, also ensure the target occupies real pixels.
  // In jsdom tests (root rect 0x0), check responsive visibility classes by viewport width.
  const hasLayoutEngine =
    document.documentElement.getBoundingClientRect().width > 0 ||
    document.body.getBoundingClientRect().width > 0
  if (hasLayoutEngine) {
    const rect = el.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }
  const isSmall = window.innerWidth < 768
  if (isSmall && el.classList.contains('hidden') && !el.classList.contains('block')) {
    return false
  }
  return true
}

function findVisibleTarget(selector?: string): HTMLElement | null {
  if (!selector || typeof document === 'undefined') return null
  const el = document.querySelector<HTMLElement>(selector)
  if (!el || !isElementVisible(el)) return null
  return el
}

export default function TourOverlay({ targetTimeoutMs = 4000 }: TourOverlayProps) {
  const { isActive, stepIndex, next, back, skip, finish } = useTourStore()
  const user = useAuthStore((s) => s.user)

  const [targetRect, setTargetRect] = useState<DOMRect | null>(null)
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false,
  )
  const [isSkipConfirmOpen, setIsSkipConfirmOpen] = useState(false)

  const targetElRef = useRef<HTMLElement | null>(null)
  const restoreFocusRef = useRef<HTMLElement | null>(null)
  const wasActiveRef = useRef(false)

  const totalSteps = TOUR_STEPS.length
  const step = TOUR_STEPS[stepIndex]

  // Capture focus on tour open and restore on tour close
  useEffect(() => {
    if (isActive && !wasActiveRef.current) {
      restoreFocusRef.current =
        typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null
    } else if (!isActive && wasActiveRef.current) {
      const prev = restoreFocusRef.current
      restoreFocusRef.current = null
      if (prev && typeof document !== 'undefined' && document.contains(prev)) {
        try {
          prev.focus()
        } catch {
          // ignore focus restore failure on detached elements
        }
      }
    }
    wasActiveRef.current = isActive
  }, [isActive])

  // Track responsive viewport width (< 768px renders bottom sheet)
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onResize = () => setIsMobile(window.innerWidth < 768)
    onResize()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const remeasureTarget = useCallback(() => {
    const el = targetElRef.current
    if (!el || !document.contains(el)) {
      setTargetRect(null)
      return
    }
    setTargetRect(el.getBoundingClientRect())
  }, [])

  // Run before() hook and poll up to targetTimeoutMs for target element; skip gracefully if missing
  useEffect(() => {
    if (!isActive || !step) return
    setIsSkipConfirmOpen(false)
    targetElRef.current = null
    setTargetRect(null)

    try {
      step.before?.()
    } catch {
      // Never let a tour hook crash the app
    }

    if (step.kind === 'modal') {
      return
    }

    const selector =
      typeof window !== 'undefined' && window.innerWidth < 768 && step.mobileTarget
        ? step.mobileTarget
        : step.target

    let cancelled = false
    let pollTimer: number | undefined
    let settleTimer: number | undefined
    let rafId: number | undefined
    let resizeObserver: ResizeObserver | undefined
    let mutationObserver: MutationObserver | undefined
    const startedAt = Date.now()

    const attachToElement = (el: HTMLElement) => {
      if (cancelled) return
      targetElRef.current = el
      try {
        el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
      } catch {
        // ignore in non-layout environments
      }
      setTargetRect(el.getBoundingClientRect())
      if (typeof window.requestAnimationFrame === 'function') {
        rafId = window.requestAnimationFrame(() => remeasureTarget())
      }
      settleTimer = window.setTimeout(() => remeasureTarget(), 80)

      window.addEventListener('resize', remeasureTarget)
      window.addEventListener('scroll', remeasureTarget, true)

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => remeasureTarget())
        resizeObserver.observe(el)
        if (document.body) resizeObserver.observe(document.body)
      }
      if (typeof MutationObserver !== 'undefined') {
        mutationObserver = new MutationObserver(() => remeasureTarget())
        mutationObserver.observe(el, { attributes: true, childList: true, subtree: true })
      }
    }

    const checkTarget = () => {
      if (cancelled) return
      const found = findVisibleTarget(selector)
      if (found) {
        attachToElement(found)
        return
      }
      if (Date.now() - startedAt >= targetTimeoutMs) {
        // Target missing after polling timeout -> skip step gracefully
        next(totalSteps)
        return
      }
      pollTimer = window.setTimeout(checkTarget, 50)
    }

    checkTarget()

    return () => {
      cancelled = true
      if (pollTimer !== undefined) window.clearTimeout(pollTimer)
      if (settleTimer !== undefined) window.clearTimeout(settleTimer)
      if (rafId !== undefined && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId)
      }
      window.removeEventListener('resize', remeasureTarget)
      window.removeEventListener('scroll', remeasureTarget, true)
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
    }
  }, [isActive, stepIndex, step, isMobile, targetTimeoutMs, next, totalSteps, remeasureTarget])

  // Subscribe to interactive advanceOn events (e.g. gate added, simulation completed)
  useEffect(() => {
    if (!isActive || !step?.advanceOn) return
    let unsub: (() => void) | undefined
    try {
      unsub = step.advanceOn(() => next(totalSteps))
    } catch {
      return undefined
    }
    return () => {
      try {
        unsub?.()
      } catch {
        // ignore unsubscribe error
      }
    }
  }, [isActive, stepIndex, step, next, totalSteps])

  // Keyboard navigation: Enter/ArrowRight -> Next, ArrowLeft -> Back, Esc -> Skip confirm
  useEffect(() => {
    if (!isActive || !step) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setIsSkipConfirmOpen(true)
        return
      }
      if (isSkipConfirmOpen) return

      const targetEl = e.target as HTMLElement | null
      const tagName = targetEl?.tagName?.toLowerCase()
      const isFormField = tagName === 'input' || tagName === 'textarea' || tagName === 'select'
      if (isFormField) return

      if (e.key === 'ArrowRight') {
        if (step.modalVariant !== 'finish') {
          e.preventDefault()
          e.stopPropagation()
          next(totalSteps)
        }
        return
      }
      if (e.key === 'ArrowLeft') {
        if (stepIndex > 0) {
          e.preventDefault()
          e.stopPropagation()
          back()
        }
        return
      }
      if (e.key === 'Enter') {
        // Let explicitly focused buttons (e.g., Back / Skip) handle their own click without advancing twice
        if (tagName === 'button') return
        e.preventDefault()
        e.stopPropagation()
        if (step.modalVariant === 'finish') {
          finish()
        } else {
          next(totalSteps)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [isActive, step, stepIndex, isSkipConfirmOpen, next, back, finish, totalSteps])

  if (!isActive || !user || !step) {
    return null
  }

  if (step.kind === 'modal' && step.modalVariant === 'welcome') {
    return (
      <WelcomeModal
        userName={user.full_name}
        totalSteps={totalSteps}
        isSkipConfirmOpen={isSkipConfirmOpen}
        onStart={() => next(totalSteps)}
        onSkip={() => skip()}
        onCancelSkipConfirm={() => setIsSkipConfirmOpen(false)}
      />
    )
  }

  if (step.kind === 'modal' && step.modalVariant === 'finish') {
    return (
      <FinishModal
        totalSteps={totalSteps}
        onBack={() => back()}
        onFinish={() => finish()}
      />
    )
  }

  const hasVisibleCutout = Boolean(targetRect && targetRect.width > 0 && targetRect.height > 0)
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800

  const cutLeft = hasVisibleCutout && targetRect ? Math.max(0, targetRect.left - SPOTLIGHT_PADDING) : 0
  const cutTop = hasVisibleCutout && targetRect ? Math.max(0, targetRect.top - SPOTLIGHT_PADDING) : 0
  const cutRight =
    hasVisibleCutout && targetRect ? Math.min(vw, targetRect.right + SPOTLIGHT_PADDING) : 0
  const cutBottom =
    hasVisibleCutout && targetRect ? Math.min(vh, targetRect.bottom + SPOTLIGHT_PADDING) : 0
  const cutWidth = Math.max(0, cutRight - cutLeft)
  const cutHeight = Math.max(0, cutBottom - cutTop)

  const stripPointerClass = step.interactive ? 'pointer-events-none' : 'pointer-events-auto'

  return (
    <div data-testid="tour-overlay-active" className="fixed inset-0 z-[60] pointer-events-none">
      {hasVisibleCutout ? (
        <>
          {/* 4-strip dimmed backdrop framing the spotlight cutout (allows full canvas drag/click on interactive steps) */}
          <div
            aria-hidden="true"
            className={`fixed left-0 right-0 top-0 bg-black/60 transition-all duration-200 motion-reduce:transition-none ${stripPointerClass}`}
            style={{ height: cutTop }}
          />
          <div
            aria-hidden="true"
            className={`fixed left-0 right-0 bottom-0 bg-black/60 transition-all duration-200 motion-reduce:transition-none ${stripPointerClass}`}
            style={{ top: cutBottom }}
          />
          <div
            aria-hidden="true"
            className={`fixed left-0 bg-black/60 transition-all duration-200 motion-reduce:transition-none ${stripPointerClass}`}
            style={{ top: cutTop, height: cutHeight, width: cutLeft }}
          />
          <div
            aria-hidden="true"
            className={`fixed right-0 bg-black/60 transition-all duration-200 motion-reduce:transition-none ${stripPointerClass}`}
            style={{ top: cutTop, height: cutHeight, left: cutRight }}
          />
          {/* Accent spotlight highlight ring */}
          <div
            aria-hidden="true"
            className="fixed z-[65] pointer-events-none rounded border-2 border-ql-accent transition-all duration-200 motion-reduce:transition-none"
            style={{
              top: cutTop,
              left: cutLeft,
              width: cutWidth,
              height: cutHeight,
            }}
          />
        </>
      ) : (
        <div
          aria-hidden="true"
          className="fixed inset-0 bg-black/60 pointer-events-none transition-opacity duration-200 motion-reduce:transition-none"
        />
      )}

      <TourTooltip
        stepIndex={stepIndex}
        totalSteps={totalSteps}
        title={step.title}
        description={step.description}
        interactive={step.interactive}
        interactiveHint={step.interactiveHint}
        targetRect={targetRect}
        placement={step.placement ?? 'bottom'}
        isMobile={isMobile}
        isSkipConfirmOpen={isSkipConfirmOpen}
        canGoBack={stepIndex > 0}
        onBack={() => back()}
        onNext={() => next(totalSteps)}
        onSkip={() => skip()}
        onCancelSkipConfirm={() => setIsSkipConfirmOpen(false)}
      />
    </div>
  )
}
