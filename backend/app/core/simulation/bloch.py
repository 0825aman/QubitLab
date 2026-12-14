"""
Bloch vector computation from quantum state data.

For single-qubit pure states: Bloch vector is derived from the statevector.
For entangled/mixed states: Bloch vector is derived from the reduced density matrix.

Mathematical reference:
  Given density matrix ρ = [[ρ00, ρ01], [ρ10, ρ11]] = |ψ⟩⟨ψ| = [[|α|², αβ*], [α*β, |β|²]]:
    r_x = Tr(ρ X) = 2 * Re(ρ01)
    r_y = Tr(ρ Y) = 2 * Im(ρ10) = -2 * Im(ρ01)
    r_z = Tr(ρ Z) = ρ00 - ρ11

  Purity = Tr(ρ²) = 0.5 * (1 + |r|²)
  For pure states |r| = 1 → purity = 1.
  For maximally mixed states |r| = 0 → purity = 0.5.

Phase 3 addition: partial_trace_qubit() computes the reduced density matrix
for a single qubit by tracing out all other qubits from the global statevector.
This is the mathematically correct way to get a qubit's Bloch vector in
entangled systems — do NOT use the single-qubit formula on a multi-qubit SV.
"""

from __future__ import annotations

import math
from typing import Optional

import numpy as np

from app.core.simulation.results import BlochVector, ComplexEntry, ReducedQubitState


NAMED_STATES = [
    (( 0,  0,  1), "|0⟩ (+Z)"),
    (( 0,  0, -1), "|1⟩ (-Z)"),
    (( 1,  0,  0), "|+⟩ (+X)"),
    ((-1,  0,  0), "|-⟩ (-X)"),
    (( 0,  1,  0), "|+i⟩ (+Y)"),
    (( 0, -1,  0), "|-i⟩ (-Y)"),
]
_LABEL_EPS = 0.03


def bloch_from_density_matrix(rho: np.ndarray) -> BlochVector:
    """
    Compute the Bloch vector from a 2×2 density matrix.
    rho must be a numpy array with shape (2, 2) and complex dtype.
    """
    r_x = 2.0 * float(np.real(rho[0, 1]))
    # ρ = 1/2 (I + r_x X + r_y Y + r_z Z) => ρ01 = (r_x - i r_y) / 2 => r_y = -2 Im(ρ01)
    r_y = -2.0 * float(np.imag(rho[0, 1]))
    r_z = float(np.real(rho[0, 0])) - float(np.real(rho[1, 1]))
    return BlochVector(x=r_x, y=r_y, z=r_z)


def bloch_from_statevector(sv: np.ndarray) -> BlochVector:
    """
    Compute the Bloch vector from a 2-element complex statevector [α, β].
    This is equivalent to computing the density matrix ρ = |ψ⟩⟨ψ| and
    calling bloch_from_density_matrix, but is faster for single-qubit pure states.
    """
    alpha = complex(sv[0])
    beta  = complex(sv[1])
    r_x = 2.0 * float(np.real(np.conj(alpha) * beta))
    r_y = 2.0 * float(np.imag(np.conj(alpha) * beta))
    r_z = float(abs(alpha) ** 2) - float(abs(beta) ** 2)
    return BlochVector(x=r_x, y=r_y, z=r_z)


def bloch_angles(bv: BlochVector) -> tuple[float, float]:
    """
    Return (theta_deg, phi_deg) from a Bloch vector.
    theta: polar angle from +Z axis [0, 180°]
    phi:   azimuthal angle in XY plane [-180°, 180°]
    """
    z = max(-1.0, min(1.0, bv.z))
    theta_deg = math.degrees(math.acos(z))
    if abs(bv.x) < 1e-3 and abs(bv.y) < 1e-3:
        phi_deg = 0.0
    else:
        phi_deg = math.degrees(math.atan2(bv.y, bv.x))
    return theta_deg, phi_deg


