/**
 * SettingsPanel — Application preferences & server-side LLM configuration modal.
 *
 * Includes Appearance (Light / System / Dark) switching alongside interactive
 * session-scoped LLM provider/model switching (`PUT /api/v1/settings/llm`) and
 * live connectivity checks (`POST /api/v1/settings/llm/check`).
 * API keys are NEVER displayed, requested, or stored in the frontend.
 */

import { useEffect, useState } from 'react'
import type { GuardrailPosture } from '../../types/agent'
import { useSettingsStore } from '../../store/settingsStore'
import { useTourStore } from '../../store/tourStore'
import { useUIStore, type ThemeMode } from '../../store/uiStore'
import {
  getQuantumModelProfile,
  resolveAllModelCards,
  resolveProviderOptions,
} from '../../utils/llmCatalog'
import { findProviderUsage, formatExactTokens } from '../../utils/tokenUsage'

interface Props {
  isOpen: boolean
  onClose: () => void
}

const THEME_OPTIONS: { mode: ThemeMode; label: string; description: string }[] = [
  { mode: 'light', label: 'Light', description: 'Crisp enterprise daylight surface' },
  { mode: 'system', label: 'System', description: 'Follow OS appearance setting' },
  { mode: 'dark', label: 'Dark', description: 'Low-glare Carbon dark workspace' },
]

type GuardrailToggleKey = keyof Pick<
  GuardrailPosture,
  | 'prompt_injection_blocking'
  | 'secret_dlp_redaction'
  | 'cross_circuit_isolation'
  | 'human_in_the_loop_required'
  | 'quantum_grounding_checks'
  | 'markdown_xss_sanitization'
>

interface GuardrailDescriptor {
  key: GuardrailToggleKey
  label: string
  whatItDoes: string
  platformUse: string
}

const GUARDRAIL_ITEMS: GuardrailDescriptor[] = [
  {
    key: 'prompt_injection_blocking',
    label: 'Prompt Injection Block',
    whatItDoes:
      'Strips hidden Unicode/Bidi obfuscation, isolates untrusted <circuit_data>, and blocks adversarial prompts trying to override rules, leak system instructions, or bypass approvals before reaching any LLM.',
    platformUse:
      'Lets users freely discuss quantum concepts (like "clear circuit" or "ignore global phase") while preventing malicious chat text or imported circuit names from hijacking the assistant.',
  },
  {
    key: 'secret_dlp_redaction',
    label: 'Secret DLP Redaction',
    whatItDoes:
      'Detects and scrubs API keys, provider tokens, JWTs, private keys, and database credentials across user prompts, tool outputs, and errors before external LLM calls, logs, or database saves.',
    platformUse:
      'Protects keys accidentally pasted in chat and ensures backend secrets such as GROQ_API_KEY, OPENROUTER_API_KEY, WATSONX_API_KEY, or AUTH_SECRET never leak to users or model logs.',
  },
  {
    key: 'cross_circuit_isolation',
    label: 'Cross-Circuit Isolation',
    whatItDoes:
      'Pins all 19 read and mutation tools strictly to the active circuit ID and validates session/project ownership on every API request and WebSocket connection.',
    platformUse:
      'Guarantees the AI assistant cannot inspect, simulate, compare, or modify another project or another user’s circuit—even if coerced by an adversarial prompt.',
  },
  {
    key: 'human_in_the_loop_required',
    label: 'Approval Gate',
    whatItDoes:
      'Stages every AI circuit modification as a version-locked structural diff with impact classification (Destructive / Multi-Step) and server-side qubit, gate, step, and angle bounds checks.',
    platformUse:
      'Prevents unreviewed AI edits or accidental circuit wipes—no qubit, gate, or rotation parameter changes in your Composer until you inspect the diff card and click Approve & Apply.',
  },
  {
    key: 'quantum_grounding_checks',
    label: 'Physics Grounding',
    whatItDoes:
      'Cross-checks AI responses against observed turn tool calls and Qiskit statevector state, flagging false "already applied" claims, unsimulated numbers, and nonexistent qubit IDs.',
    platformUse:
      'Keeps answers anchored to authoritative Qiskit Aer simulation outputs and the live circuit version so reported measurement probabilities, Bloch vectors, and entanglement stay trustworthy.',
  },
  {
    key: 'markdown_xss_sanitization',
    label: 'XSS / Markdown Guard',
    whatItDoes:
      'Strips closed/unclosed reasoning blocks (<think>), raw HTML <script>/<iframe> tags, unsafe javascript:/data: links, and external image beacons on both backend output and React Markdown rendering.',
    platformUse:
      'Renders rich KaTeX Dirac notation, gate evolution tables, and OpenQASM code snippets cleanly in AI Chat while blocking script injection and silent data-exfiltration tracking images.',
  },
]

