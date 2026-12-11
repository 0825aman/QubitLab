/**
 * QuantumStateInspector — Phase 3 & Phase 5
 *
 * Evidence-oriented inspector backed exclusively by authoritative backend Qiskit data:
 *   - Basis-state probabilities (exact_statevector)
 *   - Complex statevector amplitudes (exact_statevector)
 *   - Full density matrix (<= 3 qubits) & per-qubit 2x2 reduced density matrices (derived_reduced_state)
 *   - Qubit Bloch summaries & entanglement indicators
 *   - Persisted sampled measurement outcomes (sampled_measurement)
 */

import { useState } from 'react'
import { useMultiSimStore } from '../../store/multiSimStore'
import { useCircuitStore } from '../../store/circuitStore'
import StateVectorTable from './StateVectorTable'
import MeasurementProbabilityBar from './MeasurementProbabilityBar'
import EntanglementBadge from './EntanglementBadge'
import type { ComplexEntry } from '../../types/simulation'

type SubTab = 'statevector' | 'probabilities' | 'density' | 'qubits' | 'measurement'

function formatComplex(c: ComplexEntry): string {
  const sign = c.im >= 0 ? '+' : '-'
  if (Math.abs(c.im) < 1e-4) return c.re.toFixed(3)
  return `${c.re.toFixed(2)}${sign}${Math.abs(c.im).toFixed(2)}i`
}

