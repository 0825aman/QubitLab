/**
 * BlochSpherePanel — Phase 3 update.
 *
 * Two modes:
 *   Circuit Mode  — shows Bloch sphere for the selected qubit from multiSimStore
 *                  (derives from the real Qiskit simulation via partial trace)
 *   Playground Mode — Phase 1 single-qubit interactive controls (unchanged)
 *
 * Mode is auto-detected: if multiSimStore has a result, circuit mode is active.
 * User can switch modes via a small toggle.
 */

import { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import BlochSphereRenderer from './BlochSphereRenderer'
import QubitSelector from './QubitSelector'
import SelectedQubitInfo from '../inspector/SelectedQubitInfo'
import { useSimulationStore } from '../../store/simulationStore'
import { useMultiSimStore } from '../../store/multiSimStore'
import { useCircuitStore } from '../../store/circuitStore'
import { simulateSingleQubit } from '../../api/simulationApi'
import type { BlochVector, GateType } from '../../types/simulation'
import type { InitialState } from '../../types/circuit'
import { blochMagnitude, cleanZero } from '../../utils/blochCoordinates'

function initialStateToBloch(state?: InitialState): BlochVector {
  switch (state) {
    case '|1>':
      return { x: 0, y: 0, z: -1 }
    case '|+>':
      return { x: 1, y: 0, z: 0 }
    case '|->':
      return { x: -1, y: 0, z: 0 }
    default:
      return { x: 0, y: 0, z: 1 }
  }
}

const GATE_OPTIONS: { value: GateType; label: string; group: string }[] = [
  { value: 'X',    label: 'X — Pauli X',   group: 'Pauli & Hadamard' },
  { value: 'Y',    label: 'Y — Pauli Y',   group: 'Pauli & Hadamard' },
  { value: 'Z',    label: 'Z — Pauli Z',   group: 'Pauli & Hadamard' },
  { value: 'H',    label: 'H — Hadamard',  group: 'Pauli & Hadamard' },
  { value: 'S',    label: 'S',             group: 'Phase & √X' },
  { value: 'Sdg',  label: 'S†',            group: 'Phase & √X' },
  { value: 'T',    label: 'T',             group: 'Phase & √X' },
  { value: 'Tdg',  label: 'T†',            group: 'Phase & √X' },
  { value: 'SX',   label: '√X',            group: 'Phase & √X' },
  { value: 'SXdg', label: '√X†',           group: 'Phase & √X' },
  { value: 'RX',   label: 'Rx(θ)',         group: 'Custom Rotation' },
  { value: 'RY',   label: 'Ry(θ)',         group: 'Custom Rotation' },
  { value: 'RZ',   label: 'Rz(θ)',         group: 'Custom Rotation' },
]

const GATE_LABELS: Record<GateType, string> = Object.fromEntries(
  GATE_OPTIONS.map((g) => [g.value, g.label]),
) as Record<GateType, string>

export default function BlochSpherePanel() {
  // Phase 1 single-qubit playground state
  const {
    blochVector, thetaDeg, phiDeg, stateLabel, purity, isMixed, lastGate, lastGateType,
    lastGateAngle, isSimulating, error, setResult, reset, setError, setSimulating,
  } = useSimulationStore()

  // Phase 3 circuit simulation state
  const { currentResult, stepRun, currentStepIndex, selectedQubitIndex } = useMultiSimStore()
  const circuit = useCircuitStore((s) => s.circuit)

  // Mode: 'circuit' when a simulation result is available; 'playground' otherwise
  const [mode, setMode] = useState<'circuit' | 'playground'>('circuit')
  const isCircuitMode = mode === 'circuit' && currentResult !== null

  // Derive bloch data for circuit mode
  const circuitQubitState = currentResult?.per_qubit[selectedQubitIndex] ?? null
  const circuitQubit = circuit?.qubits.find(
    (q) => q.id === circuitQubitState?.qubit_id || q.index === selectedQubitIndex,
  )

  const [selectedGate, setSelectedGate] = useState<GateType>('X')
  const [thetaSlider, setThetaSlider] = useState(90)
  const [controlsOpen, setControlsOpen] = useState(true)

  // Track previous step/simulation context so circuit step transitions resolve true gate axis & angle
  const prevStepContextRef = useRef<{ runId: string | null; stepIndex: number; qubitId: string | null }>({
    runId: null,
    stepIndex: 0,
    qubitId: null,
  })
  const stepTransition = useMemo(() => {
    if (!isCircuitMode || !circuit || !circuitQubitState) {
      return { gateType: '', gateAngle: undefined as number | undefined, invert: false, initialOrigin: undefined as BlochVector | undefined }
    }
    const qid = circuitQubitState.qubit_id
    const prev = prevStepContextRef.current

    if (stepRun) {
      const uniqueSteps = Array.from(
        new Set(
          circuit.gates
            .filter((g) => g.type !== 'Measure' && g.type !== 'Barrier')
            .map((g) => g.step),
        ),
      ).sort((a, b) => a - b)

      if (prev.runId === stepRun.run_id && prev.qubitId === qid) {
        const delta = currentStepIndex - prev.stepIndex
        if (delta === 1 && currentStepIndex >= 1) {
          const col = uniqueSteps[currentStepIndex - 1]
          const touching = circuit.gates.filter(
            (g) =>
              g.step === col &&
              g.type !== 'Measure' &&
              g.type !== 'Barrier' &&
              (g.targets.includes(qid) || g.controls.includes(qid)),
          )
          if (touching.length === 1 && touching[0].controls.length === 0 && touching[0].targets.length === 1) {
            return {
              gateType: touching[0].type,
              gateAngle: touching[0].parameters.theta,
              invert: false,
              initialOrigin: undefined,
            }
          }
        } else if (delta === -1 && prev.stepIndex >= 1) {
          const col = uniqueSteps[prev.stepIndex - 1]
          const touching = circuit.gates.filter(
            (g) =>
              g.step === col &&
              g.type !== 'Measure' &&
              g.type !== 'Barrier' &&
              (g.targets.includes(qid) || g.controls.includes(qid)),
          )
          if (touching.length === 1 && touching[0].controls.length === 0 && touching[0].targets.length === 1) {
            return {
              gateType: touching[0].type,
              gateAngle: touching[0].parameters.theta,
              invert: true,
              initialOrigin: undefined,
            }
          }
        }
      }
      return { gateType: '', gateAngle: undefined, invert: false, initialOrigin: undefined }
    }

    // Full ▶ Run with a single single-qubit gate on this qubit: animate from its initial state
    const touchingAll = circuit.gates.filter(
      (g) =>
        g.type !== 'Measure' &&
        g.type !== 'Barrier' &&
        (g.targets.includes(qid) || g.controls.includes(qid)),
    )
    if (
      touchingAll.length === 1 &&
      touchingAll[0].controls.length === 0 &&
      touchingAll[0].targets.length === 1 &&
      prev.runId !== currentResult.simulation_id
    ) {
      return {
        gateType: touchingAll[0].type,
        gateAngle: touchingAll[0].parameters.theta,
        invert: false,
        initialOrigin: initialStateToBloch(circuitQubit?.initial_state),
      }
    }
    return { gateType: '', gateAngle: undefined, invert: false, initialOrigin: undefined }
  }, [isCircuitMode, circuit, circuitQubitState, circuitQubit?.initial_state, stepRun, currentStepIndex, currentResult])

  useEffect(() => {
    prevStepContextRef.current = {
      runId: stepRun ? stepRun.run_id : (currentResult?.simulation_id ?? null),
      stepIndex: currentStepIndex,
      qubitId: circuitQubitState?.qubit_id ?? null,
    }
  }, [stepRun, currentResult?.simulation_id, currentStepIndex, circuitQubitState?.qubit_id])

  const applyGate = useCallback(async () => {
    if (isSimulating) return
    setSimulating(true)
    const isRotation = selectedGate === 'RX' || selectedGate === 'RY' || selectedGate === 'RZ'
    const thetaRad = (thetaSlider * Math.PI) / 180
    try {
      const result = await simulateSingleQubit({
        gate_type: selectedGate,
        parameters: isRotation ? { theta: thetaRad } : {},
        initial_bloch_vector: blochVector,
      })
      const label = isRotation
        ? `${GATE_LABELS[selectedGate].replace('(θ)', '')}(${thetaSlider}°)`
        : GATE_LABELS[selectedGate]
      setResult(result, label, selectedGate, isRotation ? thetaRad : undefined)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Simulation failed')
    }
  }, [selectedGate, thetaSlider, blochVector, isSimulating, setResult, setError, setSimulating])

  const handleReset = useCallback(() => {
    if (!isSimulating) reset()
  }, [isSimulating, reset])

  const piRatio = (thetaSlider / 180).toFixed(2)
  const isRotation = selectedGate === 'RX' || selectedGate === 'RY' || selectedGate === 'RZ'

  // Pick the correct bloch vector source for the renderer
  const displayBV     = isCircuitMode && circuitQubitState ? circuitQubitState.bloch_vector : blochVector
  const displayRadius = blochMagnitude(displayBV)
  const displayLabel  = isCircuitMode && circuitQubitState ? circuitQubitState.state_label : stateLabel
  const displayMixed  = isCircuitMode && circuitQubitState ? circuitQubitState.is_mixed : isMixed

  const activeGateType  = isCircuitMode ? stepTransition.gateType : lastGateType
  const activeGateAngle = isCircuitMode ? stepTransition.gateAngle : lastGateAngle
  const activeInvert    = isCircuitMode ? stepTransition.invert : false
  const activeOriginBV  = isCircuitMode ? stepTransition.initialOrigin : undefined
  const activeResetSig  = isCircuitMode ? undefined : (lastGate === 'None' && lastGateType === '' ? 'playground-reset' : undefined)
  const activeStateKey  = isCircuitMode
    ? `circuit:${circuitQubitState?.qubit_id ?? selectedQubitIndex}`
    : 'playground'

  return (
    <div data-tour="bloch-sphere" className="flex flex-col w-full h-full overflow-hidden">

      {/* ── Section header with mode toggle ── */}
      <div className="panel-section-header shrink-0">
        <span>Bloch Sphere</span>
        <div className="flex items-center gap-2">
          <span className="text-ql-text-muted text-[10px] font-mono">
            {displayLabel}{displayMixed ? ' (mixed)' : ''}
          </span>
          {/* Mode toggle — only shown when a simulation result exists */}
          {currentResult && (
            <button
              className={`text-[9px] px-1.5 py-0.5 rounded border transition-colors ${
                isCircuitMode
                  ? 'border-ql-accent text-ql-accent bg-ql-accent/10'
                  : 'border-ql-border text-ql-text-muted hover:border-ql-border-2'
              }`}
              onClick={() => setMode((m) => m === 'circuit' ? 'playground' : 'circuit')}
              title={isCircuitMode ? 'Switch to playground mode' : 'Switch to circuit mode'}
            >
              {isCircuitMode ? 'circuit' : 'playground'}
            </button>
          )}
        </div>
      </div>

      {/* ── Qubit selector — only in circuit mode with multiple qubits ── */}
      {isCircuitMode && <QubitSelector />}

      {/* ── 3D Sphere — takes all available vertical space ── */}
      <div className="relative flex-1 min-h-0 bg-ql-bg" style={{ minHeight: 180 }}>
        <BlochSphereRenderer
          blochVector={displayBV}
          magnitude={displayRadius}
          gateType={activeGateType}
          gateAngle={activeGateAngle}
          invertAngle={activeInvert}
          initialVectorOverride={activeOriginBV}
          resetSignal={activeResetSig}
          stateKey={activeStateKey}
          className="absolute inset-0"
        />

        {/* Legend overlay — bottom-left of the sphere */}
        <div className="absolute bottom-2 left-2 bg-ql-surface/85 border border-ql-border rounded px-2 py-1.5 text-[10px] text-ql-text-muted space-y-0.5 backdrop-blur pointer-events-none">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-ql-yellow inline-block" />
            <span>|ψ⟩ Current</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-pink-400 inline-block" />
            <span>|ψ₀⟩ ┄ Path</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-cyan-400 inline-block" />
            <span>Axis</span>
          </div>
          <div className="text-ql-text-muted/70 mt-0.5">Drag · Scroll</div>
        </div>
      </div>

      {/* ── Circuit mode: selected qubit info ── */}
      {isCircuitMode && circuitQubitState && (
        <div className="shrink-0 border-t border-ql-border px-2 py-1.5">
          <SelectedQubitInfo qubitState={circuitQubitState} />
        </div>
      )}

      {/* ── Collapsible controls — Playground Mode only ── */}
      <div className="shrink-0 border-t border-ql-border">
        <button
          className="flex items-center gap-2 w-full px-3 py-2 text-xs text-ql-text-muted hover:text-ql-text transition-colors"
          onClick={() => setControlsOpen((v) => !v)}
        >
          <span>{controlsOpen ? '▼' : '▶'}</span>
          <span className="font-semibold uppercase tracking-wider text-[10px]">
            {isCircuitMode ? 'Playground Controls' : 'Single-Qubit Controls'}
          </span>
        </button>

        {controlsOpen && (
          <div className="px-3 pb-3 space-y-2.5 overflow-y-auto" style={{ maxHeight: 320 }}>

            {/* Telemetry strip */}
            <div className="bg-ql-bg border border-ql-border rounded px-2 py-1.5 font-mono text-[10px] space-y-0.5">
              <div className="flex justify-between">
                <span className="text-ql-text-muted">Coords (x,y,z)</span>
                <span className="text-ql-text">
                  ({cleanZero(blochVector.x).toFixed(2)},
                  {' '}{cleanZero(blochVector.y).toFixed(2)},
                  {' '}{cleanZero(blochVector.z).toFixed(2)})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-ql-text-muted">Angles (θ,φ)</span>
                <span className="text-ql-text">θ={thetaDeg.toFixed(1)}°  φ={phiDeg.toFixed(1)}°</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ql-text-muted">Purity</span>
                <span className="text-ql-text">{purity.toFixed(3)}</span>
              </div>
              {lastGate && (
                <div className="flex justify-between">
                  <span className="text-ql-text-muted">Last Gate</span>
                  <span className="text-ql-accent">{lastGate}</span>
                </div>
              )}
            </div>

            {/* Gate selector */}
            <div>
              <label className="text-[10px] text-ql-text-muted font-semibold uppercase tracking-wider block mb-1">Gate</label>
              <select
                className="w-full bg-ql-surface-2 text-ql-text border border-ql-border rounded px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-ql-accent cursor-pointer"
                value={selectedGate}
                onChange={(e) => setSelectedGate(e.target.value as GateType)}
                disabled={isSimulating}
              >
                {(['Pauli & Hadamard', 'Phase & √X', 'Custom Rotation'] as const).map((group) => (
                  <optgroup key={group} label={group}>
                    {GATE_OPTIONS.filter((g) => g.group === group).map((g) => (
                      <option key={g.value} value={g.value}>{g.label}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            {/* Rotation slider — only shown for Rx/Ry/Rz */}
            {isRotation && (
              <div>
                <div className="flex justify-between text-[10px] mb-1">
                  <span className="text-ql-text-muted font-semibold uppercase tracking-wider">Angle θ</span>
                  <strong className="text-ql-accent font-mono">{thetaSlider}° ({piRatio}π)</strong>
                </div>
                <input
                  type="range"
                  min="-360"
                  max="360"
                  step="15"
                  value={thetaSlider}
                  onChange={(e) => setThetaSlider(Number(e.target.value))}
                  disabled={isSimulating}
                  className="w-full accent-ql-accent"
                />
              </div>
            )}

            {/* Apply Gate button */}
            <button
              onClick={applyGate}
              disabled={isSimulating}
              className="nav-btn-primary w-full py-1.5 text-xs"
            >
              {isSimulating ? 'Simulating…' : 'Apply Gate'}
            </button>

            {/* Reset — full width, clearly labelled */}
            <button
              onClick={handleReset}
              disabled={isSimulating}
              className="w-full py-1.5 rounded text-xs font-semibold
                         bg-ql-red/10 border border-ql-red/45 text-ql-red
                         hover:bg-ql-red hover:border-ql-red hover:text-white
                         disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              title="Reset qubit state back to |0⟩"
            >
              ↺ Reset to |0⟩
            </button>

            {/* Error */}
            {error && (
              <div className="text-ql-red text-[10px] bg-ql-red/10 border border-ql-red/40 rounded p-1.5 break-words">
                {error}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
