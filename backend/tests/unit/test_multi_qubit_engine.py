"""
Unit tests for the multi-qubit simulation engine (Milestone 3-J).

Covers:
  - _initial_statevector: tensor product for various initial states
  - _circuit_to_qiskit: gate mapping, up_to_step filtering
  - _statevector_to_basis_amplitudes: big-endian label convention
  - partial_trace_qubit: density matrix extraction
  - simulate_circuit: Bell state, GHZ, single-qubit, SWAP, identity
  - simulate_circuit_steps: step count and intermediate states
  - measure_circuit: shot counts, outcome keys
  - _compute_entanglement_info: separable vs entangled
"""

from __future__ import annotations

import math
import pytest
import numpy as np

from app.core.circuit.models import (
    Circuit, Gate, GateType, GateParameter, GatePosition, Qubit, InitialState,
)
from app.core.simulation.engine import (
    _initial_statevector,
    _circuit_to_qiskit,
    _statevector_to_basis_amplitudes,
    _compute_entanglement_info,
    _run_statevector_simulation,
    simulate_circuit,
    simulate_circuit_steps,
    measure_circuit,
)
from app.core.simulation.bloch import partial_trace_qubit


# ── Helpers ──────────────────────────────────────────────────────────────────

def _gate(gtype: GateType, targets: list[str], controls: list[str], step: int,
          theta: float | None = None) -> Gate:
    """Convenience constructor for a Gate."""
    p = GateParameter(theta=theta)
    return Gate(type=gtype, targets=targets, controls=controls,
                parameters=p, step=step, position=GatePosition(column=step, row=0))


def _bell_circuit() -> Circuit:
    """H on q0, CNOT q0→q1 — produces |Φ+⟩ = (|00⟩+|11⟩)/√2."""
    c = Circuit.empty(project_id="test", name="Bell", num_qubits=2)
    c.gates.append(_gate(GateType.H,    targets=["q0"], controls=[],     step=0))
    c.gates.append(_gate(GateType.CNOT, targets=["q1"], controls=["q0"], step=1))
    return c


def _ghz_circuit() -> Circuit:
    """H on q0, CNOT q0→q1, CNOT q0→q2 — GHZ state."""
    c = Circuit.empty(project_id="test", name="GHZ", num_qubits=3)
    c.gates.append(_gate(GateType.H,    targets=["q0"], controls=[],     step=0))
    c.gates.append(_gate(GateType.CNOT, targets=["q1"], controls=["q0"], step=1))
    c.gates.append(_gate(GateType.CNOT, targets=["q2"], controls=["q0"], step=2))
    return c


# ── Test _initial_statevector ─────────────────────────────────────────────────

def test_initial_statevector_all_zero():
    """All |0⟩ should give [1,0,0,0,...] in little-endian."""
    c = Circuit.empty(project_id="t", name="t", num_qubits=2)
    sv = _initial_statevector(c)
    assert sv.shape == (4,)
    assert abs(sv[0] - 1.0) < 1e-10
    assert abs(sv[1]) < 1e-10


def test_initial_statevector_one_qubit_in_one():
    """Single qubit |1⟩ → sv = [0, 1]."""
    c = Circuit.empty(project_id="t", name="t", num_qubits=1)
    c.qubits[0].initial_state = InitialState.ONE
    sv = _initial_statevector(c)
    assert abs(sv[0]) < 1e-10
    assert abs(sv[1] - 1.0) < 1e-10


def test_initial_statevector_two_qubits_one_one():
    """q0=|1⟩, q1=|1⟩ → index 3 (binary 11, q0=1 LSB, q1=1) = 1."""
    c = Circuit.empty(project_id="t", name="t", num_qubits=2)
    c.qubits[0].initial_state = InitialState.ONE  # q0
    c.qubits[1].initial_state = InitialState.ONE  # q1
    sv = _initial_statevector(c)
    # index 3 = 0b11, LSB = q0 = 1, next bit = q1 = 1
    assert abs(sv[3] - 1.0) < 1e-10


