/**
 * TopNav — Global IBM-Quantum-style enterprise header + Composer workbench toolbar.
 *
 * Tier 1 (Global Header): Brand identity, primary platform navigation (Home, Composer,
 *   Workloads, Learn & Docs), resource search popover, quick theme control, Settings,
 *   and responsive mobile menu (< 768px).
 * Tier 2 (Composer Sub-bar, activeView === 'composer'): Preserves all circuit status,
 *   panel toggles (Gates / Bloch / Inspector), Undo, Reset, and Run actions.
 */

import { useState, useEffect, useRef } from 'react'
import { useAuthStore } from '../../store/authStore'
import { useCircuitStore } from '../../store/circuitStore'
import { useProjectStore } from '../../store/projectStore'
import { useTourStore } from '../../store/tourStore'
import { useUIStore, type PlatformView, type ThemeMode } from '../../store/uiStore'
import { useMultiSimStore } from '../../store/multiSimStore'
import { PLATFORM_RESOURCES, GATE_REFERENCE_ROWS } from '../../data/platformResources'
import SimulationStatusBadge from '../simulation/SimulationStatusBadge'
import SettingsPanel from '../settings/SettingsPanel'

const NAV_ITEMS: { key: PlatformView; label: string }[] = [
  { key: 'home', label: 'Home' },
  { key: 'composer', label: 'Composer' },
  { key: 'projects', label: 'Create Project' },
  { key: 'workloads', label: 'Workloads' },
  { key: 'learn', label: 'Learn & Docs' },
]

const NEXT_THEME: Record<ThemeMode, ThemeMode> = {
  system: 'light',
  light: 'dark',
  dark: 'system',
}

const THEME_LABEL: Record<ThemeMode, string> = {
  light: '☀ Light',
  dark: '☾ Dark',
  system: '◐ System',
}

