// agentStore — Phase 4 & Phase 5 Zustand store for agent chat, live activity,
// human-in-the-loop approvals, and Source Explorer traceability.

import { create } from 'zustand'
import type {
  AgentActivityEvent,
  AgentExecutionDetail,
  AgentMessage,
  ApprovalRequest,
} from '../types/agent'
import * as agentApi from '../api/agentApi'
import { AgentApiError } from '../api/agentApi'
import { useCircuitStore } from './circuitStore'
import { useMultiSimStore } from './multiSimStore'

interface SendMessageOptions {
  projectId?: string
  circuitVersion?: number
  selectedQubit?: string | null
  selectedGateId?: string | null
}

interface AgentState {
  messages: AgentMessage[]
  activeCircuitId: string | null
  isLoading: boolean
  isLoadingHistory: boolean
  error: string | null
  errorProvider: string | null
  errorModel: string | null
  isQuotaExceeded: boolean

  // Phase 5 live activity, approvals, and execution traceability
  activityEvents: AgentActivityEvent[]
  pendingApprovals: ApprovalRequest[]
  resolvedApprovals: ApprovalRequest[]
  executions: AgentExecutionDetail[]
  selectedExecution: AgentExecutionDetail | null
  lastReasoningSummary: string | null
  approvalBusyId: string | null
  approvalError: string | null
  isLoadingTrace: boolean

  loadHistory: (circuitId: string) => Promise<void>
  loadPhase5State: (circuitId: string) => Promise<void>
  sendMessage: (
    circuitId: string,
    message: string,
    options?: SendMessageOptions,
  ) => Promise<void>
  clearHistory: (circuitId: string) => Promise<void>
  approveProposal: (approvalId: string, reason?: string) => Promise<void>
  rejectProposal: (approvalId: string, reason?: string) => Promise<void>
  selectExecution: (executionId: string) => Promise<void>
  appendActivityEvent: (evt: AgentActivityEvent) => void
  upsertApproval: (approval: ApprovalRequest) => void
  markApprovalResolved: (approvalId: string, status: ApprovalRequest['status'], reason?: string) => void
  clearError: () => void
  clearApprovalError: () => void
  reset: () => void
}

