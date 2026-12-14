// RightPanel — Gate properties + Bloch sphere stacked vertically
// Collapsible; controlled by uiStore.isRightPanelOpen
// Width increased to 320px to comfortably hold the sphere

import { useUIStore } from '../../store/uiStore'
import BlochSpherePanel from '../bloch/BlochSpherePanel'
import GatePropertiesPanel from '../circuit/GatePropertiesPanel'

export default function RightPanel() {
  const isOpen = useUIStore((s) => s.isRightPanelOpen)
  const showBlochHeaders = useUIStore((s) => s.showBlochHeaders)

  if (!isOpen) return null

  return (
    <aside className="flex flex-col w-80 shrink-0 border-l border-ql-border bg-ql-surface overflow-hidden">
      {/* Gate properties — collapsible via showBlochHeaders to maximize sphere space */}
      {showBlochHeaders && (
        <div className="shrink-0 border-b border-ql-border">
          <GatePropertiesPanel />
        </div>
      )}

      {/* Bloch sphere — fills remaining height */}
      <div className="flex-1 min-h-0 overflow-hidden">
        <BlochSpherePanel />
      </div>
    </aside>
  )
}
