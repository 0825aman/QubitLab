// Agent, Activity, Approval, Traceability & Settings API client — Phase 4 & 5.
// Credentials remain strictly server-side; API keys are never transmitted here.

import type {
  AgentActivityEvent,
  AgentChatRequest,
  AgentChatResponse,
  AgentExecutionDetail,
  AgentHistoryResponse,
  ApprovalDecisionResponse,
  ApprovalRequest,
  ClearHistoryResponse,
  LLMHealthCheck,
  PublicSettings,
  TokenUsageSummary,
} from '../types/agent'
import { apiUrl } from './base'

const BASE = apiUrl('/api/v1')

export class AgentApiError extends Error {
  status: number
  code: string
  provider?: string
  model?: string

  constructor(
    message: string,
    status: number,
    code = 'AGENT_ERROR',
    provider?: string,
    model?: string,
  ) {
    super(message)
    this.name = 'AgentApiError'
    this.status = status
    this.code = code
    this.provider = provider
    this.model = model
  }
}

async function parseError(res: Response): Promise<never> {
  const body = (await res.json().catch(() => ({}))) as {
    detail?: {
      message?: string
      error?: string
      code?: string
      provider?: string
      model?: string
    } | string
    message?: string
    error?: string
  }
  if (body?.detail && typeof body.detail === 'object') {
    throw new AgentApiError(
      body.detail.message ?? `HTTP ${res.status}`,
      res.status,
      body.detail.code ?? body.detail.error ?? 'AGENT_ERROR',
      body.detail.provider,
      body.detail.model,
    )
  }
  const msg =
    (typeof body?.detail === 'string' ? body.detail : undefined) ??
    body?.message ??
    body?.error ??
    `HTTP ${res.status}`
  throw new AgentApiError(msg, res.status)
}

export async function ensureSession(): Promise<{ session_id: string }> {
  const res = await fetch(`${BASE}/settings/session`, {
    method: 'POST',
    credentials: 'include',
  })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<{ session_id: string }>
}

export async function sendAgentMessage(
  request: AgentChatRequest,
): Promise<AgentChatResponse> {
  const res = await fetch(`${BASE}/agent/chat`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<AgentChatResponse>
}

export async function getAgentHistory(
  circuitId: string,
  limit = 20,
): Promise<AgentHistoryResponse> {
  const res = await fetch(`${BASE}/agent/history/${circuitId}?limit=${limit}`, {
    credentials: 'include',
  })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<AgentHistoryResponse>
}

export async function clearAgentHistory(
  circuitId: string,
): Promise<ClearHistoryResponse> {
  const res = await fetch(`${BASE}/agent/history/${circuitId}`, {
    method: 'DELETE',
    credentials: 'include',
  })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<ClearHistoryResponse>
}

export async function getAgentActivity(
  circuitId: string,
  executionId?: string,
  limit = 100,
): Promise<{ circuit_id: string; total: number; items: AgentActivityEvent[] }> {
  const qs = executionId
    ? `execution_id=${encodeURIComponent(executionId)}&limit=${limit}`
    : `limit=${limit}`
  const res = await fetch(`${BASE}/agent/activity/${circuitId}?${qs}`, {
    credentials: 'include',
  })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<{ circuit_id: string; total: number; items: AgentActivityEvent[] }>
}

export async function listAgentExecutions(
  circuitId: string,
  limit = 25,
): Promise<{ circuit_id: string; total: number; items: AgentExecutionDetail[] }> {
  const res = await fetch(`${BASE}/agent/executions/${circuitId}?limit=${limit}`, {
    credentials: 'include',
  })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<{ circuit_id: string; total: number; items: AgentExecutionDetail[] }>
}

export async function getAgentExecutionDetail(
  executionId: string,
): Promise<AgentExecutionDetail> {
  const res = await fetch(`${BASE}/agent/executions/detail/${executionId}`, {
    credentials: 'include',
  })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<AgentExecutionDetail>
}

export async function listApprovals(
  circuitId: string,
  status?: string,
): Promise<{ circuit_id: string; current_version: number; items: ApprovalRequest[] }> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : ''
  const res = await fetch(`${BASE}/agent/approvals/${circuitId}${qs}`, {
    credentials: 'include',
  })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<{ circuit_id: string; current_version: number; items: ApprovalRequest[] }>
}

export async function approveAction(
  approvalId: string,
  reason?: string,
): Promise<ApprovalDecisionResponse> {
  const res = await fetch(`${BASE}/agent/approvals/${approvalId}/approve`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<ApprovalDecisionResponse>
}

export async function rejectAction(
  approvalId: string,
  reason?: string,
): Promise<ApprovalDecisionResponse> {
  const res = await fetch(`${BASE}/agent/approvals/${approvalId}/reject`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<ApprovalDecisionResponse>
}

export async function getPublicSettings(): Promise<PublicSettings> {
  const res = await fetch(`${BASE}/settings`, { credentials: 'include' })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<PublicSettings>
}

export async function getLLMTokenUsage(): Promise<TokenUsageSummary> {
  const res = await fetch(`${BASE}/settings/llm/usage`, { credentials: 'include' })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<TokenUsageSummary>
}

export async function checkLLMHealth(
  provider?: string,
  model?: string,
): Promise<LLMHealthCheck> {
  const hasCandidate = Boolean(provider || model)
  const res = await fetch(`${BASE}/settings/llm/check`, {
    method: 'POST',
    credentials: 'include',
    ...(hasCandidate
      ? {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider, model }),
        }
      : {}),
  })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<LLMHealthCheck>
}

export async function updateLLMSettings(
  provider: string,
  model?: string,
): Promise<PublicSettings> {
  const res = await fetch(`${BASE}/settings/llm`, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider, model }),
  })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<PublicSettings>
}

export async function resetLLMSettings(): Promise<PublicSettings> {
  const res = await fetch(`${BASE}/settings/llm`, {
    method: 'DELETE',
    credentials: 'include',
  })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<PublicSettings>
}

export async function updateSimulationSettings(
  autoSimulateThreshold: number,
): Promise<PublicSettings> {
  const res = await fetch(`${BASE}/settings/simulation`, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ auto_simulate_threshold: autoSimulateThreshold }),
  })
  if (!res.ok) return parseError(res)
  return res.json() as Promise<PublicSettings>
}
