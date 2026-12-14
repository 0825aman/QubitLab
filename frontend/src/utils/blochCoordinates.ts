/**
 * Coordinate mapping utilities extracted from index 1.html.
 *
 * The quantum Bloch sphere uses a right-handed coordinate system:
 *   +Z = |0⟩ (north pole)
 *   -Z = |1⟩ (south pole)
 *   +X = |+⟩
 *   +Y = |+i⟩
 *
 * Three.js uses Y-up, so we remap:
 *   quantum (x, y, z)  →  three.js (x, z, -y)
 */

export interface Vec3 {
  x: number
  y: number
  z: number
}

/**
 * Convert a quantum Bloch vector (x, y, z) to Three.js world coordinates.
 * Quantum Z becomes Three.js Y (up axis).
 * Quantum Y becomes Three.js -Z (depth axis, negated).
 */
export function qToThree(q: Vec3): Vec3 {
  return { x: q.x, y: q.z, z: -q.y }
}

/**
 * Convert Three.js world coordinates back to quantum Bloch vector space.
 */
export function threeToQ(t: Vec3): Vec3 {
  return { x: t.x, y: -t.z, z: t.y }
}

/**
 * Compute polar angle θ (degrees) and azimuthal angle φ (degrees)
 * from a normalised Bloch vector in quantum coordinates.
 */
export function blochAngles(q: Vec3): { thetaDeg: number; phiDeg: number } {
  const z = Math.max(-1, Math.min(1, q.z))
  const thetaDeg = (Math.acos(z) * 180) / Math.PI
  let phiDeg = (Math.atan2(q.y, q.x) * 180) / Math.PI
  // Treat near-pole states as φ = 0
  if (Math.abs(q.x) < 1e-3 && Math.abs(q.y) < 1e-3) phiDeg = 0
  return { thetaDeg, phiDeg }
}

/** Zero-out near-zero components for clean display. */
export function cleanZero(n: number, eps = 1e-4): number {
  return Math.abs(n) < eps ? 0 : n
}

/** Euclidean norm |r| of a Bloch vector, clamped to [0, 1]. */
export function blochMagnitude(bv: Vec3): number {
  return Math.min(1, Math.hypot(bv.x, bv.y, bv.z))
}

export interface GateRotationPhysics {
  /** Normalized rotation axis in the quantum Bloch frame (+Z=|0⟩, +X=|+⟩, +Y=|+i⟩). */
  axis: Vec3
  /** Signed right-hand-rule rotation angle in radians around `axis`. */
  angle: number
}

const INV_SQRT2 = Math.SQRT1_2

/** Canonical single-qubit gate rotations in the quantum Bloch frame. */
export const GATE_PHYSICS: Record<string, GateRotationPhysics> = {
  X:    { axis: { x: 1, y: 0, z: 0 }, angle: Math.PI },
  Y:    { axis: { x: 0, y: 1, z: 0 }, angle: Math.PI },
  Z:    { axis: { x: 0, y: 0, z: 1 }, angle: Math.PI },
  H:    { axis: { x: INV_SQRT2, y: 0, z: INV_SQRT2 }, angle: Math.PI }, // 180° around (X+Z)/√2
  S:    { axis: { x: 0, y: 0, z: 1 }, angle: Math.PI / 2 },
  Sdg:  { axis: { x: 0, y: 0, z: 1 }, angle: -Math.PI / 2 },
  T:    { axis: { x: 0, y: 0, z: 1 }, angle: Math.PI / 4 },
  Tdg:  { axis: { x: 0, y: 0, z: 1 }, angle: -Math.PI / 4 },
  SX:   { axis: { x: 1, y: 0, z: 0 }, angle: Math.PI / 2 },
  SXdg: { axis: { x: 1, y: 0, z: 0 }, angle: -Math.PI / 2 },
  RX:   { axis: { x: 1, y: 0, z: 0 }, angle: Math.PI / 2 },
  RY:   { axis: { x: 0, y: 1, z: 0 }, angle: Math.PI / 2 },
  RZ:   { axis: { x: 0, y: 0, z: 1 }, angle: Math.PI / 2 },
}

const PARAMETERIZED_GATES = new Set(['RX', 'RY', 'RZ'])

/**
 * Resolve the true rotation axis and angle (radians) for a gate in the quantum frame.
 * Overrides the default π/2 angle with `gateAngle` for parameterized RX/RY/RZ gates.
 */
export function getGateRotation(
  gateType: string,
  gateAngle?: number,
): GateRotationPhysics | null {
  const base = GATE_PHYSICS[gateType]
  if (!base) return null
  const len = Math.hypot(base.axis.x, base.axis.y, base.axis.z) || 1
  const axis: Vec3 = {
    x: base.axis.x / len,
    y: base.axis.y / len,
    z: base.axis.z / len,
  }
  const angle =
    PARAMETERIZED_GATES.has(gateType) &&
    typeof gateAngle === 'number' &&
    Number.isFinite(gateAngle)
      ? gateAngle
      : base.angle
  return { axis, angle }
}

/**
 * Rotate vector `v` about normalized axis `axis` by `angleRad` using Rodrigues' formula.
 */
export function rotateQuantumVector(v: Vec3, axis: Vec3, angleRad: number): Vec3 {
  const len = Math.hypot(axis.x, axis.y, axis.z) || 1
  const kx = axis.x / len
  const ky = axis.y / len
  const kz = axis.z / len
  const c = Math.cos(angleRad)
  const s = Math.sin(angleRad)
  const dot = kx * v.x + ky * v.y + kz * v.z
  // k × v
  const cx = ky * v.z - kz * v.y
  const cy = kz * v.x - kx * v.z
  const cz = kx * v.y - ky * v.x
  const oneMinusC = 1 - c
  return {
    x: v.x * c + cx * s + kx * dot * oneMinusC,
    y: v.y * c + cy * s + ky * dot * oneMinusC,
    z: v.z * c + cz * s + kz * dot * oneMinusC,
  }
}
