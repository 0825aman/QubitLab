/**
 * LearnDocsView — Documentation, Tutorials, and Gate / API Reference (design.md §§2, 8, 11).
 */

import { useState } from 'react'
import { useUIStore } from '../../store/uiStore'
import { useCircuitStore } from '../../store/circuitStore'
import { useProjectStore } from '../../store/projectStore'
import { launchStarterTemplate } from '../../utils/starterLauncher'
import {
  GATE_REFERENCE_ROWS,
  PLATFORM_RESOURCES,
  CATEGORY_INFO,
  STARTER_TEMPLATES,
} from '../../data/platformResources'
import CategorySelector from './CategorySelector'
import PlatformFooter from '../layout/PlatformFooter'

export default function LearnDocsView() {
  const {
    resourceSearch,
    setResourceSearch,
    selectedCategory,
    setSelectedCategory,
    setActiveView,
    setActiveCircuit,
  } = useUIStore()

  const loadCircuit = useCircuitStore((s) => s.loadCircuit)
  const activeProjectId = useProjectStore((s) => s.activeProjectId)
  const refreshActiveProject = useProjectStore((s) => s.refreshActiveProject)
  const [launchingId, setLaunchingId] = useState<string | null>(null)
  const [launchError, setLaunchError] = useState<string | null>(null)
  const [collapsedDocs, setCollapsedDocs] = useState<Record<string, boolean>>({})
  const [expandedApiDocs, setExpandedApiDocs] = useState<Record<string, boolean>>({})

  const q = resourceSearch.trim().toLowerCase()

  const docs = PLATFORM_RESOURCES.filter((item) => {
    const matchQ =
      !q ||
      item.title.toLowerCase().includes(q) ||
      item.summary.toLowerCase().includes(q) ||
      item.meta.toLowerCase().includes(q) ||
      Boolean(item.tutorialDocs?.concept.toLowerCase().includes(q)) ||
      Boolean(item.tutorialDocs?.gateSequence.toLowerCase().includes(q)) ||
      Boolean(
        item.apiDocs?.endpoints.some(
          (ep) =>
            ep.path.toLowerCase().includes(q) ||
            ep.summary.toLowerCase().includes(q),
        ),
      )
    const matchCat = q ? true : item.category === selectedCategory
    return matchQ && matchCat
  })

  const tutorials = docs.filter((item) => item.kind === 'Tutorial')
  const references = docs.filter((item) => item.kind !== 'Tutorial')

  const gates = GATE_REFERENCE_ROWS.filter((g) => {
    const matchQ =
      !q ||
      g.symbol.toLowerCase().includes(q) ||
      g.name.toLowerCase().includes(q) ||
      g.effect.toLowerCase().includes(q)
    const matchCat = q ? true : g.category === selectedCategory
    return matchQ && matchCat
  })

  const handleLaunchTutorial = async (starterId: string) => {
    const template = STARTER_TEMPLATES.find((t) => t.id === starterId)
    if (!template) return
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
      setLaunchError(err instanceof Error ? err.message : 'Unable to launch tutorial circuit')
    } finally {
      setLaunchingId(null)
    }
  }

  const toggleTutorialDocs = (id: string) => {
    setCollapsedDocs((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  const toggleApiDocs = (id: string) => {
    setExpandedApiDocs((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  return (
    <main className="flex-1 min-h-0 overflow-y-auto bg-ql-bg text-ql-text">
      <div
        className="mx-auto py-6 sm:py-10 space-y-8 sm:space-y-10"
        style={{
          width: 'min(calc(100% - 2 * var(--page-gutter)), var(--content-max-width))',
        }}
      >
        <div data-tour="learn-docs-hub" className="space-y-6">
          <section className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-ql-border pb-6">
          <div className="space-y-1">
            <div className="text-xs font-semibold uppercase tracking-wider text-ql-text-muted">
              Interactive Tutorials, Documentation &amp; API Reference
            </div>
            <h1 className="text-2xl sm:text-3xl font-normal text-ql-text">
              Learning &amp; Technical Reference
            </h1>
            <p className="text-sm text-ql-text-muted max-w-2xl">
              {CATEGORY_INFO[selectedCategory].intro}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 w-full md:w-auto">
            <input
              type="search"
              value={resourceSearch}
              onChange={(e) => setResourceSearch(e.target.value)}
              placeholder="Search tutorials, docs & gates…"
              aria-label="Search documentation and gates"
              className="flex-1 md:w-64 h-10 px-3 rounded bg-ql-surface border border-ql-border text-sm text-ql-text
                         placeholder:text-ql-text-muted focus:outline-none focus:border-ql-accent"
            />
            <button
              type="button"
              onClick={() => setActiveView('composer')}
              className="nav-btn-primary px-4 py-2.5 text-xs shrink-0 text-center"
            >
              Open Composer
            </button>
          </div>
        </section>

        <CategorySelector selected={selectedCategory} onSelect={setSelectedCategory} />
        </div>

        {launchError && (
          <div
            role="alert"
            className="rounded border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-200 flex items-center justify-between gap-3"
          >
            <span>Could not create tutorial circuit: {launchError}</span>
            <button
              type="button"
              onClick={() => setLaunchError(null)}
              className="font-semibold underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Interactive Circuit Tutorials with attached Documentation */}
        <section className="space-y-5" aria-label="Interactive Circuit Tutorials">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-medium text-ql-text">
                {q
                  ? 'Matching Circuit Tutorials'
                  : `${CATEGORY_INFO[selectedCategory].fullName} Tutorials`}
              </h2>
              <p className="text-xs text-ql-text-muted">
                Inspect each tutorial’s gate walkthrough and verified Qiskit outcome, then click Launch in Composer to load and simulate it live.
              </p>
            </div>
            <span className="text-xs font-mono text-ql-text-muted">
              {tutorials.length} interactive {tutorials.length === 1 ? 'tutorial' : 'tutorials'}
            </span>
          </div>

          {tutorials.length === 0 ? (
            <div className="resource-card flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-ql-text-muted">
                No tutorials matched &ldquo;{resourceSearch}&rdquo;.
              </p>
              <button
                type="button"
                onClick={() => setResourceSearch('')}
                className="text-xs font-semibold text-ql-accent hover:underline shrink-0"
              >
                Clear search
              </button>
            </div>
          ) : (
            <div className="space-y-5">
              {tutorials.map((item) => {
                const template = item.starterId
                  ? STARTER_TEMPLATES.find((t) => t.id === item.starterId)
                  : undefined
                const isLaunching = Boolean(template && launchingId === template.id)
                const isCollapsed = Boolean(collapsedDocs[item.id])

                return (
                  <article key={item.id} className="resource-card space-y-4">
                    <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-wider text-ql-text-muted">
                          <span>
                            {item.kind} · {item.category}
                          </span>
                          {template && (
                            <span className="font-mono normal-case px-2 py-0.5 rounded bg-ql-bg border border-ql-border text-ql-text-muted">
                              {template.numQubits} {template.numQubits === 1 ? 'qubit' : 'qubits'} ·{' '}
                              {template.gates.length} gates
                            </span>
                          )}
                        </div>
                        <h3 className="text-lg font-medium text-ql-text">{item.title}</h3>
                        <p className="text-sm text-ql-text-muted leading-relaxed max-w-3xl">
                          {item.summary}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {item.tutorialDocs && (
                          <button
                            type="button"
                            aria-expanded={!isCollapsed}
                            onClick={() => toggleTutorialDocs(item.id)}
                            className="px-3 py-2 rounded border border-ql-border bg-ql-bg text-xs font-medium text-ql-text hover:border-ql-accent"
                          >
                            {isCollapsed ? 'Show Documentation' : 'Hide Documentation'}
                          </button>
                        )}
                        {template && (
                          <button
                            type="button"
                            disabled={launchingId !== null}
                            onClick={() => handleLaunchTutorial(template.id)}
                            className="nav-btn-primary px-4 py-2 text-xs font-semibold shrink-0"
                          >
                            {isLaunching ? 'Launching…' : 'Launch in Composer'}
                          </button>
                        )}
                      </div>
                    </div>

                    {item.tutorialDocs && (
                      <div className="rounded bg-ql-bg/70 border border-ql-border px-3 py-2 text-xs flex flex-wrap items-center gap-2">
                        <span className="font-semibold uppercase tracking-wider text-ql-text-muted">
                          Gate Sequence:
                        </span>
                        <code className="font-mono text-ql-accent">
                          {item.tutorialDocs.gateSequence}
                        </code>
                      </div>
                    )}

                    {item.tutorialDocs && !isCollapsed && (
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-4 border-t border-ql-border/70 text-xs">
                        <div className="lg:col-span-5 space-y-3">
                          <div className="space-y-1">
                            <div className="font-semibold uppercase tracking-wider text-ql-text-muted text-[11px]">
                              Circuit Theory &amp; Documentation
                            </div>
                            <p className="text-sm text-ql-text leading-relaxed">
                              {item.tutorialDocs.concept}
                            </p>
                          </div>

                          <div className="space-y-1">
                            <div className="font-semibold uppercase tracking-wider text-ql-text-muted text-[11px]">
                              Quantum State &amp; Observable
                            </div>
                            <code className="block rounded bg-ql-bg border border-ql-border px-3 py-2 font-mono text-xs text-ql-text">
                              {item.tutorialDocs.formula}
                            </code>
                          </div>

                          <div className="space-y-1">
                            <div className="font-semibold uppercase tracking-wider text-ql-text-muted text-[11px]">
                              Verified Simulation Output (Qiskit)
                            </div>
                            <p className="rounded bg-ql-bg border border-ql-border px-3 py-2 text-ql-text leading-relaxed">
                              {item.tutorialDocs.expectedOutcome}
                            </p>
                          </div>
                        </div>

                        <div className="lg:col-span-7 space-y-3">
                          <div className="space-y-1.5">
                            <div className="font-semibold uppercase tracking-wider text-ql-text-muted text-[11px]">
                              Step-by-Step Walkthrough
                            </div>
                            <ol className="list-decimal list-inside space-y-1.5 text-sm text-ql-text-muted leading-relaxed">
                              {item.tutorialDocs.steps.map((stepText, idx) => (
                                <li key={idx} className="text-ql-text">
                                  <span className="text-ql-text-muted">{stepText}</span>
                                </li>
                              ))}
                            </ol>
                          </div>

                          <div className="rounded bg-ql-bg/50 border border-ql-border/80 px-3 py-2.5 space-y-1">
                            <div className="font-semibold uppercase tracking-wider text-ql-text-muted text-[11px]">
                              Try Next in Composer
                            </div>
                            <p className="text-xs text-ql-text-muted leading-relaxed">
                              {item.tutorialDocs.nextExperiment}
                            </p>
                          </div>
                        </div>
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
          )}
        </section>

        {/* Reference Documentation & API */}
        {references.length > 0 && (
          <section className="space-y-4">
            <h2 className="text-lg font-medium text-ql-text">
              Reference Documentation &amp; API
            </h2>
            <div className="space-y-4">
              {references.map((item) => {
                const template = item.starterId
                  ? STARTER_TEMPLATES.find((t) => t.id === item.starterId)
                  : undefined
                const isLaunching = Boolean(template && launchingId === template.id)
                const isApiExpanded = Boolean(expandedApiDocs[item.id])

                return (
                  <article key={item.id} className="resource-card space-y-4">
                    <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-wider text-ql-text-muted">
                          <span>
                            {item.kind} · {item.category}
                          </span>
                          <span className="font-mono normal-case px-2 py-0.5 rounded bg-ql-bg border border-ql-border text-ql-text-muted">
                            {item.meta}
                          </span>
                        </div>
                        <h3 className="text-base font-medium text-ql-text">{item.title}</h3>
                        <p className="text-sm text-ql-text-muted leading-relaxed max-w-3xl">
                          {item.summary}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {item.apiDocs && (
                          <button
                            type="button"
                            aria-expanded={isApiExpanded}
                            onClick={() => toggleApiDocs(item.id)}
                            className="px-3 py-2 rounded border border-ql-border bg-ql-bg text-xs font-medium text-ql-text hover:border-ql-accent shrink-0"
                          >
                            {isApiExpanded ? 'Hide API Examples' : 'Show API Examples'}
                          </button>
                        )}
                        {template && (
                          <button
                            type="button"
                            disabled={launchingId !== null}
                            onClick={() => handleLaunchTutorial(template.id)}
                            className="nav-btn-primary px-4 py-2 text-xs font-semibold shrink-0"
                          >
                            {isLaunching ? 'Launching…' : 'Launch in Composer'}
                          </button>
                        )}
                        {!item.apiDocs && !template && item.targetView !== 'learn' && (
                          <button
                            type="button"
                            onClick={() => setActiveView(item.targetView)}
                            className="px-3 py-2 rounded border border-ql-border bg-ql-bg text-xs font-semibold text-ql-accent hover:border-ql-accent shrink-0"
                          >
                            Open →
                          </button>
                        )}
                      </div>
                    </div>

                    {item.apiDocs && isApiExpanded && (
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-4 border-t border-ql-border/70 text-xs">
                        <div className="lg:col-span-6 space-y-3 min-w-0">
                          <div className="space-y-1">
                            <div className="font-semibold uppercase tracking-wider text-ql-text-muted text-[11px]">
                              Endpoint Reference
                            </div>
                            <p className="text-xs text-ql-text-muted leading-relaxed">
                              {item.apiDocs.baseUrlNote}
                            </p>
                          </div>

                          <div className="space-y-2">
                            {item.apiDocs.endpoints.map((ep) => (
                              <div
                                key={`${ep.method}-${ep.path}`}
                                className="rounded bg-ql-bg border border-ql-border px-3 py-2 space-y-1"
                              >
                                <div className="flex flex-wrap items-center gap-2 font-mono">
                                  <span className="font-bold text-ql-accent">{ep.method}</span>
                                  <code className="text-ql-text">{ep.path}</code>
                                </div>
                                <p className="text-ql-text-muted leading-relaxed">{ep.summary}</p>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="lg:col-span-6 space-y-3 min-w-0">
                          <div className="space-y-1.5">
                            <div className="font-semibold uppercase tracking-wider text-ql-text-muted text-[11px]">
                              Request · {item.apiDocs.requestExample.title}
                            </div>
                            <pre className="rounded bg-ql-bg border border-ql-border p-3 font-mono text-xs text-ql-text overflow-x-auto leading-relaxed">
                              <code>{item.apiDocs.requestExample.payload}</code>
                            </pre>
                          </div>

                          <div className="space-y-1.5">
                            <div className="font-semibold uppercase tracking-wider text-ql-text-muted text-[11px]">
                              Response · {item.apiDocs.responseExample.title}
                            </div>
                            <pre className="rounded bg-ql-bg border border-ql-border p-3 font-mono text-xs text-ql-text overflow-x-auto leading-relaxed">
                              <code>{item.apiDocs.responseExample.payload}</code>
                            </pre>
                          </div>
                        </div>
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
          </section>
        )}

        {/* Gate Matrix Reference Table */}
        <section className="resource-card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-medium text-ql-text">Quantum Gate Reference</h2>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-ql-border text-ql-text-muted uppercase text-[11px] tracking-wider">
                  <th className="py-2 pr-4 font-semibold">Gate</th>
                  <th className="py-2 pr-4 font-semibold">Name</th>
                  <th className="py-2 pr-4 font-semibold">Operator</th>
                  <th className="py-2 font-semibold">Physical Effect</th>
                </tr>
              </thead>
              <tbody>
                {(gates.length > 0 ? gates : GATE_REFERENCE_ROWS).map((row) => (
                  <tr key={row.symbol} className="border-b border-ql-border/50">
                    <td className="py-2.5 pr-4 font-mono font-bold text-ql-accent">{row.symbol}</td>
                    <td className="py-2.5 pr-4 font-medium text-ql-text">{row.name}</td>
                    <td className="py-2.5 pr-4 font-mono text-ql-text-muted">{row.matrixSummary}</td>
                    <td className="py-2.5 text-ql-text-muted">{row.effect}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <PlatformFooter />
    </main>
  )
}
