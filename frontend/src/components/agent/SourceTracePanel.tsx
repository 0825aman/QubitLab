/**
 * SourceTracePanel — Agent Execution Source Explorer & Traceability view.
 * Inspects persisted execution metadata, LangGraph nodes, sanitized tool calls,
 * reasoning summaries, circuit version deltas, and simulation references.
 */

import { useEffect } from 'react'
import { useAgentStore } from '../../store/agentStore'
import { useCircuitStore } from '../../store/circuitStore'

export default function SourceTracePanel() {
  const circuit = useCircuitStore((s) => s.circuit)
  const {
    executions,
    selectedExecution,
    selectExecution,
    isLoadingTrace,
  } = useAgentStore()

  useEffect(() => {
    if (executions.length > 0 && !selectedExecution) {
      selectExecution(executions[0].execution_id).catch(() => {})
    }
  }, [executions, selectedExecution, selectExecution])

  if (!circuit) {
    return (
      <div className="flex items-center justify-center h-full text-xs text-ql-text-muted">
        Open a circuit to inspect execution traces.
      </div>
    )
  }

  return (
    <div className="flex flex-col md:flex-row h-full bg-ql-bg text-xs overflow-y-auto md:overflow-hidden">
      {/* Left execution list */}
      <div className="w-full md:w-60 h-40 md:h-auto border-b md:border-b-0 md:border-r border-ql-border bg-ql-surface flex flex-col shrink-0">
        <div className="px-3 py-1.5 border-b border-ql-border text-[11px] font-semibold text-ql-text">
          Executions ({executions.length})
        </div>
        <div className="flex-1 overflow-y-auto divide-y divide-ql-border/50">
          {executions.length === 0 ? (
            <div className="p-3 text-[11px] text-ql-text-muted">
              No executions recorded yet.
            </div>
          ) : (
            executions.map((ex) => {
              const active = selectedExecution?.execution_id === ex.execution_id
              return (
                <button
                  key={ex.execution_id}
                  type="button"
                  onClick={() => selectExecution(ex.execution_id).catch(() => {})}
                  className={`w-full text-left px-3 py-2 space-y-0.5 transition-colors ${
                    active ? 'bg-ql-bg border-l-2 border-l-ql-accent' : 'hover:bg-ql-surface-2'
                  }`}
                >
                  <div className="text-[11px] font-medium text-ql-text truncate">
                    {ex.user_message}
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-mono text-ql-text-muted">
                    <span>
                      v{ex.circuit_version_start}→v{ex.circuit_version_end ?? ex.circuit_version_start}
                    </span>
                    <span>{ex.status}</span>
                  </div>
                </button>
              )
            })
          )}
        </div>
      </div>

      {/* Right Source Explorer trace details */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {isLoadingTrace && (
          <div className="text-[11px] text-ql-text-muted">Loading trace details…</div>
        )}
        {!selectedExecution ? (
          <div className="text-[11px] text-ql-text-muted">
            Select an execution on the left to inspect its provenance, nodes, tools, and checkpoint reference.
          </div>
        ) : (
          <div className="space-y-3">
            {/* Metadata grid */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 bg-ql-surface border border-ql-border rounded p-2 font-mono text-[10px]">
              <div>
                <div className="text-ql-text-muted">Execution ID</div>
                <div className="text-ql-text truncate" title={selectedExecution.execution_id}>
                  {selectedExecution.execution_id}
                </div>
              </div>
              <div>
                <div className="text-ql-text-muted">Checkpoint / Thread</div>
                <div className="text-ql-text truncate">
                  {selectedExecution.checkpoint_ref ?? selectedExecution.thread_id}
                </div>
              </div>
              <div>
                <div className="text-ql-text-muted">Provider / Tokens</div>
                <div className="text-ql-text">
                  {selectedExecution.provider || 'n/a'} · {selectedExecution.tokens_used} tok
                </div>
              </div>
              <div>
                <div className="text-ql-text-muted">Versions / Sim Ref</div>
                <div className="text-ql-text truncate">
                  v{selectedExecution.circuit_version_start}→v
                  {selectedExecution.circuit_version_end ?? selectedExecution.circuit_version_start}
                  {selectedExecution.simulation_id ? ` · ${selectedExecution.simulation_id.slice(0, 8)}` : ''}
                </div>
              </div>
            </div>

            {/* Safe Reasoning Summary */}
            {selectedExecution.reasoning_summary && (
              <div className="bg-ql-surface border border-ql-border rounded p-2 space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-ql-text-muted">
                  Sanitized Reasoning Summary
                </div>
                <p className="text-[11px] text-ql-text">{selectedExecution.reasoning_summary}</p>
              </div>
            )}

            {/* Safe Error if failed */}
            {selectedExecution.error_message && (
              <div className="bg-ql-red/10 border border-ql-red/40 rounded p-2 text-[11px] text-ql-red">
                Error: {selectedExecution.error_message}
              </div>
            )}

            {/* Workflow Nodes */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] text-ql-text-muted uppercase font-semibold">Nodes:</span>
              {selectedExecution.nodes_visited.map((node, idx) => (
                <span
                  key={`${node}-${idx}`}
                  className="px-1.5 py-0.5 rounded font-mono text-[10px] bg-ql-surface border border-ql-border text-ql-text"
                >
                  {node}
                </span>
              ))}
            </div>

            {/* Tool Invocations */}
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-ql-text-muted">
                Tool Invocations ({selectedExecution.tool_calls.length})
              </div>
              {selectedExecution.tool_calls.length === 0 ? (
                <div className="text-[11px] text-ql-text-muted">No tools were invoked.</div>
              ) : (
                <div className="space-y-1.5">
                  {selectedExecution.tool_calls.map((tc, idx) => (
                    <div
                      key={`${tc.tool_name}-${idx}`}
                      className="rounded border border-ql-border bg-ql-surface p-2 font-mono text-[10px] space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-ql-accent">{tc.tool_name}</span>
                        <span className="text-ql-text-muted">
                          {tc.status ?? 'success'}
                          {tc.duration_ms !== undefined && tc.duration_ms !== null
                            ? ` · ${tc.duration_ms}ms`
                            : ''}
                        </span>
                      </div>
                      <div className="text-ql-text-muted">In: {tc.input_summary}</div>
                      <div className="text-ql-text">Out: {tc.output_summary}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
