/**
 * AgentActivityPanel — Live chronological timeline of agent execution and
 * pending human-in-the-loop approvals.
 */

import { useState } from 'react'
import { useAgentStore } from '../../store/agentStore'
import { useCircuitStore } from '../../store/circuitStore'
import ApprovalCard from './ApprovalCard'

const STATUS_STYLE: Record<string, { dot: string; badge: string }> = {
  running: { dot: 'bg-ql-accent animate-pulse', badge: 'text-ql-accent border-ql-accent/40 bg-ql-accent/10' },
  completed: { dot: 'bg-ql-green', badge: 'text-ql-green border-ql-green/40 bg-ql-green/10' },
  awaiting_approval: { dot: 'bg-ql-yellow animate-pulse', badge: 'text-ql-yellow border-ql-yellow/40 bg-ql-yellow/10' },
  rejected: { dot: 'bg-ql-text-muted', badge: 'text-ql-text-muted border-ql-border bg-ql-surface-2' },
  invalidated: { dot: 'bg-ql-red', badge: 'text-ql-red border-ql-red/40 bg-ql-red/10' },
  failed: { dot: 'bg-ql-red', badge: 'text-ql-red border-ql-red/40 bg-ql-red/10' },
}

export default function AgentActivityPanel() {
  const circuit = useCircuitStore((s) => s.circuit)
  const {
    activityEvents,
    pendingApprovals,
    resolvedApprovals,
    approvalBusyId,
    approvalError,
    isLoadingTrace,
    loadPhase5State,
    approveProposal,
    rejectProposal,
    clearApprovalError,
  } = useAgentStore()

  const [expandedEventIds, setExpandedEventIds] = useState<Record<string, boolean>>({})

  const toggleExpand = (id: string) =>
    setExpandedEventIds((prev) => ({ ...prev, [id]: !prev[id] }))

  if (!circuit) {
    return (
      <div className="flex items-center justify-center h-full text-xs text-ql-text-muted">
        Create or open a circuit to inspect live agent activity and approvals.
      </div>
    )
  }

  const orderedEvents = [...activityEvents].reverse()

  return (
    <div className="flex flex-col h-full bg-ql-bg text-xs overflow-hidden">
      {/* Header strip */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 px-3 py-1.5 border-b border-ql-border bg-ql-surface shrink-0">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="font-semibold text-ql-text">Live Activity &amp; Approvals</span>
          <span className="text-[10px] font-mono text-ql-text-muted">
            {activityEvents.length} event(s)
          </span>
          {pendingApprovals.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-ql-yellow/20 text-ql-yellow border border-ql-yellow/40">
              {pendingApprovals.length} pending approval
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => loadPhase5State(circuit.circuit_id).catch(() => {})}
          disabled={isLoadingTrace}
          className="nav-btn text-[11px] py-0.5 px-2"
        >
          {isLoadingTrace ? 'Syncing…' : '↻ Refresh'}
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {approvalError && (
          <div className="flex items-center justify-between px-2.5 py-1.5 rounded bg-ql-red/10 border border-ql-red/40 text-ql-red text-[11px]">
            <span>{approvalError}</span>
            <button type="button" onClick={clearApprovalError} className="underline ml-2">
              Dismiss
            </button>
          </div>
        )}

        {/* Pending approvals section */}
        {pendingApprovals.length > 0 && (
          <div className="space-y-2">
            <div className="text-[10px] uppercase tracking-wider font-semibold text-ql-yellow">
              Action Review Required
            </div>
            {pendingApprovals.map((app) => (
              <ApprovalCard
                key={app.approval_id}
                approval={app}
                currentCircuitVersion={circuit.version}
                busy={approvalBusyId === app.approval_id}
                onApprove={(id) => approveProposal(id)}
                onReject={(id) => rejectProposal(id)}
              />
            ))}
          </div>
        )}

        {/* Chronological timeline */}
        <div className="space-y-1.5">
          <div className="text-[10px] uppercase tracking-wider font-semibold text-ql-text-muted">
            Execution Timeline (newest first)
          </div>

          {orderedEvents.length === 0 ? (
            <p className="text-ql-text-muted text-[11px] py-3">
              No agent activity recorded yet for this circuit. Send a message in AI Agent to monitor live steps.
            </p>
          ) : (
            <div className="space-y-1.5">
              {orderedEvents.map((evt) => {
                const st = STATUS_STYLE[evt.status] ?? STATUS_STYLE.completed
                const isOpen = !!expandedEventIds[evt.event_id]
                return (
                  <div
                    key={evt.event_id}
                    className="rounded border border-ql-border bg-ql-surface px-2.5 py-1.5"
                  >
                    <button
                      type="button"
                      onClick={() => toggleExpand(evt.event_id)}
                      className="w-full text-left flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${st.dot}`} />
                        <span className="font-medium text-ql-text truncate">{evt.title}</span>
                        {evt.tool_name && (
                          <span className="px-1.5 py-0.5 rounded font-mono text-[10px] bg-ql-surface-2 border border-ql-border text-ql-accent">
                            {evt.tool_name}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0 text-[10px] font-mono text-ql-text-muted">
                        {evt.circuit_version !== null && evt.circuit_version !== undefined && (
                          <span>v{evt.circuit_version}</span>
                        )}
                        {evt.duration_ms !== null && evt.duration_ms !== undefined && (
                          <span>{evt.duration_ms}ms</span>
                        )}
                        <span className={`px-1 py-0.5 rounded border text-[9px] uppercase ${st.badge}`}>
                          {evt.status.replace(/_/g, ' ')}
                        </span>
                        <span>{new Date(evt.created_at).toLocaleTimeString()}</span>
                        <span>{isOpen ? '▾' : '▸'}</span>
                      </div>
                    </button>

                    <div className="mt-1 text-[11px] text-ql-text-muted">{evt.description}</div>

                    {isOpen && (
                      <div className="mt-2 pt-1.5 border-t border-ql-border/60 text-[10px] font-mono text-ql-text-muted space-y-1">
                        <div>
                          event_id={evt.event_id} · execution_id={evt.execution_id} · type={evt.event_type}
                        </div>
                        {evt.operation_id && <div>operation_id={evt.operation_id}</div>}
                        {evt.details && (
                          <pre className="bg-ql-bg border border-ql-border rounded p-1.5 overflow-x-auto text-[10px]">
                            {JSON.stringify(evt.details, null, 2)}
                          </pre>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Recent resolved approvals audit */}
        {resolvedApprovals.length > 0 && (
          <div className="space-y-1.5 pt-2 border-t border-ql-border">
            <div className="text-[10px] uppercase tracking-wider font-semibold text-ql-text-muted">
              Recent Approval Decisions
            </div>
            {resolvedApprovals.slice(0, 5).map((app) => (
              <ApprovalCard
                key={app.approval_id}
                approval={app}
                currentCircuitVersion={circuit.version}
                onApprove={() => {}}
                onReject={() => {}}
                compact
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
