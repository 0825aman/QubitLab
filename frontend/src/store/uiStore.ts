// UI state store — panel visibility, navigation view, theme preferences, selection & drag state
// Separate from circuit data to avoid unnecessary re-renders

import { create } from 'zustand'
import type { GateTypeName } from '../types/circuit'

export type PlatformView = 'composer' | 'home' | 'projects' | 'workloads' | 'learn'
export type ThemeMode = 'light' | 'dark' | 'system'
export type ResourceCategory = 'QIS' | 'Opt' | 'Sim' | 'ML'
export type BottomTab =
  | 'validation'
  | 'inspector'
  | 'agent'
  | 'activity'
  | 'trace'
  | 'history'
  | 'export'

const THEME_STORAGE_KEY = 'qubitlab.theme'

function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return true
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

export function resolveThemeMode(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') return mode
  return getSystemPrefersDark() ? 'dark' : 'light'
}

export function applyThemeToDocument(mode: ThemeMode): 'light' | 'dark' {
  const resolved = resolveThemeMode(mode)
  if (typeof document !== 'undefined') {
    const root = document.documentElement
    root.dataset.theme = resolved
    root.classList.toggle('dark', resolved === 'dark')
    root.style.colorScheme = resolved
  }
  return resolved
}

function readStoredThemeMode(): ThemeMode {
  if (typeof window === 'undefined') return 'system'
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw
  } catch {
    // ignore storage errors
  }
  return 'system'
}

interface UIState {
  // Navigation & discovery (design.md information architecture)
  activeView: PlatformView
  resourceSearch: string
  selectedCategory: ResourceCategory

  // Theme selection (light | dark | system)
  themeMode: ThemeMode
  resolvedTheme: 'light' | 'dark'

  // Selection
  selectedGateId: string | null
  selectedQubitId: string | null

  // Active circuit (the one currently loaded in the editor)
  activeCircuitId: string | null

  // Drag state (gate being dragged from library to canvas)
  isDraggingGate: boolean
  draggingGateType: GateTypeName | null

  // Panel visibility & workbench overlays
  isLeftPanelOpen: boolean
  isRightPanelOpen: boolean
  isBottomPanelOpen: boolean
  showBlochHeaders: boolean
  activeBottomTab: BottomTab
  isSettingsOpen: boolean
  isMobileMenuOpen: boolean

  // Actions
  setActiveView: (view: PlatformView) => void
  setResourceSearch: (query: string) => void
  setSelectedCategory: (cat: ResourceCategory) => void
  setThemeMode: (mode: ThemeMode) => void
  syncSystemTheme: () => void
  selectGate: (gateId: string | null) => void
  selectQubit: (qubitId: string | null) => void
  setActiveCircuit: (circuitId: string | null) => void
  setDraggingGate: (gateType: GateTypeName | null) => void
  toggleLeftPanel: () => void
  toggleRightPanel: () => void
  toggleBottomPanel: () => void
  toggleBlochHeaders: () => void
  setLeftPanelOpen: (open: boolean) => void
  setRightPanelOpen: (open: boolean) => void
  setBottomPanelOpen: (open: boolean) => void
  setBlochHeadersVisible: (visible: boolean) => void
  setActiveBottomTab: (tab: BottomTab) => void
  setSettingsOpen: (open: boolean) => void
  setMobileMenuOpen: (open: boolean) => void
}

const initialThemeMode = readStoredThemeMode()
const initialResolvedTheme = applyThemeToDocument(initialThemeMode)
const isSmallViewport = () => typeof window !== 'undefined' && window.innerWidth < 768

function sidePanelPatch(side: 'left' | 'right', open: boolean) {
  if (side === 'left') {
    return {
      isLeftPanelOpen: open,
      ...(open && isSmallViewport() ? { isRightPanelOpen: false } : {}),
    }
  }
  return {
    isRightPanelOpen: open,
    ...(open && isSmallViewport() ? { isLeftPanelOpen: false } : {}),
  }
}

export const useUIStore = create<UIState>((set, get) => ({
  activeView: 'composer',
  resourceSearch: '',
  selectedCategory: 'QIS',

  themeMode: initialThemeMode,
  resolvedTheme: initialResolvedTheme,

  selectedGateId: null,
  selectedQubitId: null,
  activeCircuitId: null,
  isDraggingGate: false,
  draggingGateType: null,
  isLeftPanelOpen: !isSmallViewport(),
  isRightPanelOpen: !isSmallViewport(),
  isBottomPanelOpen: false,
  showBlochHeaders: true,
  activeBottomTab: 'inspector',
  isSettingsOpen: false,
  isMobileMenuOpen: false,

  setActiveView: (view) => set({ activeView: view }),
  setResourceSearch: (query) => set({ resourceSearch: query }),
  setSelectedCategory: (cat) => set({ selectedCategory: cat }),
  setThemeMode: (mode) => {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(THEME_STORAGE_KEY, mode)
      }
    } catch {
      // ignore storage errors
    }
    const resolved = applyThemeToDocument(mode)
    set({ themeMode: mode, resolvedTheme: resolved })
  },
  syncSystemTheme: () => {
    const mode = get().themeMode
    const resolved = applyThemeToDocument(mode)
    set({ resolvedTheme: resolved })
  },

  selectGate: (gateId) => set({ selectedGateId: gateId, selectedQubitId: null }),
  selectQubit: (qubitId) => set({ selectedQubitId: qubitId, selectedGateId: null }),
  setActiveCircuit: (circuitId) => set({ activeCircuitId: circuitId }),
  setDraggingGate: (gateType) =>
    set({ isDraggingGate: gateType !== null, draggingGateType: gateType }),
  toggleLeftPanel: () => set((s) => sidePanelPatch('left', !s.isLeftPanelOpen)),
  toggleRightPanel: () => set((s) => sidePanelPatch('right', !s.isRightPanelOpen)),
  toggleBottomPanel: () => set((s) => ({ isBottomPanelOpen: !s.isBottomPanelOpen })),
  toggleBlochHeaders: () => set((s) => ({ showBlochHeaders: !s.showBlochHeaders })),
  setLeftPanelOpen: (open) => set(() => sidePanelPatch('left', open)),
  setRightPanelOpen: (open) => set(() => sidePanelPatch('right', open)),
  setBottomPanelOpen: (open) => set({ isBottomPanelOpen: open }),
  setBlochHeadersVisible: (visible) => set({ showBlochHeaders: visible }),
  setActiveBottomTab: (tab) => set({ activeBottomTab: tab }),
  setSettingsOpen: (open) => set({ isSettingsOpen: open }),
  setMobileMenuOpen: (open) => set({ isMobileMenuOpen: open }),
}))
