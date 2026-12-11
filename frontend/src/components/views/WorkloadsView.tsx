/**
 * WorkloadsView — live execution telemetry, active simulation summary, and measurement statistics.
 * Reflects real data from circuitStore, multiSimStore, and settingsStore (zero synthetic jobs).
 */

import { useEffect, useState } from 'react'
import * as simApi from '../../api/simulationApi'
import { useCircuitStore } from '../../store/circuitStore'
import { useMultiSimStore } from '../../store/multiSimStore'
import { useProjectStore } from '../../store/projectStore'
import { useSettingsStore } from '../../store/settingsStore'
import { useUIStore } from '../../store/uiStore'
import type { RunStatusResponse } from '../../types/simulation'
import PlatformFooter from '../layout/PlatformFooter'

export default function WorkloadsView() {
  const circuit = useCircuitStore((s) => s.circuit)
  const validationIssues = useCircuitStore((s) => s.validationIssues)
  const {
    currentResult,
    stepRun,
    measurementResult,
    status,
    isRunning,
    runSimulation,
    runStepSimulation,
  } = useMultiSimStore()
  const { settings, fetchSettings } = useSettingsStore()
  const { activeProjectDetail, deleteSimulationDataInProject, deleteSimulationRunInProject } =
    useProjectStore()
  const setActiveView = useUIStore((s) => s.setActiveView)

  const [runs, setRuns] = useState<RunStatusResponse[]>([])
  const [runsBusy, setRunsBusy] = useState(false)

  const fetchRuns = async (circuitId: string) => {
    setRunsBusy(true)
    try {
      const list = await simApi.listSimulationRuns(circuitId)
      setRuns(list)
    } catch {
      setRuns([])
    } finally {
      setRunsBusy(false)
    }
  }

  useEffect(() => {
    if (!settings) {
      fetchSettings().catch(() => {})
    }
  }, [settings, fetchSettings])

  useEffect(() => {
    if (circuit?.circuit_id) {
      fetchRuns(circuit.circuit_id).catch(() => {})
    } else {
      setRuns([])
    }
  }, [circuit?.circuit_id, currentResult?.simulation_id, status])

  return (
    <main className="flex-1 min-h-0 overflow-y-auto bg-ql-bg text-ql-text">
      <div
        className="mx-auto py-10 space-y-8"
        style={{
          width: 'min(calc(100% - 2 * var(--page-gutter)), var(--content-max-width))',
        }}
      >
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-ql-border pb-6">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-ql-text-muted">
              Simulation Runtime &amp; Telemetry
            </div>
            <h1 className="text-2xl sm:text-3xl font-normal text-ql-text mt-1">
              Workloads &amp; Execution Status
            </h1>
            {activeProjectDetail && (
              <div className="text-xs font-mono text-ql-text-muted mt-1">
                Project: <span className="text-ql-accent">{activeProjectDetail.project.name}</span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => circuit && runSimulation(circuit.circuit_id, circuit.version).catch(() => {})}
              disabled={!circuit || isRunning}
              className="nav-btn-primary px-4 py-2 text-xs"
            >
              {isRunning ? 'Running…' : '▶ Run Full Simulation'}
            </button>
            <button
              type="button"
              onClick={() => circuit && runStepSimulation(circuit.circuit_id, circuit.version).catch(() => {})}
              disabled={!circuit || isRunning}
              className="nav-btn px-3 py-2 text-xs"
            >
              ⏭ Run Step Trace
            </button>
            <button
              type="button"
              onClick={() => setActiveView('composer')}
              className="nav-btn px-3 py-2 text-xs"
            >
              Back to Composer
            </button>
          </div>
        </div>

        {/* Metrics Summary Grid */}
        <section
          data-tour="workloads-overview"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6"
        >
          <div className="resource-card space-y-1">
            <div className="text-xs text-ql-text-muted">Active Circuit</div>
            <div className="text-lg font-medium text-ql-text truncate">
              {circuit ? circuit.name : 'None loaded'}
            </div>
            <div className="text-xs font-mono text-ql-text-muted">
              {circuit ? `v${circuit.version} · ${circuit.num_qubits} qubits · ${circuit.gates.length} gates` : 'Open Composer to create'}
            </div>
          </div>

          <div className="resource-card space-y-1">
            <div className="text-xs text-ql-text-muted">Execution State</div>
            <div className="text-lg font-medium text-ql-text capitalize">{status}</div>
            <div className="text-xs font-mono text-ql-text-muted">
              {validationIssues.length === 0
                ? 'Validation: 0 issues'
                : `${validationIssues.length} validation item(s)`}
            </div>
          </div>

          <div className="resource-card space-y-1">
            <div className="text-xs text-ql-text-muted">Entanglement</div>
            <div className="text-lg font-medium text-ql-text">
              {currentResult
                ? currentResult.entanglement_info.is_entangled
                  ? 'Entangled'
                  : 'Separable'
                : 'Not simulated'}
            </div>
            <div className="text-xs font-mono text-ql-text-muted">
              {currentResult?.entanglement_info.entangled_pairs.length
                ? `${currentResult.entanglement_info.entangled_pairs.length} entangled pair(s)`
                : 'Partial trace verified'}
            </div>
          </div>

          <div className="resource-card space-y-1">
            <div className="text-xs text-ql-text-muted">Step Trace / Shots</div>
            <div className="text-lg font-medium text-ql-text">
              {stepRun ? `${stepRun.steps.length} step(s)` : 'Full run'}
            </div>
            <div className="text-xs font-mono text-ql-text-muted">
              {measurementResult
                ? `${measurementResult.shots} measured shots`
                : 'No shot sampling run yet'}
            </div>
          </div>
        </section>

        {/* Detailed Statevector Outcomes */}
        <section className="resource-card space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-medium text-ql-text">Basis State Probabilities</h2>
            {currentResult && (
              <div className="flex items-center gap-2 text-xs font-mono text-ql-text-muted">
                <span className="px-2 py-0.5 rounded bg-ql-surface-2 border border-ql-border text-ql-accent">
                  {currentResult.provenance ?? 'exact_statevector'}
                </span>
                {currentResult.execution_time_ms !== null &&
                  currentResult.execution_time_ms !== undefined && (
                    <span>{currentResult.execution_time_ms.toFixed(1)} ms</span>
                  )}
                <span>Circuit version v{currentResult.circuit_version}</span>
              </div>
            )}
          </div>

          {!currentResult ? (
            <p className="text-sm text-ql-text-muted py-4">
              No simulation output recorded for this session yet. Load or create a circuit in the
              Composer and trigger a simulation run.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs font-mono">
                <thead>
                  <tr className="border-b border-ql-border text-ql-text-muted">
                    <th className="py-2 pr-4 font-semibold">Basis State</th>
                    <th className="py-2 pr-4 font-semibold">Amplitude</th>
                    <th className="py-2 pr-4 font-semibold">Phase (deg)</th>
                    <th className="py-2 font-semibold">Probability</th>
                  </tr>
                </thead>
                <tbody>
                  {currentResult.statevector.map((amp) => {
                    const phaseDeg =
                      (Math.atan2(amp.amplitude_im, amp.amplitude_re) * 180) / Math.PI
                    return (
                      <tr key={amp.basis} className="border-b border-ql-border/50">
                        <td className="py-2 pr-4 text-ql-accent font-semibold">|{amp.basis}⟩</td>
                        <td className="py-2 pr-4 text-ql-text">
                          {amp.amplitude_re.toFixed(4)} {amp.amplitude_im >= 0 ? '+' : '-'} {Math.abs(amp.amplitude_im).toFixed(4)}i
                        </td>
                        <td className="py-2 pr-4 text-ql-text-muted">{phaseDeg.toFixed(1)}°</td>
                        <td className="py-2">
                          <div className="flex items-center gap-3">
                            <div className="w-32 h-2 rounded bg-ql-surface-2 overflow-hidden">
                              <div
                                className="h-full bg-ql-accent"
                                style={{ width: `${Math.min(100, amp.probability * 100)}%` }}
                              />
                            </div>
                            <span className="text-ql-text">{(amp.probability * 100).toFixed(2)}%</span>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Persisted Simulation Runs in Active Circuit / Project */}
        {circuit && (
          <section className="resource-card space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-medium text-ql-text">
                  Saved Simulation Runs ({runs.length})
                </h2>
                <p className="text-xs text-ql-text-muted">
                  Persisted simulation executions stored inside this circuit &amp; project.
                </p>
              </div>
              {runs.length > 0 && (
                <button
                  type="button"
                  disabled={runsBusy}
                  onClick={() => {
                    deleteSimulationDataInProject(circuit.circuit_id)
                      .then(() => fetchRuns(circuit.circuit_id))
                      .catch(() => {})
                  }}
                  className="px-3 py-1.5 rounded text-xs text-ql-red border border-ql-red/40 hover:bg-ql-red/10"
                >
                  Delete All Simulation Data
                </button>
              )}
            </div>

            {runs.length === 0 ? (
              <p className="text-xs text-ql-text-muted py-2">
                No saved execution runs recorded yet for &ldquo;{circuit.name}&rdquo;.
              </p>
            ) : (
              <div className="space-y-2">
                {runs.map((run) => (
                  <div
                    key={run.run_id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-ql-border bg-ql-bg px-3 py-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2 font-mono">
                      <span className="text-ql-accent font-semibold">{run.run_type}</span>
                      <span className="text-ql-text">v{run.circuit_version}</span>
                      <span className="text-ql-text-muted capitalize">· {run.status}</span>
                      <span className="text-[11px] text-ql-text-muted">
                        · {new Date(run.started_at).toLocaleString()}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={runsBusy}
                      onClick={() => {
                        deleteSimulationRunInProject(circuit.circuit_id, run.run_id)
                          .then(() => fetchRuns(circuit.circuit_id))
                          .catch(() => {})
                      }}
                      className="px-2 py-0.5 rounded text-[11px] text-ql-red border border-ql-red/40 hover:bg-ql-red/10"
                    >
                      Delete Run
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      <PlatformFooter />
    </main>
  )
}
