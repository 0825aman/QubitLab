// GatePropertiesPanel — shows selected gate details and rotation parameter editor
// Mounted in the RightPanel, above the Bloch sphere

import { useState, useEffect } from 'react'
import { useCircuitStore } from '../../store/circuitStore'
import { useUIStore } from '../../store/uiStore'
import type { Gate } from '../../types/circuit'

const ROTATION_GATES = new Set(['RX', 'RY', 'RZ'])

export default function GatePropertiesPanel() {
  const circuit = useCircuitStore((s) => s.circuit)
  const updateGateParams = useCircuitStore((s) => s.updateGateParams)
  const isSaving = useCircuitStore((s) => s.isSaving)
  const selectedGateId = useUIStore((s) => s.selectedGateId)
  const setBlochHeadersVisible = useUIStore((s) => s.setBlochHeadersVisible)

  const selectedGate: Gate | null =
    circuit?.gates.find((g) => g.id === selectedGateId) ?? null

  const [theta, setTheta] = useState('')

  // Sync local input from selected gate
  useEffect(() => {
    if (selectedGate?.parameters.theta !== undefined && selectedGate.parameters.theta !== null) {
      setTheta(selectedGate.parameters.theta.toFixed(4))
    } else {
      setTheta('')
    }
  }, [selectedGate?.id, selectedGate?.parameters.theta])

  const handleApplyTheta = () => {
    if (!selectedGate) return
    const val = parseFloat(theta)
    if (isNaN(val)) return
    updateGateParams(selectedGate.id, { theta: val }).catch(() => {})
  }

  const header = (
    <div className="panel-section-header">
      <span>Gate Properties</span>
      <button
        type="button"
        onClick={() => setBlochHeadersVisible(false)}
        className="text-[10px] px-1.5 py-0.5 rounded border border-ql-border text-ql-text-muted hover:text-ql-text hover:border-ql-accent transition-colors"
        title="Hide Gate Properties and Bloch headers to maximize sphere space"
        aria-label="Hide headers above Bloch sphere"
      >
        Hide info
      </button>
    </div>
  )

  if (!selectedGate) {
    return (
      <div data-tour="gate-properties" className="flex flex-col shrink-0">
        {header}
        <p className="px-3 py-2 text-xs text-ql-text-muted">Select a gate to inspect</p>
      </div>
    )
  }

  const isRotation = ROTATION_GATES.has(selectedGate.type)

  return (
    <div data-tour="gate-properties" className="flex flex-col shrink-0">
      {header}

      <div className="px-3 py-3 space-y-3 text-xs">
        {/* Gate type */}
        <div className="flex justify-between">
          <span className="text-ql-text-muted">Type</span>
          <span className="text-ql-accent font-mono font-bold">{selectedGate.type}</span>
        </div>

        {/* Target qubit */}
        <div className="flex justify-between">
          <span className="text-ql-text-muted">Target</span>
          <span className="text-ql-text font-mono">{selectedGate.targets.join(', ')}</span>
        </div>

        {/* Control qubits */}
        {selectedGate.controls.length > 0 && (
          <div className="flex justify-between">
            <span className="text-ql-text-muted">Control</span>
            <span className="text-ql-text font-mono">{selectedGate.controls.join(', ')}</span>
          </div>
        )}

        {/* Step */}
        <div className="flex justify-between">
          <span className="text-ql-text-muted">Step</span>
          <span className="text-ql-text font-mono">{selectedGate.step}</span>
        </div>

        {/* Rotation parameter — only for Rx/Ry/Rz */}
        {isRotation && (
          <div className="border-t border-ql-border pt-3">
            <div className="text-ql-text-muted mb-2">Rotation angle θ (radians)</div>
            <div className="flex gap-2">
              <input
                type="number"
                step={0.01}
                value={theta}
                onChange={(e) => setTheta(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleApplyTheta() }}
                className="flex-1 min-w-0 px-2 py-1 rounded bg-ql-surface-2 border border-ql-border
                           text-ql-text text-xs font-mono focus:outline-none focus:border-ql-accent"
                placeholder="e.g. 1.5708"
              />
              <button
                className="nav-btn"
                onClick={handleApplyTheta}
                disabled={isSaving || !theta.trim()}
              >
                Apply
              </button>
            </div>

            {/* Common angle presets */}
            <div className="flex flex-wrap gap-1 mt-2">
              {[
                { label: 'π/4', val: Math.PI / 4 },
                { label: 'π/2', val: Math.PI / 2 },
                { label: 'π', val: Math.PI },
                { label: '2π', val: 2 * Math.PI },
              ].map(({ label, val }) => (
                <button
                  key={label}
                  className="nav-btn text-[10px] py-0"
                  onClick={() => {
                    setTheta(val.toFixed(4))
                    if (selectedGate) {
                      updateGateParams(selectedGate.id, { theta: val }).catch(() => {})
                    }
                  }}
                  disabled={isSaving}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
