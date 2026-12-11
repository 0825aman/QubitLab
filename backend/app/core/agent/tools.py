"""
Agent Tools — Phase 4 Read-Only + Phase 5 Proposal-Staged Write & Compare Tools.

Read-only tools run immediately and never alter circuit state.
Write tools stage validated operations into a per-turn `ProposalStagingContext`
against a deep copy of the canonical circuit — NEVER mutating the live circuit in
DB until the user explicitly approves the generated `AgentApprovalRequest`.
"""

from __future__ import annotations

import copy
from dataclasses import dataclass, field
import json
import math
import uuid
from typing import Any, Optional

from langchain_core.tools import BaseTool, tool
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.config import Settings, settings
from app.core.agent.context import format_gate_compact
from app.core.agent.guardrails import (
    MAX_ROTATION_RAD_ABS,
    classify_approval_risk,
    sanitize_untrusted_context_field,
    validate_staged_circuit_bounds,
)
from app.core.circuit.diff import compute_circuit_diff
from app.core.circuit.models import (
    Circuit,
    Gate,
    GateParameter,
    GatePosition,
    GateType,
    InitialState,
    Qubit,
)
from app.core.circuit.validator import CircuitValidator
from app.core.simulation.engine import simulate_circuit as run_qiskit_simulation
from app.core.simulation.results import MultiQubitSimResponse, SimulationResult
from app.db import repositories as repo

# ── Deterministic Gate Reference Catalog (no LLM guessing) ───────────────────

_GATE_REFERENCE: dict[str, dict[str, Any]] = {
    "H": {
        "gate_name": "Hadamard (H)",
        "matrix_repr": "(1/√2) * [[1, 1], [1, -1]]",
        "operation_description": (
            "Creates an equal superposition from computational basis states by "
            "performing a 180° (π rad) rotation around the (X+Z)/√2 axis on the Bloch sphere."
        ),
        "example_effects": ["|0⟩ → |+⟩ = (|0⟩+|1⟩)/√2", "|1⟩ → |-⟩ = (|0⟩-|1⟩)/√2"],
        "common_uses": ["Superposition preparation", "Bell/GHZ state creation", "Basis change X ↔ Z"],
    },
    "X": {
        "gate_name": "Pauli-X (NOT)",
        "matrix_repr": "[[0, 1], [1, 0]]",
        "operation_description": (
            "Quantum bit-flip gate performing a 180° (π rad) rotation around the X axis."
        ),
        "example_effects": ["|0⟩ → |1⟩", "|1⟩ → |0⟩", "|+⟩ → |+⟩"],
        "common_uses": ["State preparation (|1⟩)", "Bit-flip operations", "Pauli error correction"],
    },
    "Y": {
        "gate_name": "Pauli-Y",
        "matrix_repr": "[[0, -i], [i, 0]]",
        "operation_description": (
            "Combined bit-and-phase flip performing a 180° (π rad) rotation around the Y axis."
        ),
        "example_effects": ["|0⟩ → i|1⟩", "|1⟩ → -i|0⟩"],
        "common_uses": ["Pauli basis rotations", "Phase+bit flip operations"],
    },
    "Z": {
        "gate_name": "Pauli-Z",
        "matrix_repr": "[[1, 0], [0, -1]]",
        "operation_description": (
            "Phase-flip gate performing a 180° (π rad) rotation around the Z axis, "
            "leaving |0⟩ unchanged and negating the phase of |1⟩."
        ),
        "example_effects": ["|0⟩ → |0⟩", "|1⟩ → -|1⟩", "|+⟩ → |-⟩"],
        "common_uses": ["Phase flip", "Phase oracle construction", "Quantum interference"],
    },
    "S": {
        "gate_name": "S Gate (Phase / √Z)",
        "matrix_repr": "[[1, 0], [0, i]]",
        "operation_description": (
            "Quarter-turn (90° / π/2 rad) rotation around the Z axis; S² = Z."
        ),
        "example_effects": ["|+⟩ → |+i⟩", "|1⟩ → i|1⟩"],
        "common_uses": ["Clifford circuits", "Rotating between X and Y bases"],
    },
    "Sdg": {
        "gate_name": "S† Gate (Inverse Phase)",
        "matrix_repr": "[[1, 0], [0, -i]]",
        "operation_description": (
            "Inverse S gate performing a -90° (-π/2 rad) rotation around the Z axis."
        ),
        "example_effects": ["|+i⟩ → |+⟩", "|1⟩ → -i|1⟩"],
        "common_uses": ["Uncomputing S gates", "Y-basis measurement preparation"],
    },
    "T": {
        "gate_name": "T Gate (π/8 / ⁴√Z)",
        "matrix_repr": "[[1, 0], [0, exp(iπ/4)]]",
        "operation_description": (
            "45° (π/4 rad) rotation around the Z axis; T² = S. Key non-Clifford gate."
        ),
        "example_effects": ["|+⟩ → (|0⟩ + e^{iπ/4}|1⟩)/√2"],
        "common_uses": ["Universal quantum gate sets (Clifford + T)", "Fault-tolerant circuits"],
    },
    "Tdg": {
        "gate_name": "T† Gate (Inverse T)",
        "matrix_repr": "[[1, 0], [0, exp(-iπ/4)]]",
        "operation_description": "Inverse T gate performing a -45° (-π/4 rad) rotation around the Z axis.",
        "example_effects": ["Uncomputes T gate phase"],
        "common_uses": ["Uncomputing T gates", "Gate synthesis"],
    },
    "SX": {
        "gate_name": "√X Gate",
        "matrix_repr": "0.5 * [[1+i, 1-i], [1-i, 1+i]]",
        "operation_description": "90° (π/2 rad) rotation around the X axis; (√X)² = X.",
        "example_effects": ["|0⟩ → |-i⟩ (up to global phase)", "Applied twice equals X"],
        "common_uses": ["Native IBM hardware basis gate", "Superposition generation"],
    },
    "SXdg": {
        "gate_name": "√X† Gate (Inverse √X)",
        "matrix_repr": "0.5 * [[1-i, 1+i], [1+i, 1-i]]",
        "operation_description": "-90° (-π/2 rad) rotation around the X axis; inverse of √X.",
        "example_effects": ["Undoes a √X gate"],
        "common_uses": ["Uncomputing √X rotations"],
    },
    "RX": {
        "gate_name": "Rx(θ) Rotation",
        "matrix_repr": "[[cos(θ/2), -i·sin(θ/2)], [-i·sin(θ/2), cos(θ/2)]]",
        "operation_description": "Parametric rotation by angle θ (radians) around the X axis.",
        "example_effects": ["Rx(π)|0⟩ = -i|1⟩", "Rx(2π) = -I (identity up to global phase)"],
        "common_uses": ["Variational quantum circuits (VQE/QAOA)", "Arbitrary state preparation"],
    },
    "RY": {
        "gate_name": "Ry(θ) Rotation",
        "matrix_repr": "[[cos(θ/2), -sin(θ/2)], [sin(θ/2), cos(θ/2)]]",
        "operation_description": "Parametric rotation by angle θ (radians) around the Y axis.",
        "example_effects": ["Ry(π/2)|0⟩ = |+⟩", "Ry(π)|0⟩ = |1⟩"],
        "common_uses": ["Real-amplitude state preparation", "Ansatz layers in VQE/QML"],
    },
    "RZ": {
        "gate_name": "Rz(θ) Rotation",
        "matrix_repr": "[[exp(-iθ/2), 0], [0, exp(iθ/2)]]",
        "operation_description": "Parametric rotation by angle θ (radians) around the Z axis.",
        "example_effects": ["Rz(π/2)|+⟩ → |+i⟩ (up to global phase)", "Leaves |0⟩ and |1⟩ probabilities unchanged"],
        "common_uses": ["Virtual Z rotations on hardware", "Phase gadgets and QAOA"],
    },
    "CNOT": {
        "gate_name": "CNOT / CX (Controlled-NOT)",
        "matrix_repr": "[[1,0,0,0], [0,1,0,0], [0,0,0,1], [0,0,1,0]]",
        "operation_description": (
            "Two-qubit entangling gate that flips the target qubit (X) if and only if "
            "the control qubit is in state |1⟩."
        ),
        "example_effects": ["(|0⟩+|1⟩)|0⟩/√2 → (|00⟩+|11⟩)/√2 (Bell state)", "|10⟩ → |11⟩"],
        "common_uses": ["Generating entanglement", "Bell/GHZ states", "Parity computation"],
    },
    "CZ": {
        "gate_name": "CZ (Controlled-Z)",
        "matrix_repr": "diag(1, 1, 1, -1)",
        "operation_description": (
            "Symmetric two-qubit entangling gate that applies a -1 phase to the |11⟩ basis state."
        ),
        "example_effects": ["|11⟩ → -|11⟩", "All other computational basis states unchanged"],
        "common_uses": ["Graph/cluster states", "Native superconducting/neutral-atom entangling gate"],
    },
    "SWAP": {
        "gate_name": "SWAP Gate",
        "matrix_repr": "[[1,0,0,0], [0,0,1,0], [0,1,0,0], [0,0,0,1]]",
        "operation_description": "Exchanges the quantum states of two target qubits.",
        "example_effects": ["|01⟩ → |10⟩", "|10⟩ → |01⟩"],
        "common_uses": ["Qubit routing on constrained hardware topologies"],
    },
    "CCX": {
        "gate_name": "CCX (Toffoli / Controlled-Controlled-NOT)",
        "matrix_repr": "8×8 permutation flipping target when both controls are |1⟩",
        "operation_description": (
            "Three-qubit reversible gate that applies Pauli-X to the target qubit only when "
            "both control qubits are in state |1⟩."
        ),
        "example_effects": ["|110⟩ → |111⟩", "|111⟩ → |110⟩"],
        "common_uses": ["Quantum arithmetic", "Reversible classical logic (AND/NAND)"],
    },
    "Measure": {
        "gate_name": "Measurement (Z-basis)",
        "matrix_repr": "Projectors P₀ = |0⟩⟨0|, P₁ = |1⟩⟨1|",
        "operation_description": (
            "Non-unitary operation collapsing a qubit into |0⟩ or |1⟩ in the computational basis "
            "with probabilities |α|² and |β|²."
        ),
        "example_effects": ["|+⟩ collapses to 0 (50%) or 1 (50%)"],
        "common_uses": ["Extracting classical bit outcomes from a quantum circuit"],
    },
    "I": {
        "gate_name": "Identity (I)",
        "matrix_repr": "[[1, 0], [0, 1]]",
        "operation_description": "Leaves the qubit state unchanged (one time-step idle/delay).",
        "example_effects": ["|ψ⟩ → |ψ⟩"],
        "common_uses": ["Timing alignment", "Idle noise modeling"],
    },
    "Barrier": {
        "gate_name": "Barrier",
        "matrix_repr": "Non-operational compiler directive",
        "operation_description": (
            "Prevents gate-cancellation/commutation optimizations across the barrier boundary; "
            "does not alter the quantum state."
        ),
        "example_effects": ["No state change"],
        "common_uses": ["Visual circuit separation", "Constraining transpiler optimization"],
    },
}

