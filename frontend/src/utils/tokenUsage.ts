/**
 * Shared formatting helpers for AI/LLM token quota & exhaustion meters.
 */

import type { ModelTokenUsage, ProviderTokenUsage, TokenUsageSummary } from '../types/agent'

const EN_US_INT_FMT = new Intl.NumberFormat('en-US')

export function formatExactTokens(tokens: number): string {
  return EN_US_INT_FMT.format(Math.max(0, Math.round(tokens)))
}

export function formatTokenCount(tokens: number): string {
  const safe = Math.max(0, Math.round(tokens))
  if (safe >= 1_000_000) return `${(safe / 1_000_000).toFixed(1)}M`
  if (safe >= 1_000) return `${(safe / 1_000).toFixed(1)}K`
  return EN_US_INT_FMT.format(safe)
}

export function getQuotaToneClasses(
  utilizationPct: number,
  isExhausted: boolean,
): { badge: string; bar: string; text: string } {
  if (isExhausted || utilizationPct >= 95) {
    return {
      badge: 'border-ql-red/50 bg-ql-red/10 text-ql-red',
      bar: 'bg-ql-red',
      text: 'text-ql-red',
    }
  }
  if (utilizationPct >= 70) {
    return {
      badge: 'border-ql-yellow/50 bg-ql-yellow/10 text-ql-yellow',
      bar: 'bg-ql-yellow',
      text: 'text-ql-yellow',
    }
  }
  return {
    badge: 'border-ql-green/40 bg-ql-green/10 text-ql-green',
    bar: 'bg-ql-green',
    text: 'text-ql-green',
  }
}

export function findProviderUsage(
  usage: TokenUsageSummary | null | undefined,
  provider: string,
): ProviderTokenUsage | undefined {
  if (!usage) return undefined
  const key = provider.toLowerCase().trim()
  return usage.providers.find((p) => p.provider === key)
}

export function findModelUsage(
  providerUsage: ProviderTokenUsage | undefined,
  modelId: string,
): ModelTokenUsage | undefined {
  if (!providerUsage) return undefined
  return providerUsage.models.find((m) => m.id === modelId)
}
