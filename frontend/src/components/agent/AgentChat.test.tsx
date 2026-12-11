import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import AgentChat from './AgentChat'
import ApprovalCard from './ApprovalCard'
import MarkdownContent from './MarkdownContent'
import MessageBubble from './MessageBubble'
import ToolCallCard from './ToolCallCard'
import SettingsPanel from '../settings/SettingsPanel'
import { useCircuitStore } from '../../store/circuitStore'
import { useAgentStore } from '../../store/agentStore'
import { useSettingsStore } from '../../store/settingsStore'
import * as agentApi from '../../api/agentApi'
import type { Circuit } from '../../types/circuit'

const MOCK_CIRCUIT: Circuit = {
  circuit_id: 'c-123',
  project_id: 'p-1',
  name: 'Bell State',
  version: 3,
  created_at: '2026-12-02T00:00:00Z',
  updated_at: '2026-12-02T00:00:00Z',
  num_qubits: 2,
  qubits: [
    { id: 'q0', index: 0, label: 'q[0]', initial_state: '|0>' },
    { id: 'q1', index: 1, label: 'q[1]', initial_state: '|0>' },
  ],
  gates: [],
  measurements: [],
  metadata: { author: 'user', tags: [], description: '' },
}

describe('Phase 4 AgentChat & SettingsPanel', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useCircuitStore.setState({ circuit: MOCK_CIRCUIT, validationIssues: [] })
    useAgentStore.getState().reset()
    useSettingsStore.setState({
      settings: {
        llm_provider: 'groq',
        llm_model: 'qwen/qwen3.8-27b',
        agent_enabled: true,
        auto_simulate_threshold: 5,
        simulation_debounce_ms: 500,
        configured_providers: ['groq'],
        max_requests_per_user_per_hour: 10,
        max_requests_per_day_global: 50,
      },
      healthCheck: null,
      isLoadingSettings: false,
      isCheckingHealth: false,
      error: null,
    })
  })

  it('loads history and sends a message with tool call display', async () => {
    vi.spyOn(agentApi, 'getAgentHistory').mockResolvedValue({
      circuit_id: 'c-123',
      thread_id: 'circuit_c-123',
      messages: [],
    })
    vi.spyOn(agentApi, 'sendAgentMessage').mockResolvedValue({
      thread_id: 'circuit_c-123',
      circuit_id: 'c-123',
      circuit_version: 3,
      response: 'This circuit prepares a Bell state.',
      tool_calls: [
        {
          tool_name: 'inspect_circuit',
          input_summary: 'circuit_id=c-123',
          output_summary: '2 qubits, 2 gates',
          tool_input: { circuit_id: 'c-123' },
          tool_output: { num_qubits: 2, num_gates: 2 },
          status: 'success',
        },
      ],
      tokens_used: 180,
      provider: 'groq',
      model: 'qwen/qwen3.8-27b',
      latency_ms: 210,
      simulation_triggered: false,
    })

    render(<AgentChat />)

    const input = await screen.findByLabelText('Ask AI agent')
    fireEvent.change(input, { target: { value: 'What does my circuit do?' } })
    fireEvent.click(screen.getByRole('button', { name: /send/i }))

    await waitFor(() => {
      expect(screen.getByText('This circuit prepares a Bell state.')).toBeInTheDocument()
    })
    expect(screen.getByText('inspect_circuit')).toBeInTheDocument()
  })

  it('displays graceful quota message on 429 error', async () => {
    vi.spyOn(agentApi, 'getAgentHistory').mockResolvedValue({
      circuit_id: 'c-123',
      thread_id: 'circuit_c-123',
      messages: [],
    })
    vi.spyOn(agentApi, 'sendAgentMessage').mockRejectedValue(
      new agentApi.AgentApiError(
        'AI assistance is temporarily unavailable. The request quota has been reached.',
        429,
        'user_rate_limit_exceeded',
      ),
    )

    render(<AgentChat />)

    const input = await screen.findByLabelText('Ask AI agent')
    fireEvent.change(input, { target: { value: 'Hello' } })
    fireEvent.click(screen.getByRole('button', { name: /send/i }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/request quota has been reached/i)
  })

  it('toggles ToolCallCard details on click', () => {
    render(
      <ToolCallCard
        message={{
          id: 't1',
          role: 'tool',
          content: '2 qubits, 2 gates',
          tool_name: 'inspect_circuit',
          tool_input: { circuit_id: 'c-123' },
          tool_output: { num_qubits: 2 },
          created_at: '2026-12-02T00:00:00Z',
        }}
      />,
    )

    expect(screen.queryByText('Input')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByText('Input')).toBeInTheDocument()
    expect(screen.getByText('Output')).toBeInTheDocument()
  })

  it('renders read-only SettingsPanel without API key fields and runs health check', async () => {
    vi.spyOn(agentApi, 'getPublicSettings').mockResolvedValue({
      llm_provider: 'groq',
      llm_model: 'qwen/qwen3.8-27b',
      agent_enabled: true,
      auto_simulate_threshold: 5,
      simulation_debounce_ms: 500,
      configured_providers: ['groq'],
      max_requests_per_user_per_hour: 10,
      max_requests_per_day_global: 50,
    })
    vi.spyOn(agentApi, 'checkLLMHealth').mockResolvedValue({
      provider: 'groq',
      reachable: true,
      model: 'qwen/qwen3.8-27b',
      latency_ms: 145,
      message: 'Groq API is reachable.',
    })

    render(<SettingsPanel isOpen={true} onClose={() => {}} />)

    expect(await screen.findByText('groq')).toBeInTheDocument()
    expect(screen.getByText('qwen/qwen3.8-27b')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText(/api key/i)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /check connection/i }))
    await waitFor(() => {
      expect(screen.getByText(/145 ms/i)).toBeInTheDocument()
    })
    expect(screen.getByText(/Groq API is reachable/i)).toBeInTheDocument()
  })

  it('renders assistant Markdown headings, GFM tables, KaTeX equations, code blocks, and copy control cleanly', () => {
    const richMarkdown = [
      'Your circuit prepares a deterministic separable state.',
      '',
      '| Step | Gate | Target qubit | Effect |',
      '|------|------|--------------|--------|',
      '| 0 | **Z** | `q0` | Flips phase of $|0\\rangle \\to -|0\\rangle$ cleanly. |',
      '| 0 | **X** | `q1` | Rotates \\|0⟩ to \\|1⟩. |',
      '',
      '### Final state of the whole system',
      '',
      '\\[',
      '\\boxed{|\\psi\\rangle = -i\\,|00\\rangle}',
      '\\]',
      '',
      'Inline check \\(|00\\rangle\\) has probability **1.0**.',
      '',
      '```python',
      'qc.z(0)',
      'qc.x(1)',
      '```',
    ].join('\n')

    const { container } = render(
      <MessageBubble
        message={{
          id: 'm-rich',
          role: 'assistant',
          content: richMarkdown,
          created_at: '2026-12-04T00:00:00Z',
        }}
      />,
    )

    expect(screen.getByRole('heading', { name: 'Final state of the whole system' })).toBeInTheDocument()
    const table = screen.getByRole('table')
    expect(table).toBeInTheDocument()
    // Ensure table header + 2 data rows rendered cleanly without cell pipe-splitting
    expect(screen.getAllByRole('columnheader')).toHaveLength(4)
    expect(screen.getAllByRole('row')).toHaveLength(3)

    // Ensure KaTeX display & inline math rendered (no raw \[ or \] leftover)
    expect(container.querySelector('.katex-display')).not.toBeNull()
    expect(container.querySelectorAll('.katex').length).toBeGreaterThanOrEqual(2)
    expect(container.textContent).not.toContain('\\[')
    expect(container.textContent).not.toContain('\\]')

    // Ensure fenced code block header and copy buttons work cleanly
    expect(screen.getByText('python')).toBeInTheDocument()
    expect(screen.getByText(/qc\.z\(0\)/)).toBeInTheDocument()

    const copyButtons = screen.getAllByRole('button', { name: 'Copy' })
    expect(copyButtons.length).toBe(2)
    fireEvent.click(copyButtons[0])
    expect(screen.getByRole('button', { name: 'Copied ✓' })).toBeInTheDocument()
  })

  it('shows provider context on quota error and clears stale quota alert when switching LLM', async () => {
    vi.spyOn(agentApi, 'getAgentHistory').mockResolvedValue({
      circuit_id: 'c-123',
      thread_id: 'circuit_c-123',
      messages: [],
    })
    vi.spyOn(agentApi, 'sendAgentMessage').mockRejectedValue(
      new agentApi.AgentApiError(
        'AI assistance is temporarily unavailable. The request quota has been reached.',
        429,
        'global_token_budget_exceeded',
        'groq',
        'qwen/qwen3.8-27b',
      ),
    )
    vi.spyOn(agentApi, 'updateLLMSettings').mockResolvedValue({
      llm_provider: 'openrouter',
      llm_model: 'qwen/qwen-2.5-72b-instruct',
      agent_enabled: true,
      auto_simulate_threshold: 5,
      simulation_debounce_ms: 500,
      configured_providers: ['groq', 'openrouter'],
      max_requests_per_user_per_hour: 10,
      max_requests_per_day_global: 50,
    })

    render(<AgentChat />)

    const input = await screen.findByLabelText('Ask AI agent')
    fireEvent.change(input, { target: { value: 'Hello' } })
    fireEvent.click(screen.getByRole('button', { name: /send/i }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('[groq · qwen/qwen3.8-27b]')
    expect(alert).toHaveTextContent(/request quota has been reached/i)

    await useSettingsStore.getState().updateLLM('openrouter', 'qwen/qwen-2.5-72b-instruct')

    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })
  })

  it('neutralizes unsafe Markdown links/images, warns on destructive approvals, and shows Guardrails badge', () => {
    const { container } = render(
      <MarkdownContent content={'[bad](javascript:alert(1)) ![px](https://evil.com/px.png)'} />,
    )
    expect(container.querySelector('a')).toBeNull()
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByText(/External image blocked: px/i)).toBeInTheDocument()

    render(
      <ApprovalCard
        approval={{
          approval_id: 'ap-destr',
          execution_id: 'ex-1',
          circuit_id: 'c-123',
          project_id: 'p-1',
          operation_type: 'clear_circuit',
          risk_level: 'destructive',
          summary: 'Clear all gates',
          base_version: 3,
          status: 'pending',
          is_stale: false,
          operations: [{ action: 'clear_circuit' }],
          proposed_circuit: MOCK_CIRCUIT,
          diff: {
            from_version: 3,
            to_version: 4,
            summary: 'Removed 2 gates',
            name_changed: null,
            qubit_changes: { added: [], removed: [], reconfigured: [] },
            added_gates: [],
            removed_gates: [],
            modified_gates: [],
            stats: {
              total_changes: 2,
              added_count: 0,
              removed_count: 2,
              modified_count: 0,
              qubit_change_count: 0,
              gate_count_before: 2,
              gate_count_after: 0,
              qubit_count_before: 2,
              qubit_count_after: 2,
            },
          },
          validation: { is_valid: true, errors: [], warnings: [] },
          consequences: ['Removes all gates.'],
          created_at: '2026-12-12T00:00:00Z',
        }}
        currentCircuitVersion={3}
        onApprove={() => {}}
        onReject={() => {}}
      />,
    )
    expect(screen.getByText('Destructive')).toBeInTheDocument()
    expect(screen.getByText(/High-impact destructive operation/i)).toBeInTheDocument()

    vi.spyOn(agentApi, 'getAgentHistory').mockResolvedValue({
      circuit_id: 'c-123',
      thread_id: 'circuit_c-123',
      messages: [],
    })
    render(<AgentChat />)
    expect(screen.getByText('Guardrails On')).toBeInTheDocument()
  })

  it('renders an info ("i") button on each guardrail in SettingsPanel and toggles explanation details', async () => {
    vi.spyOn(agentApi, 'getPublicSettings').mockResolvedValue({
      llm_provider: 'groq',
      llm_model: 'qwen/qwen3.8-27b',
      agent_enabled: true,
      auto_simulate_threshold: 5,
      simulation_debounce_ms: 500,
      configured_providers: ['groq'],
      max_requests_per_user_per_hour: 10,
      max_requests_per_day_global: 50,
      guardrails: {
        enabled: true,
        prompt_injection_blocking: true,
        cross_circuit_isolation: true,
        human_in_the_loop_required: true,
        secret_dlp_redaction: true,
        quantum_grounding_checks: true,
        markdown_xss_sanitization: true,
        max_output_tokens: 2048,
        max_tool_calls_per_turn: 5,
        max_staged_ops_per_turn: 25,
        max_circuit_qubits: 12,
        max_circuit_gates: 500,
        max_circuit_step: 200,
      },
    })

    render(<SettingsPanel isOpen={true} onClose={() => {}} />)

    const infoLabels = [
      'Explain Prompt Injection Block guardrail',
      'Explain Secret DLP Redaction guardrail',
      'Explain Cross-Circuit Isolation guardrail',
      'Explain Approval Gate guardrail',
      'Explain Physics Grounding guardrail',
      'Explain XSS / Markdown Guard guardrail',
    ]

    for (const label of infoLabels) {
      expect(await screen.findByRole('button', { name: label })).toBeInTheDocument()
    }

    const injBtn = screen.getByRole('button', { name: 'Explain Prompt Injection Block guardrail' })
    fireEvent.click(injBtn)
    expect(screen.getByRole('region', { name: 'Prompt Injection Block details' })).toHaveTextContent(
      /How it works:/i,
    )
    expect(screen.getByRole('region', { name: 'Prompt Injection Block details' })).toHaveTextContent(
      /Use in QubitLab:/i,
    )

    // Clicking another guardrail switches the open explanation cleanly
    const physicsBtn = screen.getByRole('button', { name: 'Explain Physics Grounding guardrail' })
    fireEvent.click(physicsBtn)
    expect(screen.getByRole('region', { name: 'Physics Grounding details' })).toHaveTextContent(
      /Qiskit Aer simulation/i,
    )

    // Clicking Close closes the explanation box
    fireEvent.click(screen.getByRole('button', { name: 'Close guardrail explanation' }))
    expect(screen.queryByRole('region', { name: 'Physics Grounding details' })).not.toBeInTheDocument()
  })

  it('displays per-provider and per-model token exhaustion stats in AI Agent tab and switches models cleanly', async () => {
    const richSettings = {
      llm_provider: 'groq',
      llm_model: 'qwen/qwen3.8-27b',
      agent_enabled: true,
      auto_simulate_threshold: 5,
      simulation_debounce_ms: 500,
      configured_providers: ['groq', 'openrouter'],
      available_llms: [
        {
          provider: 'groq',
          label: 'Groq Cloud',
          description: 'Groq LPU',
          default_model: 'qwen/qwen3.8-27b',
          configured: true,
          models: [
            { id: 'qwen/qwen3.8-27b', label: 'Qwen 3.8 27B (Default)' },
            { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B (High Free Quota)' },
          ],
        },
        {
          provider: 'openrouter',
          label: 'OpenRouter',
          description: 'OpenRouter',
          default_model: 'qwen/qwen-2.5-72b-instruct',
          configured: true,
          models: [
            { id: 'qwen/qwen-2.5-72b-instruct', label: 'Qwen 2.5 72B Instruct' },
          ],
        },
      ],
      token_usage: {
        window: 'utc_daily',
        resets_at: '2026-12-13T00:00:00Z',
        user_hourly: { requests_used: 4, request_limit: 10 },
        providers: [
          {
            provider: 'groq',
            label: 'Groq Cloud',
            configured: true,
            tokens_used: 200000,
            token_limit: 200000,
            remaining_tokens: 0,
            utilization_pct: 100.0,
            requests_used: 6,
            request_limit: 50,
            is_exhausted: true,
            quota_scope: 'provider_daily_utc',
            models: [
              {
                id: 'qwen/qwen3.8-27b',
                label: 'Qwen 3.8 27B (Default)',
                tokens_used: 150000,
                requests_used: 4,
                provider_token_limit: 200000,
                share_of_provider_pct: 75.0,
              },
              {
                id: 'openai/gpt-oss-20b',
                label: 'GPT-OSS 20B (High Free Quota)',
                tokens_used: 50000,
                requests_used: 2,
                provider_token_limit: 200000,
                share_of_provider_pct: 25.0,
              },
            ],
          },
          {
            provider: 'openrouter',
            label: 'OpenRouter',
            configured: true,
            tokens_used: 0,
            token_limit: 200000,
            remaining_tokens: 200000,
            utilization_pct: 0.0,
            requests_used: 0,
            request_limit: 50,
            is_exhausted: false,
            quota_scope: 'provider_daily_utc',
            models: [
              {
                id: 'qwen/qwen-2.5-72b-instruct',
                label: 'Qwen 2.5 72B Instruct',
                tokens_used: 0,
                requests_used: 0,
                provider_token_limit: 200000,
                share_of_provider_pct: 0.0,
              },
            ],
          },
        ],
      },
      max_requests_per_user_per_hour: 10,
      max_requests_per_day_global: 50,
    }
    useSettingsStore.setState({ settings: richSettings })
    vi.spyOn(agentApi, 'getPublicSettings').mockResolvedValue(richSettings)
    vi.spyOn(agentApi, 'getAgentHistory').mockResolvedValue({
      circuit_id: 'c-123',
      thread_id: 'circuit_c-123',
      messages: [],
    })
    const switchSpy = vi.spyOn(agentApi, 'updateLLMSettings').mockResolvedValue({
      ...richSettings,
      llm_provider: 'openrouter',
      llm_model: 'qwen/qwen-2.5-72b-instruct',
    })

    render(<AgentChat />)

    const pill = screen.getByTestId('agent-token-quota-pill')
    expect(pill).toHaveTextContent('200.0K / 200.0K tok (100%)')

    fireEvent.click(pill)
    expect(screen.getByLabelText('Quick LLM switcher')).toBeInTheDocument()
    expect(screen.getByText('Exhausted')).toBeInTheDocument()

    const perModelRegion = screen.getByLabelText('Per-model token usage')
    expect(perModelRegion).toHaveTextContent(/150,000 tok used/i)
    expect(perModelRegion).toHaveTextContent(/75\.0% of 200\.0K limit/i)

    fireEvent.click(screen.getByRole('button', { name: 'openrouter' }))
    expect(screen.getByLabelText('Per-model token usage')).toHaveTextContent(/0 tok used/i)

    fireEvent.click(screen.getByRole('button', { name: 'Use' }))
    await waitFor(() => {
      expect(switchSpy).toHaveBeenCalledWith('openrouter', 'qwen/qwen-2.5-72b-instruct')
    })
  })
})