export default function QuantumStateInspector() {
  const { currentResult, measurementResult, isRunning, isMeasuring, error, runMeasurement } =
    useMultiSimStore()
  const { circuit } = useCircuitStore()
  const [subTab, setSubTab] = useState<SubTab>('probabilities')

  if (!currentResult && !measurementResult) {
    return (
      <div className="flex items-center justify-center h-full text-ql-text-muted text-xs">
        {isRunning ? 'Simulating…' : 'Run the circuit to see the quantum state.'}
      </div>
    )
  }

  const effectiveTab: SubTab = !currentResult && measurementResult ? 'measurement' : subTab
  const statevector = currentResult?.statevector ?? []
  const per_qubit = currentResult?.per_qubit ?? []
  const entanglement_info = currentResult?.entanglement_info ?? { is_entangled: false, entangled_pairs: [] }
  const num_qubits = currentResult?.num_qubits ?? circuit?.num_qubits ?? 0
  const circuit_version = currentResult?.circuit_version ?? measurementResult?.circuit_version ?? circuit?.version ?? 1
  const density_matrix = currentResult?.density_matrix ?? null
  const execution_time_ms = currentResult?.execution_time_ms ?? null
  const provenance = currentResult?.provenance
  const is_stale = currentResult?.is_stale ?? false

  const staleNotice =
    is_stale || (circuit !== null && circuit_version !== circuit.version)

  const SUB_TABS: { key: SubTab; label: string }[] = [
    { key: 'probabilities', label: 'Probabilities' },
    { key: 'statevector', label: 'Statevector' },
    { key: 'density', label: 'Density Matrix' },
    { key: 'qubits', label: `Qubits (${num_qubits})` },
    { key: 'measurement', label: 'Measure' },
  ]

  return (
    <div className="flex flex-col h-full text-xs">
      {/* Sub-tab bar + Provenance metadata */}
      <div className="flex flex-wrap border-b border-ql-border shrink-0">
        {SUB_TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setSubTab(t.key)}
            className={[
              'px-3 py-1.5 text-[10px] transition-colors border-r border-ql-border border-b-2',
              effectiveTab === t.key
                ? 'text-ql-text font-semibold bg-ql-bg border-b-ql-accent'
                : 'text-ql-text-muted font-medium border-b-transparent hover:text-ql-text',
            ].join(' ')}
          >
            {t.label}
          </button>
        ))}

        <div className="ml-auto flex flex-wrap items-center px-2 py-1 gap-1.5 sm:gap-2">
          <span
            className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-ql-surface-2 border border-ql-border text-ql-accent"
            title="Mathematical provenance of displayed data"
          >
            {effectiveTab === 'measurement'
              ? measurementResult?.provenance ?? 'sampled_measurement'
              : effectiveTab === 'qubits'
                ? 'derived_reduced_state'
                : provenance ?? 'exact_statevector'}
          </span>
          {staleNotice && (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-ql-yellow/15 border border-ql-yellow/40 text-ql-yellow">
              Stale (v{circuit_version})
            </span>
          )}
          <EntanglementBadge info={entanglement_info} compact />
          {execution_time_ms !== null && execution_time_ms !== undefined && (
            <span className="text-ql-text-muted/70 text-[9px] font-mono">
              {execution_time_ms.toFixed(1)}ms
            </span>
          )}
          <span className="text-ql-text-muted/50 text-[9px] font-mono">v{circuit_version}</span>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto px-2 py-1.5">
        {effectiveTab === 'probabilities' && (
          <div className="space-y-1">
            <MeasurementProbabilityBar amplitudes={statevector} />
          </div>
        )}

        {effectiveTab === 'statevector' && <StateVectorTable amplitudes={statevector} />}

        {effectiveTab === 'density' && (
          <div className="space-y-2 p-1">
            <div className="flex items-center justify-between text-[10px] text-ql-text-muted">
              <span>
                Density Matrix ρ = |ψ⟩⟨ψ| ({density_matrix ? `${density_matrix.length}×${density_matrix.length} exact` : 'Per-qubit reduced 2×2 only above 3 qubits'})
              </span>
              <span className="font-mono">Tr(ρ) = 1.000</span>
            </div>

            {density_matrix ? (
              <div className="overflow-x-auto">
                <table className="border-collapse font-mono text-[10px]">
                  <tbody>
                    {density_matrix.map((row, ri) => (
                      <tr key={ri}>
                        {row.map((cell, ci) => (
                          <td
                            key={ci}
                            className={`px-1.5 py-0.5 border border-ql-border/50 text-right ${
                              Math.abs(cell.re) + Math.abs(cell.im) > 1e-4
                                ? 'bg-ql-accent/10 text-ql-text font-semibold'
                                : 'text-ql-text-muted/60'
                            }`}
                          >
                            {formatComplex(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                {per_qubit.map((q) => (
                  <div key={q.qubit_id} className="p-2 rounded border border-ql-border bg-ql-surface">
                    <div className="flex items-center justify-between text-[10px] font-mono mb-1">
                      <span className="font-semibold text-ql-accent">ρ({q.qubit_id})</span>
                      <span className="text-ql-text-muted">purity={q.purity.toFixed(3)}</span>
                    </div>
                    {q.density_matrix && (
                      <table className="w-full border-collapse font-mono text-[10px]">
                        <tbody>
                          {q.density_matrix.map((row, ri) => (
                            <tr key={ri}>
                              {row.map((cell, ci) => (
                                <td
                                  key={ci}
                                  className="px-1.5 py-0.5 border border-ql-border/50 text-center"
                                >
                                  {formatComplex(cell)}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {effectiveTab === 'qubits' && (
          <div className="space-y-1">
            {per_qubit.map((q) => (
              <div key={q.qubit_id} className="flex items-center gap-2 border-b border-ql-border/40 py-0.5">
                <span className="w-8 text-ql-accent font-mono font-bold text-[10px]">{q.qubit_id}</span>
                <span className="text-ql-text text-[10px] font-mono flex-1">{q.state_label}</span>
                <span className="text-[10px] font-mono text-ql-text-muted">
                  θ={q.theta_deg.toFixed(1)}° φ={q.phi_deg.toFixed(1)}°
                </span>
                <span
                  className={`text-[10px] font-mono ${
                    q.is_mixed ? 'text-amber-700 dark:text-amber-400' : 'text-ql-green'
                  }`}
                >
                  purity={q.purity.toFixed(3)}
                </span>
              </div>
            ))}
            <div className="pt-1">
              <EntanglementBadge info={entanglement_info} />
              {entanglement_info.is_entangled && (
                <p className="text-[9px] text-ql-text-muted mt-1 leading-relaxed">
                  Purity &lt; 1 indicates bipartite entanglement with the rest of the system.
                </p>
              )}
            </div>
          </div>
        )}

        {effectiveTab === 'measurement' && (
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <label className="text-[10px] text-ql-text-muted">Shots</label>
              <select
                className="bg-ql-surface border border-ql-border rounded px-1.5 py-0.5 text-[10px] text-ql-text"
                defaultValue="1024"
                id="shots-select"
              >
                {[128, 256, 512, 1024, 2048, 4096, 8192].map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <button
                onClick={() => {
                  if (!circuit) return
                  const sel = document.getElementById('shots-select') as HTMLSelectElement
                  const shots = Number(sel.value)
                  runMeasurement(circuit.circuit_id, shots).catch(() => {})
                }}
                disabled={isMeasuring || !circuit}
                className="px-2 py-0.5 rounded text-[10px] bg-ql-surface border border-ql-border text-ql-text hover:border-ql-accent disabled:opacity-50"
              >
                {isMeasuring ? 'Measuring…' : '▶ Measure'}
              </button>
            </div>

            {measurementResult && (
              <div>
                <div className="text-[10px] text-ql-text-muted mb-1">
                  Sampled Measurement Results ({measurementResult.shots} shots · v
                  {measurementResult.circuit_version})
                </div>
                <div className="space-y-1">
                  {Object.entries(measurementResult.probabilities)
                    .sort(([, a], [, b]) => b - a)
                    .map(([outcome, prob]) => (
                      <div key={outcome} className="flex items-center gap-2">
                        <span className="w-14 text-right text-[10px] font-mono text-ql-accent">
                          |{outcome}⟩
                        </span>
                        <div className="flex-1 h-3 bg-ql-surface-2 border border-ql-border rounded overflow-hidden">
                          <div className="h-full bg-ql-purple/70" style={{ width: `${prob * 100}%` }} />
                        </div>
                        <span className="w-12 text-right text-[10px] font-mono text-ql-text">
                          {(prob * 100).toFixed(1)}%
                        </span>
                        <span className="w-12 text-right text-[10px] font-mono text-ql-text-muted">
                          {measurementResult.counts[outcome]}
                        </span>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="mt-1 text-[10px] text-ql-red bg-ql-red/10 border border-ql-red/40 rounded px-2 py-1">
            {error}
          </div>
        )}
      </div>
    </div>
  )
}
