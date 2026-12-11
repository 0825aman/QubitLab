// GateLibrary — categorized gate palette with drag-to-canvas support
// Gates are HTML draggable; drop is handled by CircuitEditor.onDrop

import { useState } from 'react'
import type { GateTypeName } from '../../types/circuit'
import { useCircuitStore } from '../../store/circuitStore'
import { useUIStore } from '../../store/uiStore'
import { GATE_COLORS } from './gateColors'

// ── Gate catalog ────────────────────────────────────────────────────────────

interface GateEntry {
  type: GateTypeName
  label: string
  description: string
}

const GATE_CATALOG: { category: string; gates: GateEntry[] }[] = [
  {
    category: 'Pauli',
    gates: [
      { type: 'X', label: 'X', description: 'Pauli-X (NOT gate)' },
      { type: 'Y', label: 'Y', description: 'Pauli-Y' },
      { type: 'Z', label: 'Z', description: 'Pauli-Z (phase flip)' },
      { type: 'I', label: 'I', description: 'Identity' },
    ],
  },
  {
    category: 'Superposition',
    gates: [
      { type: 'H', label: 'H', description: 'Hadamard' },
      { type: 'SX', label: '√X', description: 'Square-root of X' },
      { type: 'SXdg', label: '√X†', description: 'Adjoint of √X' },
    ],
  },
  {
    category: 'Phase',
    gates: [
      { type: 'S', label: 'S', description: 'S gate (√Z)' },
      { type: 'Sdg', label: 'S†', description: 'Adjoint of S' },
      { type: 'T', label: 'T', description: 'T gate (⁴√Z)' },
      { type: 'Tdg', label: 'T†', description: 'Adjoint of T' },
    ],
  },
  {
    category: 'Rotation',
    gates: [
      { type: 'RX', label: 'Rx', description: 'Rotation around X axis' },
      { type: 'RY', label: 'Ry', description: 'Rotation around Y axis' },
      { type: 'RZ', label: 'Rz', description: 'Rotation around Z axis' },
    ],
  },
  {
    category: 'Multi-qubit',
    gates: [
      { type: 'CNOT', label: 'CX', description: 'Controlled-NOT' },
      { type: 'CZ', label: 'CZ', description: 'Controlled-Z' },
      { type: 'SWAP', label: 'SWAP', description: 'SWAP two qubits' },
      { type: 'CCX', label: 'CCX', description: 'Toffoli (CC-NOT)' },
    ],
  },
  {
    category: 'Measurement',
    gates: [
      { type: 'Measure', label: 'M', description: 'Measure qubit' },
      { type: 'Barrier', label: '‖', description: 'Circuit barrier' },
    ],
  },
]

// ── Component ───────────────────────────────────────────────────────────────

