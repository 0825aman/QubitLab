import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import WorkspaceLayout from '../layout/WorkspaceLayout'
import ProjectsView from '../views/ProjectsView'
import * as authApi from '../../api/authApi'
import * as projectsApi from '../../api/projectsApi'
import * as circuitApi from '../../api/circuitApi'
import * as simApi from '../../api/simulationApi'
import { useAuthStore } from '../../store/authStore'
import { useProjectStore } from '../../store/projectStore'
import { useCircuitStore } from '../../store/circuitStore'
import { useMultiSimStore } from '../../store/multiSimStore'
import { useAgentStore } from '../../store/agentStore'
import { useUIStore } from '../../store/uiStore'
import type { AuthUser } from '../../types/auth'
import type { Circuit } from '../../types/circuit'

const TEST_USER: AuthUser = {
  user_id: 'usr_alpha',
  email: 'ada@quantum.dev',
  full_name: 'Ada Lovelace',
  auth_provider: 'email',
  is_email_verified: true,
  has_completed_onboarding: true,
  created_at: '2026-12-05T00:00:00Z',
}

describe('Login Portal, Email Verification, Google OAuth & Create Project Tab', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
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
    useProjectStore.getState().resetAll()
    useCircuitStore.setState({ circuit: null, validationIssues: [], error: null })
    useMultiSimStore.getState().clearResults()
    useAgentStore.getState().reset()
    useUIStore.setState({ activeView: 'composer', activeCircuitId: null })
  })

  it('gates the platform with LoginPortal, supports Sign Up + Email ID Verification + Continue with Google', async () => {
    vi.spyOn(authApi, 'getAuthProviders').mockResolvedValue({
      email_password: true,
      google_enabled: true,
      smtp_configured: false,
      verification_required: true,
    })
    vi.spyOn(authApi, 'getCurrentUser').mockRejectedValue(new Error('AUTH_REQUIRED'))

    const registerSpy = vi.spyOn(authApi, 'registerAccount').mockResolvedValue({
      requires_verification: true,
      email: 'ada@quantum.dev',
      message: 'Verification generated for ada@quantum.dev',
      delivery_mode: 'dev_console',
      expires_in_minutes: 15,
      dev_verification_code: '482913',
    })

    const verifySpy = vi.spyOn(authApi, 'verifyEmail').mockResolvedValue({
      authenticated: true,
      session_id: 'sess_verified',
      expires_at: '2026-12-12T00:00:00Z',
      user: TEST_USER,
    })

    vi.spyOn(projectsApi, 'listProjects').mockResolvedValue([])

    render(<WorkspaceLayout />)

    // Upfront Login Portal appears instead of Composer inside scrollable container
    expect(await screen.findByRole('heading', { name: 'Sign in to QubitLab' })).toBeInTheDocument()
    const scrollContainer = screen.getByTestId('login-portal-scroll')
    expect(scrollContainer.className).toContain('overflow-y-auto')
    expect(scrollContainer.className).toContain('h-full')
    expect(
      screen.getByText(/An agentic quantum computing platform for designing, simulating/i),
    ).toBeInTheDocument()
    expect(screen.getByText(/Aman Shrivastava/i)).toBeInTheDocument()
    expect(screen.getByText(/AI Engineer and Researcher/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeInTheDocument()
    expect(screen.queryByText(/Account Workspace & Project History/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/6-digit OTP & one-click verification link/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Continue with Google for instant verified sign-in/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/workspace tab with per-project deletion controls/i)).not.toBeInTheDocument()

    // Switch to Create Account
    fireEvent.click(screen.getByRole('tab', { name: 'Create Account' }))
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Ada Lovelace' } })
    fireEvent.change(screen.getByLabelText(/Email ID/i), { target: { value: 'ada@quantum.dev' } })
    fireEvent.change(screen.getByLabelText(/Password/i), { target: { value: 'Quantum123' } })
    fireEvent.click(screen.getByRole('button', { name: /Create Account & Send Verification/i }))

    await waitFor(() => {
      expect(registerSpy).toHaveBeenCalledWith({
        full_name: 'Ada Lovelace',
        email: 'ada@quantum.dev',
        password: 'Quantum123',
      })
    })

    // Email Verification step renders
    expect(await screen.findByRole('heading', { name: 'Verify your email ID' })).toBeInTheDocument()
    expect(screen.getByText('482913')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('6-digit verification code'), {
      target: { value: '482913' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Verify Email & Enter QubitLab/i }))

    await waitFor(() => {
      expect(verifySpy).toHaveBeenCalledWith({ email: 'ada@quantum.dev', code: '482913' })
    })

    // Authenticated workspace opens with "Create Project" tab and Sign Out
    expect(await screen.findByRole('button', { name: 'Create Project' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign Out' })).toBeInTheDocument()
  })

  it('creates projects, deletes simulations/circuits inside a project, and cascade-deletes projects', async () => {
    useAuthStore.setState({ status: 'authenticated', user: TEST_USER })

    const circuitA: Circuit = {
      circuit_id: 'circ-a',
      project_id: 'proj-1',
      name: 'Bell Circuit',
      version: 2,
      created_at: '2026-12-05T00:00:00Z',
      updated_at: '2026-12-05T00:05:00Z',
      num_qubits: 2,
      qubits: [
        { id: 'q0', index: 0, label: 'q0', initial_state: '|0>' },
        { id: 'q1', index: 1, label: 'q1', initial_state: '|0>' },
      ],
      gates: [],
      measurements: [],
      metadata: { author: 'Ada', tags: [], description: '' },
    }

    const proj1 = {
      project_id: 'proj-1',
      name: 'VQE Research',
      description: 'H2 ground state',
      circuit_count: 1,
      simulation_count: 3,
      chat_message_count: 2,
      created_at: '2026-12-05T00:00:00Z',
      updated_at: '2026-12-05T00:05:00Z',
    }

    const createProjSpy = vi.spyOn(projectsApi, 'createProject').mockResolvedValue(proj1)
    const createCircSpy = vi.spyOn(circuitApi, 'createCircuit').mockResolvedValue(circuitA)
    vi.spyOn(circuitApi, 'getCircuit').mockResolvedValue(circuitA)
    const listProjSpy = vi
      .spyOn(projectsApi, 'listProjects')
      .mockResolvedValue([proj1])
    vi.spyOn(projectsApi, 'getProjectDetail').mockResolvedValue({
      project: proj1,
      circuits: [
        {
          circuit_id: 'circ-a',
          project_id: 'proj-1',
          name: 'Bell Circuit',
          version: 2,
          num_qubits: 2,
          gate_count: 1,
          simulation_count: 3,
          chat_message_count: 2,
          history_count: 1,
          updated_at: '2026-12-05T00:05:00Z',
        },
      ],
      conversations: [
        {
          id: 'm1',
          circuit_id: 'circ-a',
          circuit_name: 'Bell Circuit',
          role: 'user',
          content: 'Explain Bell entanglement',
          created_at: '2026-12-05T00:04:00Z',
        },
      ],
    })
    const delSimSpy = vi
      .spyOn(simApi, 'deleteSimulationData')
      .mockResolvedValue({ deleted: true, circuit_id: 'circ-a', deleted_results: 3, deleted_runs: 3 })
    const delCircSpy = vi
      .spyOn(circuitApi, 'deleteCircuit')
      .mockResolvedValue({ deleted: true, circuit_id: 'circ-a' })
    const delProjSpy = vi
      .spyOn(projectsApi, 'deleteProject')
      .mockResolvedValue({ deleted: true, project_id: 'proj-1' })

    render(<ProjectsView />)

    // Create new project
    fireEvent.change(screen.getByLabelText('Project name'), { target: { value: 'VQE Research' } })
    fireEvent.change(screen.getByLabelText(/Description/i), { target: { value: 'H2 ground state' } })
    fireEvent.click(screen.getByRole('button', { name: '+ Create Project' }))

    await waitFor(() => {
      expect(createProjSpy).toHaveBeenCalledWith('VQE Research', 'H2 ground state')
      expect(createCircSpy).toHaveBeenCalled()
    })

    // Project circuits and scoped AI conversations appear
    expect((await screen.findAllByText('Bell Circuit')).length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Explain Bell entanglement')).toBeInTheDocument()

    // Delete Simulations inside circuit
    fireEvent.click(screen.getByRole('button', { name: 'Delete Simulations' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Clear Simulations' }))
    await waitFor(() => {
      expect(delSimSpy).toHaveBeenCalledWith('circ-a')
    })

    // Delete Circuit inside project
    fireEvent.click(screen.getByRole('button', { name: 'Delete Circuit' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete Circuit' }))
    await waitFor(() => {
      expect(delCircSpy).toHaveBeenCalledWith('circ-a')
    })

    // Delete entire project (after refreshing mock list to empty)
    listProjSpy.mockResolvedValue([])
    fireEvent.click(screen.getByRole('button', { name: 'Delete Project' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }))
    await waitFor(() => {
      expect(delProjSpy).toHaveBeenCalledWith('proj-1')
    })
  })

  it('supports one-click Join as a guest directly into the dashboard and auto-starts onboarding tour', async () => {
    vi.spyOn(authApi, 'getAuthProviders').mockResolvedValue({
      email_password: true,
      google_enabled: true,
      guest_enabled: true,
      smtp_configured: false,
      verification_required: true,
    })
    vi.spyOn(authApi, 'getCurrentUser').mockRejectedValue(new Error('AUTH_REQUIRED'))

    const guestSpy = vi.spyOn(authApi, 'joinAsGuest').mockResolvedValue({
      authenticated: true,
      session_id: 'sess_guest_1',
      expires_at: '2026-12-19T00:00:00Z',
      user: {
        user_id: 'usr_guest_1',
        email: 'guest-abc123@guest.qubitlab.local',
        full_name: 'Guest',
        auth_provider: 'guest',
        is_email_verified: true,
        has_completed_onboarding: false,
        created_at: '2026-12-12T00:00:00Z',
      },
    })
    vi.spyOn(projectsApi, 'listProjects').mockResolvedValue([])

    render(<WorkspaceLayout />)

    const guestBtn = await screen.findByRole('button', { name: 'Join as a guest' })
    fireEvent.click(guestBtn)

    await waitFor(() => expect(guestSpy).toHaveBeenCalledTimes(1))
    expect(await screen.findByRole('button', { name: 'Create Project' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign Out' })).toBeInTheDocument()
    expect(
      await screen.findByRole('heading', { name: /Welcome to QubitLab, Guest!/i }),
    ).toBeInTheDocument()
  })
})
