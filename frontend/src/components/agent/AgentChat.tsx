/**
 * AgentChat — Phase 4 & Phase 5 context-aware LangGraph AI assistant chat panel.
 *
 * Supports read-only inspection AND staged write proposals guarded by explicit
 * inline human-in-the-loop approval cards, plus safe reasoning summary display.
 */

import { useEffect, useState } from 'react'
import { useAgentStore } from '../../store/agentStore'
import { useCircuitStore } from '../../store/circuitStore'
import { useMultiSimStore } from '../../store/multiSimStore'
import { useProjectStore } from '../../store/projectStore'
import { useSettingsStore } from '../../store/settingsStore'
import { useUIStore } from '../../store/uiStore'
import { resolveProviderOptions } from '../../utils/llmCatalog'
import AgentInputBar from './AgentInputBar'
import ApprovalCard from './ApprovalCard'
import MessageList from './MessageList'

export default function AgentChat() {
  const circuit = useCircuitStore((s) => s.circuit)
  const activeProjectDetail = useProjectStore((s) => s.activeProjectDetail)
  const { selectedGateId, selectedQubitId } = useUIStore()
  const selectedQubitIndex = useMultiSimStore((s) => s.selectedQubitIndex)
  const { settings, isUpdatingLLM, fetchSettings, updateLLM } = useSettingsStore()

  const {
    messages,
    isLoading,
    isLoadingHistory,
    error,
    errorProvider,
    errorModel,
    isQuotaExceeded,
    pendingApprovals,
    lastReasoningSummary,
    approvalBusyId,
    approvalError,
    loadHistory,
    sendMessage,
    clearHistory,
    approveProposal,
    rejectProposal,
    clearError,
    clearApprovalError,
    reset: resetAgent,
  } = useAgentStore()

  const [showSummary, setShowSummary] = useState(false)
  const [showLLMSwitcher, setShowLLMSwitcher] = useState(false)
  const [pickerProvider, setPickerProvider] = useState('')
  const [pickerModel, setPickerModel] = useState('')
  const circuitId = circuit?.circuit_id ?? null

  useEffect(() => {
    if (!settings) {
      fetchSettings().catch(() => {})
    }
  }, [settings, fetchSettings])

  useEffect(() => {
    if (!settings) return
    setPickerProvider(settings.llm_provider)
    setPickerModel(settings.llm_model)
  }, [settings])

  useEffect(() => {
    if (circuitId) {
      loadHistory(circuitId).catch(() => {})
    } else {
      resetAgent()
    }
  }, [circuitId, loadHistory, resetAgent])

  const effectiveSelectedQubit =
    selectedQubitId ?? circuit?.qubits[selectedQubitIndex]?.id ?? null

  const handleSend = (text: string) => {
    if (!circuit) return
    sendMessage(circuit.circuit_id, text, {
      projectId: circuit.project_id,
      circuitVersion: circuit.version,
      selectedQubit: effectiveSelectedQubit,
      selectedGateId,
    }).catch(() => {})
  }

  const handleClear = () => {
    if (!circuit || isLoading) return
    clearHistory(circuit.circuit_id).catch(() => {})
  }

  const providerOptions = settings ? resolveProviderOptions(settings) : []
  const activePickerOption =
    providerOptions.find((o) => o.provider === pickerProvider) ?? providerOptions[0]

  const handleToggleLLMSwitcher = () => {
    if (!showLLMSwitcher && settings) {
      setPickerProvider(settings.llm_provider)
      setPickerModel(settings.llm_model)
    }
    setShowLLMSwitcher((prev) => !prev)
  }

  const handleQuickSwitchLLM = async (provider: string, model: string) => {
    if (!provider || !model) return
    try {
      await updateLLM(provider, model)
      setShowLLMSwitcher(false)
    } catch {
      // store records actionable error banner
    }
  }

  return (
    <div className="flex flex-col h-full bg-ql-bg overflow-hidden">
      {/* Header strip */}
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-ql-border bg-ql-surface shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-ql-text">AI Agent</span>
          {activeProjectDetail && (
            <span
              className="text-[10px] font-mono text-ql-accent px-1.5 py-0.5 rounded bg-ql-accent/10 border border-ql-accent/30 truncate max-w-[120px]"
              title={`Scoped to project: ${activeProjectDetail.project.name}`}
            >
              {activeProjectDetail.project.name}
            </span>
          )}
          {settings && (
            <button
              type="button"
              onClick={handleToggleLLMSwitcher}
              aria-expanded={showLLMSwitcher}
              title="Switch AI provider or model"
              className="text-[10px] font-mono text-ql-text px-2 py-0.5 rounded bg-ql-surface-2 border border-ql-border hover:border-ql-accent truncate flex items-center gap-1"
            >
              <span className="truncate">
                {settings.llm_provider} · {settings.llm_model}
              </span>
              <span aria-hidden="true" className="text-ql-accent">
                ▾
              </span>
            </button>
          )}
          <span className="text-[10px] text-ql-text-muted/70 hidden sm:inline">
            Approval-guarded assistant
          </span>
          <span
            className="text-[10px] font-mono text-ql-green px-1.5 py-0.5 rounded bg-ql-green/10 border border-ql-green/30 hidden md:inline"
            title="Active AI Guardrails: prompt-injection blocking, secret/DLP redaction, cross-circuit tool isolation, bounded resources, quantum physics grounding, and human approval gate."
          >
            Guardrails On
          </span>
          {lastReasoningSummary && (
            <button
              type="button"
              onClick={() => setShowSummary((v) => !v)}
              className="px-1.5 py-0.5 rounded text-[10px] border border-ql-border bg-ql-surface-2 text-ql-accent hover:border-ql-accent"
            >
              {showSummary ? 'Hide Summary' : 'Reasoning Summary'}
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={handleClear}
          disabled={!circuit || isLoading || messages.length === 0}
          className="nav-btn text-[11px] py-0.5 px-2"
          title="Clear conversation history for this circuit"
        >
          Clear
        </button>
      </div>

      {/* Inline quick LLM provider & model switcher */}
      {showLLMSwitcher && settings && activePickerOption && (
        <div
          aria-label="Quick LLM switcher"
          className="px-3 py-2 border-b border-ql-border bg-ql-surface-2 space-y-2 text-[11px] shrink-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {providerOptions.map((opt) => {
                const selected = pickerProvider === opt.provider
                return (
                  <button
                    key={opt.provider}
                    type="button"
                    disabled={!opt.configured || isUpdatingLLM}
                    onClick={() => {
                      setPickerProvider(opt.provider)
                      setPickerModel(
                        opt.provider === settings.llm_provider
                          ? settings.llm_model
                          : opt.default_model,
                      )
                    }}
                    title={
                      opt.configured
                        ? opt.label
                        : `${opt.label} requires server API key configuration`
                    }
                    className={`px-2 py-0.5 rounded border font-mono text-[10px] ${
                      selected
                        ? 'border-ql-accent bg-ql-accent/15 text-ql-accent font-semibold'
                        : opt.configured
                          ? 'border-ql-border bg-ql-bg text-ql-text hover:border-ql-border-2'
                          : 'border-ql-border/50 bg-ql-bg/50 text-ql-text-muted opacity-50 cursor-not-allowed'
                    }`}
                  >
                    {opt.provider}
                  </button>
                )
              })}
            </div>

            <div className="flex items-center gap-1.5">
              <select
                aria-label="Quick LLM model select"
                value={pickerModel}
                disabled={isUpdatingLLM}
                onChange={(e) => setPickerModel(e.target.value)}
                className="h-7 px-2 rounded bg-ql-bg border border-ql-border font-mono text-[10px] text-ql-text focus:outline-none focus:border-ql-accent"
              >
                {!activePickerOption.models.some((m) => m.id === pickerModel) && pickerModel && (
                  <option value={pickerModel}>{pickerModel}</option>
                )}
                {activePickerOption.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={isUpdatingLLM || !pickerModel}
                onClick={() => handleQuickSwitchLLM(pickerProvider, pickerModel)}
                className="nav-btn-primary text-[10px] py-1 px-2.5"
              >
                {isUpdatingLLM ? 'Switching…' : 'Switch'}
              </button>
              <button
                type="button"
                onClick={() => setShowLLMSwitcher(false)}
                className="nav-btn text-[10px] py-1 px-2"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Non-blocking notice when server-side AI is disabled */}
      {settings && !settings.agent_enabled && (
        <div
          role="status"
          className="px-3 py-1.5 border-b border-ql-yellow/40 bg-ql-yellow/10 text-[11px] text-ql-yellow shrink-0"
        >
          AI assistance is currently disabled on the server. The circuit editor, simulator, and exports continue to operate normally.
        </div>
      )}

      {/* Sanitized Reasoning Summary Strip */}
      {showSummary && lastReasoningSummary && (
        <div className="px-3 py-1.5 border-b border-ql-border bg-ql-surface-2 text-[11px] text-ql-text-muted shrink-0">
          <strong className="text-ql-text">Reasoning Summary: </strong>
          {lastReasoningSummary}
        </div>
      )}

      {/* Messages + Pending Inline Approvals */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        <MessageList
          messages={messages}
          isLoading={isLoading}
          isLoadingHistory={isLoadingHistory}
          hasCircuit={circuit !== null}
          onQuickPrompt={handleSend}
        />

        {pendingApprovals.length > 0 && circuit && (
          <div className="px-3 py-2 border-t border-ql-border bg-ql-surface-2 space-y-2 max-h-48 overflow-y-auto shrink-0">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-ql-yellow">
              Pending Approval ({pendingApprovals.length})
            </div>
            {pendingApprovals.map((app) => (
              <ApprovalCard
                key={app.approval_id}
                approval={app}
                currentCircuitVersion={circuit.version}
                busy={approvalBusyId === app.approval_id}
                onApprove={(id) => approveProposal(id)}
                onReject={(id) => rejectProposal(id)}
                compact
              />
            ))}
          </div>
        )}
      </div>

      {/* Approval / General Error Banners */}
      {approvalError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] border-t bg-ql-red/10 border-ql-red/40 text-ql-red"
        >
          <span className="truncate">{approvalError}</span>
          <button
            type="button"
            onClick={clearApprovalError}
            className="text-[10px] underline shrink-0 hover:opacity-80"
          >
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className={`flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] border-t ${
            isQuotaExceeded
              ? 'bg-ql-yellow/10 border-ql-yellow/40 text-ql-yellow'
              : 'bg-ql-red/10 border-ql-red/40 text-ql-red'
          }`}
        >
          <span className="truncate" title={error}>
            {isQuotaExceeded && (errorProvider || settings?.llm_provider) && (
              <span className="font-mono font-semibold mr-1.5">
                [{errorProvider ?? settings?.llm_provider}
                {(errorModel ?? settings?.llm_model)
                  ? ` · ${errorModel ?? settings?.llm_model}`
                  : ''}
                ]
              </span>
            )}
            {error}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            {isQuotaExceeded && settings && (
              <button
                type="button"
                onClick={() => setShowLLMSwitcher(true)}
                className="text-[10px] font-semibold underline hover:opacity-80"
              >
                Switch LLM
              </button>
            )}
            <button
              type="button"
              onClick={clearError}
              className="text-[10px] underline hover:opacity-80"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <AgentInputBar disabled={!circuit} isLoading={isLoading} onSend={handleSend} />
    </div>
  )
}
