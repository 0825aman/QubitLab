import type {
  LLMProviderOption,
  PublicSettings,
  QuantumModelCardProfile,
} from '../types/agent'

const FALLBACK_CATALOG: LLMProviderOption[] = [
  {
    provider: 'groq',
    label: 'Groq Cloud',
    description: 'Fast cloud LPU inference for open-weight tool-calling models',
    default_model: 'qwen/qwen3.8-27b',
    configured: false,
    models: [
      { id: 'qwen/qwen3.8-27b', label: 'Qwen 3.8 27B (Default)' },
      { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B (Reasoning)' },
      { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B (High Free Quota)' },
    ],
    quantum_profile: {
      runtime_role: 'Primary Cloud Runtime',
      deployment_scope: 'Cloud LPU API · Ready for multi-user deployment',
      tool_calling_rating: 'High',
      tool_calling_note:
        'Reliably emits parallel add_qubit / add_gate batches and parameterized rotation JSON ({theta, phi, lam}).',
      math_formatting_rating: 'Strong',
      math_formatting_note:
        'Produces aligned Markdown gate-evolution tables, Dirac kets, and LaTeX amplitudes cleanly.',
      latency_quota_profile: 'Sub-second LPU streaming · Free tier 1K RPD / 200K TPD',
      best_quantum_tasks:
        'Interactive Composer circuit synthesis, live gate debugging, and Bell/GHZ walkthroughs.',
      trust_caveat:
        'Use 27B–120B presets for deeper multi-step QFT/entanglement math; 20B maximizes free-tier throughput.',
    },
  },
  {
    provider: 'openrouter',
    label: 'OpenRouter',
    description: 'Multi-model router supporting OpenAI, Qwen & NVIDIA Nemotron models',
    default_model: 'qwen/qwen-2.5-72b-instruct',
    configured: false,
    models: [
      { id: 'qwen/qwen-2.5-72b-instruct', label: 'Qwen 2.5 72B Instruct' },
      { id: 'openai/gpt-4o-mini', label: 'OpenAI GPT-4o Mini' },
      { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', label: 'Nemotron 3 Nano 30B (Free)' },
      { id: 'nvidia/nemotron-3.5-super-vl:free', label: 'Nemotron 3.5 Super (Free)' },
    ],
    quantum_profile: {
      runtime_role: 'Deep Reasoning & Math Router',
      deployment_scope: 'Cloud Multi-Provider Gateway',
      tool_calling_rating: 'High',
      tool_calling_note:
        '72B, GPT-4o Mini, and Nemotron tool presets handle multi-qubit decompositions, swap/CNOT wiring, and parameter edits cleanly.',
      math_formatting_rating: 'Very Strong',
      math_formatting_note:
        'Strongest clarity on QFT phase kickback, interference tables, QAOA ansatz logic, and reduced Bloch states.',
      latency_quota_profile:
        'Moderate cloud latency · Upstream limits depend on :free vs paid routes',
      best_quantum_tasks:
        '3–12 qubit entanglement diagnosis, Deutsch–Jozsa phase explanations, and circuit verification.',
      trust_caveat:
        ':free community tiers may queue or return 429 under load; reasoning <think> blocks are stripped automatically before display.',
    },
  },
  {
    provider: 'watsonx',
    label: 'IBM watsonx.ai',
    description: 'Enterprise IBM Granite, Llama, Mistral & GPT-OSS foundation models',
    default_model: 'ibm/granite-4-h-small',
    configured: false,
    models: [
      { id: 'ibm/granite-4-h-small', label: 'IBM Granite 4 H Small (Default)' },
      { id: 'meta-llama/llama-3-3-70b-instruct', label: 'Llama 3.3 70B Instruct' },
      { id: 'mistralai/mistral-small-3-1-24b-instruct-2503', label: 'Mistral Small 3.1 24B' },
      { id: 'openai/gpt-oss-120b', label: 'OpenAI GPT-OSS 120B' },
    ],
    quantum_profile: {
      runtime_role: 'Enterprise Governed Fallback',
      deployment_scope: 'IBM Cloud watsonx.ai · Auditable project endpoint',
      tool_calling_rating: 'High',
      tool_calling_note:
        'Granite 4 H Small, Llama 3.3 70B, Mistral Small 3.1, and GPT-OSS 120B all emit verified circuit inspection and mutation tool calls.',
      math_formatting_rating: 'Structured & Conservative',
      math_formatting_note:
        'Concise step explanations with low speculation; relies closely on inspect_circuit and Qiskit evidence outputs.',
      latency_quota_profile: 'Consistent enterprise cloud latency · Governed IBM Cloud quota',
      best_quantum_tasks:
        'Enterprise-governed quantum workflows, circuit auditing, and production fallback continuity.',
      trust_caveat:
        'Requires both WATSONX_API_KEY and WATSONX_PROJECT_ID; prefer Llama 3.3 70B or GPT-OSS 120B for deeper multi-qubit math.',
    },
  },
  {
    provider: 'ollama',
    label: 'Ollama (Local Dev)',
    description: 'Local self-hosted models via Ollama HTTP runtime',
    default_model: 'qwen2.5:7b',
    configured: false,
    models: [
      { id: 'qwen3.5:4b', label: 'Qwen 3.5 4B (Local)' },
      { id: 'gemma4:12b', label: 'Gemma 4 12B (Local)' },
      { id: 'qwen2.5:7b', label: 'Qwen 2.5 7B' },
      { id: 'llama3.1:8b', label: 'Llama 3.1 8B' },
    ],
    quantum_profile: {
      runtime_role: 'Local Offline Development Runtime',
      deployment_scope: 'Localhost only (automatically disabled in production)',
      tool_calling_rating: 'Basic–Moderate',
      tool_calling_note:
        '7B–8B local weights handle single-gate edits and inspections, but may split 3+ qubit batch circuits across turns.',
      math_formatting_rating: 'Adequate (1–2 Qubits)',
      math_formatting_note:
        'Clear on H/X/Y/Z and Bell pairs; more prone to symbolic phase mistakes on deep circuits without tool verification.',
      latency_quota_profile: 'Hardware-bound (fast on GPU, slower on CPU) · Zero external API quota',
      best_quantum_tasks:
        'Offline laptop experiments and air-gapped local testing where prompts stay on your machine.',
      trust_caveat:
        'Not deployed to public cloud production; always verify multi-qubit statevector math via Qiskit simulation.',
    },
  },
]

const FALLBACK_BY_PROVIDER = new Map<string, LLMProviderOption>(
  FALLBACK_CATALOG.map((item) => [item.provider, item]),
)

export function getQuantumModelProfile(option: LLMProviderOption): QuantumModelCardProfile {
  return (
    option.quantum_profile ??
    FALLBACK_BY_PROVIDER.get(option.provider)?.quantum_profile ?? {
      runtime_role: 'Configured LLM Runtime',
      deployment_scope: 'Server-side gateway',
      tool_calling_rating: 'Standard',
      tool_calling_note: 'Uses structured LangGraph tools with human approval before circuit edits.',
      math_formatting_rating: 'Standard',
      math_formatting_note: 'Formats Markdown and LaTeX outputs grounded in Qiskit statevectors.',
      latency_quota_profile: 'Depends on upstream provider configuration',
      best_quantum_tasks: 'Circuit inspection and Qiskit-assisted quantum explanations.',
      trust_caveat: 'Verify circuit changes via Qiskit simulation and human approval.',
    }
  )
}

/**
 * Returns backend-provided LLM catalog options when present, or derives a matching
 * fallback from configured_providers when tests supply partial PublicSettings fixtures.
 */
export function resolveProviderOptions(settings: PublicSettings): LLMProviderOption[] {
  if (settings.available_llms && settings.available_llms.length > 0) {
    return settings.available_llms
  }
  const configuredSet = new Set(settings.configured_providers ?? [])
  configuredSet.add(settings.llm_provider)

  return FALLBACK_CATALOG.map((item) => {
    const hasActive =
      item.provider === settings.llm_provider &&
      settings.llm_model &&
      !item.models.some((m) => m.id === settings.llm_model)
    return {
      ...item,
      configured: configuredSet.has(item.provider),
      models: hasActive
        ? [{ id: settings.llm_model, label: settings.llm_model }, ...item.models]
        : item.models,
    }
  })
}

/**
 * Always returns all 4 supported QubitLab LLM providers enriched with live status
 * and quantum capability model card profiles.
 */
export function resolveAllModelCards(settings: PublicSettings): LLMProviderOption[] {
  const backendMap = new Map<string, LLMProviderOption>(
    (settings.available_llms ?? []).map((item) => [item.provider, item]),
  )
  const configuredSet = new Set(settings.configured_providers ?? [])
  if (settings.llm_provider) {
    configuredSet.add(settings.llm_provider)
  }

  return FALLBACK_CATALOG.map((base) => {
    const live = backendMap.get(base.provider)
    return {
      ...base,
      ...(live ?? {}),
      configured: live ? live.configured : configuredSet.has(base.provider),
      models: live?.models && live.models.length > 0 ? live.models : base.models,
      quantum_profile: live?.quantum_profile ?? base.quantum_profile,
    }
  })
}