export default function GateLibrary() {
  const [search, setSearch] = useState('')
  const [isOpen, setIsOpen] = useState(true)
  const [lastAddedNotice, setLastAddedNotice] = useState<string | null>(null)
  const setDraggingGate = useUIStore((s) => s.setDraggingGate)
  const circuit = useCircuitStore((s) => s.circuit)
  const addGate = useCircuitStore((s) => s.addGate)

  const handleDragStart = (e: React.DragEvent, gateType: GateTypeName) => {
    e.dataTransfer.setData('application/qubitlab-gate', gateType)
    e.dataTransfer.effectAllowed = 'copy'
    setDraggingGate(gateType)
  }

  const handleDragEnd = () => {
    setDraggingGate(null)
  }

  const handleClickAdd = (gateType: GateTypeName) => {
    if (!circuit || circuit.qubits.length === 0) return
    const needsControl = ['CNOT', 'CZ', 'CCX'].includes(gateType)
    if (needsControl && circuit.qubits.length < 2) return

    const targetQubit = needsControl ? circuit.qubits[1] : circuit.qubits[0]
    const controlQubitId = needsControl ? circuit.qubits[0].id : undefined
    const involvedIds = controlQubitId ? new Set([targetQubit.id, controlQubitId]) : new Set([targetQubit.id])
    const maxStep = circuit.gates
      .filter(
        (g) =>
          g.targets.some((id) => involvedIds.has(id)) ||
          g.controls.some((id) => involvedIds.has(id)),
      )
      .reduce((acc, g) => Math.max(acc, g.step), -1)

    addGate(gateType, targetQubit.id, maxStep + 1, controlQubitId)
      .then(() => {
        setLastAddedNotice(`Added ${gateType} on ${targetQubit.label} (step ${maxStep + 1})`)
        window.setTimeout(() => {
          setLastAddedNotice((curr) =>
            curr?.includes(`${gateType} on ${targetQubit.label} (step ${maxStep + 1})`) ? null : curr,
          )
        }, 1600)
      })
      .catch(() => {})
  }

  const filtered = search.trim()
    ? GATE_CATALOG.map((cat) => ({
        ...cat,
        gates: cat.gates.filter(
          (g) =>
            g.type.toLowerCase().includes(search.toLowerCase()) ||
            g.label.toLowerCase().includes(search.toLowerCase()) ||
            g.description.toLowerCase().includes(search.toLowerCase()),
        ),
      })).filter((cat) => cat.gates.length > 0)
    : GATE_CATALOG

  return (
    <div data-tour="gate-library" className="flex flex-col flex-1 overflow-hidden">
      {/* Section header with collapse toggle */}
      <div className="panel-section-header">
        <button
          className="flex items-center gap-1.5 flex-1 text-left min-w-0"
          onClick={() => setIsOpen((v) => !v)}
          title={isOpen ? 'Collapse gate library' : 'Expand gate library'}
        >
          <span
            className="text-[9px] text-ql-text-muted transition-transform duration-150"
            style={{ display: 'inline-block', transform: isOpen ? 'rotate(90deg)' : 'rotate(0deg)' }}
          >
            ▶
          </span>
          <span>Gate Library</span>
        </button>
      </div>

      {/* Collapsible body */}
      {isOpen && (
        <>
          {/* Search */}
          <div className="px-2 py-2 border-b border-ql-border shrink-0">
            <input
              type="text"
              placeholder="Search gates…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full px-2 py-1 rounded bg-ql-surface-2 border border-ql-border
                         text-ql-text text-xs placeholder:text-ql-text-muted
                         focus:outline-none focus:border-ql-accent"
            />
          </div>

          {/* Gate list */}
          <div className="flex-1 overflow-y-auto px-2 py-2 space-y-3">
            {filtered.map((cat) => (
              <div key={cat.category}>
                <div className="text-[10px] font-semibold text-ql-text-muted uppercase tracking-wider mb-1.5 px-1">
                  {cat.category}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {cat.gates.map((entry) => {
                    const color = GATE_COLORS[entry.type] ?? GATE_COLORS.default
                    return (
                      <div
                        key={entry.type}
                        role="button"
                        tabIndex={0}
                        draggable
                        onDragStart={(e) => handleDragStart(e, entry.type)}
                        onDragEnd={handleDragEnd}
                        onClick={() => handleClickAdd(entry.type)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            handleClickAdd(entry.type)
                          }
                        }}
                        title={`${entry.description}${circuit ? ' (drag or click to add)' : ''}`}
                        className={`gate-pill w-10 h-10 ${color.bg} ${color.border} ${color.text}`}
                      >
                        {entry.label}
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>

          {/* Drag / tap hint */}
          <div className="px-3 py-2 border-t border-ql-border text-[10px] text-ql-text-muted shrink-0 flex items-center justify-between gap-2">
            <span className="truncate">
              {lastAddedNotice ? (
                <span className="text-ql-green font-medium" role="status">
                  {lastAddedNotice}
                </span>
              ) : (
                'Tap or drag a gate onto the circuit'
              )}
            </span>
          </div>
        </>
      )}
    </div>
  )
}