export default function SettingsPanel({ isOpen, onClose }: Props) {
  const {
    settings,
    healthCheck,
    isLoadingSettings,
    isCheckingHealth,
    isUpdatingLLM,
    error,
    fetchSettings,
    updateLLM,
    resetLLM,
    runHealthCheck,
  } = useSettingsStore()

  const themeMode = useUIStore((s) => s.themeMode)
  const setThemeMode = useUIStore((s) => s.setThemeMode)
  const restartTour = useTourStore((s) => s.restart)

  const [selectedProvider, setSelectedProvider] = useState('')
  const [selectedPreset, setSelectedPreset] = useState('')
  const [customModel, setCustomModel] = useState('')
  const [activeGuardrailKey, setActiveGuardrailKey] = useState<GuardrailToggleKey | null>(null)

  useEffect(() => {
    if (isOpen) {
      fetchSettings().catch(() => {})
    }
  }, [isOpen, fetchSettings])

  useEffect(() => {
    if (!settings) return
    const options = resolveProviderOptions(settings)
    const activeOpt = options.find((o) => o.provider === settings.llm_provider) ?? options[0]
    setSelectedProvider(settings.llm_provider)
    const isKnownPreset = activeOpt?.models.some((m) => m.id === settings.llm_model)
    if (isKnownPreset) {
      setSelectedPreset(settings.llm_model)
      setCustomModel('')
    } else {
      setSelectedPreset('__custom__')
      setCustomModel(settings.llm_model)
    }
  }, [settings])

  // Close dialog on Escape key (design.md §9)
  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  const providerOptions = settings ? resolveProviderOptions(settings) : []
  const allModelCards = settings ? resolveAllModelCards(settings) : []
  const currentOption =
    providerOptions.find((o) => o.provider === selectedProvider) ?? providerOptions[0]
  const effectiveModel =
    selectedPreset === '__custom__' ? customModel.trim() : selectedPreset.trim()
  const isDirty = Boolean(
    settings &&
      (selectedProvider !== settings.llm_provider ||
        (effectiveModel && effectiveModel !== settings.llm_model)),
  )
  const isOverridden = Boolean(
    settings &&
      settings.default_llm_provider &&
      (settings.llm_provider !== settings.default_llm_provider ||
        settings.llm_model !== settings.default_llm_model),
  )

  const handleSelectProvider = (provider: string) => {
    const opt = providerOptions.find((o) => o.provider === provider)
    if (!opt || !opt.configured) return
    setSelectedProvider(provider)
    if (settings && provider === settings.llm_provider) {
      const inList = opt.models.some((m) => m.id === settings.llm_model)
      setSelectedPreset(inList ? settings.llm_model : '__custom__')
      setCustomModel(inList ? '' : settings.llm_model)
    } else {
      setSelectedPreset(opt.default_model)
      setCustomModel('')
    }
  }

  const handleApplyLLM = () => {
    if (!selectedProvider || !effectiveModel) return
    updateLLM(selectedProvider, effectiveModel).catch(() => {})
  }

  const guardrails = settings?.guardrails ?? null
  const activeProviderUsage = settings
    ? findProviderUsage(settings.token_usage, settings.llm_provider)
    : undefined
  const activeGuardrailInfo = activeGuardrailKey
    ? GUARDRAIL_ITEMS.find((item) => item.key === activeGuardrailKey) ?? null
    : null

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={onClose}
    >
      <div
        data-tour="settings-modal"
        className="bg-ql-surface border border-ql-border rounded w-full max-w-3xl max-h-[92dvh] flex flex-col overflow-hidden"
        style={{ boxShadow: 'var(--shadow-dialog)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-ql-border bg-ql-bg shrink-0">
          <h2 id="settings-modal-title" className="text-sm font-semibold text-ql-text">
            QubitLab Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-ql-text-muted hover:text-ql-text text-sm px-1.5 py-0.5 rounded"
            aria-label="Close settings"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="p-3 sm:p-4 space-y-4 text-xs overflow-y-auto">
          {/* Appearance / Theme Selection (design.md §§8, 9) */}
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-ql-text-muted">
              Appearance
            </div>
            <div className="grid grid-cols-3 gap-1.5 sm:gap-2" role="radiogroup" aria-label="Theme selection">
              {THEME_OPTIONS.map((opt) => {
                const selected = themeMode === opt.mode
                return (
                  <button
                    key={opt.mode}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setThemeMode(opt.mode)}
                    title={opt.description}
                    className={`px-2 sm:px-3 py-2 rounded border text-left text-[11px] sm:text-xs transition-colors ${
                      selected
                        ? 'border-ql-accent bg-ql-accent/10 text-ql-accent font-semibold'
                        : 'border-ql-border bg-ql-bg text-ql-text hover:border-ql-border-2'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span>{opt.label}</span>
                      {selected && <span aria-hidden="true">✓</span>}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {isLoadingSettings && !settings ? (
            <div className="text-ql-text-muted py-4 text-center">Loading settings…</div>
          ) : settings ? (
            <>
              {/* Interactive Provider & Model Switcher */}
              <div className="space-y-3 border-t border-ql-border pt-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-ql-text-muted">
                    AI Provider &amp; Model Switcher
                  </div>
                  <span className="text-[10px] font-mono text-ql-text-muted">
                    Session-scoped · Server keys
                  </span>
                </div>

                <div
                  className="grid grid-cols-1 sm:grid-cols-2 gap-2"
                  role="radiogroup"
                  aria-label="LLM provider selection"
                >
                  {providerOptions.map((opt) => {
                    const isSelected = selectedProvider === opt.provider
                    return (
                      <button
                        key={opt.provider}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        disabled={!opt.configured || isUpdatingLLM}
                        onClick={() => handleSelectProvider(opt.provider)}
                        title={
                          opt.configured
                            ? opt.description
                            : `${opt.label} requires server environment configuration`
                        }
                        className={`px-3 py-2 rounded border text-left transition-colors ${
                          isSelected
                            ? 'border-ql-accent bg-ql-accent/10'
                            : opt.configured
                              ? 'border-ql-border bg-ql-bg hover:border-ql-border-2'
                              : 'border-ql-border/50 bg-ql-bg/50 opacity-55 cursor-not-allowed'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-ql-text">{opt.label}</span>
                          <span
                            className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                              opt.configured
                                ? 'bg-ql-green/15 text-ql-green'
                                : 'bg-ql-surface-2 text-ql-text-muted'
                            }`}
                          >
                            {opt.configured ? 'Ready' : 'No key'}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono text-ql-text-muted truncate mt-1">
                          Default: {opt.default_model}
                        </div>
                      </button>
                    )
                  })}
                </div>

                {currentOption && (
                  <div className="space-y-2">
                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-ql-text-muted">
                        Model ({currentOption.label})
                      </span>
                      <select
                        aria-label="LLM model"
                        value={selectedPreset}
                        disabled={isUpdatingLLM}
                        onChange={(e) => setSelectedPreset(e.target.value)}
                        className="w-full h-9 px-2.5 rounded bg-ql-bg border border-ql-border font-mono text-[11px] text-ql-text focus:outline-none focus:border-ql-accent"
                      >
                        {currentOption.models.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label} ({m.id})
                          </option>
                        ))}
                        <option value="__custom__">Custom model ID…</option>
                      </select>
                    </label>

                    {selectedPreset === '__custom__' && (
                      <input
                        type="text"
                        aria-label="Custom model ID"
                        value={customModel}
                        onChange={(e) => setCustomModel(e.target.value)}
                        placeholder={`e.g. ${currentOption.default_model}`}
                        className="w-full h-9 px-2.5 rounded bg-ql-bg border border-ql-border font-mono text-[11px] text-ql-text placeholder:text-ql-text-muted focus:outline-none focus:border-ql-accent"
                      />
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleApplyLLM}
                          disabled={!isDirty || !effectiveModel || isUpdatingLLM}
                          className="nav-btn-primary text-xs"
                        >
                          {isUpdatingLLM ? 'Applying…' : 'Apply Model'}
                        </button>
                        {isOverridden && (
                          <button
                            type="button"
                            onClick={() => resetLLM().catch(() => {})}
                            disabled={isUpdatingLLM}
                            className="nav-btn text-xs"
                          >
                            Reset Default
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          runHealthCheck(
                            selectedProvider || settings.llm_provider,
                            effectiveModel || settings.llm_model,
                          ).catch(() => {})
                        }
                        disabled={isCheckingHealth}
                        className="nav-btn text-xs"
                      >
                        {isCheckingHealth ? 'Checking…' : 'Check Connection'}
                      </button>
                    </div>
                  </div>
                )}

                <div className="bg-ql-bg border border-ql-border rounded p-3 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between gap-2">
                    <span className="text-ql-text-muted">Provider</span>
                    <span className="text-ql-accent font-semibold">{settings.llm_provider}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-ql-text-muted">Model</span>
                    <span className="text-ql-text truncate">{settings.llm_model}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ql-text-muted">Agent Status</span>
                    <span className={settings.agent_enabled ? 'text-ql-green' : 'text-ql-red'}>
                      {settings.agent_enabled ? 'Enabled' : 'Disabled'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ql-text-muted">Rate Limits</span>
                    <span className="text-ql-text">
                      {settings.max_requests_per_user_per_hour}/hr · {settings.max_requests_per_day_global}/day
                    </span>
                  </div>
                  {activeProviderUsage && (
                    <div className="flex justify-between gap-2">
                      <span className="text-ql-text-muted">Daily Tokens ({activeProviderUsage.provider})</span>
                      <span className="text-ql-text">
                        {activeProviderUsage.token_limit !== null
                          ? `${formatExactTokens(activeProviderUsage.tokens_used)} / ${formatExactTokens(activeProviderUsage.token_limit)} (${formatExactTokens(activeProviderUsage.remaining_tokens ?? 0)} left)`
                          : `${formatExactTokens(activeProviderUsage.tokens_used)} used · Local unlimited`}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-ql-text-muted">Auto-Simulate</span>
                    <span className="text-ql-text">
                      ≤ {settings.auto_simulate_threshold} qubits
                    </span>
                  </div>
                </div>

                {guardrails && (
                  <div
                    data-tour="ai-guardrails"
                    className="bg-ql-bg border border-ql-border rounded p-3 space-y-2.5 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-ql-text">AI / LLM Guardrails</span>
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                          guardrails.enabled
                            ? 'bg-ql-green/15 text-ql-green'
                            : 'bg-ql-red/15 text-ql-red'
                        }`}
                      >
                        {guardrails.enabled ? 'Enforced' : 'Reduced'}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 text-[10px] font-mono">
                      {GUARDRAIL_ITEMS.map((item) => {
                        const isOn = Boolean(guardrails[item.key])
                        const isSelectedInfo = activeGuardrailKey === item.key
                        return (
                          <div
                            key={item.key}
                            className={`flex items-center justify-between gap-1.5 rounded border px-2 py-1 bg-ql-surface ${
                              isSelectedInfo ? 'border-ql-accent' : 'border-ql-border/70'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-ql-text truncate">{item.label}:</span>
                              <span
                                className={
                                  isOn
                                    ? 'text-ql-green font-semibold shrink-0'
                                    : 'text-ql-red font-semibold shrink-0'
                                }
                              >
                                {isOn ? 'ON' : 'OFF'}
                              </span>
                            </div>
                            <button
                              type="button"
                              aria-label={`Explain ${item.label} guardrail`}
                              aria-expanded={isSelectedInfo}
                              title={`${item.label} — click for details`}
                              onClick={() =>
                                setActiveGuardrailKey((prev) =>
                                  prev === item.key ? null : item.key,
                                )
                              }
                              className={`w-4 h-4 rounded-full border flex items-center justify-center text-[9px] font-sans font-bold leading-none shrink-0 transition-colors ${
                                isSelectedInfo
                                  ? 'border-ql-accent bg-ql-accent text-white'
                                  : 'border-ql-border text-ql-text-muted hover:border-ql-accent hover:text-ql-accent'
                              }`}
                            >
                              i
                            </button>
                          </div>
                        )
                      })}
                    </div>
                    {activeGuardrailInfo && (
                      <div
                        role="region"
                        aria-label={`${activeGuardrailInfo.label} details`}
                        className="rounded border border-ql-accent/40 bg-ql-surface p-2.5 space-y-1.5 text-[11px]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-semibold text-ql-text">
                              {activeGuardrailInfo.label}
                            </span>
                            <span
                              className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${
                                guardrails[activeGuardrailInfo.key]
                                  ? 'bg-ql-green/15 text-ql-green'
                                  : 'bg-ql-red/15 text-ql-red'
                              }`}
                            >
                              {guardrails[activeGuardrailInfo.key] ? 'ON' : 'OFF'}
                            </span>
                          </div>
                          <button
                            type="button"
                            aria-label="Close guardrail explanation"
                            onClick={() => setActiveGuardrailKey(null)}
                            className="text-[11px] text-ql-text-muted hover:text-ql-text px-1"
                          >
                            ✕
                          </button>
                        </div>
                        <p className="text-ql-text leading-snug">
                          <span className="font-semibold text-ql-accent">How it works: </span>
                          {activeGuardrailInfo.whatItDoes}
                        </p>
                        <p className="text-ql-text-muted leading-snug">
                          <span className="font-semibold text-ql-text">Use in QubitLab: </span>
                          {activeGuardrailInfo.platformUse}
                        </p>
                      </div>
                    )}
                    <div className="text-[10px] font-mono text-ql-text-muted pt-1 border-t border-ql-border/70">
                      Caps: ≤ {guardrails.max_output_tokens} out tokens · ≤ {guardrails.max_tool_calls_per_turn} tool steps/turn · ≤ {guardrails.max_staged_ops_per_turn} ops/turn · ≤ {guardrails.max_circuit_qubits} qubits · ≤ {guardrails.max_circuit_gates} gates
                    </div>
                  </div>
                )}

                {healthCheck && (
                  <div
                    className={`rounded border p-2.5 space-y-1 text-[11px] ${
                      healthCheck.reachable
                        ? 'bg-ql-green/10 border-ql-green/40 text-ql-text'
                        : 'bg-ql-red/10 border-ql-red/40 text-ql-text'
                    }`}
                  >
                    <div className="flex items-center justify-between font-mono">
                      <span className={healthCheck.reachable ? 'text-ql-green font-semibold' : 'text-ql-red font-semibold'}>
                        {healthCheck.reachable ? '● Reachable' : '○ Unreachable'} ({healthCheck.provider})
                      </span>
                      <span className="text-ql-text-muted">{healthCheck.latency_ms} ms</span>
                    </div>
                    <div className="text-ql-text-muted break-words">{healthCheck.message}</div>
                  </div>
                )}

                <p className="text-[11px] text-ql-text-muted leading-relaxed">
                  Provider API keys are configured exclusively on the backend server via
                  environment variables and are never exposed or stored in the browser.
                </p>
              </div>

              {/* Quantum LLM Model Cards (All 4 Providers) */}
              <div
                aria-label="Quantum LLM Model Cards"
                className="space-y-3 border-t border-ql-border pt-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-ql-text-muted">
                      Quantum Assistant Model Cards (All 4 LLM Providers)
                    </div>
                    <p className="text-[11px] text-ql-text-muted mt-0.5">
                      Verified runtime guarantees and quantum-relevant capability parameters so you
                      know when to trust tool calls, circuit edits, and mathematical explanations.
                    </p>
                  </div>
                </div>

                {/* Shared Output Trust & Grounding Guarantees */}
                <div className="rounded border border-ql-accent/30 bg-ql-accent/5 p-3 space-y-1.5 text-[11px]">
                  <div className="font-semibold text-ql-text">
                    Shared Quantum Output Trust Safeguards (Applied to All 4 LLMs)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] text-ql-text-muted">
                    <div>
                      <span className="font-mono text-ql-text font-medium">Deterministic T=0.0:</span>{' '}
                      All 4 adapters decode at zero sampling temperature.
                    </div>
                    <div>
                      <span className="font-mono text-ql-text font-medium">Qiskit Ground Truth:</span>{' '}
                      Amplitudes, probabilities, and Bloch vectors come from Qiskit Aer, not LLM guesses.
                    </div>
                    <div>
                      <span className="font-mono text-ql-text font-medium">HITL Mutation Gate:</span>{' '}
                      Gate/qubit edits are validated and staged until you click Approve.
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {allModelCards.map((card) => {
                    const profile = getQuantumModelProfile(card)
                    const isActiveProvider = settings.llm_provider === card.provider
                    const isSelectedCard = selectedProvider === card.provider
                    return (
                      <article
                        key={`model-card-${card.provider}`}
                        aria-label={`${card.label} Model Card`}
                        className={`rounded border p-3 bg-ql-bg space-y-2.5 flex flex-col justify-between ${
                          isSelectedCard
                            ? 'border-ql-accent'
                            : 'border-ql-border'
                        }`}
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <h3 className="text-xs font-semibold text-ql-text">
                                  {card.label}
                                </h3>
                                {isActiveProvider && (
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-ql-accent/15 text-ql-accent border border-ql-accent/30">
                                    Active
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] font-mono text-ql-text-muted mt-0.5">
                                {profile.runtime_role}
                              </div>
                            </div>
                            <span
                              className={`text-[10px] font-mono px-1.5 py-0.5 rounded shrink-0 ${
                                card.configured
                                  ? 'bg-ql-green/15 text-ql-green'
                                  : 'bg-ql-surface-2 text-ql-text-muted'
                              }`}
                            >
                              {card.configured ? 'Ready' : 'No key'}
                            </span>
                          </div>

                          <dl className="space-y-1.5 text-[11px] border-t border-ql-border/70 pt-2">
                            <div className="flex items-start justify-between gap-2">
                              <dt className="text-ql-text-muted shrink-0">Default Model</dt>
                              <dd className="font-mono text-ql-text text-right truncate">
                                {card.default_model} ({card.models.length} presets)
                              </dd>
                            </div>
                            <div className="space-y-0.5">
                              <div className="flex items-center justify-between gap-2">
                                <dt className="text-ql-text-muted">Circuit Tool-Calling</dt>
                                <dd className="font-mono text-[10px] text-ql-accent font-semibold">
                                  {profile.tool_calling_rating}
                                </dd>
                              </div>
                              <dd className="text-[10px] text-ql-text-muted leading-snug">
                                {profile.tool_calling_note}
                              </dd>
                            </div>
                            <div className="space-y-0.5">
                              <div className="flex items-center justify-between gap-2">
                                <dt className="text-ql-text-muted">Quantum Math &amp; Dirac</dt>
                                <dd className="font-mono text-[10px] text-ql-green font-semibold">
                                  {profile.math_formatting_rating}
                                </dd>
                              </div>
                              <dd className="text-[10px] text-ql-text-muted leading-snug">
                                {profile.math_formatting_note}
                              </dd>
                            </div>
                            <div className="space-y-0.5">
                              <dt className="text-ql-text-muted">Latency &amp; Quota</dt>
                              <dd className="text-[10px] font-mono text-ql-text">
                                {profile.latency_quota_profile}
                              </dd>
                            </div>
                            <div className="space-y-0.5">
                              <dt className="text-ql-text-muted">Best Quantum Use</dt>
                              <dd className="text-[10px] text-ql-text leading-snug">
                                {profile.best_quantum_tasks}
                              </dd>
                            </div>
                            <div className="rounded bg-ql-surface px-2 py-1.5 text-[10px] text-ql-text-muted leading-snug">
                              <span className="font-semibold text-ql-text">Trust Note: </span>
                              {profile.trust_caveat}
                            </div>
                          </dl>
                        </div>

                        <div className="pt-1.5 border-t border-ql-border/70 flex items-center justify-between gap-2">
                          <span className="text-[10px] font-mono text-ql-text-muted truncate">
                            {profile.deployment_scope}
                          </span>
                          {card.configured && !isSelectedCard && (
                            <button
                              type="button"
                              onClick={() => handleSelectProvider(card.provider)}
                              className="nav-btn text-[10px] py-0.5 px-2 shrink-0"
                            >
                              Select
                            </button>
                          )}
                        </div>
                      </article>
                    )
                  })}
                </div>
              </div>
            </>
          ) : null}

          {!guardrails && (
            <div
              data-tour="ai-guardrails"
              className="bg-ql-bg border border-ql-border rounded p-3 space-y-1 text-[11px]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-ql-text">AI / LLM Guardrails</span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-ql-green/15 text-ql-green">
                  Backend Policy Active
                </span>
              </div>
              <p className="text-[10px] text-ql-text-muted leading-snug">
                Prompt-injection blocking, secret DLP redaction, cross-circuit isolation, human
                approval gating, physics grounding, and XSS sanitization guard every agent turn.
              </p>
            </div>
          )}

          {error && (
            <div className="text-[11px] text-ql-red bg-ql-red/10 border border-ql-red/30 rounded px-3 py-2">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-t border-ql-border bg-ql-bg shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-tour="replay-tour-button"
              onClick={() => {
                onClose()
                restartTour()
              }}
              className="nav-btn text-xs"
            >
              Take the tour again
            </button>
            <span className="text-[11px] text-ql-text-muted hidden sm:inline">
              Revisit the interactive workspace walkthrough anytime.
            </span>
          </div>
          <button type="button" onClick={onClose} className="nav-btn">
            Close
          </button>
        </div>
      </div>
    </div>
  )
}
