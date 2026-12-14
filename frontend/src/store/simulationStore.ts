import { create } from 'zustand'
import type { BlochVector, SingleQubitSimResponse } from '../types/simulation'

interface SimulationState {
  // Current Bloch sphere state
  blochVector: BlochVector
  prevBlochVector: BlochVector | undefined
  applySeq: number
  thetaDeg: number
  phiDeg: number
  stateLabel: string
  purity: number
  isMixed: boolean

  // Last applied gate
  lastGate: string
  /** Raw gate type string (e.g. 'RZ', 'H') — used by renderer to show correct rotation axis */
  lastGateType: string
  /** Rotation angle in radians for parameterized RX/RY/RZ gates */
  lastGateAngle: number | undefined

  // Loading / error state
  isSimulating: boolean
  error: string | null

  // Actions
  setResult: (
    result: SingleQubitSimResponse,
    gateName: string,
    gateType: string,
    gateAngle?: number,
    prevVector?: BlochVector,
  ) => void
  reset: () => void
  setError: (error: string) => void
  setSimulating: (v: boolean) => void
}

const INITIAL_STATE: Omit<SimulationState, 'setResult' | 'reset' | 'setError' | 'setSimulating'> = {
  blochVector: { x: 0, y: 0, z: 1 },
  prevBlochVector: undefined,
  applySeq: 0,
  thetaDeg: 0,
  phiDeg: 0,
  stateLabel: '|0⟩ (+Z)',
  purity: 1.0,
  isMixed: false,
  lastGate: 'None',
  lastGateType: '',
  lastGateAngle: undefined,
  isSimulating: false,
  error: null,
}

export const useSimulationStore = create<SimulationState>((set) => ({
  ...INITIAL_STATE,

  setResult: (result, gateName, gateType, gateAngle, prevVector) =>
    set((s) => ({
      blochVector: result.bloch_vector,
      prevBlochVector: prevVector ?? s.blochVector,
      applySeq: s.applySeq + 1,
      thetaDeg: result.theta_deg,
      phiDeg: result.phi_deg,
      stateLabel: result.state_label,
      purity: result.purity,
      isMixed: result.is_mixed,
      lastGate: gateName,
      lastGateType: gateType,
      lastGateAngle: gateAngle,
      isSimulating: false,
      error: null,
    })),

  reset: () => set({ ...INITIAL_STATE }),

  setError: (error) => set({ error, isSimulating: false }),

  setSimulating: (v) => set({ isSimulating: v }),
}))