_GATE_ALIASES: dict[str, str] = {
    "CX": "CNOT",
    "TOFFOLI": "CCX",
    "SDG": "Sdg",
    "TDG": "Tdg",
    "SXDG": "SXdg",
    "MEASURE": "Measure",
    "BARRIER": "Barrier",
    "ID": "I",
}


# ── Pydantic Tool Input/Output Schemas ────────────────────────────────────────

class InspectCircuitInput(BaseModel):
    circuit_id: str = Field(default="", description="Circuit ID.")
    include_gate_details: bool = Field(default=True, description="Include gate list.")


class GetCircuitVersionInput(BaseModel):
    circuit_id: str = Field(default="", description="Circuit ID.")


class GetQuantumStateInput(BaseModel):
    circuit_id: str = Field(default="", description="Circuit ID.")
    max_basis_states: int = Field(default=8, ge=1, le=32, description="Max basis states.")


class InspectQubitInput(BaseModel):
    circuit_id: str = Field(default="", description="Circuit ID.")
    qubit_id: str = Field(description="Qubit ID (e.g. 'q0').")


class GetMeasurementProbabilitiesInput(BaseModel):
    circuit_id: str = Field(default="", description="Circuit ID.")


class ExplainGateInput(BaseModel):
    gate_type: str = Field(description="Gate name (H, X, Y, Z, S, Sdg, T, Tdg, SX, RX, RY, RZ, CNOT, CZ, SWAP, CCX).")
    parameters: Optional[dict[str, Any]] = Field(default=None, description="Optional params e.g. {'theta': 1.5708}.")
    context: Optional[str] = Field(default=None, description="Optional context.")


class ExplainSimulationResultInput(BaseModel):
    circuit_id: str = Field(default="", description="Circuit ID.")
    focus: Optional[str] = Field(default=None, description="'entanglement', 'probabilities', 'bloch_vectors', or 'full'.")


class ValidateCircuitInput(BaseModel):
    circuit_id: str = Field(default="", description="Circuit ID.")


class SimulateCircuitInput(BaseModel):
    circuit_id: str = Field(default="", description="Circuit ID.")
    circuit_version: Optional[int] = Field(default=None, description="Optional expected version.")


class CompareCircuitsInput(BaseModel):
    circuit_id: str = Field(default="", description="Circuit ID.")
    from_version: int = Field(description="Baseline version.")
    to_version: int = Field(description="Target version.")


class ProposeAddGateInput(BaseModel):
    circuit_id: str = Field(default="", description="Circuit ID.")
    gate_type: str = Field(description="H, X, Y, Z, S, Sdg, T, Tdg, SX, SXdg, RX, RY, RZ, I, CNOT, CZ, SWAP, CCX, Measure, Barrier.")
    target_qubit_id: str = Field(description="Target qubit ID e.g. 'q0'.")
    step: int = Field(ge=0, description="0-based step index.")
    control_qubit_id: Optional[str] = Field(default=None, description="Control qubit ID for CNOT/CZ.")
    theta: Optional[float] = Field(default=None, description="Angle (rad) for RX/RY/RZ.")


class ProposeRemoveGateInput(BaseModel):
    circuit_id: str = Field(default="", description="Circuit ID.")
    gate_id: str = Field(description="Gate ID.")


