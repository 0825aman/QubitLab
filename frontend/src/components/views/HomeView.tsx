/**
 * HomeView — IBM-Quantum-inspired discovery & platform landing hub (design.md §§2, 3, 8, 10, 11).
 * Connects directly to live QubitLab circuits, templates, settings, and Composer workspace.
 */

import { useState, useEffect } from 'react'
import { useUIStore } from '../../store/uiStore'
import { useCircuitStore } from '../../store/circuitStore'
import { useProjectStore } from '../../store/projectStore'
import { useSettingsStore } from '../../store/settingsStore'
import { docsUrl, resolvedApiOrigin } from '../../api/base'
import { launchStarterTemplate } from '../../utils/starterLauncher'
import {
  CATEGORY_INFO,
  PLATFORM_RESOURCES,
  RESEARCH_HIGHLIGHTS,
  STARTER_TEMPLATES,
  type StarterCircuitTemplate,
} from '../../data/platformResources'
import CategorySelector from './CategorySelector'
import PlatformFooter from '../layout/PlatformFooter'

export default function HomeView() {
  const {
    resourceSearch,
    setResourceSearch,
    selectedCategory,
    setSelectedCategory,
    setActiveView,
    setActiveCircuit,
  } = useUIStore()

  const circuit = useCircuitStore((s) => s.circuit)
  const loadCircuit = useCircuitStore((s) => s.loadCircuit)
  const activeProjectId = useProjectStore((s) => s.activeProjectId)
  const refreshActiveProject = useProjectStore((s) => s.refreshActiveProject)
  const { settings, fetchSettings } = useSettingsStore()

  const [launchingId, setLaunchingId] = useState<string | null>(null)
  const [launchError, setLaunchError] = useState<string | null>(null)
  const [copiedCurl, setCopiedCurl] = useState(false)

  const apiOrigin = resolvedApiOrigin()
  const curlQuickstart = `curl -X POST ${apiOrigin}/api/v1/circuit \\
  -H "Content-Type: application/json" \\
  -d '{"name":"Bell Pair","num_qubits":2}'

curl -X POST ${apiOrigin}/api/v1/simulation/run \\
  -H "Content-Type: application/json" \\
  -d '{"circuit_id":"<CIRCUIT_ID>"}'

curl -X POST ${apiOrigin}/api/v1/agent/chat \\
  -H "Content-Type: application/json" \\
  -d '{"circuit_id":"<CIRCUIT_ID>","message":"Verify entanglement"}'`

  const handleCopyCurl = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(curlQuickstart).catch(() => {})
    }
    setCopiedCurl(true)
    setTimeout(() => setCopiedCurl(false), 1500)
  }

  useEffect(() => {
    if (!settings) {
      fetchSettings().catch(() => {})
    }
  }, [settings, fetchSettings])

  const launchStarterCircuit = async (template: StarterCircuitTemplate) => {
    setLaunchingId(template.id)
    setLaunchError(null)
    try {
      await launchStarterTemplate(template, {
        loadCircuit,
        setActiveCircuit,
        setActiveView,
        projectId: activeProjectId ?? undefined,
        onProjectRefresh: activeProjectId ? refreshActiveProject : undefined,
      })
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : 'Unable to create starter circuit')
    } finally {
      setLaunchingId(null)
    }
  }

  const handleLaunchTemplateById = (starterId?: string) => {
    if (!starterId) {
      setActiveView('composer')
      return
    }
    const tpl = STARTER_TEMPLATES.find((t) => t.id === starterId)
    if (tpl) {
      launchStarterCircuit(tpl).catch(() => {})
    }
  }

  const normalizedQuery = resourceSearch.trim().toLowerCase()

  const filteredResources = PLATFORM_RESOURCES.filter((item) => {
    const matchesQuery =
      !normalizedQuery ||
      item.title.toLowerCase().includes(normalizedQuery) ||
      item.summary.toLowerCase().includes(normalizedQuery) ||
      item.kind.toLowerCase().includes(normalizedQuery)
    const matchesCategory = normalizedQuery ? true : item.category === selectedCategory
    return matchesQuery && matchesCategory
  })

  const activeCategoryMeta = CATEGORY_INFO[selectedCategory]

  return (
    <main className="flex-1 min-h-0 overflow-y-auto bg-ql-bg text-ql-text">
      <div
        className="mx-auto py-6 sm:py-10 space-y-8 sm:space-y-12"
        style={{
          width: 'min(calc(100% - 2 * var(--page-gutter)), var(--content-max-width))',
        }}
      >
        {/* ── 1. Hero & Primary Entry CTA ── */}
        <section className="space-y-5 sm:space-y-6 border-b border-ql-border pb-6 sm:pb-10">
          <div className="space-y-3 max-w-3xl">
            <div className="text-xs font-semibold uppercase tracking-wider text-ql-text-muted">
              Quantum Workspace &amp; Deterministic Simulation
            </div>
            <h1 className="text-2xl sm:text-4xl font-normal tracking-tight text-ql-text">
              QubitLab Quantum Platform
            </h1>
            <p className="text-sm sm:text-base text-ql-text-muted leading-relaxed">
              Design multi-qubit circuits visually, verify physical rotations on a live 3D Bloch sphere,
              and inspect statevectors with a Qiskit-grounded AI assistant.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setActiveView('composer')}
              className="nav-btn-primary px-5 py-2.5 text-sm"
            >
              {circuit ? `Return to Composer (${circuit.name})` : 'Open Circuit Composer'}
            </button>
            <button
              type="button"
              onClick={() => handleLaunchTemplateById('bell-phi-plus')}
              disabled={launchingId !== null}
              className="nav-btn px-4 py-2.5 text-sm"
            >
              {launchingId === 'bell-phi-plus' ? 'Creating Bell Circuit…' : '+ New Bell State Circuit'}
            </button>
            <button
              type="button"
              onClick={() => setActiveView('learn')}
              className="text-sm text-ql-accent hover:underline px-2 py-2 font-medium"
            >
              Browse Documentation &amp; Gate Math →
            </button>
          </div>

          {launchError && (
            <div
              role="alert"
              className="text-xs text-ql-red bg-ql-red/10 border border-ql-red/40 rounded px-3 py-2 max-w-xl"
            >
              {launchError}
            </div>
          )}
        </section>

        {/* ── 2. Resource Search & Domain Category Selector (design.md §8) ── */}
        <section aria-labelledby="resources-heading" className="space-y-6">
          <div data-tour="home-templates" className="space-y-6">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <h2 id="resources-heading" className="text-xl sm:text-2xl font-normal text-ql-text">
                  Explore by Quantum Domain
                </h2>
                <p className="text-sm text-ql-text-muted mt-1">
                  Filter tutorials, starter circuits, and technical references across QIS, Optimization, Simulation, and ML.
                </p>
              </div>

              <div className="w-full md:w-80">
                <label htmlFor="home-resource-search" className="sr-only">
                  Search for resources
                </label>
                <div className="relative flex items-center">
                  <input
                    id="home-resource-search"
                    type="search"
                    value={resourceSearch}
                    onChange={(e) => setResourceSearch(e.target.value)}
                    placeholder="Search for resources"
                    className="w-full h-10 pl-3 pr-8 bg-ql-surface border border-ql-border text-sm text-ql-text
                               placeholder:text-ql-text-muted rounded focus:outline-none focus:border-ql-accent"
                  />
                  {resourceSearch && (
                    <button
                      type="button"
                      onClick={() => setResourceSearch('')}
                      className="absolute right-2 text-xs text-ql-text-muted hover:text-ql-text px-1"
                      aria-label="Clear search"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>
            </div>

            <CategorySelector selected={selectedCategory} onSelect={setSelectedCategory} />
          </div>

          {/* Active Category Overview + Local Compute Access Card */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="resource-card lg:col-span-2 flex flex-col justify-between gap-4 min-w-0">
              <div className="space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-ql-accent">
                  {activeCategoryMeta.label} · Overview
                </div>
                <h3 className="text-lg font-medium text-ql-text">{activeCategoryMeta.fullName}</h3>
                <p className="text-sm text-ql-text-muted leading-relaxed">{activeCategoryMeta.intro}</p>
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => setActiveView('learn')}
                  className="text-sm text-ql-accent hover:underline font-medium"
                >
                  Open {activeCategoryMeta.label} Reference →
                </button>
              </div>
            </div>

            {/* Simulator & Assistant Runtime CTA */}
            <div className="resource-card bg-ql-surface flex flex-col justify-between gap-4 min-w-0">
              <div className="space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-ql-text-muted">
                  Compute &amp; Assistant Runtime
                </div>
                <h3 className="text-lg font-medium text-ql-text">Quantum &amp; Agentic AI Runtime</h3>
                <div className="text-xs font-mono space-y-1 text-ql-text-muted pt-1">
                  <div className="flex justify-between gap-2">
                    <span>Simulator</span>
                    <span className="text-ql-text font-medium">Qiskit Statevector / Aer</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>Auto-Simulate</span>
                    <span className="text-ql-text font-medium">
                      ≤ {settings?.auto_simulate_threshold ?? 5} qubits
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>AI Gateway</span>
                    <span className="text-ql-text font-medium truncate">
                      {settings ? `${settings.llm_provider} · ${settings.llm_model}` : 'Backend Managed'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>Agent Guardrails</span>
                    <span className="text-ql-text font-medium">
                      {settings?.agent_enabled === false ? 'Fallback Mode (Sim Active)' : '20 Tools · HITL Approval'}
                    </span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveView('workloads')}
                className="nav-btn w-full py-2 text-xs"
              >
                Inspect Active Workloads →
              </button>
            </div>
          </div>

          {/* ── 3. Filtered Resource Cards Grid (balanced 2x2 when 4 items, 3 cols otherwise) ── */}
          {filteredResources.length === 0 ? (
            <div className="resource-card text-sm text-ql-text-muted">
              No resources matched “{resourceSearch}”. Try clearing the filter or browsing another domain.
            </div>
          ) : (
            <div
              className={
                filteredResources.length === 2 || filteredResources.length === 4
                  ? 'grid grid-cols-1 md:grid-cols-2 gap-6'
                  : 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6'
              }
            >
              {filteredResources.map((item) => {
                const isLaunching = item.starterId && launchingId === item.starterId
                return (
                  <article
                    key={item.id}
                    className="resource-card flex flex-col justify-between gap-4 min-w-0"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs font-medium">
                        <span className="uppercase tracking-wider text-ql-text-muted">
                          {item.kind}
                        </span>
                        <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-ql-surface text-ql-text-muted border border-ql-border">
                          {item.category}
                        </span>
                      </div>
                      <h3 className="text-base font-medium text-ql-text leading-snug">
                        {item.title}
                      </h3>
                      <p className="text-sm text-ql-text-muted leading-relaxed">
                        {item.summary}
                      </p>
                    </div>

                    <div className="pt-2 border-t border-ql-border/70 flex items-center justify-between gap-2">
                      <span className="text-xs text-ql-text-muted truncate">{item.meta}</span>
                      <button
                        type="button"
                        disabled={Boolean(isLaunching)}
                        onClick={() =>
                          item.starterId
                            ? handleLaunchTemplateById(item.starterId)
                            : setActiveView(item.targetView)
                        }
                        className="text-xs font-semibold text-ql-accent hover:underline shrink-0"
                      >
                        {isLaunching
                          ? 'Loading…'
                          : item.starterId
                            ? 'Launch in Composer →'
                            : 'Open →'}
                      </button>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </section>

        {/* ── 4. Research Highlights & Developer Quickstart ── */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-2">
          <div className="lg:col-span-7 space-y-4 min-w-0">
            <h2 className="text-xl font-normal text-ql-text">Architecture &amp; Research Highlights</h2>
            <div className="space-y-3">
              {RESEARCH_HIGHLIGHTS.map((item) => (
                <article key={item.id} className="resource-card space-y-1.5">
                  <div className="text-[11px] font-medium text-ql-text-muted uppercase tracking-wider">
                    {item.category} · {item.meta}
                  </div>
                  <h3 className="text-base font-medium text-ql-text">{item.title}</h3>
                  <p className="text-sm text-ql-text-muted leading-relaxed">{item.summary}</p>
                </article>
              ))}
            </div>
          </div>

          <div className="lg:col-span-5 space-y-4 min-w-0">
            <h2 className="text-xl font-normal text-ql-text">Developer Quickstart</h2>
            <div className="resource-card space-y-3 bg-ql-surface min-w-0">
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm text-ql-text-muted leading-relaxed">
                  Create circuits, execute Qiskit statevector runs, and query the tool-grounded LangGraph agent via REST.
                </p>
                <button
                  type="button"
                  onClick={handleCopyCurl}
                  className="px-2.5 py-1 rounded border border-ql-border bg-ql-bg text-[11px] font-medium text-ql-text hover:border-ql-accent shrink-0"
                >
                  {copiedCurl ? 'Copied ✓' : 'Copy'}
                </button>
              </div>
              <pre className="p-3 rounded bg-ql-bg border border-ql-border text-xs font-mono text-ql-text overflow-x-auto leading-relaxed">
                {curlQuickstart}
              </pre>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <a
                  href={docsUrl()}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-semibold text-ql-accent hover:underline"
                >
                  Interactive Swagger UI (/docs) ↗
                </a>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveView('learn')}
                    className="text-xs font-medium text-ql-text-muted hover:text-ql-accent"
                  >
                    API Reference →
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveView('composer')}
                    className="nav-btn text-xs"
                  >
                    Open Composer
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      <PlatformFooter />
    </main>
  )
}
