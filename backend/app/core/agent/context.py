"""
Layer B: Circuit Context Assembler — Phase 4.

Always retrieves live canonical circuit state, latest simulation results, and
validation diagnostics directly from SQLite immediately before agent reasoning.
Builds a compact `AgentCircuitContext` summary staying within the configured
token budget so both cloud models (Groq) and smaller local models (Ollama)
receive accurate, low-token context.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

from sqlalchemy.orm import Session

from app.core.agent.guardrails import sanitize_untrusted_context_field
from app.core.circuit.models import Circuit, Gate, GateType
from app.core.circuit.validator import CircuitValidator
from app.core.simulation.results import SimulationResult
from app.db import repositories as repo

_MAX_INLINE_GATES = 16


@dataclass
class AgentCircuitContext:
    # Circuit identity
    circuit_id: str
    circuit_version: int
    name: str
    num_qubits: int

    # Circuit structure (compact summary, not raw JSON)
    qubit_labels: list[str]
    gate_summary: str
    gate_count: int
    has_controlled_gates: bool

    # Simulation state
    simulation_status: str      # "completed" | "stale" | "not_run"
    statevector_summary: str
    entanglement_summary: str
    measurement_summary: str

    # UI selection (what user has selected)
    selected_qubit: Optional[str] = None
    selected_gate_id: Optional[str] = None

    # Validation
    validation_issues: list[str] = field(default_factory=list)


def format_gate_compact(gate: Gate) -> str:
    """Format a Gate into a compact, unambiguous string like `H(q0)` or `CNOT(q0→q1)`."""
    targets_str = ",".join(gate.targets)
    if gate.controls:
        controls_str = ",".join(gate.controls)
        base = f"{gate.type.value}({controls_str}→{targets_str})"
    else:
        base = f"{gate.type.value}({targets_str})"

    if gate.parameters.theta is not None:
        return f"{base[:-1]}, θ={gate.parameters.theta:.4f})"
    return base


class ContextAssembler:
    """Assembles Layer B live circuit + simulation context within a token budget."""

    def __init__(self, db: Session, token_budget: int = 2000) -> None:
        self._db = db
        self._token_budget = max(250, token_budget)
        self._validator = CircuitValidator()

    def assemble(
        self,
        circuit_id: str,
        *,
        selected_qubit: Optional[str] = None,
        selected_gate_id: Optional[str] = None,
        max_basis_states: int = 8,
    ) -> AgentCircuitContext:
        circuit_model = repo.get_circuit(self._db, circuit_id)
        if circuit_model is None:
            raise ValueError(f"Circuit '{circuit_id}' not found.")

        circuit = Circuit.model_validate(circuit_model.circuit_json)
        qubits_sorted = sorted(circuit.qubits, key=lambda q: q.index)
        qubit_labels = [
            sanitize_untrusted_context_field(q.label, max_len=32) or q.id
            for q in qubits_sorted
        ]

        gates_sorted = sorted(circuit.gates, key=lambda g: (g.step, g.id))
        gate_count = len(gates_sorted)
        has_controlled_gates = any(len(g.controls) > 0 for g in gates_sorted)

        if gate_count == 0:
            gate_summary = "(empty circuit — no gates)"
        elif gate_count <= _MAX_INLINE_GATES:
            gate_summary = " → ".join(format_gate_compact(g) for g in gates_sorted)
        else:
            head = " → ".join(format_gate_compact(g) for g in gates_sorted[:5])
            tail = " → ".join(format_gate_compact(g) for g in gates_sorted[-5:])
            gate_summary = (
                f"[{gate_count} gates — {head} → ... → {tail}; "
                "use inspect_circuit tool for full gate list]"
            )

        # Validation
        validation = self._validator.validate(circuit)
        validation_issues = [
            f"[{issue.severity.value.upper()}] {issue.code}: {issue.message}"
            for issue in (validation.errors + validation.warnings)
        ]

        # Simulation state
        sim_row = repo.get_latest_simulation(self._db, circuit_id)
        if sim_row is None:
            simulation_status = "not_run"
            statevector_summary = "Simulation has not been run yet."
            entanglement_summary = "Unknown (simulation not run)."
        else:
            sim = SimulationResult.model_validate(sim_row.result_json)
            if sim.circuit_version != circuit.version:
                simulation_status = "stale"
                statevector_summary = (
                    f"Simulation is stale (ran at v{sim.circuit_version}, "
                    f"current circuit is v{circuit.version}; run simulation for current state)."
                )
                entanglement_summary = f"Stale (last simulated at v{sim.circuit_version})."
            else:
                simulation_status = "completed"
                non_zero = [s for s in sim.statevector if s.probability > 1e-6]
                non_zero.sort(key=lambda s: s.probability, reverse=True)
                shown = non_zero[:max_basis_states]
                if shown:
                    parts = [f"{s.basis}={s.probability * 100:.1f}%" for s in shown]
                    if len(non_zero) > len(shown):
                        parts.append(f"(+{len(non_zero) - len(shown)} more states)")
                    statevector_summary = " ".join(parts)
                else:
                    statevector_summary = "(all amplitudes ~0)"

                if sim.entanglement_info.is_entangled:
                    purities = ", ".join(
                        f"{pq.qubit_id} purity={pq.purity:.2f}"
                        for pq in sim.per_qubit
                        if pq.is_mixed
                    )
                    pairs = ", ".join(
                        f"{a}⊗{b}" for a, b in sim.entanglement_info.entangled_pairs
                    )
                    entanglement_summary = (
                        f"Entangled ({pairs}; {purities})"
                        if purities
                        else f"Entangled ({pairs})"
                    )
                else:
                    entanglement_summary = "Not entangled (separable state)."

        has_measure = any(g.type == GateType.MEASURE for g in gates_sorted) or bool(circuit.measurements)
        measurement_summary = "Contains Measure operations." if has_measure else "No measurement gates."

        return AgentCircuitContext(
            circuit_id=circuit.circuit_id,
            circuit_version=circuit.version,
            name=sanitize_untrusted_context_field(circuit.name, max_len=80) or "Untitled",
            num_qubits=circuit.num_qubits,
            qubit_labels=qubit_labels,
            gate_summary=gate_summary,
            gate_count=gate_count,
            has_controlled_gates=has_controlled_gates,
            simulation_status=simulation_status,
            statevector_summary=statevector_summary,
            entanglement_summary=entanglement_summary,
            measurement_summary=measurement_summary,
            selected_qubit=sanitize_untrusted_context_field(selected_qubit, max_len=64),
            selected_gate_id=sanitize_untrusted_context_field(selected_gate_id, max_len=64),
            validation_issues=validation_issues,
        )

    def to_prompt_text(self, ctx: AgentCircuitContext) -> str:
        """Render AgentCircuitContext to compact text strictly within token budget."""
        validation_text = (
            "valid (no errors or warnings)"
            if not ctx.validation_issues
            else "; ".join(ctx.validation_issues[:10])
        )
        lines = [
            f'Circuit: "{ctx.name}" (id={ctx.circuit_id}, v{ctx.circuit_version}) — '
            f"{ctx.num_qubits} qubit(s) [{', '.join(ctx.qubit_labels)}], {ctx.gate_count} gate(s)",
            f"Gates: {ctx.gate_summary}",
            f"Simulation [{ctx.simulation_status}]: {ctx.statevector_summary}",
            f"Entanglement: {ctx.entanglement_summary}",
            f"Measurements: {ctx.measurement_summary}",
            f"Validation: {validation_text}",
        ]
        if ctx.selected_qubit:
            lines.append(f"Selected qubit in UI: {ctx.selected_qubit}")
        if ctx.selected_gate_id:
            lines.append(f"Selected gate ID in UI: {ctx.selected_gate_id}")

        text = "\n".join(lines)
        max_chars = self._token_budget * 4  # conservative ~4 chars/token estimate
        if len(text) > max_chars:
            text = text[: max_chars - 32].rstrip() + "\n... [context truncated]"
        return text

    @staticmethod
    def estimate_tokens(text: str) -> int:
        """Conservative token estimate (~4 characters per token)."""
        return max(1, (len(text) + 3) // 4)
