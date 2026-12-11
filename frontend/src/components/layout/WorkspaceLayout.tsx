// WorkspaceLayout — multi-view enterprise shell wrapping QubitLab Login Portal + Composer + Projects views
// Phase 3+: keeps useAutoSimulation + useSimulationWebSocket live across view switches while isolating data per project.

import { Suspense, lazy, useEffect } from 'react'
import TopNav from './TopNav'
import ErrorBoundary from './ErrorBoundary'
import ResizablePanels from './ResizablePanels'
import BottomPanel from './BottomPanel'
import LeftPanelContents from './LeftPanelContents'
import RightPanelContents from './RightPanelContents'
import CircuitEditor from '../circuit/CircuitEditor'
import LoginPortal from '../auth/LoginPortal'
import TourOverlay from '../tour/TourOverlay'

const HomeView = lazy(() => import('../views/HomeView'))
const ProjectsView = lazy(() => import('../views/ProjectsView'))
const WorkloadsView = lazy(() => import('../views/WorkloadsView'))
const LearnDocsView = lazy(() => import('../views/LearnDocsView'))
import { useAutoSimulation } from '../../hooks/useAutoSimulation'
import { useSimulationWebSocket } from '../../hooks/useSimulationWebSocket'
import { useAgentStore } from '../../store/agentStore'
import { useAuthStore } from '../../store/authStore'
import { useCircuitStore } from '../../store/circuitStore'
import { useMultiSimStore } from '../../store/multiSimStore'
import { useProjectStore } from '../../store/projectStore'
import { useTourStore } from '../../store/tourStore'
import { useUIStore } from '../../store/uiStore'

function SimulationEffects() {
  const { circuit } = useCircuitStore()
  const { loadLatestResult, clearResults } = useMultiSimStore()
  const loadPhase5State = useAgentStore((s) => s.loadPhase5State)
  const resetAgent = useAgentStore((s) => s.reset)

  // Mount auto-simulation (debounced, ≤5 qubits only)
  useAutoSimulation()

  // Mount WebSocket connection for real-time simulation, circuit, activity & approval events
  useSimulationWebSocket(circuit?.circuit_id ?? null)

  // Load latest simulation evidence + Phase 5 agent timeline/approvals when active circuit changes,
  // and clear ephemeral state when no circuit is loaded (e.g. after switching projects or deleting a circuit).
  useEffect(() => {
    if (circuit?.circuit_id) {
      loadLatestResult(circuit.circuit_id).catch(() => {})
      loadPhase5State(circuit.circuit_id).catch(() => {})
    } else {
      clearResults()
      resetAgent()
    }
  }, [circuit?.circuit_id]) // eslint-disable-line react-hooks/exhaustive-deps

  return null
}

export default function WorkspaceLayout() {
  const activeView = useUIStore((s) => s.activeView)
  const syncSystemTheme = useUIStore((s) => s.syncSystemTheme)
  const { status: authStatus, user, initAuth } = useAuthStore()
  const fetchProjects = useProjectStore((s) => s.fetchProjects)
  const tryAutoStartTour = useTourStore((s) => s.tryAutoStart)
  const resetLocalTourSession = useTourStore((s) => s.resetLocalSession)

  // Sync 'system' theme automatically when OS color-scheme changes
  useEffect(() => {
    syncSystemTheme()
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => syncSystemTheme()
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [syncSystemTheme])

  // Check active session cookie / email verification token / OAuth errors on startup
  useEffect(() => {
    initAuth().catch(() => {})
  }, [initAuth])

  // Load account-scoped projects once authenticated
  useEffect(() => {
    if (authStatus === 'authenticated' && user?.user_id) {
      fetchProjects(user.user_id).catch(() => {})
    }
  }, [authStatus, user?.user_id, fetchProjects])

  // Auto-start interactive onboarding once for first-time authenticated users only
  useEffect(() => {
    if (authStatus === 'authenticated' && user && !user.has_completed_onboarding) {
      tryAutoStartTour(user)
    } else if (authStatus === 'unauthenticated') {
      resetLocalTourSession()
    }
  }, [authStatus, user, tryAutoStartTour, resetLocalTourSession])

  if (authStatus === 'checking') {
    return (
      <div className="w-full h-[100dvh] min-h-[100dvh] bg-ql-bg text-ql-text flex items-center justify-center">
        <div className="text-xs font-mono text-ql-text-muted">Verifying QubitLab session…</div>
      </div>
    )
  }

  if (authStatus === 'unauthenticated') {
    return (
      <ErrorBoundary fallbackTitle="Login Portal Error">
        <LoginPortal />
      </ErrorBoundary>
    )
  }

  return (
    <div className="w-full h-[100dvh] min-h-[100dvh] bg-ql-bg text-ql-text flex flex-col overflow-hidden">
      <TopNav />

      {/* Live simulation hooks stay active regardless of current workspace tab */}
      <SimulationEffects />

      {activeView === 'composer' && (
        <>
          <ResizablePanels
            left={
              <ErrorBoundary fallbackTitle="Gate Palette Unavailable">
                <LeftPanelContents />
              </ErrorBoundary>
            }
            center={
              <ErrorBoundary fallbackTitle="Circuit Canvas Error">
                <CircuitEditor />
              </ErrorBoundary>
            }
            right={
              <ErrorBoundary fallbackTitle="Inspector & Bloch View Error">
                <RightPanelContents />
              </ErrorBoundary>
            }
          />
          <ErrorBoundary fallbackTitle="Bottom Drawer Error">
            <BottomPanel />
          </ErrorBoundary>
        </>
      )}

      {activeView !== 'composer' && (
        <ErrorBoundary fallbackTitle="Platform View Error">
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center text-xs text-ql-text-muted">
                Loading workspace view…
              </div>
            }
          >
            {activeView === 'home' && <HomeView />}
            {activeView === 'projects' && <ProjectsView />}
            {activeView === 'workloads' && <WorkloadsView />}
            {activeView === 'learn' && <LearnDocsView />}
          </Suspense>
        </ErrorBoundary>
      )}

      <ErrorBoundary fallbackTitle="Onboarding Tour Unavailable">
        <TourOverlay />
      </ErrorBoundary>
    </div>
  )
}
