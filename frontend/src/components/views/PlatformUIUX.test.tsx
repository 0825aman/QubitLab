import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import TopNav from '../layout/TopNav'
import ResizablePanels from '../layout/ResizablePanels'
import HomeView from './HomeView'
import LearnDocsView from './LearnDocsView'
import CategorySelector from './CategorySelector'
import SettingsPanel from '../settings/SettingsPanel'
import AgentChat from '../agent/AgentChat'
import * as circuitApi from '../../api/circuitApi'
import * as agentApi from '../../api/agentApi'
import { useUIStore } from '../../store/uiStore'
import { useCircuitStore } from '../../store/circuitStore'
import { useSettingsStore } from '../../store/settingsStore'
import type { Circuit } from '../../types/circuit'

describe('Design system UI-UX, themes, and navigation', () => {
  const originalFetchSettings = useSettingsStore.getState().fetchSettings
  const originalLoadCircuit = useCircuitStore.getState().loadCircuit
  const originalInnerWidth = window.innerWidth

  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: originalInnerWidth,
    })
    useSettingsStore.setState({ fetchSettings: originalFetchSettings })
    useCircuitStore.setState({ loadCircuit: originalLoadCircuit })
  })

  beforeEach(() => {
    vi.restoreAllMocks()
    useUIStore.setState({
      activeView: 'composer',
      activeCircuitId: null,
      resourceSearch: '',
      selectedCategory: 'QIS',
      isLeftPanelOpen: true,
      isRightPanelOpen: true,
      isBottomPanelOpen: false,
    })
    useUIStore.getState().setThemeMode('light')
    useCircuitStore.setState({ circuit: null, validationIssues: [], error: null })
    useSettingsStore.setState({
      settings: {
        llm_provider: 'groq',
        llm_model: 'qwen/qwen3.8-27b',
        agent_enabled: true,
        auto_simulate_threshold: 5,
        simulation_debounce_ms: 500,
        configured_providers: ['groq'],
        max_requests_per_user_per_hour: 10,
        max_requests_per_day_global: 50,
      },
      healthCheck: null,
      isLoadingSettings: false,
      isCheckingHealth: false,
      error: null,
      fetchSettings: vi.fn().mockResolvedValue(undefined),
    })
  })

  it('switches TopNav views while keeping Composer controls intact', () => {
    render(<TopNav />)

    expect(screen.getByRole('button', { name: 'Home' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Composer' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: 'Workloads' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Learn & Docs' })).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Search for resources')).toBeInTheDocument()
    expect(screen.getByTitle('Run full simulation')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Home' }))
    expect(useUIStore.getState().activeView).toBe('home')
    expect(screen.queryByTitle('Run full simulation')).not.toBeInTheDocument()
  })

  it('supports Light, Dark, and System theme switching and Escape closes SettingsPanel', () => {
    const onClose = vi.fn()
    render(<SettingsPanel isOpen onClose={onClose} />)

    fireEvent.click(screen.getByRole('radio', { name: /Dark/i }))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)

    fireEvent.click(screen.getByRole('radio', { name: /Light/i }))
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('supports keyboard navigation on QIS/Opt/Sim/ML CategorySelector', () => {
    const onSelect = vi.fn()
    render(<CategorySelector selected="QIS" onSelect={onSelect} />)

    const qisTab = screen.getByRole('tab', { name: /QIS/i })
    expect(qisTab).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(qisTab, { key: 'ArrowRight' })
    expect(onSelect).toHaveBeenCalledWith('Opt')
  })

  it('filters HomeView resources cleanly across categories and search queries', () => {
    render(<HomeView />)

    expect(screen.getByText('Build and Verify a Bell State')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Search for resources'), {
      target: { value: 'GHZ' },
    })
    expect(screen.getByText('Step-by-Step Multi-Qubit Execution')).toBeInTheDocument()
    expect(screen.queryByText('Build and Verify a Bell State')).not.toBeInTheDocument()
  })

  it('renders multiple interactive tutorials with inline documentation across QIS, Opt, Sim, and ML tabs', () => {
    render(<LearnDocsView />)

    // Default QIS tab: 3 tutorials with inline documentation and Launch in Composer buttons
    expect(screen.getByText('Build and Verify a Bell State')).toBeInTheDocument()
    expect(screen.getByText('Antisymmetric Bell Singlet (|Ψ-⟩)')).toBeInTheDocument()
    expect(screen.getByText('Superdense Coding Two-Bit Protocol')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Launch in Composer' }).length).toBeGreaterThanOrEqual(3)
    expect(screen.getAllByText('Circuit Theory & Documentation').length).toBe(3)

    // Toggle inline documentation inside the same tutorial tab
    const hideButtons = screen.getAllByRole('button', { name: 'Hide Documentation' })
    fireEvent.click(hideButtons[0])
    expect(screen.getAllByText('Circuit Theory & Documentation').length).toBe(2)
    fireEvent.click(screen.getByRole('button', { name: 'Show Documentation' }))
    expect(screen.getAllByText('Circuit Theory & Documentation').length).toBe(3)

    // Opt tab
    fireEvent.click(screen.getByRole('tab', { name: /Opt/i }))
    expect(screen.getByText('Bloch Sphere Rotation Tour (Rx, Ry, Rz)')).toBeInTheDocument()
    expect(screen.getByText('1-Layer QAOA MaxCut Mixer & Cost')).toBeInTheDocument()
    expect(screen.getByText('3-Qubit Hardware-Efficient Ansatz')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Launch in Composer' }).length).toBeGreaterThanOrEqual(3)

    // Sim tab
    fireEvent.click(screen.getByRole('tab', { name: /Sim/i }))
    expect(screen.getByText('Step-by-Step Multi-Qubit Execution')).toBeInTheDocument()
    expect(screen.getByText('Qubit Swap via 3-CNOT Decomposition')).toBeInTheDocument()
    expect(screen.getByText('Non-Clifford T-Gate Entanglement')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Launch in Composer' }).length).toBeGreaterThanOrEqual(3)

    // ML tab
    fireEvent.click(screen.getByRole('tab', { name: /ML/i }))
    expect(screen.getByText('Phase & Interference (H → S → H)')).toBeInTheDocument()
    expect(screen.getByText('Deutsch–Jozsa Balanced Oracle')).toBeInTheDocument()
    expect(screen.getByText('CZ Phase Kickback & Interference')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Launch in Composer' }).length).toBeGreaterThanOrEqual(3)
  })

  it('launches a Learn & Docs tutorial circuit into Composer via validated circuit APIs', async () => {
    const baseCircuit: Circuit = {
      circuit_id: 'c-singlet',
      project_id: 'p-default',
      name: 'Bell Singlet |Ψ-⟩',
      version: 1,
      created_at: '2026-12-03T00:00:00Z',
      updated_at: '2026-12-03T00:00:00Z',
      num_qubits: 2,
      qubits: [
        { id: 'q0', index: 0, label: 'q0', initial_state: '|0>' },
        { id: 'q1', index: 1, label: 'q1', initial_state: '|0>' },
      ],
      gates: [],
      measurements: [],
      metadata: { author: 'test', tags: [], description: '' },
    }

    const createSpy = vi.spyOn(circuitApi, 'createCircuit').mockResolvedValue(baseCircuit)
    let version = 1
    const addGateSpy = vi.spyOn(circuitApi, 'addGate').mockImplementation(async () => {
      version += 1
      return { ...baseCircuit, version }
    })
    const loadCircuitSpy = vi.fn().mockResolvedValue(undefined)
    useCircuitStore.setState({ loadCircuit: loadCircuitSpy })

    render(<LearnDocsView />)

    // Click "Launch in Composer" on the 2nd QIS tutorial: Antisymmetric Bell Singlet (|Ψ-⟩)
    const launchButtons = screen.getAllByRole('button', { name: 'Launch in Composer' })
    fireEvent.click(launchButtons[1])

    await waitFor(() => {
      expect(useUIStore.getState().activeView).toBe('composer')
    })

    expect(createSpy).toHaveBeenCalledWith('Bell Singlet |Ψ-⟩', 2)
    expect(addGateSpy).toHaveBeenCalledTimes(4)
    expect(addGateSpy).toHaveBeenNthCalledWith(1, 'c-singlet', {
      gate_type: 'X',
      target_qubit_id: 'q0',
      step: 0,
      control_qubit_id: undefined,
      parameters: undefined,
      circuit_version: 1,
    })
    expect(addGateSpy).toHaveBeenNthCalledWith(4, 'c-singlet', {
      gate_type: 'CNOT',
      target_qubit_id: 'q1',
      control_qubit_id: 'q0',
      step: 2,
      parameters: undefined,
      circuit_version: 4,
    })
    expect(loadCircuitSpy).toHaveBeenCalledWith('c-singlet')
    expect(useUIStore.getState().activeCircuitId).toBe('c-singlet')
  })

  it('toggles Show API Examples with endpoint paths and JSON payloads instead of dead Open links', () => {
    render(<LearnDocsView />)

    expect(screen.queryByRole('button', { name: 'Open →' })).not.toBeInTheDocument()
    const showBtn = screen.getByRole('button', { name: 'Show API Examples' })
    expect(showBtn).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(showBtn)

    const hideBtn = screen.getByRole('button', { name: 'Hide API Examples' })
    expect(hideBtn).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('/api/v1/circuit/{circuit_id}/gates')).toBeInTheDocument()
    expect(screen.getByText(/"gate_type": "CNOT"/)).toBeInTheDocument()

    fireEvent.click(hideBtn)
    expect(screen.queryByText('/api/v1/circuit/{circuit_id}/gates')).not.toBeInTheDocument()

    // Check Sim API Reference card as well
    fireEvent.click(screen.getByRole('tab', { name: /Sim/i }))
    expect(screen.queryByRole('button', { name: 'Open →' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show API Examples' }))
    expect(screen.getByText('/api/v1/simulation/run')).toBeInTheDocument()
    expect(screen.getByText('/api/v1/simulation/ws/{circuit_id}')).toBeInTheDocument()
    expect(screen.getByText(/"simulator_backend": "qiskit_statevector"/)).toBeInTheDocument()

    // Check ML LangGraph Agent Inspector also provides Show API Examples alongside Launch in Composer
    fireEvent.click(screen.getByRole('tab', { name: /ML/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Show API Examples' }))
    expect(screen.getByText('/api/v1/agent/chat')).toBeInTheDocument()
    expect(screen.getByText('/api/v1/agent/approvals/{approval_id}/approve')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Launch in Composer' }).length).toBeGreaterThanOrEqual(4)
  })

  it('displays hybrid Quantum & AI runtime telemetry and copyable Developer Quickstart on HomeView', () => {
    render(<HomeView />)

    expect(screen.getByText('Quantum & Agentic AI Runtime')).toBeInTheDocument()
    expect(screen.getByText('20 Tools · HITL Approval')).toBeInTheDocument()
    expect(screen.getByText(/api\/v1\/agent\/chat/)).toBeInTheDocument()

    const copyBtn = screen.getByRole('button', { name: 'Copy' })
    fireEvent.click(copyBtn)
    expect(screen.getByRole('button', { name: 'Copied ✓' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'API Reference →' }))
    expect(useUIStore.getState().activeView).toBe('learn')
  })

  it('allows switching LLM provider/model from SettingsPanel and quick switcher in AgentChat', async () => {
    const initialSettings = {
      llm_provider: 'groq',
      llm_model: 'qwen/qwen3.8-27b',
      default_llm_provider: 'groq',
      default_llm_model: 'qwen/qwen3.8-27b',
      agent_enabled: true,
      auto_simulate_threshold: 5,
      simulation_debounce_ms: 500,
      configured_providers: ['groq', 'openrouter'],
      available_llms: [
        {
          provider: 'groq',
          label: 'Groq Cloud',
          description: 'Fast Groq LPU inference',
          default_model: 'qwen/qwen3.8-27b',
          configured: true,
          models: [
            { id: 'qwen/qwen3.8-27b', label: 'Qwen 3.8 27B (Default)' },
            { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B (High Free Quota)' },
          ],
        },
        {
          provider: 'openrouter',
          label: 'OpenRouter',
          description: 'Multi-model gateway',
          default_model: 'qwen/qwen-2.5-72b-instruct',
          configured: true,
          models: [
            { id: 'qwen/qwen-2.5-72b-instruct', label: 'Qwen 2.5 72B Instruct' },
          ],
        },
        {
          provider: 'watsonx',
          label: 'IBM watsonx.ai',
          description: 'IBM Granite models',
          default_model: 'ibm/granite-4-h-small',
          configured: false,
          models: [{ id: 'ibm/granite-4-h-small', label: 'IBM Granite 4 H Small' }],
        },
      ],
      max_requests_per_user_per_hour: 10,
      max_requests_per_day_global: 50,
    }
    useSettingsStore.setState({ settings: initialSettings })

    const updateSpy = vi
      .spyOn(agentApi, 'updateLLMSettings')
      .mockImplementation(async (provider, model) => ({
        ...initialSettings,
        llm_provider: provider,
        llm_model: model ?? 'qwen/qwen-2.5-72b-instruct',
      }))

    const { unmount } = render(<SettingsPanel isOpen onClose={() => {}} />)

    // Unconfigured provider (watsonx) stays disabled; OpenRouter is selectable
    expect(screen.getByRole('radio', { name: /IBM watsonx/i })).toBeDisabled()
    fireEvent.click(screen.getByRole('radio', { name: /OpenRouter/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Apply Model' }))

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith('openrouter', 'qwen/qwen-2.5-72b-instruct')
    })
    expect(useSettingsStore.getState().settings?.llm_provider).toBe('openrouter')
    unmount()

    // Quick switcher inside AgentChat panel header
    render(<AgentChat />)
    fireEvent.click(
      screen.getByRole('button', { name: /openrouter · qwen\/qwen-2\.5-72b-instruct/i }),
    )
    expect(screen.getByLabelText('Quick LLM switcher')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'groq' }))
    fireEvent.change(screen.getByLabelText('Quick LLM model select'), {
      target: { value: 'openai/gpt-oss-20b' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Switch' }))

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith('groq', 'openai/gpt-oss-20b')
    })
    expect(useSettingsStore.getState().settings?.llm_model).toBe('openai/gpt-oss-20b')
  })

  it('renders quantum capability model cards for all 4 LLM providers inside SettingsPanel', () => {
    render(<SettingsPanel isOpen onClose={() => {}} />)

    const cardsRegion = screen.getByLabelText('Quantum LLM Model Cards')
    expect(cardsRegion).toBeInTheDocument()
    expect(
      screen.getByText(/Shared Quantum Output Trust Safeguards/i),
    ).toBeInTheDocument()
    expect(screen.getByText(/Qiskit Ground Truth:/i)).toBeInTheDocument()

    expect(screen.getByLabelText('Groq Cloud Model Card')).toBeInTheDocument()
    expect(screen.getByLabelText('OpenRouter Model Card')).toBeInTheDocument()
    expect(screen.getByLabelText('IBM watsonx.ai Model Card')).toBeInTheDocument()
    expect(screen.getByLabelText('Ollama (Local Dev) Model Card')).toBeInTheDocument()
    expect(screen.getAllByText('Circuit Tool-Calling')).toHaveLength(4)
    expect(screen.getAllByText(/Quantum Math/i)).toHaveLength(4)
  })

  it('renders mobile overlay side drawers cleanly below 768px and keeps TopNav mobile search accessible', () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 375,
    })
    useUIStore.setState({
      isLeftPanelOpen: false,
      isRightPanelOpen: false,
      isMobileMenuOpen: false,
    })

    const { unmount } = render(
      <ResizablePanels
        left={<div>Mobile Left Gates</div>}
        center={<div>Center Canvas Surface</div>}
        right={<div>Mobile Right Bloch</div>}
      />,
    )

    expect(screen.getByText('Center Canvas Surface')).toBeInTheDocument()
    expect(screen.queryByTestId('mobile-panel-backdrop')).not.toBeInTheDocument()

    // Opening left drawer on mobile shows left overlay + backdrop without opening right
    act(() => {
      useUIStore.getState().setLeftPanelOpen(true)
    })
    expect(screen.getByRole('complementary', { name: 'Qubit manager and gate library drawer' })).toBeInTheDocument()
    expect(screen.getByTestId('mobile-panel-backdrop')).toBeInTheDocument()

    // Opening right drawer on mobile automatically closes left drawer
    act(() => {
      useUIStore.getState().setRightPanelOpen(true)
    })
    expect(useUIStore.getState().isLeftPanelOpen).toBe(false)
    expect(screen.getByRole('complementary', { name: 'Gate properties and Bloch sphere drawer' })).toBeInTheDocument()

    // Backdrop click closes open drawer
    fireEvent.click(screen.getByTestId('mobile-panel-backdrop'))
    expect(useUIStore.getState().isRightPanelOpen).toBe(false)
    expect(screen.queryByTestId('mobile-panel-backdrop')).not.toBeInTheDocument()
    unmount()

    // TopNav mobile drawer exposes search + closes on search submit
    render(<TopNav />)
    fireEvent.click(screen.getByLabelText('Toggle navigation menu'))
    const mobileInput = screen.getByLabelText('Search resources and gates')
    fireEvent.change(mobileInput, { target: { value: 'Teleportation' } })
    fireEvent.submit(mobileInput.closest('form')!)
    expect(useUIStore.getState().activeView).toBe('learn')
    expect(useUIStore.getState().isMobileMenuOpen).toBe(false)
  })
})
