import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import RightPanelContents from '../layout/RightPanelContents'
import { useUIStore } from '../../store/uiStore'
import { useSimulationStore } from '../../store/simulationStore'
import { useMultiSimStore } from '../../store/multiSimStore'
import { useCircuitStore } from '../../store/circuitStore'

const rendererPropsSpy = vi.fn()

vi.mock('./BlochSphereRenderer', () => ({
  default: (props: Record<string, unknown>) => {
    rendererPropsSpy(props)
    return <div data-testid="mock-bloch-renderer" data-gatetype={String(props.gateType ?? '')} />
  },
}))

vi.mock('../../api/simulationApi', async () => {
  const actual = await vi.importActual<typeof import('../../api/simulationApi')>('../../api/simulationApi')
  return {
    ...actual,
    simulateSingleQubit: vi.fn(async () => ({
      bloch_vector: { x: 1, y: 0, z: 0 },
      theta_deg: 90,
      phi_deg: 0,
      state_label: '|+⟩ (+X)',
      purity: 1,
      is_mixed: false,
    })),
  }
})

describe('BlochSpherePanel layout & header toggling', () => {
  beforeEach(() => {
    rendererPropsSpy.mockClear()
    useUIStore.setState({ showBlochHeaders: true, isRightPanelOpen: true, selectedGateId: null })
    useSimulationStore.getState().reset()
    useCircuitStore.setState({
      circuit: {
        circuit_id: 'c1',
        project_id: 'p1',
        name: 'Bell',
        version: 1,
        created_at: '',
        updated_at: '',
        num_qubits: 2,
        qubits: [
          { id: 'q0', index: 0, label: 'q[0]', initial_state: '|0>' },
          { id: 'q1', index: 1, label: 'q[1]', initial_state: '|0>' },
        ],
        gates: [],
        measurements: [],
        metadata: { author: '', tags: [], description: '' },
      },
    })
    useMultiSimStore.setState({
      currentResult: {
        simulation_id: 'sim1',
        circuit_id: 'c1',
        circuit_version: 1,
        num_qubits: 2,
        statevector: [],
        per_qubit: [
          {
            qubit_id: 'q0',
            bloch_vector: { x: 1, y: 0, z: 0 },
            is_mixed: false,
            purity: 1,
            theta_deg: 90,
            phi_deg: 0,
            state_label: '|+⟩ (+X)',
          },
          {
            qubit_id: 'q1',
            bloch_vector: { x: 0, y: 0, z: 1 },
            is_mixed: false,
            purity: 1,
            theta_deg: 0,
            phi_deg: 0,
            state_label: '|0⟩ (+Z)',
          },
        ],
        entanglement_info: { is_entangled: false, entangled_pairs: [] },
        execution_step: null,
        is_stale: false,
        simulated_at: '',
      },
      stepRun: null,
      currentStepIndex: 0,
      selectedQubitIndex: 0,
    })
  })

  it('places gate selector, Apply, and Reset controls above the 3D Bloch sphere', () => {
    render(<RightPanelContents />)
    const gateSelect = screen.getByLabelText('Single-qubit gate')
    const applyBtn = screen.getByRole('button', { name: 'Apply Gate' })
    const resetBtn = screen.getByRole('button', { name: 'Reset to |0⟩' })
    const sphere = screen.getByTestId('mock-bloch-renderer')

    expect(
      gateSelect.compareDocumentPosition(sphere) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      applyBtn.compareDocumentPosition(sphere) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      resetBtn.compareDocumentPosition(sphere) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('hides Gate Properties, Bloch header, and qubit selector, and allows restoring them', () => {
    render(<RightPanelContents />)
    expect(screen.getByText('Gate Properties')).toBeInTheDocument()
    expect(screen.getByText('Select a gate to inspect')).toBeInTheDocument()
    expect(screen.getByText('Bloch Sphere')).toBeInTheDocument()
    expect(screen.getByText('q[0]')).toBeInTheDocument()
    expect(screen.getByText('q[1]')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Hide Bloch headers' }))

    expect(screen.queryByText('Gate Properties')).not.toBeInTheDocument()
    expect(screen.queryByText('Select a gate to inspect')).not.toBeInTheDocument()
    expect(screen.queryByText('Bloch Sphere')).not.toBeInTheDocument()
    expect(screen.queryByText('q[0]')).not.toBeInTheDocument()
    expect(screen.queryByText('q[1]')).not.toBeInTheDocument()

    const showBtn = screen.getByRole('button', { name: 'Show headers above Bloch sphere' })
    fireEvent.click(showBtn)

    expect(screen.getByText('Gate Properties')).toBeInTheDocument()
    expect(screen.getByText('Bloch Sphere')).toBeInTheDocument()
    expect(screen.getByText('q[0]')).toBeInTheDocument()
  })

  it('applies H gate in Playground bar and passes initialVectorOverride + gateType H', async () => {
    render(<RightPanelContents />)
    fireEvent.change(screen.getByLabelText('Single-qubit gate'), { target: { value: 'H' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply Gate' }))

    await waitFor(() => {
      const calls = rendererPropsSpy.mock.calls
      const lastCall = calls[calls.length - 1]?.[0] as Record<string, unknown> | undefined
      expect(lastCall?.gateType).toBe('H')
      expect(lastCall?.initialVectorOverride).toEqual({ x: 0, y: 0, z: 1 })
    })
  })
})