# ── Test _circuit_to_qiskit ───────────────────────────────────────────────────

def test_circuit_to_qiskit_empty():
    """Empty circuit produces an n-qubit identity circuit."""
    c = Circuit.empty(project_id="t", name="t", num_qubits=2)
    qc = _circuit_to_qiskit(c)
    assert qc.num_qubits == 2
    assert len(qc.data) == 0


def test_circuit_to_qiskit_up_to_step():
    """up_to_step=0 should include H but not CNOT."""
    c = _bell_circuit()
    qc = _circuit_to_qiskit(c, up_to_step=0)
    # Only H gate should be present
    op_names = [instr.operation.name for instr in qc.data]
    assert "h" in op_names
    assert "cx" not in op_names


def test_circuit_to_qiskit_barrier_and_measure_skipped():
    """Barrier and Measure gates are skipped for statevector simulation."""
    c = Circuit.empty(project_id="t", name="t", num_qubits=1)
    c.gates.append(_gate(GateType.BARRIER, targets=["q0"], controls=[], step=0))
    c.gates.append(_gate(GateType.MEASURE,  targets=["q0"], controls=[], step=1))
    c.gates.append(_gate(GateType.X,       targets=["q0"], controls=[], step=2))
    qc = _circuit_to_qiskit(c)
    op_names = [instr.operation.name for instr in qc.data]
    assert "x" in op_names
    assert "barrier" not in op_names
    assert "measure" not in op_names


# ── Test _statevector_to_basis_amplitudes ─────────────────────────────────────

def test_basis_amplitudes_big_endian_labels():
    """
    For 2 qubits the big-endian labels must be:
      index 0 → |00⟩  (q0=0, q1=0)
      index 1 → |10⟩  (q0=1, q1=0)   ← q0 is LSB (index bit 0)
      index 2 → |01⟩  (q0=0, q1=1)
      index 3 → |11⟩  (q0=1, q1=1)
    """
    sv = np.array([1, 0, 0, 0], dtype=complex)
    amps = _statevector_to_basis_amplitudes(sv, 2)
    labels = [a.basis for a in amps]
    assert labels[0] == "|00⟩"
    assert labels[1] == "|10⟩"
    assert labels[2] == "|01⟩"
    assert labels[3] == "|11⟩"


def test_basis_amplitudes_probabilities_sum_to_one():
    c = _bell_circuit()
    sv = _run_statevector_simulation(c)
    amps = _statevector_to_basis_amplitudes(sv, 2)
    total_prob = sum(a.probability for a in amps)
    assert abs(total_prob - 1.0) < 1e-10


# ── Test partial_trace_qubit ──────────────────────────────────────────────────

def test_partial_trace_product_state():
    """
    For a separable state |0⟩⊗|+⟩ (Qiskit: q0=|0⟩, q1=|+⟩),
    the reduced state of q0 should be |0⟩ (purity=1, z=1)
    and reduced state of q1 should be |+⟩ (purity=1, x=1).
    """
    # Statevector: q0=|0⟩, q1=|+⟩ in little-endian
    # |+⟩ = (|0⟩+|1⟩)/√2 → sv = [1,0,0,0]⊗... actually:
    # Qiskit tensor: sv = sv_q1 ⊗ sv_q0
    # q0=|0⟩=[1,0], q1=|+⟩=[1/√2, 1/√2]
    # sv = kron([1/√2,1/√2], [1,0]) = [1/√2, 0, 1/√2, 0]
    sv = np.array([1/math.sqrt(2), 0, 1/math.sqrt(2), 0], dtype=complex)

    rho0 = partial_trace_qubit(sv, 0, 2)  # q0
    rho1 = partial_trace_qubit(sv, 1, 2)  # q1

    # q0 should be |0⟩ → rho = [[1,0],[0,0]]
    assert abs(float(np.real(rho0[0, 0])) - 1.0) < 1e-10
    assert abs(float(np.real(rho0[1, 1]))) < 1e-10

    # q1 should be |+⟩ → rho = [[0.5, 0.5],[0.5, 0.5]]
    assert abs(float(np.real(rho1[0, 0])) - 0.5) < 1e-10
    assert abs(float(np.real(rho1[0, 1])) - 0.5) < 1e-10


