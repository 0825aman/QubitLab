// settingsStore — Phase 4 Zustand store for public settings and LLM connectivity checks.
// Strictly read-only for LLM provider configuration; never handles API keys.

import { create } from 'zustand'
import type { LLMHealthCheck, PublicSettings } from '../types/agent'
import * as agentApi from '../api/agentApi'
import { useAgentStore } from './agentStore'

interface SettingsState {
  settings: PublicSettings | null
  healthCheck: LLMHealthCheck | null
  isLoadingSettings: boolean
  isCheckingHealth: boolean
  isUpdatingLLM: boolean
  error: string | null

  fetchSettings: () => Promise<void>
  refreshSettings: () => Promise<void>
  updateLLM: (provider: string, model?: string) => Promise<void>
  resetLLM: () => Promise<void>
  runHealthCheck: (provider?: string, model?: string) => Promise<void>
}

export const useSettingsStore = create<SettingsState>((set) => ({
  settings: null,
  healthCheck: null,
  isLoadingSettings: false,
  isCheckingHealth: false,
  isUpdatingLLM: false,
  error: null,

  fetchSettings: async () => {
    set({ isLoadingSettings: true, error: null })
    try {
      const settings = await agentApi.getPublicSettings()
      set({ settings, isLoadingSettings: false })
    } catch (err) {
      set({
        isLoadingSettings: false,
        error: err instanceof Error ? err.message : 'Failed to load settings',
      })
    }
  },

  refreshSettings: async () => {
    try {
      const settings = await agentApi.getPublicSettings()
      set({ settings })
    } catch {
      // Background usage refresh should never disrupt active chat UI
    }
  },

  updateLLM: async (provider: string, model?: string) => {
    set({ isUpdatingLLM: true, error: null, healthCheck: null })
    try {
      const settings = await agentApi.updateLLMSettings(provider, model)
      set({ settings, isUpdatingLLM: false })
      if (useAgentStore.getState().isQuotaExceeded) {
        useAgentStore.getState().clearError()
      }
    } catch (err) {
      set({
        isUpdatingLLM: false,
        error: err instanceof Error ? err.message : 'Failed to switch LLM',
      })
      throw err
    }
  },

  resetLLM: async () => {
    set({ isUpdatingLLM: true, error: null, healthCheck: null })
    try {
      const settings = await agentApi.resetLLMSettings()
      set({ settings, isUpdatingLLM: false })
      if (useAgentStore.getState().isQuotaExceeded) {
        useAgentStore.getState().clearError()
      }
    } catch (err) {
      set({
        isUpdatingLLM: false,
        error: err instanceof Error ? err.message : 'Failed to reset LLM',
      })
      throw err
    }
  },

  runHealthCheck: async (provider?: string, model?: string) => {
    set({ isCheckingHealth: true, error: null })
    try {
      const healthCheck = await agentApi.checkLLMHealth(provider, model)
      set({ healthCheck, isCheckingHealth: false })
    } catch (err) {
      set({
        isCheckingHealth: false,
        error: err instanceof Error ? err.message : 'Connectivity check failed',
      })
    }
  },
}))
