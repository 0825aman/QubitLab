// Phase 4 & Phase 5 Agent, Activity, Approval, and Traceability types.
// Credentials are strictly server-side; API keys are never represented here.

import type { Circuit, ValidationResult } from './circuit'
import type { SimulationResult } from './simulation'

export interface ToolCallRecord {
  tool_name: string
  input_summary: string
  output_summary: string
  tool_input?: unknown
  tool_output?: unknown
  status?: 'success' | 'error'
  duration_ms?: number | null
}

export interface AgentMessage {
  id: string
  role: 'user' | 'assistant' | 'tool'
  content: string | null
  tool_name?: string | null
  tool_input?: unknown
  tool_output?: unknown
  is_summary?: boolean
  created_at: string
}

export interface AgentActivityEvent {
  event_id: string
  execution_id: string
  circuit_id: string
  event_type: string
  title: string
  status: 'running' | 'completed' | 'failed' | 'awaiting_approval' | 'rejected' | 'invalidated'
  description: string
  tool_name?: string | null
  duration_ms?: number | null
  circuit_version?: number | null
  operation_id?: string | null
  details?: Record<string, unknown> | null
  created_at: string
}

export interface DiffGateSummary {
  gate_id: string
  type: string
  step: number
  targets: string[]
  controls: string[]
  parameters: Record<string, number>
  description?: string
}

export interface ModifiedGateDiff {
  gate_id: string
  before: DiffGateSummary
  after: DiffGateSummary
  wiring_changed: boolean
  parameter_changes: {
    parameter: string
    before: number | null
    after: number | null
    delta: number | null
  }[]
  changes: string[]
  description: string
}

export interface CircuitDiff {
  circuit_id?: string
  from_version: number
  to_version: number
  summary: string
  name_changed: { before: string; after: string } | null
  qubit_changes: {
    added: { qubit_id: string; index: number; label: string; initial_state: string }[]
    removed: { qubit_id: string; index: number; label: string; initial_state: string }[]
    reconfigured: { qubit_id: string; changes: string[] }[]
  }
  added_gates: DiffGateSummary[]
  removed_gates: DiffGateSummary[]
  modified_gates: ModifiedGateDiff[]
  stats: {
    total_changes: number
    added_count: number
    removed_count: number
    modified_count: number
    qubit_change_count: number
    gate_count_before: number
    gate_count_after: number
    qubit_count_before: number
    qubit_count_after: number
  }
}

export interface ApprovalRequest {
  approval_id: string
  execution_id: string
  circuit_id: string
  project_id: string
  operation_type: string
  risk_level?: 'standard' | 'elevated' | 'destructive'
  summary: string
  base_version: number
  status: 'pending' | 'executing' | 'approved' | 'rejected' | 'invalidated' | 'failed'
  is_stale: boolean
  operations: Record<string, unknown>[]
  proposed_circuit: Circuit
  diff: CircuitDiff
  validation: ValidationResult
  consequences: string[]
  decision_reason?: string | null
  applied_version?: number | null
  simulation_id?: string | null
  created_at: string
  decided_at?: string | null
}

export interface AgentExecutionDetail {
  execution_id: string
  circuit_id: string
  project_id: string
  thread_id: string
  checkpoint_ref?: string | null
  status: string
  user_message: string
  assistant_message?: string | null
  reasoning_summary?: string | null
  provider?: string | null
  model?: string | null
  tokens_used: number
  latency_ms: number
  circuit_version_start: number
  circuit_version_end?: number | null
  simulation_id?: string | null
  nodes_visited: string[]
  tool_calls: ToolCallRecord[]
  validation_summary?: ValidationResult | null
  error_message?: string | null
  created_at: string
  completed_at?: string | null
  activity_events?: AgentActivityEvent[]
  approvals?: ApprovalRequest[]
}

export interface ApprovalDecisionResponse {
  approval: ApprovalRequest
  circuit?: Circuit
  simulation?: SimulationResult | null
  validation?: ValidationResult
  circuit_version?: number
}

export interface AgentChatRequest {
  circuit_id: string
  project_id?: string
  circuit_version?: number
  message: string
  thread_id?: string
  selected_qubit?: string | null
  selected_gate_id?: string | null
}

export interface AgentChatResponse {
  thread_id: string
  circuit_id: string
  circuit_version: number
  response: string
  tool_calls: ToolCallRecord[]
  tokens_used: number
  provider: string
  model: string
  latency_ms: number
  simulation_triggered: boolean
  execution_id?: string | null
  reasoning_summary?: string | null
  pending_approvals?: ApprovalRequest[]
  activity_events?: AgentActivityEvent[]
}

export interface AgentHistoryResponse {
  circuit_id: string
  thread_id: string
  messages: AgentMessage[]
}

export interface ClearHistoryResponse {
  circuit_id: string
  thread_id: string
  deleted_count: number
}

export interface LLMModelOption {
  id: string
  label: string
}

export interface QuantumModelCardProfile {
  runtime_role: string
  deployment_scope: string
  tool_calling_rating: string
  tool_calling_note: string
  math_formatting_rating: string
  math_formatting_note: string
  latency_quota_profile: string
  best_quantum_tasks: string
  trust_caveat: string
}

export interface LLMProviderOption {
  provider: string
  label: string
  description: string
  default_model: string
  configured: boolean
  models: LLMModelOption[]
  quantum_profile?: QuantumModelCardProfile | null
}

export interface GuardrailPosture {
  enabled: boolean
  prompt_injection_blocking: boolean
  cross_circuit_isolation: boolean
  human_in_the_loop_required: boolean
  secret_dlp_redaction: boolean
  quantum_grounding_checks: boolean
  markdown_xss_sanitization: boolean
  max_output_tokens: number
  max_tool_calls_per_turn: number
  max_staged_ops_per_turn: number
  max_circuit_qubits: number
  max_circuit_gates: number
  max_circuit_step: number
}

export interface ModelTokenUsage {
  id: string
  label: string
  tokens_used: number
  requests_used: number
  provider_token_limit: number | null
  share_of_provider_pct: number
}

export interface ProviderTokenUsage {
  provider: string
  label: string
  configured: boolean
  tokens_used: number
  token_limit: number | null
  remaining_tokens: number | null
  utilization_pct: number
  requests_used: number
  request_limit: number
  is_exhausted: boolean
  quota_scope: string
  models: ModelTokenUsage[]
}

export interface UserHourlyUsage {
  requests_used: number
  request_limit: number
}

export interface TokenUsageSummary {
  window: string
  resets_at: string
  user_hourly: UserHourlyUsage
  providers: ProviderTokenUsage[]
}

export interface PublicSettings {
  llm_provider: string
  llm_model: string
  default_llm_provider?: string
  default_llm_model?: string
  agent_enabled: boolean
  auto_simulate_threshold: number
  simulation_debounce_ms: number
  configured_providers: string[]
  available_llms?: LLMProviderOption[]
  guardrails?: GuardrailPosture
  token_usage?: TokenUsageSummary | null
  max_requests_per_user_per_hour: number
  max_requests_per_day_global: number
}

export interface LLMHealthCheck {
  provider: string
  reachable: boolean
  model: string
  latency_ms: number
  message: string
}