class ProposeReplaceGateInput(BaseModel):
    circuit_id: str = Field(default="", description="Circuit ID.")
    gate_id: str = Field(description="Gate ID.")
    new_gate_type: str = Field(description="New gate type.")


class ProposeUpdateGateParamsInput(BaseModel):
    circuit_id: str = Field(default="", description="Circuit ID.")
    gate_id: str = Field(description="Gate ID.")
    theta: float = Field(description="Angle in radians.")


class ProposeMoveGateInput(BaseModel):
    circuit_id: str = Field(default="", description="Circuit ID.")
    gate_id: str = Field(description="Gate ID.")
    new_step: int = Field(ge=0, description="Target step.")
    new_target_qubit_id: str = Field(description="Target qubit ID.")


class ProposeConnectControlledGateInput(BaseModel):
    circuit_id: str = Field(default="", description="Circuit ID.")
    gate_id: str = Field(description="Controlled gate ID.")
    control_qubit_id: str = Field(description="New control qubit ID.")


class ProposeAddQubitInput(BaseModel):
    circuit_id: str = Field(default="", description="Circuit ID.")
    label: Optional[str] = Field(default=None, description="Qubit label.")
    initial_state: str = Field(default="|0>", description="|0>, |1>, |+>, |->, |+i>, |-i>.")


class ProposeRemoveQubitInput(BaseModel):
    circuit_id: str = Field(default="", description="Circuit ID.")
    qubit_id: str = Field(description="Unused qubit ID.")


class ProposeClearCircuitInput(BaseModel):
    circuit_id: str = Field(default="", description="Circuit ID.")


@dataclass
class ProposalStagingContext:
    """
    Holds proposed write operations staged during a single agent turn.
    Nothing touches the live circuit table until a user approves the request.
    """
    base_circuit: Optional[Circuit] = None
    working_circuit: Optional[Circuit] = None
    operations: list[dict[str, Any]] = field(default_factory=list)
    consequences: list[str] = field(default_factory=list)
    last_validation: Optional[dict[str, Any]] = None

    def ensure_initialized(self, db: Session, circuit_id: str) -> tuple[Optional[Circuit], Optional[str]]:
        circuit, err = _load_circuit(db, circuit_id)
        if err or circuit is None:
            return None, err or _dumps({"error": "CIRCUIT_NOT_FOUND"})
        if self.base_circuit is None:
            self.base_circuit = Circuit.model_validate(copy.deepcopy(circuit.model_dump(mode="json")))
            self.working_circuit = Circuit.model_validate(copy.deepcopy(circuit.model_dump(mode="json")))
        elif self.base_circuit.version != circuit.version:
            return None, _dumps({
                "error": "VERSION_CONFLICT",
                "message": (
                    f"Circuit version changed mid-plan from v{self.base_circuit.version} "
                    f"to v{circuit.version}; re-inspect before staging more edits."
                ),
            })
        return self.working_circuit, None

    def has_proposals(self) -> bool:
        return bool(self.operations and self.base_circuit is not None and self.working_circuit is not None)


_GATE_TYPE_MAP: dict[str, GateType] = {
    "H": GateType.H,
    "X": GateType.X,
    "Y": GateType.Y,
    "Z": GateType.Z,
    "S": GateType.S,
    "SDG": GateType.SDG,
    "T": GateType.T,
    "TDG": GateType.TDG,
    "SX": GateType.SX,
    "SXDG": GateType.SXDG,
    "RX": GateType.RX,
    "RY": GateType.RY,
    "RZ": GateType.RZ,
    "I": GateType.I,
    "CNOT": GateType.CNOT,
    "CX": GateType.CNOT,
    "CZ": GateType.CZ,
    "SWAP": GateType.SWAP,
    "CCX": GateType.CCX,
    "MEASURE": GateType.MEASURE,
    "BARRIER": GateType.BARRIER,
}

_INIT_STATE_MAP: dict[str, InitialState] = {
    "|0>": InitialState.ZERO,
    "|0⟩": InitialState.ZERO,
    "|1>": InitialState.ONE,
    "|1⟩": InitialState.ONE,
    "|+>": InitialState.PLUS,
    "|+⟩": InitialState.PLUS,
    "|->": InitialState.MINUS,
    "|-⟩": InitialState.MINUS,
}


# ── Internal helpers ──────────────────────────────────────────────────────────

def _dumps(data: Any) -> str:
    return json.dumps(data, default=str)


def _resolve_circuit_id(
    circuit_id: str,
    default_circuit_id: Optional[str],
) -> tuple[Optional[str], Optional[str]]:
    cleaned = (circuit_id or "").strip()
    if default_circuit_id:
        if cleaned.lower() in ("", "current", "active", "default"):
            return default_circuit_id, None
        if cleaned != default_circuit_id:
            return None, _dumps({
                "error": "CROSS_CIRCUIT_ACCESS_DENIED",
                "message": "Tools are strictly scoped to the active circuit and cannot access other circuits.",
            })
        return default_circuit_id, None
    return cleaned, None


def _resolve_and_load(
    db: Session,
    circuit_id: str,
    default_circuit_id: Optional[str],
) -> tuple[Optional[Circuit], Optional[str]]:
    cid, cid_err = _resolve_circuit_id(circuit_id, default_circuit_id)
    if cid_err or not cid:
        return None, cid_err or _dumps({"error": "CIRCUIT_NOT_FOUND", "message": "Missing circuit ID."})
    return _load_circuit(db, cid)


def _load_circuit(db: Session, circuit_id: str) -> tuple[Optional[Circuit], Optional[str]]:
    row = repo.get_circuit(db, circuit_id)
    if row is None:
        return None, _dumps({"error": "CIRCUIT_NOT_FOUND", "message": f"Circuit '{circuit_id}' not found."})
    return Circuit.model_validate(row.circuit_json), None


def _ensure_current_simulation(
    db: Session,
    circuit: Circuit,
    *,
    auto_run: bool = True,
) -> tuple[Optional[SimulationResult], bool, Optional[str]]:
    """
    Return `(SimulationResult, triggered_new_sim, error_json)`.
    When `auto_run` is True and no simulation exists or the latest simulation is
    for an older circuit version, executes Qiskit simulation and persists it.
    """
    sim_row = repo.get_latest_simulation(db, circuit.circuit_id)
    if sim_row is not None:
        sim = SimulationResult.model_validate(sim_row.result_json)
        if sim.circuit_version == circuit.version:
            return sim, False, None

    if not auto_run:
        if sim_row is None:
            return None, False, _dumps({
                "error": "NO_SIMULATION",
                "message": "No simulation results found. Call simulate_circuit first.",
            })
        sim = SimulationResult.model_validate(sim_row.result_json)
        sim.is_stale = True
        return sim, False, None

    # Validate circuit before invoking Qiskit
    validation = CircuitValidator().validate(circuit)
    if not validation.is_valid:
        return None, False, _dumps({
            "error": "VALIDATION_FAILED",
            "message": "Cannot simulate circuit because it has structural validation errors.",
            "errors": [e.model_dump() for e in validation.errors],
        })

    run = repo.create_execution_run(db, circuit.circuit_id, circuit.version)
    try:
        sim_result = run_qiskit_simulation(circuit)
    except Exception as exc:
        repo.update_execution_run(db, run.run_id, status="failed")
        return None, False, _dumps({
            "error": "SIMULATION_FAILED",
            "message": str(exc),
        })

    repo.save_simulation_result(
        db,
        circuit_id=circuit.circuit_id,
        circuit_version=circuit.version,
        result_json=sim_result.model_dump(mode="json"),
    )
    repo.update_execution_run(db, run.run_id, status="completed", num_steps=1)
    return sim_result, True, None


