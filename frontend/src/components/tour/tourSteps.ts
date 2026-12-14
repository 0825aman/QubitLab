import { useCircuitStore } from '../../store/circuitStore'
import { useMultiSimStore } from '../../store/multiSimStore'
import { useUIStore, type BottomTab, type PlatformView } from '../../store/uiStore'

export type TourStepKind = 'modal' | 'spotlight'
export type TourPlacement = 'top' | 'bottom' | 'left' | 'right' | 'center'

export interface TourStep {
  id: string
  kind: TourStepKind
  modalVariant?: 'welcome' | 'finish'
  title: string
  description: string
  target?: string
  mobileTarget?: string
  placement?: TourPlacement
  interactive?: boolean
  interactiveHint?: string
  before?: () => void
  advanceOn?: (onAdvance: () => void) => () => void
}

function prepareStepUI(
  view: PlatformView,
  opts: {
    leftPanel?: boolean
    rightPanel?: boolean
    bottomPanel?: boolean
    bottomTab?: BottomTab
    settings?: boolean
    mobileNav?: boolean
  } = {},
): void {
  const ui = useUIStore.getState()
  ui.setSettingsOpen(Boolean(opts.settings))
  ui.setMobileMenuOpen(Boolean(opts.mobileNav))
  ui.setBottomPanelOpen(Boolean(opts.bottomPanel))
  if (opts.bottomTab) {
    ui.setActiveBottomTab(opts.bottomTab)
  }
  const isSmall = typeof window !== 'undefined' && window.innerWidth < 768
  if (isSmall) {
    ui.setLeftPanelOpen(Boolean(opts.leftPanel))
    ui.setRightPanelOpen(Boolean(opts.rightPanel))
  } else {
    if (opts.leftPanel !== undefined) {
      ui.setLeftPanelOpen(opts.leftPanel)
    }
    if (opts.rightPanel !== undefined) {
      ui.setRightPanelOpen(opts.rightPanel)
      if (opts.rightPanel) {
        ui.setBlochHeadersVisible(true)
      }
    }
  }
  ui.setActiveView(view)
}

