"""
Unit tests for the Bloch vector computation module.

Verifies that the mathematical formulas match theoretical values for
all named quantum states and intermediate superpositions.
"""

import math
import pytest
import numpy as np
from app.core.simulation.bloch import (
    bloch_from_statevector,
    bloch_from_density_matrix,
    bloch_angles,
    state_label,
    purity_from_bloch,
    reduced_qubit_state,
)
from app.core.simulation.results import BlochVector


def _sv(alpha, beta):
    """Helper: create a normalised 2-element statevector."""
    arr = np.array([alpha, beta], dtype=complex)
    return arr / np.linalg.norm(arr)


class TestBlochFromStatevector:
    def test_zero_state(self):
        bv = bloch_from_statevector(_sv(1, 0))
        assert math.isclose(bv.x, 0, abs_tol=1e-9)
        assert math.isclose(bv.y, 0, abs_tol=1e-9)
        assert math.isclose(bv.z, 1, rel_tol=1e-6)

    def test_one_state(self):
        bv = bloch_from_statevector(_sv(0, 1))
        assert math.isclose(bv.x, 0, abs_tol=1e-9)
        assert math.isclose(bv.y, 0, abs_tol=1e-9)
        assert math.isclose(bv.z, -1, rel_tol=1e-6)

    def test_plus_state(self):
        bv = bloch_from_statevector(_sv(1, 1))
        assert math.isclose(bv.x, 1, rel_tol=1e-6)
        assert math.isclose(bv.y, 0, abs_tol=1e-9)
        assert math.isclose(bv.z, 0, abs_tol=1e-9)

    def test_minus_state(self):
        bv = bloch_from_statevector(_sv(1, -1))
        assert math.isclose(bv.x, -1, rel_tol=1e-6)
        assert math.isclose(bv.y, 0, abs_tol=1e-9)
        assert math.isclose(bv.z, 0, abs_tol=1e-9)

    def test_plus_i_state(self):
        bv = bloch_from_statevector(_sv(1, 1j))
        assert math.isclose(bv.x, 0, abs_tol=1e-9)
        assert math.isclose(bv.y, 1, rel_tol=1e-6)
        assert math.isclose(bv.z, 0, abs_tol=1e-9)

    def test_minus_i_state(self):
        bv = bloch_from_statevector(_sv(1, -1j))
        assert math.isclose(bv.x, 0, abs_tol=1e-9)
        assert math.isclose(bv.y, -1, rel_tol=1e-6)
        assert math.isclose(bv.z, 0, abs_tol=1e-9)

    def test_pure_state_magnitude_is_one(self):
        """Pure state Bloch vector must have magnitude 1."""
        for sv in [_sv(1, 0), _sv(0, 1), _sv(1, 1), _sv(1, 1j)]:
            bv = bloch_from_statevector(sv)
            mag = math.sqrt(bv.x**2 + bv.y**2 + bv.z**2)
            assert math.isclose(mag, 1.0, rel_tol=1e-6), f"magnitude={mag} for sv={sv}"


class TestBlochAngles:
    def test_north_pole(self):
        theta, phi = bloch_angles(BlochVector(x=0, y=0, z=1))
        assert math.isclose(theta, 0, abs_tol=0.01)

    def test_south_pole(self):
        theta, phi = bloch_angles(BlochVector(x=0, y=0, z=-1))
        assert math.isclose(theta, 180, abs_tol=0.01)

    def test_equator_x(self):
        theta, phi = bloch_angles(BlochVector(x=1, y=0, z=0))
        assert math.isclose(theta, 90, abs_tol=0.01)
        assert math.isclose(phi, 0, abs_tol=0.01)


class TestStateLabel:
    def test_named_states(self):
        cases = [
            (BlochVector(x=0, y=0, z=1),   "|0⟩ (+Z)"),
            (BlochVector(x=0, y=0, z=-1),  "|1⟩ (-Z)"),
            (BlochVector(x=1, y=0, z=0),   "|+⟩ (+X)"),
            (BlochVector(x=-1, y=0, z=0),  "|-⟩ (-X)"),
            (BlochVector(x=0, y=1, z=0),   "|+i⟩ (+Y)"),
            (BlochVector(x=0, y=-1, z=0),  "|-i⟩ (-Y)"),
        ]
        for bv, expected in cases:
            assert state_label(bv) == expected, f"Expected {expected} for {bv}"

    def test_superposition(self):
        bv = BlochVector(x=0.6, y=0.3, z=0.5)
        assert state_label(bv) == "Superposition"


class TestPurity:
    def test_pure_state_purity(self):
        bv = BlochVector(x=0, y=0, z=1)   # |0⟩
        assert math.isclose(purity_from_bloch(bv), 1.0, rel_tol=1e-6)

    def test_maximally_mixed_purity(self):
        bv = BlochVector(x=0, y=0, z=0)   # maximally mixed
        assert math.isclose(purity_from_bloch(bv), 0.5, rel_tol=1e-6)


class TestBlochDensityMatrixYParity:
    def test_plus_i_density_matrix_matches_statevector(self):
        """|+i⟩ density matrix must match bloch_from_statevector (+Y = +1.0, not -1.0)."""
        sv = _sv(1, 1j)
        rho = np.outer(sv, np.conj(sv))
        bv_sv = bloch_from_statevector(sv)
        bv_dm = bloch_from_density_matrix(rho)
        assert math.isclose(bv_sv.x, 0.0, abs_tol=1e-9)
        assert math.isclose(bv_sv.y, 1.0, abs_tol=1e-9)
        assert math.isclose(bv_dm.x, bv_sv.x, abs_tol=1e-9)
        assert math.isclose(bv_dm.y, bv_sv.y, abs_tol=1e-9)
        assert math.isclose(bv_dm.z, bv_sv.z, abs_tol=1e-9)

    def test_minus_i_density_matrix_matches_statevector(self):
        """|-i⟩ density matrix must produce -Y = -1.0 identically to statevector."""
        sv = _sv(1, -1j)
        rho = np.outer(sv, np.conj(sv))
        bv_sv = bloch_from_statevector(sv)
        bv_dm = bloch_from_density_matrix(rho)
        assert math.isclose(bv_dm.y, -1.0, abs_tol=1e-9)
        assert math.isclose(bv_dm.y, bv_sv.y, abs_tol=1e-9)