def test_partial_trace_bell_state_mixed():
    """
    For the Bell state |Φ+⟩ = (|00⟩+|11⟩)/√2,
    each qubit's reduced state should be maximally mixed (purity = 0.5).
    """
    c = _bell_circuit()
    sv = _run_statevector_simulation(c)

    rho0 = partial_trace_qubit(sv, 0, 2)
    rho1 = partial_trace_qubit(sv, 1, 2)

    purity0 = float(np.real(np.trace(rho0 @ rho0)))
    purity1 = float(np.real(np.trace(rho1 @ rho1)))

    assert abs(purity0 - 0.5) < 1e-6
    assert abs(purity1 - 0.5) < 1e-6


# ── Test simulate_circuit ─────────────────────────────────────────────────────

def test_simulate_circuit_single_qubit_x():
    """X gate on |0⟩ should give |1⟩ with probability 1."""
    c = Circuit.empty(project_id="t", name="t", num_qubits=1)
    c.gates.append(_gate(GateType.X, targets=["q0"], controls=[], step=0))
    result = simulate_circuit(c)
    # |1⟩ in big-endian → "|1⟩"
    amp = next(a for a in result.statevector if a.basis == "|1⟩")
    assert abs(amp.probability - 1.0) < 1e-10


def test_simulate_circuit_hadamard():
    """H on |0⟩ → |+⟩: both |0⟩ and |1⟩ have probability 0.5."""
    c = Circuit.empty(project_id="t", name="t", num_qubits=1)
    c.gates.append(_gate(GateType.H, targets=["q0"], controls=[], step=0))
    result = simulate_circuit(c)
    prob0 = next(a for a in result.statevector if a.basis == "|0⟩").probability
    prob1 = next(a for a in result.statevector if a.basis == "|1⟩").probability
    assert abs(prob0 - 0.5) < 1e-10
    assert abs(prob1 - 0.5) < 1e-10


def test_simulate_circuit_bell_state():
    """Bell state: |00⟩ and |11⟩ each have probability 0.5."""
    result = simulate_circuit(_bell_circuit())
    amp_00 = next(a for a in result.statevector if a.basis == "|00⟩").probability
    amp_11 = next(a for a in result.statevector if a.basis == "|11⟩").probability
    amp_10 = next(a for a in result.statevector if a.basis == "|10⟩").probability
    amp_01 = next(a for a in result.statevector if a.basis == "|01⟩").probability
    assert abs(amp_00 - 0.5) < 1e-10
    assert abs(amp_11 - 0.5) < 1e-10
    assert abs(amp_10) < 1e-10
    assert abs(amp_01) < 1e-10


def test_simulate_circuit_bell_entangled():
    """Bell state: entanglement detected, both qubits mixed."""
    result = simulate_circuit(_bell_circuit())
    assert result.entanglement_info.is_entangled is True
    assert result.per_qubit[0].purity < 0.6
    assert result.per_qubit[1].purity < 0.6


def test_simulate_circuit_ghz_state():
    """GHZ state: (|000⟩+|111⟩)/√2 — only |000⟩ and |111⟩ have prob 0.5."""
    result = simulate_circuit(_ghz_circuit())
    assert result.num_qubits == 3
    # Find |000⟩ and |111⟩ in big-endian labels
    prob_000 = next(a for a in result.statevector if a.basis == "|000⟩").probability
    prob_111 = next(a for a in result.statevector if a.basis == "|111⟩").probability
    assert abs(prob_000 - 0.5) < 1e-10
    assert abs(prob_111 - 0.5) < 1e-10
    assert result.entanglement_info.is_entangled is True


