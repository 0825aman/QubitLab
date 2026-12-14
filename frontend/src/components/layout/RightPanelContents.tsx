// RightPanelContents — inner contents rendered inside ResizablePanels' right slot

import GatePropertiesPanel from '../circuit/GatePropertiesPanel'
import BlochSpherePanel from '../bloch/BlochSpherePanel'
import ErrorBoundary from './ErrorBoundary'
import { useUIStore } from '../../store/uiStore'

export default function RightPanelContents() {
  const showBlochHeaders = useUIStore((s) => s.showBlochHeaders)

  return (
    <div className="flex flex-col h-full border-l border-ql-border bg-ql-surface overflow-y-auto md:overflow-hidden">
      {/* Gate properties — collapsible via showBlochHeaders to maximize sphere space */}
      {showBlochHeaders && (
        <div className="shrink-0 border-b border-ql-border">
          <ErrorBoundary fallbackTitle="Gate Properties Error">
            <GatePropertiesPanel />
          </ErrorBoundary>
        </div>
      )}

      {/* Bloch sphere — fills remaining height */}
      <div className="flex-1 min-h-[260px] md:min-h-0 overflow-hidden">
        <ErrorBoundary fallbackTitle="Bloch Sphere Renderer Unavailable">
          <BlochSpherePanel />
        </ErrorBoundary>
      </div>
    </div>
  )
}
