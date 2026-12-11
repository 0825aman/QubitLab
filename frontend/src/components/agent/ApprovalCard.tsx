/**
 * ApprovalCard — Human-in-the-loop review interface for proposed agent circuit edits.
 * Displays operation type, semantic structural diff, consequences, validation state,
 * stale-version warnings, and explicit Approve / Reject actions.
 */

import type { ApprovalRequest } from '../../types/agent'

interface Props {
  approval: ApprovalRequest
  currentCircuitVersion?: number
  busy?: boolean
  onApprove: (approvalId: string) => void
  onReject: (approvalId: string) => void
  compact?: boolean
}

export default function ApprovalCard({
  approval,
  currentCircuitVersion,
  busy = false,
  onApprove,
  onReject,
  compact = false,
}: Props) {
  const versionMismatch =
    currentCircuitVersion !== undefined && approval.base_version !== currentCircuitVersion
  const isStale = approval.is_stale || versionMismatch || approval.status === 'invalidated'
  const isPending = approval.status === 'pending'
  const riskLevel =
    approval.risk_level ??
    (approval.operation_type === 'clear_circuit' || approval.operation_type === 'remove_qubit'
      ? 'destructive'
      : 'standard')

  const statusColors: Record<ApprovalRequest['status'], string> = {
    pending: 'text-ql-yellow border-ql-yellow/40 bg-ql-yellow/10',
    executing: 'text-ql-accent border-ql-accent/40 bg-ql-accent/10',
    approved: 'text-ql-green border-ql-green/40 bg-ql-green/10',
    rejected: 'text-ql-text-muted border-ql-border bg-ql-surface-2',
    invalidated: 'text-ql-red border-ql-red/40 bg-ql-red/10',
    failed: 'text-ql-red border-ql-red/40 bg-ql-red/10',
  }

  return (
    <div
      className="rounded border border-ql-border bg-ql-surface px-3 py-2 text-xs space-y-2"
      data-testid={`approval-card-${approval.approval_id}`}
    >
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold uppercase bg-ql-accent/15 text-ql-accent border border-ql-accent/30">
            {approval.operation_type.replace(/_/g, ' ')}
          </span>
          {riskLevel === 'destructive' && (
            <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold uppercase bg-ql-red/15 text-ql-red border border-ql-red/40">
              Destructive
            </span>
          )}
          {riskLevel === 'elevated' && (
            <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold uppercase bg-ql-yellow/15 text-ql-yellow border border-ql-yellow/40">
              Multi-Step
            </span>
          )}
          <span className="font-medium text-ql-text truncate">{approval.summary}</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-[10px] font-mono text-ql-text-muted">
            base v{approval.base_version}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded text-[10px] font-mono border uppercase ${statusColors[approval.status]}`}
          >
            {isStale && isPending ? 'stale' : approval.status}
          </span>
        </div>
      </div>

      {/* Stale conflict warning */}
      {isStale && isPending && (
        <div className="text-[11px] px-2 py-1 rounded bg-ql-red/10 border border-ql-red/40 text-ql-red">
          Circuit version changed (proposal built for v{approval.base_version}, current circuit is v
          {currentCircuitVersion ?? '?'}). Reject or ask the agent to generate an updated plan.
        </div>
      )}

      {/* High-impact destructive warning */}
      {!isStale && isPending && riskLevel === 'destructive' && (
        <div className="text-[11px] px-2 py-1 rounded bg-ql-red/10 border border-ql-red/40 text-ql-red">
          High-impact destructive operation — carefully inspect the structural diff before clicking Approve &amp; Apply.
        </div>
      )}

      {/* Semantic diff breakdown */}
      <div className="space-y-1 bg-ql-bg border border-ql-border/70 rounded p-2 text-[11px]">
        <div className="flex items-center justify-between text-[10px] text-ql-text-muted">
          <span>
            Proposed Change Diff · Gates: {approval.diff.stats.gate_count_before} →{' '}
            {approval.diff.stats.gate_count_after} · Qubits: {approval.diff.stats.qubit_count_before}{' '}
            → {approval.diff.stats.qubit_count_after}
          </span>
          <span
            className={
              approval.validation.is_valid
                ? 'text-ql-green font-semibold'
                : 'text-ql-red font-semibold'
            }
          >
            Validation: {approval.validation.is_valid ? 'PASS' : 'FAIL'}
          </span>
        </div>

        {approval.diff.added_gates.map((g) => (
          <div key={`add-${g.gate_id}`} className="font-mono text-ql-green">
            + Add {g.type}
            {g.controls.length ? ` (ctrl ${g.controls.join(',')})` : ''} on {g.targets.join(',')} @
            step {g.step}
            {g.parameters.theta !== undefined ? ` θ=${g.parameters.theta.toFixed(4)}` : ''}
          </div>
        ))}
        {approval.diff.removed_gates.map((g) => (
          <div key={`rem-${g.gate_id}`} className="font-mono text-ql-red">
            - Remove {g.type} on {g.targets.join(',')} @ step {g.step}
          </div>
        ))}
        {approval.diff.modified_gates.map((m) => (
          <div key={`mod-${m.gate_id}`} className="font-mono text-ql-yellow">
            ~ Modify {m.before.type}: {m.changes.join(', ')}
          </div>
        ))}
        {approval.diff.qubit_changes.added.map((q) => (
          <div key={`qa-${q.qubit_id}`} className="font-mono text-ql-green">
            + Add qubit {q.qubit_id} ({q.initial_state})
          </div>
        ))}
        {approval.diff.qubit_changes.removed.map((q) => (
          <div key={`qr-${q.qubit_id}`} className="font-mono text-ql-red">
            - Remove qubit {q.qubit_id}
          </div>
        ))}
      </div>

      {/* Consequences */}
      {!compact && approval.consequences.length > 0 && (
        <ul className="text-[11px] text-ql-text-muted list-disc pl-4 space-y-0.5">
          {approval.consequences.map((c, idx) => (
            <li key={idx}>{c}</li>
          ))}
        </ul>
      )}

      {/* Action buttons */}
      {isPending ? (
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => onReject(approval.approval_id)}
            className="px-2.5 py-1 rounded text-[11px] border border-ql-border bg-ql-surface-2 text-ql-text hover:border-ql-red hover:text-ql-red disabled:opacity-50"
          >
            Reject
          </button>
          <button
            type="button"
            disabled={busy || isStale || !approval.validation.is_valid}
            onClick={() => onApprove(approval.approval_id)}
            className="px-3 py-1 rounded text-[11px] font-medium bg-ql-accent text-white hover:opacity-90 disabled:opacity-40"
          >
            {busy ? 'Applying…' : 'Approve & Apply'}
          </button>
        </div>
      ) : (
        approval.decision_reason && (
          <div className="text-[10px] text-ql-text-muted italic">
            Decision: {approval.decision_reason}
            {approval.applied_version ? ` · Applied v${approval.applied_version}` : ''}
          </div>
        )
      )}
    </div>
  )
}