export default function TopNav() {
  const { circuit, isSaving, undo, error } = useCircuitStore()
  const { user, logout } = useAuthStore()
  const {
    projects,
    activeProjectId,
    activeProjectDetail,
    selectProject,
    openCircuitInProject,
    resetAll: resetProjects,
  } = useProjectStore()
  const {
    activeView,
    setActiveView,
    resourceSearch,
    setResourceSearch,
    themeMode,
    setThemeMode,
    isLeftPanelOpen,
    isRightPanelOpen,
    isBottomPanelOpen,
    isSettingsOpen,
    isMobileMenuOpen,
    toggleLeftPanel,
    toggleRightPanel,
    toggleBottomPanel,
    setSettingsOpen,
    setMobileMenuOpen,
  } = useUIStore()
  const { runSimulation, isRunning, clearResults } = useMultiSimStore()
  const restartTour = useTourStore((s) => s.restart)

  const [isSearchOpen, setIsSearchOpen] = useState(false)
  const searchBoxRef = useRef<HTMLDivElement>(null)

  const handleRun = () => {
    if (!circuit || isRunning) return
    runSimulation(circuit.circuit_id, circuit.version).catch(() => {})
  }

  const handleReset = () => {
    if (!circuit) return
    clearResults()
  }

  // Close transient menus with Escape or outside click (design.md §9)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false)
        setIsSearchOpen(false)
      }
    }
    const onPointerDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setIsSearchOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('mousedown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('mousedown', onPointerDown)
    }
  }, [])

  const trimmedQuery = resourceSearch.trim().toLowerCase()
  const quickMatches = trimmedQuery
    ? [
        ...PLATFORM_RESOURCES.filter(
          (r) =>
            r.title.toLowerCase().includes(trimmedQuery) ||
            r.summary.toLowerCase().includes(trimmedQuery),
        ).map((r) => ({
          id: r.id,
          label: r.title,
          badge: r.kind,
          view: r.targetView as PlatformView,
        })),
        ...GATE_REFERENCE_ROWS.filter(
          (g) =>
            g.symbol.toLowerCase().includes(trimmedQuery) ||
            g.name.toLowerCase().includes(trimmedQuery),
        ).map((g) => ({
          id: `gate-${g.symbol}`,
          label: `${g.symbol} — ${g.name}`,
          badge: 'Gate',
          view: 'learn' as PlatformView,
        })),
      ].slice(0, 6)
    : []

  return (
    <>
      <header className="border-b border-ql-border bg-ql-surface shrink-0 select-none z-30">
        {/* ── Tier 1: Global Navigation Header ── */}
        <div className="flex items-center justify-between gap-2 sm:gap-3 px-2.5 sm:px-4 h-12 border-b border-ql-border">
          {/* Left: Product identity + primary links */}
          <div className="flex items-center gap-2 sm:gap-5 min-w-0">
            <button
              type="button"
              onClick={() => setActiveView('home')}
              className="flex items-center gap-2 text-left shrink-0 rounded focus-visible:outline-none"
              title="QubitLab Quantum Platform"
            >
              {/* Original geometric QubitLab qubit emblem */}
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
                className="text-ql-accent shrink-0"
              >
                <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.75" />
                <ellipse
                  cx="12"
                  cy="12"
                  rx="9"
                  ry="3.6"
                  stroke="currentColor"
                  strokeWidth="1.25"
                  opacity="0.65"
                />
                <line
                  x1="12"
                  y1="12"
                  x2="17"
                  y2="6.5"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <circle cx="12" cy="12" r="2" fill="currentColor" />
              </svg>
              <span className="text-ql-text font-semibold text-sm tracking-tight">
                QubitLab
              </span>
            </button>

            {/* Primary desktop navigation */}
            <nav
              data-tour="nav-tabs"
              className="hidden md:flex items-center h-12"
              aria-label="Primary navigation"
            >
              {NAV_ITEMS.map((item) => {
                const isActive = activeView === item.key
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => setActiveView(item.key)}
                    className={[
                      'px-3 h-full text-xs font-medium border-b-2 transition-colors whitespace-nowrap',
                      isActive
                        ? 'border-ql-accent text-ql-text font-semibold'
                        : 'border-transparent text-ql-text-muted hover:text-ql-text hover:bg-ql-surface-2/60',
                    ].join(' ')}
                  >
                    {item.label}
                  </button>
                )
              })}
            </nav>
          </div>

          {/* Right: Search, appearance switcher, settings, mobile menu */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Search entry point */}
            <div ref={searchBoxRef} className="relative hidden sm:block">
              <label htmlFor="global-resource-search" className="sr-only">
                Search for resources
              </label>
              <input
                id="global-resource-search"
                type="search"
                value={resourceSearch}
                onFocus={() => setIsSearchOpen(true)}
                onChange={(e) => {
                  setResourceSearch(e.target.value)
                  setIsSearchOpen(true)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && resourceSearch.trim()) {
                    setIsSearchOpen(false)
                    setActiveView('learn')
                  }
                }}
                placeholder="Search for resources"
                className="w-44 lg:w-60 h-8 px-2.5 rounded bg-ql-bg border border-ql-border text-xs text-ql-text
                           placeholder:text-ql-text-muted focus:outline-none focus:border-ql-accent"
              />

              {isSearchOpen && trimmedQuery && (
                <div
                  className="absolute right-0 mt-1 w-80 bg-ql-bg border border-ql-border rounded z-50 overflow-hidden"
                  style={{ boxShadow: 'var(--shadow-popover)' }}
                  role="region"
                  aria-label="Resource search results"
                >
                  {quickMatches.length === 0 ? (
                    <div className="px-3 py-2.5 text-xs text-ql-text-muted">
                      No matches found. Press Enter to search Learn &amp; Docs.
                    </div>
                  ) : (
                    <ul className="divide-y divide-ql-border max-h-64 overflow-y-auto">
                      {quickMatches.map((match) => (
                        <li key={match.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveView(match.view)
                              setIsSearchOpen(false)
                            }}
                            className="w-full px-3 py-2 text-left text-xs hover:bg-ql-surface flex items-center justify-between gap-2"
                          >
                            <span className="text-ql-text truncate">{match.label}</span>
                            <span className="text-[10px] font-mono text-ql-text-muted shrink-0">
                              {match.badge}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            {/* Quick theme toggle (Light / System / Dark) */}
            <button
              type="button"
              onClick={() => setThemeMode(NEXT_THEME[themeMode])}
              className="nav-btn hidden sm:inline-flex items-center gap-1"
              title={`Theme: ${themeMode} (click to switch)`}
              aria-label={`Appearance mode: ${themeMode}. Switch theme`}
            >
              {THEME_LABEL[themeMode]}
            </button>

            {/* Quick tour replay button */}
            <button
              type="button"
              onClick={() => restartTour()}
              className="nav-btn hidden sm:inline-flex items-center gap-1"
              title="Take the onboarding tour again"
              aria-label="Replay tour"
            >
              ? Tour
            </button>

            {/* Settings modal trigger */}
            <button
              type="button"
              data-tour="settings-button"
              className="nav-btn"
              onClick={() => setSettingsOpen(true)}
              title="Application, appearance, and LLM provider settings"
            >
              ⚙ Settings
            </button>

            {user && (
              <div className="hidden sm:flex items-center gap-1.5 pl-1 border-l border-ql-border">
                <span
                  className="text-[11px] font-mono text-ql-text-muted max-w-[130px] truncate"
                  title={`${user.full_name} (${user.email})`}
                >
                  {user.full_name}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    logout()
                      .then(() => resetProjects())
                      .catch(() => {})
                  }}
                  className="nav-btn text-[11px]"
                  title="Sign out of QubitLab"
                >
                  Sign Out
                </button>
              </div>
            )}

            {/* Mobile navigation drawer button */}
            <button
              type="button"
              data-tour="mobile-nav-button"
              className="nav-btn md:hidden"
              onClick={() => setMobileMenuOpen(!isMobileMenuOpen)}
              aria-expanded={isMobileMenuOpen}
              aria-controls="mobile-platform-nav"
              aria-label="Toggle navigation menu"
            >
              {isMobileMenuOpen ? '✕' : '☰'}
            </button>
          </div>
        </div>

        {/* Mobile navigation menu */}
        {isMobileMenuOpen && (
          <nav
            id="mobile-platform-nav"
            data-tour="mobile-nav-drawer"
            className="md:hidden px-3 sm:px-4 py-3 border-b border-ql-border bg-ql-bg space-y-2.5 max-h-[calc(100dvh-3.25rem)] overflow-y-auto shadow-lg"
            aria-label="Mobile navigation"
          >
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (resourceSearch.trim()) {
                  setMobileMenuOpen(false)
                  setActiveView('learn')
                }
              }}
              className="flex items-center gap-2 sm:hidden"
            >
              <label htmlFor="mobile-resource-search" className="sr-only">
                Search resources and gates
              </label>
              <input
                id="mobile-resource-search"
                type="search"
                value={resourceSearch}
                onChange={(e) => setResourceSearch(e.target.value)}
                placeholder="Search tutorials, docs & gates…"
                className="flex-1 h-8 px-2.5 rounded bg-ql-surface border border-ql-border text-xs text-ql-text placeholder:text-ql-text-muted focus:outline-none focus:border-ql-accent"
              />
              <button type="submit" className="nav-btn text-xs shrink-0">
                Go
              </button>
            </form>
            <div className="flex flex-col gap-1">
              {NAV_ITEMS.map((item) => {
                const isActive = activeView === item.key
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => {
                      setActiveView(item.key)
                      setMobileMenuOpen(false)
                    }}
                    className={`px-3 py-2 rounded text-left text-xs font-medium ${
                      isActive
                        ? 'bg-ql-accent/10 text-ql-accent font-semibold border border-ql-accent/40'
                        : 'text-ql-text-muted hover:text-ql-text hover:bg-ql-surface'
                    }`}
                  >
                    {item.label}
                  </button>
                )
              })}
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-ql-border">
              <span className="text-xs text-ql-text-muted">Onboarding Tour</span>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false)
                  restartTour()
                }}
                className="nav-btn text-xs"
              >
                Take the tour again
              </button>
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-ql-border">
              <span className="text-xs text-ql-text-muted">Appearance</span>
              <button
                type="button"
                onClick={() => setThemeMode(NEXT_THEME[themeMode])}
                className="nav-btn text-xs"
              >
                {THEME_LABEL[themeMode]}
              </button>
            </div>
            {user && (
              <div className="flex items-center justify-between pt-2 border-t border-ql-border">
                <span className="text-xs font-mono text-ql-text-muted truncate max-w-[180px]">
                  {user.auth_provider === 'guest' ? 'Temporary guest session' : user.email}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false)
                    logout()
                      .then(() => resetProjects())
                      .catch(() => {})
                  }}
                  className="nav-btn text-xs"
                >
                  Sign Out
                </button>
              </div>
            )}
          </nav>
        )}

        {/* ── Tier 2: Composer Workbench Sub-bar ── */}
        {activeView === 'composer' && (
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-1.5 bg-ql-surface">
            {/* Project & Circuit context + save indicator + status badge */}
            <div className="flex items-center gap-1.5 sm:gap-2 mr-auto min-w-0 flex-wrap">
              {projects.length > 0 && (
                <div className="flex items-center gap-1">
                  <span className="text-[11px] text-ql-text-muted hidden lg:inline">Project:</span>
                  <select
                    aria-label="Active project"
                    value={activeProjectId ?? ''}
                    onChange={(e) => {
                      const nextPid = e.target.value
                      if (nextPid) {
                        selectProject(nextPid, user?.user_id ?? null).catch(() => {})
                      }
                    }}
                    className="h-7 max-w-[120px] sm:max-w-[150px] px-2 rounded bg-ql-bg border border-ql-border text-xs text-ql-text focus:outline-none focus:border-ql-accent"
                  >
                    {projects.map((p) => (
                      <option key={p.project_id} value={p.project_id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {activeProjectDetail && activeProjectDetail.circuits.length > 0 && (
                <select
                  aria-label="Active circuit in project"
                  value={circuit?.circuit_id ?? ''}
                  onChange={(e) => {
                    const nextCid = e.target.value
                    if (nextCid && activeProjectId) {
                      openCircuitInProject(activeProjectId, nextCid, user?.user_id ?? null).catch(
                        () => {},
                      )
                    }
                  }}
                  className="h-7 max-w-[120px] sm:max-w-[160px] px-2 rounded bg-ql-bg border border-ql-border text-xs font-medium text-ql-text focus:outline-none focus:border-ql-accent"
                >
                  {activeProjectDetail.circuits.map((c) => (
                    <option key={c.circuit_id} value={c.circuit_id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}

              <span className="text-ql-text text-xs font-semibold truncate max-w-[130px] sm:max-w-[180px]">
                {circuit?.name ?? 'No circuit'}
              </span>
              {isSaving && (
                <span className="text-ql-text-muted text-xs font-mono">saving…</span>
              )}
              {!isSaving && circuit && (
                <span className="text-ql-text-muted text-xs font-mono">v{circuit.version}</span>
              )}
              {error && (
                <span className="text-ql-red text-xs truncate max-w-[200px]" title={error}>
                  ⚠ {error}
                </span>
              )}
              <SimulationStatusBadge />
            </div>

            {/* Panel toggles */}
            <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap w-full sm:w-auto">
              <button
                type="button"
                className={`nav-btn ${isLeftPanelOpen ? 'nav-btn-active' : ''}`}
                onClick={toggleLeftPanel}
                title="Toggle gate library"
              >
                Gates
              </button>
              <button
                type="button"
                className={`nav-btn ${isRightPanelOpen ? 'nav-btn-active' : ''}`}
                onClick={toggleRightPanel}
                title="Toggle Bloch sphere"
              >
                Bloch
              </button>
              <button
                type="button"
                className={`nav-btn ${isBottomPanelOpen ? 'nav-btn-active' : ''}`}
                onClick={toggleBottomPanel}
                title="Toggle bottom panel"
              >
                Inspector
              </button>

              <div className="w-px h-4 bg-ql-border mx-0.5 hidden sm:block" />

              {/* Undo */}
              <button
                type="button"
                className="nav-btn"
                onClick={() => undo().catch(() => {})}
                disabled={!circuit}
                title="Undo last action (Ctrl+Z)"
              >
                ↩ Undo
              </button>

              <div className="w-px h-4 bg-ql-border mx-0.5 hidden sm:block" />

              {/* Reset simulation */}
              <button
                type="button"
                className="nav-btn"
                onClick={handleReset}
                disabled={!circuit}
                title="Clear simulation results"
              >
                ↺ Reset
              </button>

              {/* Run */}
              <button
                type="button"
                data-tour="run-button"
                className="nav-btn-primary"
                onClick={handleRun}
                disabled={!circuit || isRunning}
                title="Run full simulation"
              >
                {isRunning ? '⏳' : '▶'} Run
              </button>
            </div>
          </div>
        )}
      </header>

      <SettingsPanel
        isOpen={isSettingsOpen}
        onClose={() => setSettingsOpen(false)}
      />
    </>
  )
}