export const TOUR_STEPS: TourStep[] = [
  {
    id: 'welcome',
    kind: 'modal',
    modalVariant: 'welcome',
    title: 'Welcome to QubitLab',
    description:
      'Build multi-qubit quantum circuits visually, verify statevectors and 3D Bloch spheres with Qiskit, and collaborate with a grounded AI assistant.',
    placement: 'center',
    before: () => prepareStepUI('composer'),
  },
  {
    id: 'top-nav',
    kind: 'spotlight',
    title: 'Global Platform Navigation',
    description:
      'Switch cleanly between Home, Composer, Create Project, Workloads, and Learn & Docs from the top navigation bar without losing active simulation state.',
    target: '[data-tour="nav-tabs"]',
    mobileTarget: '[data-tour="mobile-nav-drawer"]',
    placement: 'bottom',
    before: () => {
      const isSmall = typeof window !== 'undefined' && window.innerWidth < 768
      prepareStepUI('composer', { mobileNav: isSmall })
    },
  },
  {
    id: 'home-hub',
    kind: 'spotlight',
    title: 'Home Hub & Starter Templates',
    description:
      'Explore quantum domains (QIS, Optimization, Simulation, ML) and launch starter templates like Bell or GHZ states directly into the Composer.',
    target: '[data-tour="home-templates"]',
    placement: 'bottom',
    before: () => prepareStepUI('home'),
  },
  {
    id: 'create-project',
    kind: 'spotlight',
    title: 'Create Project & Isolated History',
    description:
      'Organize work into dedicated projects. Each project stores its own circuits, simulation runs, and AI Agent chat threads with per-project and per-circuit deletion controls.',
    target: '[data-tour="create-project-card"]',
    placement: 'right',
    before: () => prepareStepUI('projects'),
  },
  {
    id: 'composer-qubits',
    kind: 'spotlight',
    title: 'Composer Overview & Qubit Manager',
    description:
      'Welcome to the Circuit Composer workbench. Use the Qubit Manager in the left panel to add or remove qubits once a circuit is open.',
    target: '[data-tour="qubit-manager"]',
    placement: 'right',
    before: () => prepareStepUI('composer', { leftPanel: true }),
  },
  {
    id: 'gate-library',
    kind: 'spotlight',
    title: 'Gate Library (Try Adding a Gate)',
    description:
      'Drag a gate onto the canvas—or click a gate pill when a circuit is loaded—to place Pauli, Hadamard, Rotation, Controlled, or Measurement operations.',
    target: '[data-tour="gate-library"]',
    placement: 'right',
    interactive: true,
    interactiveHint:
      'If a circuit is open, drag or click any gate to auto-advance—or click Next to continue.',
    before: () => prepareStepUI('composer', { leftPanel: true }),
    advanceOn: (onAdvance) => {
      let currentCircuitId = useCircuitStore.getState().circuit?.circuit_id ?? null
      let currentGateCount = useCircuitStore.getState().circuit?.gates.length ?? 0
      return useCircuitStore.subscribe((state) => {
        const nextCircuit = state.circuit
        if (!nextCircuit) {
          currentCircuitId = null
          currentGateCount = 0
          return
        }
        if (nextCircuit.circuit_id !== currentCircuitId) {
          currentCircuitId = nextCircuit.circuit_id
          currentGateCount = nextCircuit.gates.length
          return
        }
        if (nextCircuit.gates.length > currentGateCount) {
          onAdvance()
        }
      })
    },
  },
  {
    id: 'circuit-canvas',
    kind: 'spotlight',
    title: 'Quantum Circuit Canvas',
    description:
      'Arrange gates across snapped time steps, connect controlled gates (CX, CZ, CCX), use bottom-right zoom controls, or remove gates with Delete or the × handle. Empty workspaces let you create a circuit right here.',
    target: '[data-tour="circuit-canvas"]',
    placement: 'bottom',
    before: () => prepareStepUI('composer'),
  },
  {
    id: 'gate-properties',
    kind: 'spotlight',
    title: 'Gate Properties & Angle Controls',
    description:
      'Click any gate on the canvas to inspect its target/control qubits and step index, or dial in θ angles and π presets for Rx, Ry, and Rz rotations.',
    target: '[data-tour="gate-properties"]',
    placement: 'left',
    before: () => prepareStepUI('composer', { rightPanel: true }),
  },
  {
    id: 'bloch-sphere',
    kind: 'spotlight',
    title: '3D Per-Qubit Bloch Sphere',
    description:
      'Visualize single-qubit reduced states (partial trace from Qiskit simulations) or test single-qubit rotations interactively in Playground mode.',
    target: '[data-tour="bloch-sphere"]',
    placement: 'left',
    before: () => prepareStepUI('composer', { rightPanel: true }),
  },
  {
    id: 'run-simulation',
    kind: 'spotlight',
    title: 'Run Deterministic Qiskit Simulation',
    description:
      'Click ▶ Run in the Composer toolbar whenever a circuit is loaded to compute statevector amplitudes, entanglement pairs, and Bloch coordinates with Qiskit Aer.',
    target: '[data-tour="run-button"]',
    placement: 'bottom',
    interactive: true,
    interactiveHint:
      'If a circuit is open, click ▶ Run to simulate and auto-advance—or click Next to continue.',
    before: () => prepareStepUI('composer'),
    advanceOn: (onAdvance) => {
      let sawRunning = useMultiSimStore.getState().isRunning
      const baselineSimId = useMultiSimStore.getState().currentResult?.simulation_id ?? null
      return useMultiSimStore.subscribe((state) => {
        if (state.isRunning) {
          sawRunning = true
          return
        }
        const simId = state.currentResult?.simulation_id ?? null
        if (
          sawRunning &&
          state.status === 'completed' &&
          simId !== null &&
          simId !== baselineSimId
        ) {
          onAdvance()
        }
      })
    },
  },
  {
    id: 'state-inspector',
    kind: 'spotlight',
    title: 'Bottom Drawer: State Inspector',
    description:
      'Inspect exact complex amplitudes, measurement probabilities, entanglement pairs, shot histograms, and step-by-step gate evolution.',
    target: '[data-tour="bottom-drawer"]',
    placement: 'top',
    before: () => prepareStepUI('composer', { bottomPanel: true, bottomTab: 'inspector' }),
  },
  {
    id: 'ai-agent',
    kind: 'spotlight',
    title: 'Bottom Drawer: Grounded AI Agent',
    description:
      'Ask the quantum assistant to explain amplitudes or propose circuit edits. Proposed gate and qubit changes are staged for your approval—nothing mutates automatically.',
    target: '[data-tour="bottom-drawer"]',
    placement: 'top',
    before: () => prepareStepUI('composer', { bottomPanel: true, bottomTab: 'agent' }),
  },
  {
    id: 'ai-token-management',
    kind: 'spotlight',
    title: 'Token Management & Provider Quotas',
    description:
      'Track daily tokens exhausted out of each provider’s limit right from the AI Agent bar. Select the active provider pill or quota badge to inspect per-model token consumption and switch providers before hitting a limit.',
    target: '[data-tour="agent-token-management"]',
    placement: 'top',
    before: () => prepareStepUI('composer', { bottomPanel: true, bottomTab: 'agent' }),
  },
  {
    id: 'history-export',
    kind: 'spotlight',
    title: 'History & Diff + Export',
    description:
      'Compare circuit revisions semantically, restore earlier versions non-destructively, or export circuits and simulation evidence as OpenQASM 2.0/3.0, JSON, CSV, or reports.',
    target: '[data-tour="bottom-tabs-history-export"]',
    placement: 'top',
    before: () => prepareStepUI('composer', { bottomPanel: true, bottomTab: 'history' }),
  },
  {
    id: 'workloads',
    kind: 'spotlight',
    title: 'Workloads & Execution Stats',
    description:
      'Track saved simulation runs, execution status, shot statistics, and backend runtime limits across your active circuit.',
    target: '[data-tour="workloads-overview"]',
    placement: 'bottom',
    before: () => prepareStepUI('workloads'),
  },
  {
    id: 'learn-docs',
    kind: 'spotlight',
    title: 'Learn & Technical Reference',
    description:
      'Browse interactive walkthrough tutorials, quantum gate matrix definitions, and QubitLab REST API endpoint documentation.',
    target: '[data-tour="learn-docs-hub"]',
    placement: 'bottom',
    before: () => prepareStepUI('learn'),
  },
  {
    id: 'settings',
    kind: 'spotlight',
    title: 'Settings, LLM Model Cards & Replay',
    description:
      'Switch Light/Dark/System themes, choose and health-check your active LLM provider using the Quantum Model Cards, and click "Take the tour again" whenever you want a refresher.',
    target: '[data-tour="settings-modal"]',
    placement: 'bottom',
    before: () => prepareStepUI('learn', { settings: true }),
  },
  {
    id: 'ai-guardrails',
    kind: 'spotlight',
    title: 'AI / LLM Guardrails & Safety Policies',
    description:
      'Six backend guardrails protect every workflow turn: Prompt Injection Block, Secret DLP Redaction, Cross-Circuit Isolation, Approval Gate, Physics Grounding, and XSS/Markdown Guard. Click any (i) button to inspect how it works in QubitLab.',
    target: '[data-tour="ai-guardrails"]',
    placement: 'top',
    before: () => prepareStepUI('learn', { settings: true }),
  },
  {
    id: 'finish',
    kind: 'modal',
    modalVariant: 'finish',
    title: 'Be ready for agentic quantum computing',
    description:
      'Create project-isolated circuits, simulate deterministic quantum states in Qiskit, verify guarded AI edits with live token tracking, and revisit this tour anytime from Settings or the top bar.',
    placement: 'center',
    before: () => prepareStepUI('composer'),
  },
]