def _interpret_bloch(x: float, y: float, z: float, purity: float, is_mixed: bool, state_label: str) -> str:
    if is_mixed:
        if purity <= 0.52:
            return (
                "Maximally mixed reduced state (Bloch vector near origin, purity ≈ 0.50), "
                "indicating strong entanglement with one or more other qubits."
            )
        return (
            f"Mixed reduced state (purity={purity:.3f}, Bloch vector length={math.sqrt(x*x + y*y + z*z):.3f}), "
            "indicating partial entanglement with other qubits."
        )
    return f"Pure single-qubit state near {state_label} on the Bloch sphere surface (purity={purity:.3f})."


# ── Tool Factory ──────────────────────────────────────────────────────────────

def create_agent_tools(
    db: Session,
    default_circuit_id: Optional[str] = None,
    proposal_stage: Optional[ProposalStagingContext] = None,
    app_settings: Optional[Settings] = None,
) -> list[BaseTool]:
    """
    Create Phase 4 read-only + Phase 5 proposal-staged write & compare LangGraph
    tools bound to `db`.
    """
    stage = proposal_stage if proposal_stage is not None else ProposalStagingContext()
    cfg = app_settings or settings

    @tool("inspect_circuit", args_schema=InspectCircuitInput)
    def inspect_circuit(circuit_id: str, include_gate_details: bool = True) -> str:
        """Return a structured summary of the current quantum circuit, gates, qubits, and validation status."""
        circuit, err = _resolve_and_load(db, circuit_id, default_circuit_id)
        if err or circuit is None:
            return err or _dumps({"error": "CIRCUIT_NOT_FOUND"})

        gates_sorted = sorted(circuit.gates, key=lambda g: (g.step, g.id))
        gate_sequence = [format_gate_compact(g) for g in gates_sorted]
        controlled_gates = [format_gate_compact(g) for g in gates_sorted if g.controls]
        has_measurements = (
            any(g.type == GateType.MEASURE for g in gates_sorted)
            or len(circuit.measurements) > 0
        )

        validation = CircuitValidator().validate(circuit)
        if not validation.is_valid:
            val_status = "has_errors"
        elif validation.warnings:
            val_status = "has_warnings"
        else:
            val_status = "valid"

        val_summary = [
            f"[{issue.severity.value.upper()}] {issue.code}: {issue.message}"
            for issue in (validation.errors + validation.warnings)
        ]

        payload: dict[str, Any] = {
            "circuit_id": circuit.circuit_id,
            "circuit_version": circuit.version,
            "name": circuit.name,
            "num_qubits": circuit.num_qubits,
            "qubits": [
                {"id": q.id, "index": q.index, "label": q.label, "initial_state": q.initial_state.value}
                for q in sorted(circuit.qubits, key=lambda q: q.index)
            ],
            "num_gates": len(gates_sorted),
            "gate_sequence": gate_sequence,
            "controlled_gates": controlled_gates,
            "has_measurements": has_measurements,
            "validation_status": val_status,
            "validation_summary": val_summary,
        }
        if include_gate_details:
            payload["gates"] = [
                {
                    "id": g.id,
                    "type": g.type.value,
                    "targets": g.targets,
                    "controls": g.controls,
                    "step": g.step,
                    "parameters": g.parameters.model_dump(exclude_none=True),
                }
                for g in gates_sorted
            ]
        return _dumps(payload)

    @tool("get_circuit_version", args_schema=GetCircuitVersionInput)
    def get_circuit_version(circuit_id: str) -> str:
        """Return only the circuit_id, current version number, and circuit name."""
        circuit, err = _resolve_and_load(db, circuit_id, default_circuit_id)
        if err or circuit is None:
            return err or _dumps({"error": "CIRCUIT_NOT_FOUND"})
        return _dumps({
            "circuit_id": circuit.circuit_id,
            "version": circuit.version,
            "name": circuit.name,
        })

    @tool("get_quantum_state", args_schema=GetQuantumStateInput)
    def get_quantum_state(circuit_id: str, max_basis_states: int = 8) -> str:
        """Return the current Qiskit simulation statevector probabilities, entanglement info, and per-qubit summaries."""
        circuit, err = _resolve_and_load(db, circuit_id, default_circuit_id)
        if err or circuit is None:
            return err or _dumps({"error": "CIRCUIT_NOT_FOUND"})

        sim, triggered, sim_err = _ensure_current_simulation(db, circuit, auto_run=True)
        if sim_err or sim is None:
            return sim_err or _dumps({"error": "SIMULATION_FAILED"})

        sorted_states = sorted(sim.statevector, key=lambda s: s.probability, reverse=True)
        non_zero = [s for s in sorted_states if s.probability > 1e-9] or sorted_states
        top_states = [
            {
                "basis": s.basis,
                "probability": round(s.probability, 6),
                "percentage": round(s.probability * 100.0, 2),
                "amplitude_re": round(s.amplitude_re, 6),
                "amplitude_im": round(s.amplitude_im, 6),
            }
            for s in non_zero[:max_basis_states]
        ]

        return _dumps({
            "circuit_id": circuit.circuit_id,
            "circuit_version": sim.circuit_version,
            "num_qubits": sim.num_qubits,
            "top_basis_states": top_states,
            "per_qubit": [
                {
                    "qubit_id": q.qubit_id,
                    "state_label": q.state_label,
                    "purity": round(q.purity, 6),
                    "is_mixed": q.is_mixed,
                    "bloch_vector": {
                        "x": round(q.bloch_vector.x, 6),
                        "y": round(q.bloch_vector.y, 6),
                        "z": round(q.bloch_vector.z, 6),
                    },
                }
                for q in sim.per_qubit
            ],
            "is_entangled": sim.entanglement_info.is_entangled,
            "entangled_pairs": sim.entanglement_info.entangled_pairs,
            "simulation_status": "completed_auto" if triggered else "completed",
        })

    @tool("inspect_selected_qubit", args_schema=InspectQubitInput)
    def inspect_selected_qubit(circuit_id: str, qubit_id: str) -> str:
        """Return detailed reduced state (Bloch vector, purity, angles, entanglement status) for a specific qubit."""
        circuit, err = _resolve_and_load(db, circuit_id, default_circuit_id)
        if err or circuit is None:
            return err or _dumps({"error": "CIRCUIT_NOT_FOUND"})
        cid = circuit.circuit_id

        if not any(q.id == qubit_id for q in circuit.qubits):
            return _dumps({
                "error": "QUBIT_NOT_FOUND",
                "message": f"Qubit '{qubit_id}' does not exist in circuit '{cid}'.",
                "available_qubits": [q.id for q in circuit.qubits],
            })

        sim, _, sim_err = _ensure_current_simulation(db, circuit, auto_run=True)
        if sim_err or sim is None:
            return sim_err or _dumps({"error": "SIMULATION_FAILED"})

        qstate = next((pq for pq in sim.per_qubit if pq.qubit_id == qubit_id), None)
        if qstate is None:
            return _dumps({"error": "QUBIT_NOT_FOUND", "message": f"No state for '{qubit_id}'."})

        return _dumps({
            "circuit_id": circuit.circuit_id,
            "circuit_version": sim.circuit_version,
            "qubit_id": qstate.qubit_id,
            "bloch_vector": {
                "x": round(qstate.bloch_vector.x, 6),
                "y": round(qstate.bloch_vector.y, 6),
                "z": round(qstate.bloch_vector.z, 6),
            },
            "is_mixed": qstate.is_mixed,
            "purity": round(qstate.purity, 6),
            "theta_deg": round(qstate.theta_deg, 4),
            "phi_deg": round(qstate.phi_deg, 4),
            "state_label": qstate.state_label,
            "is_entangled": qstate.is_mixed and sim.entanglement_info.is_entangled,
        })

    @tool("inspect_bloch_sphere", args_schema=InspectQubitInput)
    def inspect_bloch_sphere(circuit_id: str, qubit_id: str) -> str:
        """Return Bloch sphere coordinates, polar/azimuthal angles, purity, and physical interpretation for a qubit."""
        circuit, err = _resolve_and_load(db, circuit_id, default_circuit_id)
        if err or circuit is None:
            return err or _dumps({"error": "CIRCUIT_NOT_FOUND"})
        cid = circuit.circuit_id

        if not any(q.id == qubit_id for q in circuit.qubits):
            return _dumps({
                "error": "QUBIT_NOT_FOUND",
                "message": f"Qubit '{qubit_id}' does not exist in circuit '{cid}'.",
            })

        sim, _, sim_err = _ensure_current_simulation(db, circuit, auto_run=True)
        if sim_err or sim is None:
            return sim_err or _dumps({"error": "SIMULATION_FAILED"})

        qstate = next((pq for pq in sim.per_qubit if pq.qubit_id == qubit_id), None)
        if qstate is None:
            return _dumps({"error": "QUBIT_NOT_FOUND", "message": f"No Bloch state for '{qubit_id}'."})

        bv = qstate.bloch_vector
        return _dumps({
            "circuit_id": circuit.circuit_id,
            "circuit_version": sim.circuit_version,
            "qubit_id": qstate.qubit_id,
            "x": round(bv.x, 6),
            "y": round(bv.y, 6),
            "z": round(bv.z, 6),
            "theta_deg": round(qstate.theta_deg, 4),
            "phi_deg": round(qstate.phi_deg, 4),
            "purity": round(qstate.purity, 6),
            "is_mixed": qstate.is_mixed,
            "state_label": qstate.state_label,
            "interpretation": _interpret_bloch(
                bv.x, bv.y, bv.z, qstate.purity, qstate.is_mixed, qstate.state_label
            ),
        })

    @tool("get_measurement_probabilities", args_schema=GetMeasurementProbabilitiesInput)
    def get_measurement_probabilities(circuit_id: str) -> str:
        """Return basis-state measurement probabilities computed by the Qiskit statevector simulation."""
        circuit, err = _resolve_and_load(db, circuit_id, default_circuit_id)
        if err or circuit is None:
            return err or _dumps({"error": "CIRCUIT_NOT_FOUND"})

        sim, _, sim_err = _ensure_current_simulation(db, circuit, auto_run=True)
        if sim_err or sim is None:
            return sim_err or _dumps({"error": "SIMULATION_FAILED"})

        basis_states = [
            {
                "label": s.basis,
                "probability": round(s.probability, 6),
                "percentage": round(s.probability * 100.0, 2),
            }
            for s in sim.statevector
        ]
        return _dumps({
            "circuit_id": circuit.circuit_id,
            "circuit_version": sim.circuit_version,
            "basis_states": basis_states,
            "total_states": len(basis_states),
        })

    @tool("explain_gate_operation", args_schema=ExplainGateInput)
    def explain_gate_operation(
        gate_type: str,
        parameters: Optional[dict[str, Any]] = None,
        context: Optional[str] = None,
    ) -> str:
        """Return the mathematical matrix, physical Bloch-sphere effect, and typical uses of a quantum gate."""
        raw = (gate_type or "").strip()
        canonical = _GATE_ALIASES.get(raw.upper(), raw)
        if canonical not in _GATE_REFERENCE:
            # Try case-insensitive match against keys
            for key in _GATE_REFERENCE:
                if key.lower() == raw.lower():
                    canonical = key
                    break

        ref = _GATE_REFERENCE.get(canonical)
        if ref is None:
            return _dumps({
                "error": "UNSUPPORTED_GATE_TYPE",
                "message": f"Unknown gate type '{gate_type}'.",
                "supported_gates": list(_GATE_REFERENCE.keys()),
            })

        result = dict(ref)
        result["gate_type"] = canonical
        if parameters:
            result["parameters"] = parameters
            if "theta" in parameters and parameters["theta"] is not None:
                try:
                    theta_rad = float(parameters["theta"])
                    result["angle_deg"] = round(math.degrees(theta_rad), 2)
                except (TypeError, ValueError):
                    pass
        if context:
            safe_ctx = sanitize_untrusted_context_field(context, max_len=240)
            if safe_ctx:
                result["context_note"] = safe_ctx
        return _dumps(result)

    @tool("explain_simulation_result", args_schema=ExplainSimulationResultInput)
    def explain_simulation_result(circuit_id: str, focus: Optional[str] = None) -> str:
        """Gather authoritative circuit and simulation facts for explaining the simulation outcome."""
        circuit, err = _resolve_and_load(db, circuit_id, default_circuit_id)
        if err or circuit is None:
            return err or _dumps({"error": "CIRCUIT_NOT_FOUND"})

        sim, _, sim_err = _ensure_current_simulation(db, circuit, auto_run=True)
        if sim_err or sim is None:
            return sim_err or _dumps({"error": "SIMULATION_FAILED"})

        gates_sorted = sorted(circuit.gates, key=lambda g: (g.step, g.id))
        gate_seq = [format_gate_compact(g) for g in gates_sorted]
        non_zero = sorted(
            [s for s in sim.statevector if s.probability > 1e-6],
            key=lambda s: s.probability,
            reverse=True,
        )
        observations: list[str] = []
        if sim.entanglement_info.is_entangled:
            observations.append(
                f"Circuit exhibits entanglement across pairs {sim.entanglement_info.entangled_pairs}."
            )
        else:
            observations.append("All qubits are in pure, unentangled reduced states (purity = 1.0).")
        if non_zero:
            dominant = ", ".join(
                f"{s.basis} ({s.probability * 100:.2f}%)" for s in non_zero[:4]
            )
            observations.append(f"Dominant measurement outcomes: {dominant}.")

        return _dumps({
            "circuit_id": circuit.circuit_id,
            "circuit_version": sim.circuit_version,
            "focus": focus or "full",
            "circuit_summary": f"{circuit.name}: {circuit.num_qubits} qubit(s), gates = {gate_seq or ['none']}",
            "top_basis_states": [
                {
                    "basis": s.basis,
                    "probability": round(s.probability, 6),
                    "amplitude_re": round(s.amplitude_re, 6),
                    "amplitude_im": round(s.amplitude_im, 6),
                }
                for s in non_zero[:8]
            ],
            "per_qubit": [
                {
                    "qubit_id": q.qubit_id,
                    "state_label": q.state_label,
                    "purity": round(q.purity, 6),
                    "is_mixed": q.is_mixed,
                    "bloch_vector": {
                        "x": round(q.bloch_vector.x, 6),
                        "y": round(q.bloch_vector.y, 6),
                        "z": round(q.bloch_vector.z, 6),
                    },
                }
                for q in sim.per_qubit
            ],
            "entanglement_info": sim.entanglement_info.model_dump(),
            "observations": observations,
        })

    @tool("validate_circuit", args_schema=ValidateCircuitInput)
    def validate_circuit(circuit_id: str) -> str:
        """Run structural and quantum validation checks on the circuit and return errors and warnings."""
        circuit, err = _resolve_and_load(db, circuit_id, default_circuit_id)
        if err or circuit is None:
            return err or _dumps({"error": "CIRCUIT_NOT_FOUND"})

        validation = CircuitValidator().validate(circuit)
        return _dumps({
            "circuit_id": circuit.circuit_id,
            "circuit_version": circuit.version,
            "is_valid": validation.is_valid,
            "errors": [e.model_dump() for e in validation.errors],
            "warnings": [w.model_dump() for w in validation.warnings],
        })

    @tool("simulate_circuit", args_schema=SimulateCircuitInput)
    def simulate_circuit(circuit_id: str, circuit_version: Optional[int] = None) -> str:
        """Execute a fresh Qiskit Aer statevector simulation for the circuit and persist results."""
        if stage.has_proposals():
            return _dumps({
                "status": "deferred_until_approval",
                "message": (
                    "Staged edits are pending human approval. Do not simulate pre-approval state; "
                    "Qiskit simulation executes automatically after the user approves."
                ),
            })

        circuit, err = _resolve_and_load(db, circuit_id, default_circuit_id)
        if err or circuit is None:
            return err or _dumps({"error": "CIRCUIT_NOT_FOUND"})

        if circuit_version is not None and circuit.version != circuit_version:
            return _dumps({
                "error": "VERSION_CONFLICT",
                "message": (
                    f"Circuit version mismatch: expected v{circuit_version}, "
                    f"current version is v{circuit.version}. Re-inspect the circuit."
                ),
                "current_version": circuit.version,
            })

        validation = CircuitValidator().validate(circuit)
        if not validation.is_valid:
            return _dumps({
                "error": "VALIDATION_FAILED",
                "message": "Circuit failed validation and cannot be simulated.",
                "errors": [e.model_dump() for e in validation.errors],
            })

        run = repo.create_execution_run(db, circuit.circuit_id, circuit.version)
        try:
            sim_result = run_qiskit_simulation(circuit)
        except Exception as exc:
            repo.update_execution_run(db, run.run_id, status="failed")
            return _dumps({"error": "SIMULATION_FAILED", "message": str(exc)})

        result_record = repo.save_simulation_result(
            db,
            circuit_id=circuit.circuit_id,
            circuit_version=circuit.version,
            result_json=sim_result.model_dump(mode="json"),
        )
        repo.update_execution_run(db, run.run_id, status="completed", num_steps=1)

        response = MultiQubitSimResponse(
            run_id=run.run_id,
            simulation_id=result_record.simulation_id,
            circuit_id=circuit.circuit_id,
            circuit_version=circuit.version,
            result=sim_result,
        )
        # Compact representation for LLM context while keeping key statevector/entanglement/Bloch fields
        dumped = response.model_dump(mode="json")
        res_block = dumped.get("result") or {}
        res_block.pop("density_matrix", None)
        for q in res_block.get("per_qubit", []):
            if isinstance(q, dict):
                q.pop("density_matrix", None)
        if len(res_block.get("statevector", [])) > 16:
            sv = res_block["statevector"]
            non_zero = sorted(sv, key=lambda s: s["probability"], reverse=True)[:16]
            res_block["statevector"] = non_zero
            dumped["statevector_truncated"] = True
        return _dumps(dumped)

    @tool("compare_circuits", args_schema=CompareCircuitsInput)
    def compare_circuits(circuit_id: str, from_version: int, to_version: int) -> str:
        """Compare two historical or current versions of a circuit using semantic structural diffing."""
        cid, cid_err = _resolve_circuit_id(circuit_id, default_circuit_id)
        if cid_err or not cid:
            return cid_err or _dumps({"error": "CIRCUIT_NOT_FOUND"})
        before_snap = repo.get_circuit_snapshot_by_version(db, cid, from_version)
        after_snap = repo.get_circuit_snapshot_by_version(db, cid, to_version)
        if before_snap is None or after_snap is None:
            return _dumps({
                "error": "VERSION_NOT_FOUND",
                "message": f"Could not find both v{from_version} and v{to_version} for circuit '{cid}'.",
            })
        return _dumps(compute_circuit_diff(before_snap, after_snap))

    def _qubit_row(circuit: Circuit, qubit_id: str) -> int:
        for q in circuit.qubits:
            if q.id == qubit_id:
                return q.index
        return 0

    def _finalize_staged_change(
        *,
        candidate: Circuit,
        action: str,
        operation_record: dict[str, Any],
        consequence: str,
    ) -> str:
        bounds_err = validate_staged_circuit_bounds(
            candidate,
            app_settings=cfg,
            staged_ops_count=len(stage.operations) + 1,
        )
        if bounds_err is not None:
            return _dumps({
                "error": "RESOURCE_LIMIT_EXCEEDED",
                "message": bounds_err,
            })
        val = CircuitValidator().validate(candidate)
        val_dump = val.model_dump()
        if not val.is_valid:
            return _dumps({
                "error": "VALIDATION_FAILED",
                "message": "Proposed circuit edit failed structural validation and was NOT staged.",
                "validation": val_dump,
            })
        stage.working_circuit = candidate
        stage.operations.append(operation_record)
        stage.consequences.append(consequence)
        stage.last_validation = val_dump
        assert stage.base_circuit is not None
        diff = compute_circuit_diff(stage.base_circuit, candidate)
        return _dumps({
            "status": "staged_for_approval",
            "action": action,
            "risk_level": classify_approval_risk(stage.operations),
            "base_version": stage.base_circuit.version,
            "staged_operations_count": len(stage.operations),
            "validation": val_dump,
            "diff_summary": diff["summary"],
            "consequence": consequence,
            "message": (
                "Modification validated and staged for human approval. "
                "The live circuit has NOT been modified yet."
            ),
        })

    @tool("add_gate", args_schema=ProposeAddGateInput)
    def add_gate(
        circuit_id: str,
        gate_type: str,
        target_qubit_id: str,
        step: int,
        control_qubit_id: Optional[str] = None,
        theta: Optional[float] = None,
    ) -> str:
        """Validate and stage adding a quantum gate for explicit human approval."""
        cid, cid_err = _resolve_circuit_id(circuit_id, default_circuit_id)
        if cid_err or not cid:
            return cid_err or _dumps({"error": "CIRCUIT_NOT_FOUND"})
        if theta is not None and (not math.isfinite(theta) or abs(theta) > MAX_ROTATION_RAD_ABS):
            return _dumps({
                "error": "INVALID_PARAMETER",
                "message": f"Rotation angle theta={theta} must be finite and within [-{MAX_ROTATION_RAD_ABS:.1f}, {MAX_ROTATION_RAD_ABS:.1f}] rad.",
            })
        working, err = stage.ensure_initialized(db, cid)
        if err or working is None:
            return err or _dumps({"error": "CIRCUIT_NOT_FOUND"})

        gt = _GATE_TYPE_MAP.get(gate_type.strip().upper())
        if gt is None:
            return _dumps({"error": "INVALID_GATE_TYPE", "message": f"Unsupported gate type '{gate_type}'."})

        candidate = Circuit.model_validate(copy.deepcopy(working.model_dump(mode="json")))
        controls = [control_qubit_id] if control_qubit_id else []
        params = GateParameter(theta=theta) if theta is not None else GateParameter()
        if gt in (GateType.RX, GateType.RY, GateType.RZ) and params.theta is None:
            params.theta = math.pi / 2

        new_gate = Gate(
            id=f"g_{uuid.uuid4().hex[:8]}",
            type=gt,
            targets=[target_qubit_id],
            controls=controls,
            parameters=params,
            step=step,
            position=GatePosition(column=step, row=_qubit_row(candidate, target_qubit_id)),
        )
        candidate.gates.append(new_gate)

        ctrl_note = f" controlled by {control_qubit_id}" if control_qubit_id else ""
        consequence = f"Adds {gt.value} gate on {target_qubit_id}{ctrl_note} at step {step}."
        if gt in (GateType.CNOT, GateType.CZ, GateType.CCX):
            consequence += " Multi-qubit interaction can introduce entanglement and invalidate older simulation evidence."
        return _finalize_staged_change(
            candidate=candidate,
            action="add_gate",
            operation_record={
                "action": "add_gate",
                "gate_id": new_gate.id,
                "gate_type": gt.value,
                "target_qubit_id": target_qubit_id,
                "control_qubit_id": control_qubit_id,
                "step": step,
                "parameters": params.model_dump(),
            },
            consequence=consequence,
        )

    @tool("remove_gate", args_schema=ProposeRemoveGateInput)
    def remove_gate(circuit_id: str, gate_id: str) -> str:
        """Validate and stage removing an existing gate for explicit human approval."""
        cid, cid_err = _resolve_circuit_id(circuit_id, default_circuit_id)
        if cid_err or not cid:
            return cid_err or _dumps({"error": "CIRCUIT_NOT_FOUND"})
        working, err = stage.ensure_initialized(db, cid)
        if err or working is None:
            return err or _dumps({"error": "CIRCUIT_NOT_FOUND"})

        existing = next((g for g in working.gates if g.id == gate_id), None)
        if existing is None:
            return _dumps({"error": "GATE_NOT_FOUND", "message": f"Gate '{gate_id}' not found."})

        candidate = Circuit.model_validate(copy.deepcopy(working.model_dump(mode="json")))
        candidate.gates = [g for g in candidate.gates if g.id != gate_id]
        return _finalize_staged_change(
            candidate=candidate,
            action="remove_gate",
            operation_record={
                "action": "remove_gate",
                "gate_id": gate_id,
                "removed_type": existing.type.value,
                "targets": existing.targets,
                "step": existing.step,
            },
            consequence=f"Destructively removes {existing.type.value} gate '{gate_id}' at step {existing.step} from {','.join(existing.targets)}.",
        )

    @tool("replace_gate", args_schema=ProposeReplaceGateInput)
    def replace_gate(circuit_id: str, gate_id: str, new_gate_type: str) -> str:
        """Validate and stage replacing a gate's type for explicit human approval."""
        cid, cid_err = _resolve_circuit_id(circuit_id, default_circuit_id)
        if cid_err or not cid:
            return cid_err or _dumps({"error": "CIRCUIT_NOT_FOUND"})
        working, err = stage.ensure_initialized(db, cid)
        if err or working is None:
            return err or _dumps({"error": "CIRCUIT_NOT_FOUND"})

        gt = _GATE_TYPE_MAP.get(new_gate_type.strip().upper())
        if gt is None:
            return _dumps({"error": "INVALID_GATE_TYPE", "message": f"Unsupported gate type '{new_gate_type}'."})

        candidate = Circuit.model_validate(copy.deepcopy(working.model_dump(mode="json")))
        target_gate = next((g for g in candidate.gates if g.id == gate_id), None)
        if target_gate is None:
            return _dumps({"error": "GATE_NOT_FOUND", "message": f"Gate '{gate_id}' not found."})

        old_type = target_gate.type.value
        target_gate.type = gt
        if gt in (GateType.RX, GateType.RY, GateType.RZ) and target_gate.parameters.theta is None:
            target_gate.parameters.theta = math.pi / 2
        return _finalize_staged_change(
            candidate=candidate,
            action="replace_gate",
            operation_record={
                "action": "replace_gate",
                "gate_id": gate_id,
                "old_gate_type": old_type,
                "new_gate_type": gt.value,
            },
            consequence=f"Replaces gate '{gate_id}' from {old_type} to {gt.value} on {','.join(target_gate.targets)}.",
        )

    @tool("update_gate_parameters", args_schema=ProposeUpdateGateParamsInput)
    def update_gate_parameters(circuit_id: str, gate_id: str, theta: float) -> str:
        """Validate and stage updating rotation parameter theta for explicit human approval."""
        cid, cid_err = _resolve_circuit_id(circuit_id, default_circuit_id)
        if cid_err or not cid:
            return cid_err or _dumps({"error": "CIRCUIT_NOT_FOUND"})
        if not math.isfinite(theta) or abs(theta) > MAX_ROTATION_RAD_ABS:
            return _dumps({
                "error": "INVALID_PARAMETER",
                "message": f"Rotation angle theta={theta} must be finite and within bounds.",
            })
        working, err = stage.ensure_initialized(db, cid)
        if err or working is None:
            return err or _dumps({"error": "CIRCUIT_NOT_FOUND"})

        candidate = Circuit.model_validate(copy.deepcopy(working.model_dump(mode="json")))
        target_gate = next((g for g in candidate.gates if g.id == gate_id), None)
        if target_gate is None:
            return _dumps({"error": "GATE_NOT_FOUND", "message": f"Gate '{gate_id}' not found."})

        old_theta = target_gate.parameters.theta
        target_gate.parameters.theta = float(theta)
        return _finalize_staged_change(
            candidate=candidate,
            action="update_gate_parameters",
            operation_record={
                "action": "update_gate_parameters",
                "gate_id": gate_id,
                "theta_before": old_theta,
                "theta_after": float(theta),
            },
            consequence=f"Updates {target_gate.type.value} gate '{gate_id}' theta from {old_theta} to {theta:.4f} rad.",
        )

    @tool("move_gate", args_schema=ProposeMoveGateInput)
    def move_gate(
        circuit_id: str,
        gate_id: str,
        new_step: int,
        new_target_qubit_id: str,
    ) -> str:
        """Validate and stage moving an existing gate to a new step/qubit for human approval."""
        cid, cid_err = _resolve_circuit_id(circuit_id, default_circuit_id)
        if cid_err or not cid:
            return cid_err or _dumps({"error": "CIRCUIT_NOT_FOUND"})
        working, err = stage.ensure_initialized(db, cid)
        if err or working is None:
            return err or _dumps({"error": "CIRCUIT_NOT_FOUND"})

        candidate = Circuit.model_validate(copy.deepcopy(working.model_dump(mode="json")))
        target_gate = next((g for g in candidate.gates if g.id == gate_id), None)
        if target_gate is None:
            return _dumps({"error": "GATE_NOT_FOUND", "message": f"Gate '{gate_id}' not found."})

        old_step = target_gate.step
        old_targets = list(target_gate.targets)
        target_gate.step = new_step
        target_gate.targets = [new_target_qubit_id]
        target_gate.position = GatePosition(column=new_step, row=_qubit_row(candidate, new_target_qubit_id))
        return _finalize_staged_change(
            candidate=candidate,
            action="move_gate",
            operation_record={
                "action": "move_gate",
                "gate_id": gate_id,
                "from_step": old_step,
                "to_step": new_step,
                "from_targets": old_targets,
                "to_targets": [new_target_qubit_id],
            },
            consequence=f"Moves {target_gate.type.value} gate '{gate_id}' from {old_targets} step {old_step} to {new_target_qubit_id} step {new_step}.",
        )

    @tool("connect_controlled_gate", args_schema=ProposeConnectControlledGateInput)
    def connect_controlled_gate(circuit_id: str, gate_id: str, control_qubit_id: str) -> str:
        """Validate and stage changing a controlled gate's control qubit for human approval."""
        cid, cid_err = _resolve_circuit_id(circuit_id, default_circuit_id)
        if cid_err or not cid:
            return cid_err or _dumps({"error": "CIRCUIT_NOT_FOUND"})
        working, err = stage.ensure_initialized(db, cid)
        if err or working is None:
            return err or _dumps({"error": "CIRCUIT_NOT_FOUND"})

        candidate = Circuit.model_validate(copy.deepcopy(working.model_dump(mode="json")))
        target_gate = next((g for g in candidate.gates if g.id == gate_id), None)
        if target_gate is None:
            return _dumps({"error": "GATE_NOT_FOUND", "message": f"Gate '{gate_id}' not found."})

        old_controls = list(target_gate.controls)
        target_gate.controls = [control_qubit_id]
        return _finalize_staged_change(
            candidate=candidate,
            action="connect_controlled_gate",
            operation_record={
                "action": "connect_controlled_gate",
                "gate_id": gate_id,
                "controls_before": old_controls,
                "controls_after": [control_qubit_id],
            },
            consequence=f"Changes control wiring on {target_gate.type.value} gate '{gate_id}' from {old_controls} to [{control_qubit_id}].",
        )

    @tool("add_qubit", args_schema=ProposeAddQubitInput)
    def add_qubit(
        circuit_id: str,
        label: Optional[str] = None,
        initial_state: str = "|0>",
    ) -> str:
        """Validate and stage adding a new qubit to the circuit for explicit human approval."""
        cid, cid_err = _resolve_circuit_id(circuit_id, default_circuit_id)
        if cid_err or not cid:
            return cid_err or _dumps({"error": "CIRCUIT_NOT_FOUND"})
        working, err = stage.ensure_initialized(db, cid)
        if err or working is None:
            return err or _dumps({"error": "CIRCUIT_NOT_FOUND"})

        candidate = Circuit.model_validate(copy.deepcopy(working.model_dump(mode="json")))
        init_enum = _INIT_STATE_MAP.get(initial_state.strip(), InitialState.ZERO)
        next_idx = len(candidate.qubits)
        existing_ids = {q.id for q in candidate.qubits}
        n = next_idx
        while f"q{n}" in existing_ids:
            n += 1
        new_qid = f"q{n}"
        safe_label = sanitize_untrusted_context_field(label, max_len=32) if label else new_qid
        new_q = Qubit(
            id=new_qid,
            index=next_idx,
            label=safe_label or new_qid,
            initial_state=init_enum,
        )
        candidate.qubits.append(new_q)
        candidate.num_qubits = len(candidate.qubits)
        return _finalize_staged_change(
            candidate=candidate,
            action="add_qubit",
            operation_record={
                "action": "add_qubit",
                "qubit_id": new_qid,
                "label": new_q.label,
                "initial_state": init_enum.value,
            },
            consequence=f"Expands register from {working.num_qubits} to {candidate.num_qubits} qubits (doubles statevector dimension to 2^{candidate.num_qubits}).",
        )

    @tool("remove_qubit", args_schema=ProposeRemoveQubitInput)
    def remove_qubit(circuit_id: str, qubit_id: str) -> str:
        """Validate and stage removing an unused qubit for explicit human approval."""
        cid, cid_err = _resolve_circuit_id(circuit_id, default_circuit_id)
        if cid_err or not cid:
            return cid_err or _dumps({"error": "CIRCUIT_NOT_FOUND"})
        working, err = stage.ensure_initialized(db, cid)
        if err or working is None:
            return err or _dumps({"error": "CIRCUIT_NOT_FOUND"})

        val_remove = CircuitValidator().validate_remove_qubit(working, qubit_id)
        if not val_remove.is_valid:
            return _dumps({
                "error": "VALIDATION_FAILED",
                "message": "Cannot stage qubit removal because gates still reference it.",
                "validation": val_remove.model_dump(),
            })

        candidate = Circuit.model_validate(copy.deepcopy(working.model_dump(mode="json")))
        candidate.qubits = [q for q in candidate.qubits if q.id != qubit_id]
        for idx, q in enumerate(candidate.qubits):
            q.index = idx
        candidate.num_qubits = len(candidate.qubits)
        return _finalize_staged_change(
            candidate=candidate,
            action="remove_qubit",
            operation_record={"action": "remove_qubit", "qubit_id": qubit_id},
            consequence=f"Destructively removes qubit '{qubit_id}' and shrinks register to {candidate.num_qubits} qubit(s).",
        )

    @tool("clear_circuit", args_schema=ProposeClearCircuitInput)
    def clear_circuit(circuit_id: str) -> str:
        """Validate and stage clearing all gates from the circuit for explicit human approval."""
        cid, cid_err = _resolve_circuit_id(circuit_id, default_circuit_id)
        if cid_err or not cid:
            return cid_err or _dumps({"error": "CIRCUIT_NOT_FOUND"})
        working, err = stage.ensure_initialized(db, cid)
        if err or working is None:
            return err or _dumps({"error": "CIRCUIT_NOT_FOUND"})

        candidate = Circuit.model_validate(copy.deepcopy(working.model_dump(mode="json")))
        removed_count = len(candidate.gates)
        candidate.gates = []
        return _finalize_staged_change(
            candidate=candidate,
            action="clear_circuit",
            operation_record={"action": "clear_circuit", "removed_gate_count": removed_count},
            consequence=f"Destructively removes all {removed_count} gate(s) from circuit '{candidate.name}' while preserving qubits.",
        )

    return [
        inspect_circuit,
        get_circuit_version,
        get_quantum_state,
        inspect_selected_qubit,
        inspect_bloch_sphere,
        get_measurement_probabilities,
        explain_gate_operation,
        explain_simulation_result,
        validate_circuit,
        simulate_circuit,
        compare_circuits,
        add_gate,
        remove_gate,
        replace_gate,
        update_gate_parameters,
        move_gate,
        connect_controlled_gate,
        add_qubit,
        remove_qubit,
        clear_circuit,
    ]