def test_simulate_circuit_swap():
    """SWAP of |01⟩ should give |10⟩."""
    c = Circuit.empty(project_id="t", name="t", num_qubits=2)
    c.qubits[0].initial_state = InitialState.ONE   # q0 = |1⟩
    c.qubits[1].initial_state = InitialState.ZERO  # q1 = |0⟩
    c.gates.append(_gate(GateType.SWAP, targets=["q0", "q1"], controls=[], step=0))
    result = simulate_circuit(c)
    # After SWAP: q0=|0⟩, q1=|1⟩ → big-endian label "|01⟩"
    prob_01 = next(a for a in result.statevector if a.basis == "|01⟩").probability
    assert abs(prob_01 - 1.0) < 1e-10


def test_simulate_circuit_empty_no_gates():
    """Circuit with no gates — initial state is preserved."""
    c = Circuit.empty(project_id="t", name="t", num_qubits=2)
    result = simulate_circuit(c)
    prob_00 = next(a for a in result.statevector if a.basis == "|00⟩").probability
    assert abs(prob_00 - 1.0) < 1e-10
    assert result.entanglement_info.is_entangled is False


def test_simulate_circuit_rotation_rx_pi():
    """Rx(π) on |0⟩ should equal X gate → |1⟩."""
    c = Circuit.empty(project_id="t", name="t", num_qubits=1)
    c.gates.append(_gate(GateType.RX, targets=["q0"], controls=[], step=0, theta=math.pi))
    result = simulate_circuit(c)
    prob_1 = next(a for a in result.statevector if a.basis == "|1⟩").probability
    # Rx(π) = -iX so |ψ⟩ = -i|1⟩ — probability is still 1
    assert abs(prob_1 - 1.0) < 1e-10


def test_simulate_circuit_zero_qubits_raises():
    """simulate_circuit on a 0-qubit circuit should raise ValueError."""
    c = Circuit(circuit_id="x", project_id="t", name="t", version=1,
                num_qubits=0, qubits=[], gates=[])
    with pytest.raises(ValueError):
        simulate_circuit(c)


# ── Test simulate_circuit_steps ───────────────────────────────────────────────

def test_simulate_circuit_steps_count():
    """Bell circuit has 2 non-trivial steps → 3 total (initial + step0 + step1)."""
    steps = simulate_circuit_steps(_bell_circuit())
    assert len(steps) == 3


def test_simulate_circuit_steps_initial_state():
    """Step 0 should be the initial state |00⟩ — not entangled."""
    steps = simulate_circuit_steps(_bell_circuit())
    step0 = steps[0]
    prob_00 = next(a for a in step0.statevector if a.basis == "|00⟩").probability
    assert abs(prob_00 - 1.0) < 1e-10
    assert step0.entanglement_info.is_entangled is False


def test_simulate_circuit_steps_after_hadamard():
    """After H on q0 (step 1): q0=|+⟩, q1=|0⟩ — not yet entangled."""
    steps = simulate_circuit_steps(_bell_circuit())
    step1 = steps[1]
    # q0 should have purity ≈ 1 (pure superposition, not yet entangled with q1)
    q0 = next(q for q in step1.per_qubit if q.qubit_id == "q0")
    assert abs(q0.purity - 1.0) < 1e-6
    assert step1.entanglement_info.is_entangled is False


def test_simulate_circuit_steps_final_entangled():
    """Final step of Bell circuit should be entangled."""
    steps = simulate_circuit_steps(_bell_circuit())
    final = steps[-1]
    assert final.entanglement_info.is_entangled is True


def test_simulate_circuit_steps_empty():
    """Empty circuit → 1 step (just initial state)."""
    c = Circuit.empty(project_id="t", name="t", num_qubits=1)
    steps = simulate_circuit_steps(c)
    assert len(steps) == 1


# ── Test measure_circuit ──────────────────────────────────────────────────────

