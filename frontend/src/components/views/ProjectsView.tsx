import { useState, type FormEvent } from 'react'
import { useAuthStore } from '../../store/authStore'
import { useCircuitStore } from '../../store/circuitStore'
import { useProjectStore } from '../../store/projectStore'
import { useUIStore } from '../../store/uiStore'
import PlatformFooter from '../layout/PlatformFooter'

function formatTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString()
  } catch {
    return iso
  }
}

export default function ProjectsView() {
  const user = useAuthStore((s) => s.user)
  const {
    projects,
    activeProjectId,
    activeProjectDetail,
    isLoadingProjects,
    isLoadingDetail,
    isMutating,
    error,
    createProject,
    selectProject,
    renameProject,
    deleteProject,
    createCircuitInProject,
    openCircuitInProject,
    deleteCircuitInProject,
    deleteSimulationDataInProject,
    clearCircuitChatInProject,
    clearError,
  } = useProjectStore()
  const activeCircuit = useCircuitStore((s) => s.circuit)
  const setActiveView = useUIStore((s) => s.setActiveView)

  // Create Project form state
  const [projectName, setProjectName] = useState('')
  const [projectDescription, setProjectDescription] = useState('')
  const [createInitialCircuit, setCreateInitialCircuit] = useState(true)
  const [initialCircuitName, setInitialCircuitName] = useState('Bell State Starter')
  const [initialQubits, setInitialQubits] = useState(2)
  const [openComposerAfterCreate, setOpenComposerAfterCreate] = useState(false)

  // New Circuit inside active project form state
  const [newCircuitName, setNewCircuitName] = useState('')
  const [newCircuitQubits, setNewCircuitQubits] = useState(2)

  // Inline rename / delete confirmation states
  const [renamingProjectId, setRenamingProjectId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [confirmDeleteProjectId, setConfirmDeleteProjectId] = useState<string | null>(null)
  const [confirmDeleteCircuitId, setConfirmDeleteCircuitId] = useState<string | null>(null)
  const [confirmDeleteSimCircuitId, setConfirmDeleteSimCircuitId] = useState<string | null>(null)
  const [statusBanner, setStatusBanner] = useState<string | null>(null)

  const handleCreateProject = async (e: FormEvent) => {
    e.preventDefault()
    if (!user || !projectName.trim()) return
    setStatusBanner(null)
    clearError()
    try {
      const created = await createProject(
        projectName,
        projectDescription,
        user.user_id,
        createInitialCircuit
          ? { name: initialCircuitName.trim() || 'Main Circuit', numQubits: initialQubits }
          : null,
        openComposerAfterCreate,
      )
      setProjectName('')
      setProjectDescription('')
      setStatusBanner(`Created project "${created.name}". All circuits, simulations, and AI chats are isolated here.`)
    } catch {
      // store records error
    }
  }

  const handleCreateCircuit = async (e: FormEvent) => {
    e.preventDefault()
    if (!activeProjectId || !newCircuitName.trim()) return
    setStatusBanner(null)
    try {
      await createCircuitInProject(activeProjectId, newCircuitName, newCircuitQubits, false)
      setNewCircuitName('')
      setStatusBanner('Circuit added to active project.')
    } catch {
      // handled in store
    }
  }

  const handleRenameSubmit = async (projectId: string) => {
    if (!renameDraft.trim()) return
    try {
      await renameProject(projectId, renameDraft)
      setRenamingProjectId(null)
      setRenameDraft('')
    } catch {
      // handled in store
    }
  }

  const activeCircuits = activeProjectDetail?.circuits ?? []
  const activeConversations = activeProjectDetail?.conversations ?? []

  return (
    <main className="flex-1 min-h-0 overflow-y-auto bg-ql-bg text-ql-text">
      <div
        className="mx-auto py-5 sm:py-8 space-y-6 sm:space-y-8"
        style={{
          width: 'min(calc(100% - 2 * var(--page-gutter)), var(--content-max-width))',
        }}
      >
        {/* Page Header */}
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-ql-border pb-5">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-ql-text-muted">
              Account Workspace ·{' '}
              {user?.auth_provider === 'guest' ? 'Temporary guest session' : user?.email}
            </div>
            <h1 className="text-2xl sm:text-3xl font-normal text-ql-text mt-1">
              Create Project &amp; Saved History
            </h1>
            <p className="text-xs text-ql-text-muted mt-1">
              Every project stores its own circuits, simulation runs, and AI Agent conversations independently.
            </p>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            {activeProjectId && (
              <button
                type="button"
                onClick={() => setActiveView('composer')}
                className="nav-btn-primary px-4 py-2 text-xs w-full sm:w-auto text-center"
              >
                Open Active Project in Composer →
              </button>
            )}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded border border-ql-red/40 bg-ql-red/10 px-3 py-2 text-xs text-ql-red flex items-center justify-between"
          >
            <span>{error}</span>
            <button type="button" onClick={clearError} className="underline ml-3">
              Dismiss
            </button>
          </div>
        )}

        {statusBanner && (
          <div
            role="status"
            className="rounded border border-ql-green/40 bg-ql-green/10 px-3 py-2 text-xs text-ql-green flex items-center justify-between"
          >
            <span>{statusBanner}</span>
            <button type="button" onClick={() => setStatusBanner(null)} className="underline ml-3">
              Dismiss
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Create Project + Account Project List */}
          <div className="lg:col-span-5 space-y-6 min-w-0">
            {/* Create Project Form */}
            <section data-tour="create-project-card" className="resource-card space-y-4">
              <div>
                <h2 className="text-base font-semibold text-ql-text">Create Project</h2>
                <p className="text-xs text-ql-text-muted mt-0.5">
                  Start an isolated quantum workspace in your account.
                </p>
              </div>

              <form onSubmit={handleCreateProject} className="space-y-3">
                <div>
                  <label htmlFor="new-project-name" className="block text-xs text-ql-text-muted mb-1">
                    Project name
                  </label>
                  <input
                    id="new-project-name"
                    type="text"
                    required
                    maxLength={120}
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    placeholder="e.g. Teleportation Lab"
                    className="w-full h-9 px-3 rounded bg-ql-bg border border-ql-border text-xs text-ql-text focus:outline-none focus:border-ql-accent"
                  />
                </div>

                <div>
                  <label htmlFor="new-project-desc" className="block text-xs text-ql-text-muted mb-1">
                    Description (optional)
                  </label>
                  <textarea
                    id="new-project-desc"
                    rows={2}
                    maxLength={500}
                    value={projectDescription}
                    onChange={(e) => setProjectDescription(e.target.value)}
                    placeholder="Experiment goals, qubit ansatz, or algorithm notes"
                    className="w-full px-3 py-2 rounded bg-ql-bg border border-ql-border text-xs text-ql-text focus:outline-none focus:border-ql-accent"
                  />
                </div>

                <label className="flex items-center gap-2 text-xs text-ql-text cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createInitialCircuit}
                    onChange={(e) => setCreateInitialCircuit(e.target.checked)}
                    className="accent-ql-accent"
                  />
                  <span>Create initial circuit inside project</span>
                </label>

                {createInitialCircuit && (
                  <div className="rounded border border-ql-border bg-ql-bg p-3 space-y-2.5">
                    <div>
                      <label htmlFor="initial-circuit-name" className="block text-[11px] text-ql-text-muted mb-1">
                        Starter circuit name
                      </label>
                      <input
                        id="initial-circuit-name"
                        type="text"
                        value={initialCircuitName}
                        onChange={(e) => setInitialCircuitName(e.target.value)}
                        className="w-full h-8 px-2.5 rounded bg-ql-surface border border-ql-border text-xs text-ql-text focus:outline-none focus:border-ql-accent"
                      />
                    </div>
                    <div>
                      <label htmlFor="initial-circuit-qubits" className="block text-[11px] text-ql-text-muted mb-1">
                        Qubits: <span className="font-mono text-ql-text">{initialQubits}</span>
                      </label>
                      <input
                        id="initial-circuit-qubits"
                        type="range"
                        min={1}
                        max={8}
                        value={initialQubits}
                        onChange={(e) => setInitialQubits(Number(e.target.value))}
                        className="w-full accent-ql-accent"
                      />
                    </div>
                  </div>
                )}

                <label className="flex items-center gap-2 text-xs text-ql-text-muted cursor-pointer">
                  <input
                    type="checkbox"
                    checked={openComposerAfterCreate}
                    onChange={(e) => setOpenComposerAfterCreate(e.target.checked)}
                    className="accent-ql-accent"
                  />
                  <span>Open in Composer immediately after creation</span>
                </label>

                <button
                  type="submit"
                  disabled={isMutating || !projectName.trim()}
                  className="nav-btn-primary w-full h-9 text-xs font-semibold"
                >
                  {isMutating ? 'Creating Project…' : '+ Create Project'}
                </button>
              </form>
            </section>

            {/* Account Project History List */}
            <section className="resource-card space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-ql-text">
                  Saved Projects ({projects.length})
                </h2>
                {isLoadingProjects && (
                  <span className="text-[11px] text-ql-text-muted">Loading…</span>
                )}
              </div>

              {projects.length === 0 ? (
                <p className="text-xs text-ql-text-muted py-4">
                  No projects saved in this account yet. Create your first project above to begin.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {projects.map((p) => {
                    const isActive = p.project_id === activeProjectId
                    const isRenaming = renamingProjectId === p.project_id
                    const isConfirmingDelete = confirmDeleteProjectId === p.project_id
                    return (
                      <div
                        key={p.project_id}
                        className={`rounded border p-3 space-y-2 transition-colors ${
                          isActive
                            ? 'border-ql-accent bg-ql-accent/5'
                            : 'border-ql-border bg-ql-bg'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          {isRenaming ? (
                            <div className="flex-1 flex items-center gap-1.5">
                              <input
                                type="text"
                                aria-label="Rename project"
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                className="flex-1 h-7 px-2 rounded bg-ql-surface border border-ql-border text-xs text-ql-text"
                              />
                              <button
                                type="button"
                                onClick={() => handleRenameSubmit(p.project_id)}
                                className="nav-btn-primary text-[11px] py-1 px-2"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setRenamingProjectId(null)}
                                className="nav-btn text-[11px] py-1 px-2"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-medium text-ql-text truncate">
                                  {p.name}
                                </span>
                                {isActive && (
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-ql-accent/15 text-ql-accent border border-ql-accent/30">
                                    Active
                                  </span>
                                )}
                              </div>
                              {p.description && (
                                <p className="text-[11px] text-ql-text-muted mt-0.5 line-clamp-2">
                                  {p.description}
                                </p>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-ql-text-muted">
                          <span>{p.circuit_count} circuit(s)</span>
                          <span>·</span>
                          <span>{p.simulation_count} simulation(s)</span>
                          <span>·</span>
                          <span>{p.chat_message_count} AI msg(s)</span>
                        </div>

                        <div className="text-[10px] text-ql-text-muted">
                          Updated {formatTimestamp(p.updated_at)}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={() => selectProject(p.project_id, user?.user_id ?? null)}
                            className="nav-btn text-[11px] py-1 px-2.5"
                          >
                            {isActive ? 'Selected' : 'Select Project'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              selectProject(p.project_id, user?.user_id ?? null, { openComposer: true })
                            }
                            className="nav-btn text-[11px] py-1 px-2.5"
                          >
                            Open Composer
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingProjectId(p.project_id)
                              setRenameDraft(p.name)
                            }}
                            className="nav-btn text-[11px] py-1 px-2"
                          >
                            Rename
                          </button>

                          {isConfirmingDelete ? (
                            <div className="flex items-center gap-1 ml-auto">
                              <button
                                type="button"
                                disabled={isMutating}
                                onClick={() => {
                                  if (!user) return
                                  deleteProject(p.project_id, user.user_id)
                                    .then(() => {
                                      setConfirmDeleteProjectId(null)
                                      setStatusBanner(`Deleted project "${p.name}" and all its data.`)
                                    })
                                    .catch(() => {})
                                }}
                                className="px-2 py-1 rounded text-[11px] font-semibold bg-ql-red text-white hover:opacity-90"
                              >
                                Confirm Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteProjectId(null)}
                                className="nav-btn text-[11px] py-1 px-2"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteProjectId(p.project_id)}
                              className="px-2 py-1 rounded text-[11px] text-ql-red border border-ql-red/40 hover:bg-ql-red/10 ml-auto"
                            >
                              Delete Project
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Right Column: Active Project Circuits, Simulations & AI Chat History */}
          <div className="lg:col-span-7 space-y-6 min-w-0">
            {!activeProjectDetail ? (
              <section className="resource-card py-12 text-center space-y-2">
                <h2 className="text-base font-medium text-ql-text">No project selected</h2>
                <p className="text-xs text-ql-text-muted">
                  Create or select a project on the left to manage circuits, simulations, and AI Agent chat history inside it.
                </p>
              </section>
            ) : (
              <>
                {/* Active Project Circuits & Simulation Deletion */}
                <section className="resource-card space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ql-border pb-3">
                    <div>
                      <div className="text-[11px] uppercase tracking-wider text-ql-text-muted">
                        Project Workspace
                      </div>
                      <h2 className="text-lg font-semibold text-ql-text">
                        {activeProjectDetail.project.name}
                      </h2>
                    </div>
                    {isLoadingDetail && (
                      <span className="text-xs text-ql-text-muted">Refreshing…</span>
                    )}
                  </div>

                  {/* Add Circuit Inside This Project */}
                  <form
                    onSubmit={handleCreateCircuit}
                    className="flex flex-wrap items-end gap-3 p-3 rounded border border-ql-border bg-ql-bg"
                  >
                    <div className="flex-1 min-w-[160px]">
                      <label htmlFor="project-new-circuit" className="block text-[11px] text-ql-text-muted mb-1">
                        New circuit in this project
                      </label>
                      <input
                        id="project-new-circuit"
                        type="text"
                        required
                        value={newCircuitName}
                        onChange={(e) => setNewCircuitName(e.target.value)}
                        placeholder="e.g. QFT 3-Qubit"
                        className="w-full h-8 px-2.5 rounded bg-ql-surface border border-ql-border text-xs text-ql-text focus:outline-none focus:border-ql-accent"
                      />
                    </div>
                    <div className="w-full sm:w-28">
                      <label htmlFor="project-new-qubits" className="block text-[11px] text-ql-text-muted mb-1">
                        Qubits: <span className="font-mono text-ql-text">{newCircuitQubits}</span>
                      </label>
                      <input
                        id="project-new-qubits"
                        type="range"
                        min={1}
                        max={8}
                        value={newCircuitQubits}
                        onChange={(e) => setNewCircuitQubits(Number(e.target.value))}
                        className="w-full accent-ql-accent"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={isMutating || !newCircuitName.trim()}
                      className="nav-btn-primary h-8 px-3 text-xs"
                    >
                      + Add Circuit
                    </button>
                  </form>

                  {/* Circuits Table / Cards */}
                  <div className="space-y-2.5">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-ql-text-muted">
                      Circuits &amp; Simulation Data ({activeCircuits.length})
                    </h3>

                    {activeCircuits.length === 0 ? (
                      <p className="text-xs text-ql-text-muted py-3">
                        This project has no circuits yet. Add a circuit above or open Composer.
                      </p>
                    ) : (
                      activeCircuits.map((c) => {
                        const isLoaded = activeCircuit?.circuit_id === c.circuit_id
                        const confirmingCircuitDel = confirmDeleteCircuitId === c.circuit_id
                        const confirmingSimDel = confirmDeleteSimCircuitId === c.circuit_id
                        return (
                          <div
                            key={c.circuit_id}
                            className={`rounded border p-3 space-y-2 ${
                              isLoaded
                                ? 'border-ql-accent bg-ql-accent/5'
                                : 'border-ql-border bg-ql-bg'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-sm font-medium text-ql-text truncate">
                                  {c.name}
                                </span>
                                <span className="text-[11px] font-mono text-ql-text-muted">
                                  v{c.version}
                                </span>
                                {isLoaded && (
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-ql-green/15 text-ql-green border border-ql-green/30">
                                    Loaded
                                  </span>
                                )}
                              </div>
                              <span className="text-[10px] text-ql-text-muted">
                                {formatTimestamp(c.updated_at)}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-ql-text-muted">
                              <span>{c.num_qubits} qubits</span>
                              <span>·</span>
                              <span>{c.gate_count} gates</span>
                              <span>·</span>
                              <span>{c.simulation_count} simulation run(s)</span>
                              <span>·</span>
                              <span>{c.history_count} version log(s)</span>
                              <span>·</span>
                              <span>{c.chat_message_count} AI message(s)</span>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() =>
                                  openCircuitInProject(
                                    c.project_id,
                                    c.circuit_id,
                                    user?.user_id ?? null,
                                  )
                                }
                                className="nav-btn-primary text-[11px] py-1 px-2.5"
                              >
                                Open in Composer
                              </button>

                              {/* Delete simulation data inside this circuit */}
                              {confirmingSimDel ? (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={isMutating}
                                    onClick={() => {
                                      deleteSimulationDataInProject(c.circuit_id)
                                        .then(() => {
                                          setConfirmDeleteSimCircuitId(null)
                                          setStatusBanner(`Cleared simulation data for "${c.name}".`)
                                        })
                                        .catch(() => {})
                                    }}
                                    className="px-2 py-1 rounded text-[11px] font-semibold bg-ql-yellow text-black"
                                  >
                                    Confirm Clear Simulations
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteSimCircuitId(null)}
                                    className="nav-btn text-[11px] py-1 px-2"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={c.simulation_count === 0}
                                  onClick={() => setConfirmDeleteSimCircuitId(c.circuit_id)}
                                  className="nav-btn text-[11px] py-1 px-2 disabled:opacity-40"
                                >
                                  Delete Simulations
                                </button>
                              )}

                              {/* Delete circuit */}
                              {confirmingCircuitDel ? (
                                <div className="flex items-center gap-1 ml-auto">
                                  <button
                                    type="button"
                                    disabled={isMutating}
                                    onClick={() => {
                                      deleteCircuitInProject(c.circuit_id)
                                        .then(() => {
                                          setConfirmDeleteCircuitId(null)
                                          setStatusBanner(`Deleted circuit "${c.name}".`)
                                        })
                                        .catch(() => {})
                                    }}
                                    className="px-2 py-1 rounded text-[11px] font-semibold bg-ql-red text-white"
                                  >
                                    Confirm Delete Circuit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteCircuitId(null)}
                                    className="nav-btn text-[11px] py-1 px-2"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteCircuitId(c.circuit_id)}
                                  className="px-2 py-1 rounded text-[11px] text-ql-red border border-ql-red/40 hover:bg-ql-red/10 ml-auto"
                                >
                                  Delete Circuit
                                </button>
                              )}
                            </div>
                          </div>
                        )
                      })
                    )}
                  </div>
                </section>

                {/* AI Agent Conversations Scoped to This Project */}
                <section className="resource-card space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-ql-text">
                        AI Agent Conversations in &ldquo;{activeProjectDetail.project.name}&rdquo;
                      </h3>
                      <p className="text-[11px] text-ql-text-muted">
                        Saved exclusively within this project&apos;s circuits.
                      </p>
                    </div>
                  </div>

                  {activeConversations.length === 0 ? (
                    <p className="text-xs text-ql-text-muted py-3">
                      No AI Agent messages saved inside this project yet.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                      {activeConversations.map((msg) => (
                        <div
                          key={msg.id}
                          className="rounded border border-ql-border bg-ql-bg px-3 py-2 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 text-[10px] text-ql-text-muted">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`font-semibold uppercase ${
                                  msg.role === 'user' ? 'text-ql-accent' : 'text-ql-green'
                                }`}
                              >
                                {msg.role === 'user' ? 'You' : 'AI Agent'}
                              </span>
                              <span>·</span>
                              <span className="font-mono text-ql-text">{msg.circuit_name}</span>
                            </div>
                            <span>{formatTimestamp(msg.created_at)}</span>
                          </div>
                          <div className="text-ql-text whitespace-pre-wrap line-clamp-3">
                            {msg.content}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {activeCircuits.some((c) => c.chat_message_count > 0) && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-ql-border">
                      <span className="text-[11px] text-ql-text-muted">Clear AI chat by circuit:</span>
                      {activeCircuits
                        .filter((c) => c.chat_message_count > 0)
                        .map((c) => (
                          <button
                            key={c.circuit_id}
                            type="button"
                            disabled={isMutating}
                            onClick={() => {
                              clearCircuitChatInProject(c.circuit_id)
                                .then(() => setStatusBanner(`Cleared AI chat for "${c.name}".`))
                                .catch(() => {})
                            }}
                            className="nav-btn text-[11px] py-0.5 px-2"
                          >
                            Clear {c.name} ({c.chat_message_count})
                          </button>
                        ))}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        </div>

        <PlatformFooter />
      </div>
    </main>
  )
}