export const useAgentStore = create<AgentState>((set, get) => ({
  messages: [],
  activeCircuitId: null,
  isLoading: false,
  isLoadingHistory: false,
  error: null,
  errorProvider: null,
  errorModel: null,
  isQuotaExceeded: false,

  activityEvents: [],
  pendingApprovals: [],
  resolvedApprovals: [],
  executions: [],
  selectedExecution: null,
  lastReasoningSummary: null,
  approvalBusyId: null,
  approvalError: null,
  isLoadingTrace: false,

  loadHistory: async (circuitId) => {
    set({ isLoadingHistory: true, error: null, activeCircuitId: circuitId })
    try {
      const res = await agentApi.getAgentHistory(circuitId)
      if (get().activeCircuitId !== circuitId) return
      set({ messages: res.messages, isLoadingHistory: false })
    } catch (err) {
      if (get().activeCircuitId !== circuitId) return
      set({
        isLoadingHistory: false,
        error: err instanceof Error ? err.message : 'Failed to load chat history',
      })
    }
  },

  loadPhase5State: async (circuitId) => {
    set({ isLoadingTrace: true, activeCircuitId: circuitId })
    try {
      const [actRes, appRes, execRes] = await Promise.all([
        agentApi.getAgentActivity(circuitId),
        agentApi.listApprovals(circuitId),
        agentApi.listAgentExecutions(circuitId),
      ])
      if (get().activeCircuitId !== circuitId) return
      const pending = appRes.items.filter((a) => a.status === 'pending')
      const resolved = appRes.items.filter((a) => a.status !== 'pending')
      set({
        activityEvents: actRes.items,
        pendingApprovals: pending,
        resolvedApprovals: resolved,
        executions: execRes.items,
        isLoadingTrace: false,
      })
    } catch {
      if (get().activeCircuitId !== circuitId) return
      set({ isLoadingTrace: false })
    }
  },

  sendMessage: async (circuitId, message, options) => {
    const trimmed = message.trim()
    if (!trimmed) return

    const optimisticUserMsg: AgentMessage = {
      id: `local-user-${Date.now()}`,
      role: 'user',
      content: trimmed,
      created_at: new Date().toISOString(),
    }

    set((s) => ({
      messages: [...s.messages, optimisticUserMsg],
      isLoading: true,
      error: null,
      errorProvider: null,
      errorModel: null,
      approvalError: null,
      isQuotaExceeded: false,
      activeCircuitId: circuitId,
    }))

    try {
      const res = await agentApi.sendAgentMessage({
        circuit_id: circuitId,
        project_id: options?.projectId,
        circuit_version: options?.circuitVersion,
        message: trimmed,
        thread_id: `circuit_${circuitId}`,
        selected_qubit: options?.selectedQubit ?? null,
        selected_gate_id: options?.selectedGateId ?? null,
      })

      const now = new Date().toISOString()
      const toolMsgs: AgentMessage[] = res.tool_calls.map((tc, idx) => ({
        id: `local-tool-${Date.now()}-${idx}`,
        role: 'tool',
        content: tc.output_summary,
        tool_name: tc.tool_name,
        tool_input: tc.tool_input ?? tc.input_summary,
        tool_output: tc.tool_output ?? tc.output_summary,
        created_at: now,
      }))

      const assistantMsg: AgentMessage = {
        id: `local-assistant-${Date.now()}`,
        role: 'assistant',
        content: res.response,
        created_at: now,
      }

      set((s) => {
        const existingIds = new Set(s.activityEvents.map((e) => e.event_id))
        const mergedEvents = [...s.activityEvents]
        for (const evt of res.activity_events ?? []) {
          if (!existingIds.has(evt.event_id)) {
            mergedEvents.push(evt)
          }
        }
        const pendingMap = new Map(s.pendingApprovals.map((a) => [a.approval_id, a]))
        for (const app of res.pending_approvals ?? []) {
          if (app.status === 'pending') {
            pendingMap.set(app.approval_id, app)
          }
        }
        return {
          messages: [...s.messages, ...toolMsgs, assistantMsg],
          activityEvents: mergedEvents,
          pendingApprovals: Array.from(pendingMap.values()),
          lastReasoningSummary: res.reasoning_summary ?? null,
          isLoading: false,
        }
      })

      get().loadPhase5State(circuitId).catch(() => {})
      if (res.simulation_triggered) {
        useMultiSimStore.getState().loadLatestResult(circuitId).catch(() => {})
      }
    } catch (err) {
      const isQuota =
        err instanceof AgentApiError &&
        (err.status === 429 || err.code === 'quota_exceeded' || err.code.includes('rate_limit'))
      set({
        isLoading: false,
        isQuotaExceeded: isQuota,
        errorProvider: err instanceof AgentApiError ? (err.provider ?? null) : null,
        errorModel: err instanceof AgentApiError ? (err.model ?? null) : null,
        error: err instanceof Error ? err.message : 'Agent request failed',
      })
      get().loadPhase5State(circuitId).catch(() => {})
    }
  },

  clearHistory: async (circuitId) => {
    set({ error: null, errorProvider: null, errorModel: null, isQuotaExceeded: false })
    try {
      await agentApi.clearAgentHistory(circuitId)
      set({ messages: [] })
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to clear history' })
    }
  },

  approveProposal: async (approvalId, reason) => {
    set({ approvalBusyId: approvalId, approvalError: null })
    try {
      const res = await agentApi.approveAction(approvalId, reason)
      set((s) => ({
        approvalBusyId: null,
        pendingApprovals: s.pendingApprovals.filter((a) => a.approval_id !== approvalId),
        resolvedApprovals: [
          res.approval,
          ...s.resolvedApprovals.filter((a) => a.approval_id !== approvalId),
        ],
      }))
      if (res.circuit) {
        useCircuitStore.getState().setCircuit(res.circuit)
        useCircuitStore.getState().validateCircuit().catch(() => {})
      }
      if (res.simulation) {
        useMultiSimStore.getState().setResult(res.simulation)
      }
      const cid = res.approval.circuit_id
      get().loadPhase5State(cid).catch(() => {})
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Approval execution failed'
      set({ approvalBusyId: null, approvalError: msg })
      const cid = get().activeCircuitId
      if (cid) {
        get().loadPhase5State(cid).catch(() => {})
      }
    }
  },

  rejectProposal: async (approvalId, reason) => {
    set({ approvalBusyId: approvalId, approvalError: null })
    try {
      const res = await agentApi.rejectAction(approvalId, reason)
      set((s) => ({
        approvalBusyId: null,
        pendingApprovals: s.pendingApprovals.filter((a) => a.approval_id !== approvalId),
        resolvedApprovals: [
          res.approval,
          ...s.resolvedApprovals.filter((a) => a.approval_id !== approvalId),
        ],
      }))
      const cid = res.approval.circuit_id
      get().loadPhase5State(cid).catch(() => {})
    } catch (err) {
      set({
        approvalBusyId: null,
        approvalError: err instanceof Error ? err.message : 'Rejection failed',
      })
    }
  },

  selectExecution: async (executionId) => {
    set({ isLoadingTrace: true })
    try {
      const detail = await agentApi.getAgentExecutionDetail(executionId)
      set({ selectedExecution: detail, isLoadingTrace: false })
    } catch {
      set({ isLoadingTrace: false })
    }
  },

  appendActivityEvent: (evt) =>
    set((s) => {
      if (s.activityEvents.some((e) => e.event_id === evt.event_id)) return s
      return { activityEvents: [...s.activityEvents, evt] }
    }),

  upsertApproval: (approval) =>
    set((s) => {
      if (approval.status === 'pending') {
        const pending = [
          approval,
          ...s.pendingApprovals.filter((a) => a.approval_id !== approval.approval_id),
        ]
        return { pendingApprovals: pending }
      }
      return {
        pendingApprovals: s.pendingApprovals.filter((a) => a.approval_id !== approval.approval_id),
        resolvedApprovals: [
          approval,
          ...s.resolvedApprovals.filter((a) => a.approval_id !== approval.approval_id),
        ],
      }
    }),

  markApprovalResolved: (approvalId, status, reason) =>
    set((s) => {
      const target = s.pendingApprovals.find((a) => a.approval_id === approvalId)
      if (!target) return s
      const updated: ApprovalRequest = {
        ...target,
        status,
        decision_reason: reason ?? target.decision_reason,
      }
      return {
        pendingApprovals: s.pendingApprovals.filter((a) => a.approval_id !== approvalId),
        resolvedApprovals: [updated, ...s.resolvedApprovals],
      }
    }),

  clearError: () => set({ error: null, errorProvider: null, errorModel: null, isQuotaExceeded: false }),
  clearApprovalError: () => set({ approvalError: null }),

  reset: () =>
    set({
      messages: [],
      activeCircuitId: null,
      isLoading: false,
      isLoadingHistory: false,
      error: null,
      errorProvider: null,
      errorModel: null,
      isQuotaExceeded: false,
      activityEvents: [],
      pendingApprovals: [],
      resolvedApprovals: [],
      executions: [],
      selectedExecution: null,
      lastReasoningSummary: null,
      approvalBusyId: null,
      approvalError: null,
      isLoadingTrace: false,
    }),
}))