def test_measure_circuit_x_gate():
    """X|0⟩ measured 100 times → all results should be '1'."""
    c = Circuit.empty(project_id="t", name="t", num_qubits=1)
    c.gates.append(_gate(GateType.X, targets=["q0"], controls=[], step=0))
    result = measure_circuit(c, shots=100)
    assert result.shots == 100
    assert "1" in result.counts
    assert result.counts["1"] == 100


def test_measure_circuit_bell_counts():
    """Bell state measurement should only yield '00' and '11'."""
    result = measure_circuit(_bell_circuit(), shots=1024)
    # Only '00' and '11' should appear
    for key in result.counts:
        assert key in ("00", "11"), f"Unexpected outcome: {key!r}"
    assert result.counts.get("00", 0) + result.counts.get("11", 0) == 1024


def test_measure_circuit_probabilities_sum_to_one():
    """Probabilities should sum to 1."""
    result = measure_circuit(_bell_circuit(), shots=256)
    total = sum(result.probabilities.values())
    assert abs(total - 1.0) < 1e-10


def test_measure_circuit_invalid_shots():
    """shots=0 should raise ValueError."""
    c = Circuit.empty(project_id="t", name="t", num_qubits=1)
    with pytest.raises(ValueError):
        measure_circuit(c, shots=0)


# ── Test _compute_entanglement_info ───────────────────────────────────────────

def test_entanglement_separable_product_state():
    """Product state |00⟩ → not entangled."""
    sv = np.array([1, 0, 0, 0], dtype=complex)
    info = _compute_entanglement_info(sv, 2)
    assert info.is_entangled is False
    assert info.entangled_pairs == []


def test_entanglement_bell_state():
    """Bell state → entangled, pairs include (q0, q1)."""
    c = _bell_circuit()
    sv = _run_statevector_simulation(c)
    info = _compute_entanglement_info(sv, 2)
    assert info.is_entangled is True
    assert len(info.entangled_pairs) == 1


def test_entanglement_ghz_three_qubits():
    """GHZ state → entangled, 3 pairs."""
    c = _ghz_circuit()
    sv = _run_statevector_simulation(c)
    info = _compute_entanglement_info(sv, 3)
    assert info.is_entangled is True
    # C(3,2) = 3 pairs
    assert len(info.entangled_pairs) == 3


def test_multi_qubit_h_then_s_matches_plus_i_y_axis():
    """H then S on q0 in a 2-qubit circuit must match +Y (+1.0), not -Y."""
    c = Circuit.empty(project_id="t", name="HS", num_qubits=2)
    c.gates.append(_gate(GateType.H, targets=["q0"], controls=[], step=0))
    c.gates.append(_gate(GateType.S, targets=["q0"], controls=[], step=1))
    result = simulate_circuit(c)
    q0 = next(q for q in result.per_qubit if q.qubit_id == "q0")
    assert abs(q0.bloch_vector.x) < 1e-6
    assert abs(q0.bloch_vector.y - 1.0) < 1e-6
    assert abs(q0.bloch_vector.z) < 1e-6
    assert q0.state_label == "|+i⟩ (+Y)"


def test_multi_qubit_rx_pi_over_2_matches_minus_i_y_axis():
    """RX(π/2) on |0⟩ rotates by +90° right-hand around +X to |-i⟩ (0, -1, 0)."""
    c = Circuit.empty(project_id="t", name="RX", num_qubits=2)
    c.gates.append(_gate(GateType.RX, targets=["q0"], controls=[], step=0, theta=math.pi / 2))
    result = simulate_circuit(c)
    q0 = next(q for q in result.per_qubit if q.qubit_id == "q0")
    assert abs(q0.bloch_vector.x) < 1e-6
    assert abs(q0.bloch_vector.y + 1.0) < 1e-6
    assert abs(q0.bloch_vector.z) < 1e-6
    assert q0.state_label == "|-i⟩ (-Y)"
