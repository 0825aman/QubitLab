import { StrictMode } from 'react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import WorkspaceLayout from '../layout/WorkspaceLayout'
import TourOverlay from './TourOverlay'
import { TOUR_STEPS } from './tourSteps'
import * as authApi from '../../api/authApi'
import * as projectsApi from '../../api/projectsApi'
import { useAuthStore } from '../../store/authStore'
import { useCircuitStore } from '../../store/circuitStore'
import { useMultiSimStore } from '../../store/multiSimStore'
import { useProjectStore } from '../../store/projectStore'
import { useTourStore } from '../../store/tourStore'
import { useUIStore } from '../../store/uiStore'
import type { AuthUser } from '../../types/auth'

const NEW_USER: AuthUser = {
  user_id: 'usr_new_onboarding',
  email: 'grace@quantum.dev',
  full_name: 'Grace Hopper',
  auth_provider: 'email',
  is_email_verified: true,
  has_completed_onboarding: false,
  created_at: '2026-12-05T00:00:00Z',
}

const EXISTING_USER: AuthUser = {
  ...NEW_USER,
  user_id: 'usr_existing',
  email: 'existing@quantum.dev',
  full_name: 'Existing Researcher',
  has_completed_onboarding: true,
}

describe('Interactive Onboarding Tour', () => {
  const originalWidth = window.innerWidth

  beforeEach(() => {
    vi.restoreAllMocks()
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 1280,
    })
    useAuthStore.setState({
      status: 'unauthenticated',
      user: null,
      providers: null,
      pendingVerificationEmail: null,
      devVerificationCode: null,
      deliveryMode: null,
      infoMessage: null,
      error: null,
      isSubmitting: false,
    })
    useTourStore.getState().resetLocalSession()
    useProjectStore.getState().resetAll()
    useCircuitStore.setState({ circuit: null, validationIssues: [], error: null })
    useMultiSimStore.getState().clearResults()
    useUIStore.setState({
      activeView: 'composer',
      isLeftPanelOpen: true,
      isRightPanelOpen: true,
      isBottomPanelOpen: false,
      activeBottomTab: 'inspector',
      isSettingsOpen: false,
      isMobileMenuOpen: false,
    })

    vi.spyOn(authApi, 'getAuthProviders').mockResolvedValue({
      email_password: true,
      google_enabled: true,
      smtp_configured: false,
      verification_required: true,
    })
    vi.spyOn(projectsApi, 'listProjects').mockResolvedValue([])
  })

  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: originalWidth,
    })
    vi.useRealTimers()
  })

  it('auto-starts only once for newly authenticated users with has_completed_onboarding=false', async () => {
    vi.spyOn(authApi, 'getCurrentUser').mockResolvedValue({
      authenticated: true,
      session_id: 'sess_new',
      expires_at: '2026-12-12T00:00:00Z',
      user: NEW_USER,
    })

    const view = render(<WorkspaceLayout />)

    expect(
      await screen.findByRole('heading', { name: /Welcome to QubitLab, Grace Hopper!/i }),
    ).toBeInTheDocument()
    expect(useTourStore.getState().isActive).toBe(true)

    // Completing/closing locally must not auto-trigger twice in the same user session
    const completeSpy = vi.spyOn(authApi, 'completeOnboarding').mockResolvedValue({
      has_completed_onboarding: true,
      user: { ...NEW_USER, has_completed_onboarding: true },
    })

    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
    await waitFor(() => expect(completeSpy).toHaveBeenCalledTimes(1))
    expect(useTourStore.getState().isActive).toBe(false)

    // Re-rendering WorkspaceLayout does not restart the tour
    view.rerender(<WorkspaceLayout />)
    expect(screen.queryByRole('heading', { name: /Welcome to QubitLab/i })).not.toBeInTheDocument()
  })

  it('does not auto-start for existing users with has_completed_onboarding=true or unauthenticated users', async () => {
    vi.spyOn(authApi, 'getCurrentUser').mockResolvedValue({
      authenticated: true,
      session_id: 'sess_existing',
      expires_at: '2026-12-12T00:00:00Z',
      user: EXISTING_USER,
    })

    render(<WorkspaceLayout />)
    expect(await screen.findByRole('button', { name: 'Create Project' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /Welcome to QubitLab/i })).not.toBeInTheDocument()
    expect(useTourStore.getState().isActive).toBe(false)
  })

  it('never auto-starts during checking or unauthenticated states', async () => {
    vi.spyOn(authApi, 'getCurrentUser').mockRejectedValue(new Error('AUTH_REQUIRED'))

    useAuthStore.setState({ status: 'checking', user: null })
    render(<WorkspaceLayout />)

    await waitFor(() => expect(useAuthStore.getState().status).toBe('unauthenticated'))
    expect(useTourStore.getState().isActive).toBe(false)
    expect(screen.queryByRole('heading', { name: /Welcome to QubitLab/i })).not.toBeInTheDocument()
  })

  it('calls backend completion on Finish and does not trap user even if API call initially fails', async () => {
    vi.spyOn(authApi, 'getCurrentUser').mockResolvedValue({
      authenticated: true,
      session_id: 'sess_finish',
      expires_at: '2026-12-12T00:00:00Z',
      user: { ...NEW_USER },
    })
    const completeSpy = vi
      .spyOn(authApi, 'completeOnboarding')
      .mockRejectedValueOnce(new Error('Temporary network glitch'))
      .mockResolvedValue({
        has_completed_onboarding: true,
        user: { ...NEW_USER, has_completed_onboarding: true },
      })

    render(<WorkspaceLayout />)
    expect(
      await screen.findByRole('heading', { name: /Welcome to QubitLab, Grace Hopper!/i }),
    ).toBeInTheDocument()

    // Jump to Finish step
    act(() => {
      useTourStore.getState().goTo(TOUR_STEPS.length - 1, TOUR_STEPS.length)
    })

    expect(
      await screen.findByRole('heading', { name: /Be ready for agentic quantum computing/i }),
    ).toBeInTheDocument()
    expect(screen.getByText(/Aman Shrivastava/i)).toBeInTheDocument()
    expect(screen.getByText(/AI Engineer and Researcher/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Get started' }))

    await waitFor(() => expect(completeSpy).toHaveBeenCalledTimes(1))
    expect(useTourStore.getState().isActive).toBe(false)
    expect(useAuthStore.getState().user?.has_completed_onboarding).toBe(true)

    // Silent background retry succeeds without leaving pending timers
    await waitFor(() => expect(completeSpy).toHaveBeenCalledTimes(2), { timeout: 3000 })
  })

  it('supports replay from SettingsPanel ("Take the tour again") and keyboard shortcuts with Esc confirmation', async () => {
    vi.spyOn(authApi, 'getCurrentUser').mockResolvedValue({
      authenticated: true,
      session_id: 'sess_replay',
      expires_at: '2026-12-12T00:00:00Z',
      user: EXISTING_USER,
    })

    render(<WorkspaceLayout />)
    expect(await screen.findByRole('button', { name: 'Create Project' })).toBeInTheDocument()

    // Open Settings -> click "Take the tour again"
    fireEvent.click(screen.getByRole('button', { name: /Settings/i }))
    const replayBtn = await screen.findByRole('button', { name: 'Take the tour again' })
    fireEvent.click(replayBtn)

    // Settings modal closes and Welcome step opens
    expect(screen.queryByRole('heading', { name: 'QubitLab Settings' })).not.toBeInTheDocument()
    expect(
      await screen.findByRole('heading', { name: /Welcome to QubitLab, Existing Researcher!/i }),
    ).toBeInTheDocument()

    // ArrowRight moves to step 2; Escape prompts confirmation instead of quitting silently
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(await screen.findByText(/Step 2 of/i)).toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(await screen.findByRole('button', { name: 'Confirm skip' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    expect(screen.queryByRole('button', { name: 'Confirm skip' })).not.toBeInTheDocument()

    // ArrowLeft goes back to Welcome modal
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(
      await screen.findByRole('heading', { name: /Welcome to QubitLab, Existing Researcher!/i }),
    ).toBeInTheDocument()
  })

  it('skips missing spotlight targets gracefully after polling timeout without crashing', async () => {
    vi.useFakeTimers()
    useAuthStore.setState({ status: 'authenticated', user: { ...NEW_USER } })
    useTourStore.setState({ isActive: true, stepIndex: 2, hasAutoStartedForUserId: NEW_USER.user_id })

    // Render TourOverlay standalone WITHOUT HomeView mounted so [data-tour="home-templates"] is missing
    render(<TourOverlay targetTimeoutMs={120} />)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })

    // Step 2 (index 2: home-hub) timed out and skipped forward without throwing
    expect(useTourStore.getState().stepIndex).toBeGreaterThan(2)
  })

  it('renders mobile bottom sheet tooltip on viewports under 768px', async () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 375,
    })
    vi.spyOn(authApi, 'getCurrentUser').mockResolvedValue({
      authenticated: true,
      session_id: 'sess_mobile',
      expires_at: '2026-12-12T00:00:00Z',
      user: { ...NEW_USER },
    })

    render(<WorkspaceLayout />)
    expect(
      await screen.findByRole('heading', { name: /Welcome to QubitLab, Grace Hopper!/i }),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Start tour' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.className).toContain('bottom-3')
    expect(dialog.className).toContain('inset-x-3')
    expect(useUIStore.getState().isMobileMenuOpen).toBe(true)

    // Advance to Home Hub step -> mobile nav closes cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(
      await screen.findByRole('heading', { name: /Home Hub & Starter Templates/i }),
    ).toBeInTheDocument()
    expect(useUIStore.getState().isMobileMenuOpen).toBe(false)
  })

  it('auto-advances interactive steps when gate is added or simulation completes', async () => {
    vi.spyOn(authApi, 'getCurrentUser').mockResolvedValue({
      authenticated: true,
      session_id: 'sess_interactive',
      expires_at: '2026-12-12T00:00:00Z',
      user: { ...EXISTING_USER },
    })

    render(<WorkspaceLayout />)
    expect(await screen.findByRole('button', { name: 'Create Project' })).toBeInTheDocument()

    const gateStepIdx = TOUR_STEPS.findIndex((s) => s.id === 'gate-library')
    const runStepIdx = TOUR_STEPS.findIndex((s) => s.id === 'run-simulation')

    act(() => {
      useCircuitStore.setState({
        circuit: {
          circuit_id: 'circ_tour',
          project_id: 'proj_tour',
          name: 'Tour Circuit',
          version: 1,
          created_at: '2026-12-05T00:00:00Z',
          updated_at: '2026-12-05T00:00:00Z',
          num_qubits: 2,
          qubits: [
            { id: 'q0', index: 0, label: 'q0', initial_state: '|0>' },
            { id: 'q1', index: 1, label: 'q1', initial_state: '|0>' },
          ],
          gates: [],
          measurements: [],
          metadata: { author: 'Grace Hopper', tags: [], description: '' },
        },
      })
      useTourStore.setState({
        isActive: true,
        stepIndex: gateStepIdx,
        hasAutoStartedForUserId: EXISTING_USER.user_id,
      })
    })

    expect(
      await screen.findByRole('heading', { name: /Gate Library \(Try Adding a Gate\)/i }),
    ).toBeInTheDocument()

    // Adding a gate advances from Gate Library step to Circuit Canvas step
    act(() => {
      const c = useCircuitStore.getState().circuit!
      useCircuitStore.setState({
        circuit: {
          ...c,
          version: 2,
          gates: [
            {
              id: 'g_h',
              type: 'H',
              targets: ['q0'],
              controls: [],
              parameters: {},
              step: 0,
              position: { column: 0, row: 0 },
              validation_status: 'valid',
              validation_message: '',
            },
          ],
        },
      })
    })

    expect(
      await screen.findByRole('heading', { name: /Quantum Circuit Canvas/i }),
    ).toBeInTheDocument()

    // Completing simulation advances from Run step to State Inspector step
    act(() => {
      useTourStore.getState().goTo(runStepIdx, TOUR_STEPS.length)
    })
    expect(
      await screen.findByRole('heading', { name: /Run Deterministic Qiskit Simulation/i }),
    ).toBeInTheDocument()

    act(() => {
      useMultiSimStore.setState({ isRunning: true, status: 'running' })
    })
    act(() => {
      useMultiSimStore.setState({
        isRunning: false,
        status: 'completed',
        currentResult: {
          simulation_id: 'sim_tour_1',
          circuit_id: 'circ_tour',
          circuit_version: 2,
          num_qubits: 2,
          statevector: [],
          per_qubit: [],
          entanglement_info: { is_entangled: false, entangled_pairs: [] },
          execution_step: null,
          is_stale: false,
          simulated_at: '2026-12-05T00:01:00Z',
        },
      })
    })

    expect(
      await screen.findByRole('heading', { name: /Bottom Drawer: State Inspector/i }),
    ).toBeInTheDocument()
  })

  it('walks through all steps including token management, guardrails, and closing modal via TourTooltip buttons', async () => {
    vi.spyOn(authApi, 'getCurrentUser').mockResolvedValue({
      authenticated: true,
      session_id: 'sess_walk',
      expires_at: '2026-12-12T00:00:00Z',
      user: { ...EXISTING_USER },
    })
    const completeSpy = vi.spyOn(authApi, 'completeOnboarding').mockResolvedValue({
      has_completed_onboarding: true,
      user: { ...EXISTING_USER, has_completed_onboarding: true },
    })

    render(<WorkspaceLayout />)
    expect(await screen.findByRole('button', { name: 'Create Project' })).toBeInTheDocument()

    // Start tour from header button
    fireEvent.click(screen.getByRole('button', { name: 'Replay tour' }))
    expect(
      await screen.findByRole('heading', { name: /Welcome to QubitLab, Existing Researcher!/i }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Start tour' }))

    // Walk every spotlight step (Step 2 through penultimate step) clicking Next and verifying pointer-events-auto
    for (let idx = 1; idx < TOUR_STEPS.length - 1; idx++) {
      const step = TOUR_STEPS[idx]
      expect(await screen.findByText(`Step ${idx + 1} of ${TOUR_STEPS.length}`)).toBeInTheDocument()
      expect(await screen.findByRole('heading', { name: step.title })).toBeInTheDocument()
      const dialog = screen.getByRole('dialog', { name: step.title })
      expect(dialog.className).toContain('pointer-events-auto')
      fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    }

    // Lands cleanly on Finish step, verifies Aman Shrivastava attribution, Back -> Guardrails -> Settings -> Learn & Docs -> Finish
    expect(
      await screen.findByRole('heading', { name: /Be ready for agentic quantum computing/i }),
    ).toBeInTheDocument()
    expect(screen.getByText(/Aman Shrivastava/i)).toBeInTheDocument()
    expect(screen.getByText(/AI Engineer and Researcher/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(
      await screen.findByRole('heading', { name: /AI \/ LLM Guardrails & Safety Policies/i }),
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'QubitLab Settings' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(
      await screen.findByRole('heading', { name: /Settings, LLM Model Cards & Replay/i }),
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'QubitLab Settings' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(
      await screen.findByRole('heading', { name: 'Learn & Technical Reference' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'QubitLab Settings' })).not.toBeInTheDocument()

    // Advance back through Settings -> Guardrails -> Finish and complete
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByText(`Step 17 of ${TOUR_STEPS.length}`)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByText(`Step 18 of ${TOUR_STEPS.length}`)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(
      await screen.findByRole('heading', { name: /Be ready for agentic quantum computing/i }),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Get started' }))
    await waitFor(() => expect(completeSpy).toHaveBeenCalledTimes(1))
    expect(useTourStore.getState().isActive).toBe(false)
  }, 15000)

  it('auto-starts under StrictMode on mobile (375px) including email verification links and completes full mobile walkthrough', async () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 375,
    })

    // Simulate clicking one-click email verification link (?verify_token=tok_strict) under React StrictMode
    window.history.replaceState({}, '', '/?verify_token=tok_strict')
    const verifySpy = vi.spyOn(authApi, 'verifyEmail').mockResolvedValue({
      authenticated: true,
      session_id: 'sess_strict',
      expires_at: '2026-12-12T00:00:00Z',
      user: { ...NEW_USER },
    })
    const getCurrentUserSpy = vi.spyOn(authApi, 'getCurrentUser').mockRejectedValue(
      new Error('Should not run duplicate /me race'),
    )
    vi.spyOn(authApi, 'completeOnboarding').mockResolvedValue({
      has_completed_onboarding: true,
      user: { ...NEW_USER, has_completed_onboarding: true },
    })

    render(
      <StrictMode>
        <WorkspaceLayout />
      </StrictMode>,
    )

    expect(
      await screen.findByRole('heading', { name: /Welcome to QubitLab, Grace Hopper!/i }),
    ).toBeInTheDocument()
    expect(verifySpy).toHaveBeenCalledTimes(1)
    expect(getCurrentUserSpy).not.toHaveBeenCalled()

    // Start and step through every mobile spotlight step cleanly as bottom sheets
    fireEvent.click(screen.getByRole('button', { name: 'Start tour' }))
    for (let idx = 1; idx < TOUR_STEPS.length - 1; idx++) {
      const step = TOUR_STEPS[idx]
      expect(await screen.findByText(`Step ${idx + 1} of ${TOUR_STEPS.length}`)).toBeInTheDocument()
      const dialog = screen.getByRole('dialog', { name: step.title })
      expect(dialog.className).toContain('bottom-3')
      expect(dialog.className).toContain('inset-x-3')
      fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    }

    expect(
      await screen.findByRole('heading', { name: /Be ready for agentic quantum computing/i }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Get started' }))
    await waitFor(() => expect(useTourStore.getState().isActive).toBe(false))
  }, 15000)
})