def state_label(bv: BlochVector) -> str:
    """Return a named label for the Bloch vector, or 'Superposition'."""
    for (nx, ny, nz), label in NAMED_STATES:
        dist = math.sqrt((bv.x - nx)**2 + (bv.y - ny)**2 + (bv.z - nz)**2)
        if dist < _LABEL_EPS:
            return label
    return "Superposition"


def purity_from_bloch(bv: BlochVector) -> float:
    """
    Purity Tr(ρ²) = 0.5 * (1 + |r|²).
    Pure state: purity = 1.0. Maximally mixed: purity = 0.5.
    """
    r_sq = bv.x**2 + bv.y**2 + bv.z**2
    return 0.5 * (1.0 + r_sq)


def _serialize_density_matrix(rho: Optional[np.ndarray]) -> Optional[list[list[ComplexEntry]]]:
    if rho is None:
        return None
    rows: list[list[ComplexEntry]] = []
    for r in rho:
        rows.append([
            ComplexEntry(re=round(float(np.real(val)), 6), im=round(float(np.imag(val)), 6))
            for val in r
        ])
    return rows


def reduced_qubit_state(
    qubit_id: str,
    bv: BlochVector,
    rho: Optional[np.ndarray] = None,
) -> ReducedQubitState:
    """Assemble a ReducedQubitState from a Bloch vector and optional 2x2 density matrix."""
    theta, phi = bloch_angles(bv)
    p = purity_from_bloch(bv)
    return ReducedQubitState(
        qubit_id=qubit_id,
        bloch_vector=bv,
        is_mixed=p < 0.9999,
        purity=p,
        theta_deg=theta,
        phi_deg=phi,
        state_label=state_label(bv),
        density_matrix=_serialize_density_matrix(rho),
    )


def partial_trace_qubit(sv: np.ndarray, qubit_index: int, num_qubits: int) -> np.ndarray:
    """
    Compute the 2×2 reduced density matrix for a single qubit by tracing out
    all other qubits from the global statevector.

    Args:
        sv:          Complex 1-D numpy array of length 2^num_qubits.
                     Qiskit's little-endian ordering: index bit 0 is qubit 0.
        qubit_index: Which qubit (0-based, Qiskit qubit index) to keep.
        num_qubits:  Total number of qubits in the register.

    Returns:
        2×2 complex numpy array representing the reduced density matrix ρ_k.

    Convention note:
        Qiskit stores the statevector with qubit 0 as the LEAST-significant bit.
        Index `i` in `sv` corresponds to the bitstring where:
            bit k = (i >> k) & 1
        So qubit `qubit_index` has value (i >> qubit_index) & 1.
    """
    dim = 1 << num_qubits  # 2^num_qubits
    arr = np.asarray(sv, dtype=complex)
    if arr.shape != (dim,):
        arr = arr.reshape((dim,))

    # Reshaping into (high, 2, low) isolates bit `qubit_index` in axis 1 because
    # Qiskit uses little-endian bit ordering (bit 0 = LSB, bit N-1 = MSB).
    # Moving axis 1 to axis 0 gives shape (2, 2^(N-1)), so mat @ mat^H is exact Tr_{!=k}(|psi><psi|)
    # in O(2^N) BLAS operations instead of an O(4^N) Python loop.
    low = 1 << qubit_index
    high = 1 << (num_qubits - 1 - qubit_index)
    mat = np.transpose(arr.reshape((high, 2, low)), (1, 0, 2)).reshape((2, high * low))
    return mat @ np.conj(mat.T)


def qubit_bloch_from_statevector(
    sv: np.ndarray,
    qubit_index: int,
    num_qubits: int,
    qubit_id: str,
) -> ReducedQubitState:
    """
    High-level helper: compute ReducedQubitState for one qubit from a
    multi-qubit statevector using partial trace (or outer product for 1 qubit).
    """
    if num_qubits == 1:
        rho = np.outer(sv, np.conj(sv))
        bv = bloch_from_statevector(sv)
    else:
        rho = partial_trace_qubit(sv, qubit_index, num_qubits)
        bv = bloch_from_density_matrix(rho)
    return reduced_qubit_state(qubit_id, bv, rho=rho)
