// ResizablePanels — three-column layout with draggable dividers
// Left panel width and right panel width are user-adjustable via drag handles.
// The center column always takes all remaining space.

import { useRef, useState, useCallback, useEffect } from 'react'
import { useUIStore } from '../../store/uiStore'

interface ResizablePanelsProps {
  left: React.ReactNode
  center: React.ReactNode
  right: React.ReactNode
}

const LEFT_MIN  = 160   // px
const LEFT_MAX  = 480   // px
const LEFT_DEFAULT = 240 // px (w-60)

const RIGHT_MIN  = 240  // px
const RIGHT_MAX  = 600  // px
const RIGHT_DEFAULT = 320 // px (w-80)

export default function ResizablePanels({ left, center, right }: ResizablePanelsProps) {
  const isLeftOpen = useUIStore((s) => s.isLeftPanelOpen)
  const isRightOpen = useUIStore((s) => s.isRightPanelOpen)
  const setLeftPanelOpen = useUIStore((s) => s.setLeftPanelOpen)
  const setRightPanelOpen = useUIStore((s) => s.setRightPanelOpen)
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false,
  )

  useEffect(() => {
    if (typeof window === 'undefined') return
    const handleResize = () => setIsMobile(window.innerWidth < 768)
    handleResize()
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  const [leftWidth,  setLeftWidth]  = useState(LEFT_DEFAULT)
  const [rightWidth, setRightWidth] = useState(RIGHT_DEFAULT)

  // Which divider is being dragged: 'left' | 'right' | null
  const dragging = useRef<'left' | 'right' | null>(null)
  const startX   = useRef(0)
  const startWidth = useRef(0)

  const onMouseDown = useCallback((side: 'left' | 'right') => (e: React.MouseEvent) => {
    e.preventDefault()
    dragging.current = side
    startX.current = e.clientX
    startWidth.current = side === 'left' ? leftWidth : rightWidth
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }, [leftWidth, rightWidth])

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!dragging.current) return
      const delta = e.clientX - startX.current
      if (dragging.current === 'left') {
        setLeftWidth(Math.min(LEFT_MAX, Math.max(LEFT_MIN, startWidth.current + delta)))
      } else {
        // Right panel: dragging left increases width, dragging right decreases
        setRightWidth(Math.min(RIGHT_MAX, Math.max(RIGHT_MIN, startWidth.current - delta)))
      }
    }
    const onUp = () => {
      dragging.current = null
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [])

  if (isMobile) {
    return (
      <div className="relative flex flex-1 min-h-0 overflow-hidden">
        {(isLeftOpen || isRightOpen) && (
          <button
            type="button"
            data-testid="mobile-panel-backdrop"
            aria-label="Close open side drawer"
            onClick={() => {
              setLeftPanelOpen(false)
              setRightPanelOpen(false)
            }}
            className="absolute inset-0 z-20 bg-black/50 backdrop-blur-[1px]"
          />
        )}

        {isLeftOpen && (
          <aside
            aria-label="Qubit manager and gate library drawer"
            className="absolute inset-y-0 left-0 z-30 w-[min(85vw,300px)] max-w-full flex flex-col overflow-hidden bg-ql-surface shadow-2xl border-r border-ql-border"
          >
            <div className="flex items-center justify-between px-3 py-2 border-b border-ql-border bg-ql-bg shrink-0">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ql-text-muted">
                Qubits &amp; Gates
              </span>
              <button
                type="button"
                aria-label="Close gates drawer"
                onClick={() => setLeftPanelOpen(false)}
                className="nav-btn text-[11px] py-0.5 px-2"
              >
                ✕ Done
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-hidden">{left}</div>
          </aside>
        )}

        <main className="flex-1 min-w-0 overflow-hidden bg-ql-bg">{center}</main>

        {isRightOpen && (
          <aside
            aria-label="Gate properties and Bloch sphere drawer"
            className="absolute inset-y-0 right-0 z-30 w-[min(90vw,340px)] max-w-full flex flex-col overflow-hidden bg-ql-surface shadow-2xl border-l border-ql-border"
          >
            <div className="flex items-center justify-between px-3 py-2 border-b border-ql-border bg-ql-bg shrink-0">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ql-text-muted">
                Inspector &amp; Bloch
              </span>
              <button
                type="button"
                aria-label="Close Bloch drawer"
                onClick={() => setRightPanelOpen(false)}
                className="nav-btn text-[11px] py-0.5 px-2"
              >
                ✕ Done
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-hidden">{right}</div>
          </aside>
        )}
      </div>
    )
  }

  return (
    <div className="relative flex flex-1 min-h-0 overflow-hidden">

      {/* ── Left panel ── */}
      {isLeftOpen && (
        <>
          <div
            className="shrink-0 overflow-hidden flex flex-col"
            style={{ width: leftWidth }}
          >
            {left}
          </div>

          {/* Left drag handle */}
          <div
            className="w-1 shrink-0 bg-ql-border hover:bg-ql-accent/60 cursor-col-resize transition-colors duration-100 group relative"
            onMouseDown={onMouseDown('left')}
            title="Drag to resize"
          >
            {/* Visible grip dots */}
            <div className="absolute inset-y-0 left-0 w-full flex flex-col items-center justify-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
              <span className="w-0.5 h-4 rounded-full bg-ql-accent/80" />
            </div>
          </div>
        </>
      )}

      {/* ── Center panel (circuit canvas) ── */}
      <main className="flex-1 min-w-0 overflow-hidden bg-ql-bg">
        {center}
      </main>

      {/* ── Right drag handle ── */}
      {isRightOpen && (
        <>
          <div
            className="w-1 shrink-0 bg-ql-border hover:bg-ql-accent/60 cursor-col-resize transition-colors duration-100 group relative"
            onMouseDown={onMouseDown('right')}
            title="Drag to resize"
          >
            <div className="absolute inset-y-0 left-0 w-full flex flex-col items-center justify-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
              <span className="w-0.5 h-4 rounded-full bg-ql-accent/80" />
            </div>
          </div>

          {/* ── Right panel ── */}
          <div
            className="shrink-0 overflow-hidden flex flex-col"
            style={{ width: rightWidth }}
          >
            {right}
          </div>
        </>
      )}
    </div>
  )
}
