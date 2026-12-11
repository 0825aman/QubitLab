// EmptyCircuitPrompt — shown when no circuit is loaded inside Composer
// Creates new circuits scoped strictly to the currently active project.

import { useState } from 'react'
import { useAuthStore } from '../../store/authStore'
import { useCircuitStore } from '../../store/circuitStore'
import { useProjectStore } from '../../store/projectStore'
import { useUIStore } from '../../store/uiStore'

export default function EmptyCircuitPrompt() {
  const { createCircuit, isLoading } = useCircuitStore()
  const {
    activeProjectId,
    activeProjectDetail,
    createCircuitInProject,
    createProject,
    isMutating,
  } = useProjectStore()
  const user = useAuthStore((s) => s.user)
  const { setActiveCircuit, setActiveView } = useUIStore()
  const [projectName, setProjectName] = useState('My Quantum Project')
  const [circuitName, setCircuitName] = useState('My Circuit')
  const [numQubits, setNumQubits] = useState(2)

  const busy = isLoading || isMutating

  const handleCreate = async () => {
    try {
      if (activeProjectId) {
        await createCircuitInProject(activeProjectId, circuitName, numQubits, true)
        return
      }
      if (user?.user_id) {
        await createProject(
          projectName.trim() || 'My Quantum Project',
          undefined,
          user.user_id,
          { name: circuitName.trim() || 'My Circuit', numQubits },
          true,
        )
        return
      }
      const circuit = await createCircuit(circuitName, numQubits)
      setActiveCircuit(circuit.circuit_id)
    } catch {
      // error shown in TopNav
    }
  }

  return (
    <div className="w-full h-full flex items-center justify-center bg-ql-bg p-4 overflow-y-auto">
      <div className="bg-ql-surface border border-ql-border rounded-lg p-5 sm:p-8 w-full max-w-xs flex flex-col gap-5">
        <div>
          <h2 className="text-ql-text font-semibold text-base mb-1">Create a Circuit</h2>
          <p className="text-ql-text-muted text-xs">
            {activeProjectDetail
              ? `Saving inside project "${activeProjectDetail.project.name}".`
              : 'Create a project and circuit to keep simulations & AI chats organized.'}
          </p>
        </div>

        <div className="flex flex-col gap-3">
          {!activeProjectId && (
            <div>
              <label className="text-xs text-ql-text-muted mb-1 block">Project name</label>
              <input
                type="text"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                className="w-full px-3 py-1.5 rounded bg-ql-surface-2 border border-ql-border text-ql-text
                           text-sm focus:outline-none focus:border-ql-accent"
              />
            </div>
          )}

          <div>
            <label className="text-xs text-ql-text-muted mb-1 block">Circuit name</label>
            <input
              type="text"
              value={circuitName}
              onChange={(e) => setCircuitName(e.target.value)}
              className="w-full px-3 py-1.5 rounded bg-ql-surface-2 border border-ql-border text-ql-text
                         text-sm focus:outline-none focus:border-ql-accent"
            />
          </div>

          <div>
            <label className="text-xs text-ql-text-muted mb-1 block">
              Qubits: <span className="text-ql-text font-mono">{numQubits}</span>
            </label>
            <input
              type="range"
              min={1}
              max={8}
              value={numQubits}
              onChange={(e) => setNumQubits(Number(e.target.value))}
              className="w-full accent-ql-accent"
            />
          </div>
        </div>

        <div className="space-y-2">
          <button
            className="nav-btn-primary py-2 text-sm font-semibold w-full"
            onClick={handleCreate}
            disabled={busy || !circuitName.trim()}
          >
            {busy ? 'Creating…' : '+ Create Circuit'}
          </button>
          <button
            type="button"
            onClick={() => setActiveView('projects')}
            className="nav-btn py-1.5 text-xs w-full"
          >
            Manage in Create Project Tab
          </button>
        </div>
      </div>
    </div>
  )
}
