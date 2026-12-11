/**
 * CircuitHistoryPanel — Paginated version log, semantic structural diff viewer,
 * and non-destructive version restore.
 */

import { useEffect, useState } from 'react'
import {
  clearCircuitHistory,
  compareCircuitVersions,
  deleteCircuitHistoryEntry,
  getCircuitVersions,
  restoreCircuitVersion,
} from '../../api/circuitApi'
import { useCircuitStore } from '../../store/circuitStore'
import type { CircuitDiff } from '../../types/agent'
import type { PaginatedVersionsResponse } from '../../types/circuit'

export default function CircuitHistoryPanel() {
  const { circuit, setCircuit, validateCircuit } = useCircuitStore()
  const [versionsData, setVersionsData] = useState<PaginatedVersionsResponse | null>(null)
  const [fromVersion, setFromVersion] = useState<number>(1)
  const [toVersion, setToVersion] = useState<number>(1)
  const [diff, setDiff] = useState<CircuitDiff | null>(null)
  const [busy, setBusy] = useState(false)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const circuitId = circuit?.circuit_id ?? null

  const refreshVersions = async (cid: string, currentVer: number) => {
    setBusy(true)
    setErrorMsg(null)
    try {
      const data = await getCircuitVersions(cid, 30, 0)
      setVersionsData(data)
      if (data.available_versions.length >= 2) {
        const oldest = data.available_versions[0]
        setFromVersion(oldest)
        setToVersion(currentVer)
        const cmp = await compareCircuitVersions(cid, oldest, currentVer)
        setDiff(cmp)
      } else {
        setFromVersion(1)
        setToVersion(1)
        setDiff(null)
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load version history')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (circuitId && circuit) {
      refreshVersions(circuitId, circuit.version).catch(() => {})
    }
  }, [circuitId, circuit?.version]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleCompare = async () => {
    if (!circuitId) return
    setBusy(true)
    setErrorMsg(null)
    try {
      const cmp = await compareCircuitVersions(circuitId, fromVersion, toVersion)
      setDiff(cmp)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Comparison failed')
    } finally {
      setBusy(false)
    }
  }

  const handleRestore = async (targetVersion: number) => {
    if (!circuit) return
    setBusy(true)
    setErrorMsg(null)
    setStatusMsg(null)
    try {
      const restored = await restoreCircuitVersion(
        circuit.circuit_id,
        targetVersion,
        circuit.version,
      )
      setCircuit(restored)
      await validateCircuit()
      setStatusMsg(`Restored v${targetVersion} cleanly as new head version v${restored.version}.`)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Version restore failed')
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteEntry = async (mutationId: string) => {
    if (!circuit) return
    setBusy(true)
    setErrorMsg(null)
    setStatusMsg(null)
    try {
      await deleteCircuitHistoryEntry(circuit.circuit_id, mutationId)
      await refreshVersions(circuit.circuit_id, circuit.version)
      setStatusMsg('Deleted history entry.')
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete history entry')
    } finally {
      setBusy(false)
    }
  }

  const handleClearAllHistory = async () => {
    if (!circuit) return
    setBusy(true)
    setErrorMsg(null)
    setStatusMsg(null)
    try {
      await clearCircuitHistory(circuit.circuit_id)
      await refreshVersions(circuit.circuit_id, circuit.version)
      setStatusMsg('Cleared circuit version history log.')
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to clear history')
    } finally {
      setBusy(false)
    }
  }

  if (!circuit) {
    return (
      <div className="flex items-center justify-center h-full text-xs text-ql-text-muted">
        Load a circuit to inspect version history and structural diffs.
      </div>
    )
  }

  const avail = versionsData?.available_versions ?? [circuit.version]

  return (
    <div className="flex flex-col md:flex-row h-full bg-ql-bg text-xs overflow-y-auto md:overflow-hidden">
      {/* Left: Version Timeline */}
      <div className="w-full md:w-1/2 max-h-[45%] md:max-h-none border-b md:border-b-0 md:border-r border-ql-border flex flex-col overflow-hidden shrink-0 md:shrink">
        <div className="flex items-center justify-between px-3 py-1.5 border-b border-ql-border bg-ql-surface shrink-0 gap-2">
          <span className="font-semibold text-ql-text truncate">
            Version Log ({versionsData?.total ?? 0} mutations · Head v{circuit.version})
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {(versionsData?.total ?? 0) > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={handleClearAllHistory}
                className="px-2 py-0.5 rounded text-[11px] border border-ql-red/40 text-ql-red hover:bg-ql-red/10"
              >
                Clear Log
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => refreshVersions(circuit.circuit_id, circuit.version)}
              className="nav-btn text-[11px] py-0.5 px-2"
            >
              ↻ Refresh
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
          {statusMsg && (
            <div className="px-2 py-1 rounded bg-ql-green/10 border border-ql-green/40 text-ql-green text-[11px]">
              {statusMsg}
            </div>
          )}
          {errorMsg && (
            <div className="px-2 py-1 rounded bg-ql-red/10 border border-ql-red/40 text-ql-red text-[11px]">
              {errorMsg}
            </div>
          )}

          {(versionsData?.items ?? []).length === 0 ? (
            <div className="text-[11px] text-ql-text-muted p-2">
              Circuit is at initial version v1 (no edits recorded yet).
            </div>
          ) : (
            versionsData?.items.map((item) => (
              <div
                key={item.mutation_id}
                className="rounded border border-ql-border bg-ql-surface px-2.5 py-1.5 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-semibold text-ql-accent">
                      v{item.from_version}→v{item.to_version}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9px] uppercase font-mono border ${
                        item.actor === 'agent'
                          ? 'text-ql-purple border-ql-purple/40 bg-ql-purple/10'
                          : 'text-ql-text-muted border-ql-border bg-ql-surface-2'
                      }`}
                    >
                      {item.actor}
                    </span>
                    <span className="text-[10px] font-mono text-ql-text">{item.action}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-ql-text-muted">
                      {new Date(item.created_at).toLocaleTimeString()}
                    </span>
                    {item.from_version !== circuit.version && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleRestore(item.from_version)}
                        className="px-1.5 py-0.5 rounded text-[10px] border border-ql-border hover:border-ql-accent text-ql-text"
                        title={`Non-destructively restore v${item.from_version}`}
                      >
                        Restore v{item.from_version}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDeleteEntry(item.mutation_id)}
                      className="px-1.5 py-0.5 rounded text-[10px] border border-ql-red/40 text-ql-red hover:bg-ql-red/10"
                      title="Delete this history entry"
                    >
                      Delete
                    </button>
                  </div>
                </div>
                {item.summary && <div className="text-[11px] text-ql-text-muted">{item.summary}</div>}
                {item.diff_summary && (
                  <div className="text-[10px] font-mono text-ql-text-muted/80">
                    {item.diff_summary}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Right: Semantic Diff Comparison */}
      <div className="w-full md:w-1/2 flex-1 md:flex-initial min-h-[160px] flex flex-col overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 border-b border-ql-border bg-ql-surface shrink-0">
          <span className="font-semibold text-ql-text">Compare:</span>
          <select
            aria-label="Compare from version"
            value={fromVersion}
            onChange={(e) => setFromVersion(Number(e.target.value))}
            className="bg-ql-bg border border-ql-border rounded px-1.5 py-0.5 font-mono text-[11px]"
          >
            {avail.map((v) => (
              <option key={`from-${v}`} value={v}>
                v{v}
              </option>
            ))}
          </select>
          <span className="text-ql-text-muted">→</span>
          <select
            aria-label="Compare to version"
            value={toVersion}
            onChange={(e) => setToVersion(Number(e.target.value))}
            className="bg-ql-bg border border-ql-border rounded px-1.5 py-0.5 font-mono text-[11px]"
          >
            {avail.map((v) => (
              <option key={`to-${v}`} value={v}>
                v{v}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={busy}
            onClick={handleCompare}
            className="nav-btn text-[11px] py-0.5 px-2"
          >
            Diff Versions
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {!diff ? (
            <div className="text-[11px] text-ql-text-muted">
              Make two or more edits to compare semantic gate, parameter, and wiring diffs across versions.
            </div>
          ) : (
            <>
              <div className="text-[11px] font-medium text-ql-text">
                v{diff.from_version} → v{diff.to_version}: {diff.summary}
              </div>

              {diff.added_gates.map((g) => (
                <div
                  key={`da-${g.gate_id}`}
                  className="font-mono text-[11px] px-2 py-1 rounded bg-ql-green/10 border border-ql-green/30 text-ql-green"
                >
                  + Added {g.type}
                  {g.controls.length ? ` (ctrl ${g.controls.join(',')})` : ''} → {g.targets.join(',')} @
                  step {g.step}
                </div>
              ))}
              {diff.removed_gates.map((g) => (
                <div
                  key={`dr-${g.gate_id}`}
                  className="font-mono text-[11px] px-2 py-1 rounded bg-ql-red/10 border border-ql-red/30 text-ql-red"
                >
                  - Removed {g.type} on {g.targets.join(',')} @ step {g.step}
                </div>
              ))}
              {diff.modified_gates.map((m) => (
                <div
                  key={`dm-${m.gate_id}`}
                  className="font-mono text-[11px] px-2 py-1 rounded bg-ql-yellow/10 border border-ql-yellow/30 text-ql-yellow"
                >
                  ~ Modified {m.before.type}: {m.changes.join('; ')}
                </div>
              ))}
              {diff.qubit_changes.added.map((aq) => (
                <div
                  key={`qa-${aq.qubit_id}`}
                  className="font-mono text-[11px] px-2 py-1 rounded bg-ql-green/10 border border-ql-green/30 text-ql-green"
                >
                  + Added qubit {aq.qubit_id} ({aq.label}, {aq.initial_state})
                </div>
              ))}
              {diff.qubit_changes.removed.map((rq) => (
                <div
                  key={`qr-${rq.qubit_id}`}
                  className="font-mono text-[11px] px-2 py-1 rounded bg-ql-red/10 border border-ql-red/30 text-ql-red"
                >
                  - Removed qubit {rq.qubit_id} ({rq.label})
                </div>
              ))}
              {diff.qubit_changes.reconfigured.map((rq) => (
                <div
                  key={`dq-${rq.qubit_id}`}
                  className="font-mono text-[11px] px-2 py-1 rounded bg-ql-surface border border-ql-border text-ql-text"
                >
                  Qubit {rq.qubit_id}: {rq.changes.join(', ')}
                </div>
              ))}
              {diff.stats.total_changes === 0 && (
                <div className="text-[11px] text-ql-text-muted">Versions are structurally identical.</div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
