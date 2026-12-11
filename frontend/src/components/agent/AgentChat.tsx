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
import {
  findModelUsage,
  findProviderUsage,
  formatExactTokens,
  formatTokenCount,
  getQuotaToneClasses,
} from '../../utils/tokenUsage'
import AgentInputBar from './AgentInputBar'
import ApprovalCard from './ApprovalCard'
import MessageList from './MessageList'

export default function AgentChat() {
  const circuit = useCircuitStore((s) => s.circuit)
  const activeProjectDetail = useProjectStore((s) => s.activeProjectDetail)
  const { selectedGateId, selectedQubitId } = useUIStore()
  const selectedQubitIndex = useMultiSimStore((s) => s.selectedQubitIndex)
  const { settings, isUpdatingLLM, fetchSettings, refreshSettings, updateLLM } = useSettingsStore()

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
    })
      .catch(() => {})
      .finally(() => {
        refreshSettings().catch(() => {})
      })
  }

  const handleClear = () => {
    if (!circuit || isLoading) return
    clearHistory(circuit.circuit_id).catch(() => {})
  }

  const providerOptions = settings ? resolveProviderOptions(settings) : []
  const activePickerOption =
    providerOptions.find((o) => o.provider === pickerProvider) ?? providerOptions[0]
  const tokenUsage = settings?.token_usage ?? null
  const activeProviderUsage = settings
    ? findProviderUsage(tokenUsage, settings.llm_provider)
    : undefined
  const pickerProviderUsage = findProviderUsage(
    tokenUsage,
    pickerProvider || settings?.llm_provider || '',
  )
  const activeTone = activeProviderUsage
    ? getQuotaToneClasses(activeProviderUsage.utilization_pct, activeProviderUsage.is_exhausted)
    : null

  const handleToggleLLMSwitcher = () => {
    if (!showLLMSwitcher && settings) {
      setPickerProvider(settings.llm_provider)
      setPickerModel(settings.llm_model)
      refreshSettings().catch(() => {})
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
      <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 sm:px-3 py-1.5 border-b border-ql-border bg-ql-surface shrink-0">
        <div
          data-tour="agent-token-management"
          className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0"
        >
          <span className="text-xs font-semibold text-ql-text">AI Agent</span>
          {activeProjectDetail && (
            <span
              className="text-[10px] font-mono text-ql-accent px-1.5 py-0.5 rounded bg-ql-accent/10 border border-ql-accent/30 truncate max-w-[100px] sm:max-w-[120px]"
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
              className="text-[10px] font-mono text-ql-text px-2 py-0.5 rounded bg-ql-surface-2 border border-ql-border hover:border-ql-accent truncate max-w-[165px] sm:max-w-none flex items-center gap-1"
            >
              <span className="truncate">
                {settings.llm_provider} · {settings.llm_model}
              </span>
              <span aria-hidden="true" className="text-ql-accent">
                ▾
              </span>
            </button>
          )}
          {activeProviderUsage && activeTone && (
            <button
              type="button"
              data-testid="agent-token-quota-pill"
              aria-label="Toggle token quota manager"
              onClick={handleToggleLLMSwitcher}
              title={
                activeProviderUsage.token_limit !== null
                  ? `Provider daily tokens: ${formatExactTokens(activeProviderUsage.tokens_used)} / ${formatExactTokens(activeProviderUsage.token_limit)} (${formatExactTokens(activeProviderUsage.remaining_tokens ?? 0)} remaining) · Click to compare providers & models`
                  : `Local Ollama runtime: ${formatExactTokens(activeProviderUsage.tokens_used)} tokens used today (no external token cap)`
              }
              className={`text-[10px] font-mono px-2 py-0.5 rounded border transition-opacity hover:opacity-90 flex items-center gap-1.5 shrink-0 ${activeTone.badge}`}
            >
              <span>
                {activeProviderUsage.token_limit !== null
                  ? `${formatTokenCount(activeProviderUsage.tokens_used)} / ${formatTokenCount(activeProviderUsage.token_limit)} tok (${activeProviderUsage.utilization_pct.toFixed(0)}%)`
                  : `${formatTokenCount(activeProviderUsage.tokens_used)} tok · Local`}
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
          className="nav-btn text-[11px] py-0.5 px-2 ml-auto shrink-0"
          title="Clear conversation history for this circuit"
        >
          Clear
        </button>
      </div>

      {/* Inline quick LLM provider, model & token management panel */}
      {showLLMSwitcher && settings && activePickerOption && (
        <div
          aria-label="Quick LLM switcher"
          className="px-3 py-2 border-b border-ql-border bg-ql-surface-2 space-y-2 text-[11px] shrink-0 max-h-64 overflow-y-auto"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-ql-text-muted">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-ql-text font-sans">
                Provider &amp; Model Token Quotas
              </span>
              {tokenUsage && (
                <>
                  <span>
                    Hourly: {tokenUsage.user_hourly.requests_used}/{tokenUsage.user_hourly.request_limit} req
                  </span>
                  <span>· Resets 00:00 UTC</span>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => refreshSettings().catch(() => {})}
              className="text-[10px] text-ql-accent hover:underline"
              title="Refresh live token usage counts"
            >
              Refresh Usage
            </button>
          </div>

          {/* Provider selector cards with per-provider daily exhaustion meter */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {providerOptions.map((opt) => {
              const selected = pickerProvider === opt.provider
              const provUsage = findProviderUsage(tokenUsage, opt.provider)
              const tone = provUsage
                ? getQuotaToneClasses(provUsage.utilization_pct, provUsage.is_exhausted)
                : null
              return (
                <button
                  key={opt.provider}
                  type="button"
                  aria-label={opt.provider}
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
                      ? provUsage && provUsage.token_limit !== null
                        ? `${opt.label}: ${formatExactTokens(provUsage.tokens_used)} / ${formatExactTokens(provUsage.token_limit)} tokens used today`
                        : opt.label
                      : `${opt.label} requires server API key configuration`
                  }
                  className={`px-2 py-1.5 rounded border font-mono text-[10px] text-left space-y-1 transition-colors ${
                    selected
                      ? 'border-ql-accent bg-ql-accent/15 text-ql-text font-semibold'
                      : opt.configured
                        ? 'border-ql-border bg-ql-bg text-ql-text hover:border-ql-border-2'
                        : 'border-ql-border/50 bg-ql-bg/50 text-ql-text-muted opacity-50 cursor-not-allowed'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate">{opt.provider}</span>
                    {!opt.configured ? (
                      <span className="text-[9px] text-ql-text-muted">No key</span>
                    ) : provUsage ? (
                      <span className={`text-[9px] font-semibold ${tone?.text ?? ''}`}>
                        {provUsage.is_exhausted
                          ? 'Exhausted'
                          : provUsage.token_limit !== null
                            ? `${provUsage.utilization_pct.toFixed(0)}%`
                            : 'Local'}
                      </span>
                    ) : null}
                  </div>
                  {provUsage && (
                    <>
                      <div className="text-[9px] text-ql-text-muted truncate">
                        {provUsage.token_limit !== null
                          ? `${formatTokenCount(provUsage.tokens_used)} / ${formatTokenCount(provUsage.token_limit)} tok`
                          : `${formatTokenCount(provUsage.tokens_used)} tok · Unlimited`}
                      </div>
                      <div className="w-full h-1 rounded-full bg-ql-surface-2 overflow-hidden">
                        <div
                          className={`h-full transition-all ${tone?.bar ?? 'bg-ql-accent'}`}
                          style={{
                            width: `${
                              provUsage.token_limit !== null
                                ? Math.min(100, Math.max(0, provUsage.utilization_pct))
                                : 0
                            }%`,
                          }}
                        />
                      </div>
                    </>
                  )}
                </button>
              )
            })}
          </div>

          {/* Model select + Switch action */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            {pickerProviderUsage && (
              <span className="text-[10px] font-mono text-ql-text-muted">
                {pickerProviderUsage.token_limit !== null ? (
                  <>
                    Pool left:{' '}
                    <strong className="text-ql-text">
                      {formatExactTokens(pickerProviderUsage.remaining_tokens ?? 0)}
                    </strong>{' '}
                    / {formatExactTokens(pickerProviderUsage.token_limit)} tok ·{' '}
                    {pickerProviderUsage.requests_used}/{pickerProviderUsage.request_limit} req
                  </>
                ) : (
                  <>
                    Local Ollama · {formatExactTokens(pickerProviderUsage.tokens_used)} tok ·{' '}
                    {pickerProviderUsage.requests_used}/{pickerProviderUsage.request_limit} req
                  </>
                )}
              </span>
            )}
            <div className="flex items-center gap-1.5 ml-auto">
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
                {activePickerOption.models.map((m) => {
                  const mUsage = findModelUsage(pickerProviderUsage, m.id)
                  const usageLabel =
                    mUsage && pickerProviderUsage?.token_limit !== null && pickerProviderUsage
                      ? ` (${formatTokenCount(mUsage.tokens_used)} used / ${formatTokenCount(pickerProviderUsage.token_limit)} limit)`
                      : mUsage
                        ? ` (${formatTokenCount(mUsage.tokens_used)} used)`
                        : ''
                  return (
                    <option key={m.id} value={m.id}>
                      {m.label}
                      {usageLabel}
                    </option>
                  )
                })}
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

          {/* Per-model token breakdown for the selected provider */}
          {pickerProviderUsage && pickerProviderUsage.models.length > 0 && (
            <div
              aria-label="Per-model token usage"
              className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1 border-t border-ql-border/60"
            >
              {pickerProviderUsage.models.map((m) => {
                const isLive =
                  settings.llm_provider === pickerProviderUsage.provider &&
                  settings.llm_model === m.id
                const isPicked = pickerModel === m.id
                return (
                  <div
                    key={m.id}
                    className={`flex items-center justify-between gap-2 rounded border px-2 py-1 bg-ql-bg ${
                      isLive
                        ? 'border-ql-accent/70'
                        : isPicked
                          ? 'border-ql-border-2'
                          : 'border-ql-border/70'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-medium text-ql-text truncate">
                          {m.label}
                        </span>
                        {isLive && (
                          <span className="text-[9px] font-mono px-1 rounded bg-ql-accent/15 text-ql-accent shrink-0">
                            Active
                          </span>
                        )}
                      </div>
                      <div className="text-[9px] font-mono text-ql-text-muted truncate">
                        {m.provider_token_limit !== null
                          ? `${formatExactTokens(m.tokens_used)} tok used · ${m.share_of_provider_pct.toFixed(1)}% of ${formatTokenCount(m.provider_token_limit)} limit · ${m.requests_used} req`
                          : `${formatExactTokens(m.tokens_used)} tok used · Local unlimited · ${m.requests_used} req`}
                      </div>
                    </div>
                    {!isLive && (
                      <button
                        type="button"
                        disabled={!pickerProviderUsage.configured || isUpdatingLLM}
                        onClick={() => handleQuickSwitchLLM(pickerProviderUsage.provider, m.id)}
                        className="text-[9px] font-mono px-1.5 py-0.5 rounded border border-ql-border hover:border-ql-accent text-ql-text shrink-0 disabled:opacity-40"
                      >
                        Use
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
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
