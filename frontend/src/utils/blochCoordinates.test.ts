import { describe, it, expect } from 'vitest'
import { getStateLabel } from '../utils/stateLabels'
import {
  qToThree,
  threeToQ,
  blochAngles,
  cleanZero,
  blochMagnitude,
  getGateRotation,
  rotateQuantumVector,
} from '../utils/blochCoordinates'

describe('blochCoordinates', () => {
  it('qToThree maps |0⟩ (+Z in quantum) to Three.js Y-up', () => {
    const t = qToThree({ x: 0, y: 0, z: 1 })
    expect(t.x).toBeCloseTo(0)
    expect(t.y).toBeCloseTo(1)
    expect(t.z).toBeCloseTo(0)
  })

  it('qToThree maps |+i⟩ (+Y in quantum) to Three.js -Z', () => {
    const t = qToThree({ x: 0, y: 1, z: 0 })
    expect(t.x).toBeCloseTo(0)
    expect(t.y).toBeCloseTo(0)
    expect(t.z).toBeCloseTo(-1)
  })

  it('threeToQ is the inverse of qToThree', () => {
    const q = { x: 0.5, y: 0.3, z: 0.8 }
    const roundtrip = threeToQ(qToThree(q))
    expect(roundtrip.x).toBeCloseTo(q.x)
    expect(roundtrip.y).toBeCloseTo(q.y)
    expect(roundtrip.z).toBeCloseTo(q.z)
  })

  it('blochAngles for |0⟩ returns theta=0, phi=0', () => {
    const { thetaDeg, phiDeg } = blochAngles({ x: 0, y: 0, z: 1 })
    expect(thetaDeg).toBeCloseTo(0, 1)
    expect(phiDeg).toBeCloseTo(0, 1)
  })

  it('blochAngles for |1⟩ returns theta=180', () => {
    const { thetaDeg } = blochAngles({ x: 0, y: 0, z: -1 })
    expect(thetaDeg).toBeCloseTo(180, 1)
  })

  it('cleanZero removes near-zero values', () => {
    expect(cleanZero(1e-5)).toBe(0)
    expect(cleanZero(0.5)).toBe(0.5)
    expect(cleanZero(-1e-5)).toBe(0)
  })

  it('blochMagnitude returns exact vector norm and clamps maximally mixed to 0', () => {
    expect(blochMagnitude({ x: 0, y: 0, z: 1 })).toBeCloseTo(1)
    expect(blochMagnitude({ x: 0, y: 0, z: 0 })).toBeCloseTo(0)
    expect(blochMagnitude({ x: 0.6, y: 0.8, z: 0 })).toBeCloseTo(1)
  })

  it('H gate executes 180° cone rotation around (X+Z)/√2 passing through -Y', () => {
    const rot = getGateRotation('H')!
    expect(rot.angle).toBeCloseTo(Math.PI, 6)
    expect(rot.axis.x).toBeCloseTo(Math.SQRT1_2, 6)
    expect(rot.axis.y).toBeCloseTo(0, 6)
    expect(rot.axis.z).toBeCloseTo(Math.SQRT1_2, 6)

    // Midpoint (90° of the 180° cone): swings through (0.5, -1/√2, 0.5), NOT 90° geodesic
    const mid = rotateQuantumVector({ x: 0, y: 0, z: 1 }, rot.axis, rot.angle * 0.5)
    expect(mid.x).toBeCloseTo(0.5, 5)
    expect(mid.y).toBeCloseTo(-Math.SQRT1_2, 5)
    expect(mid.z).toBeCloseTo(0.5, 5)

    // Endpoint (180°): lands on |+⟩ (1, 0, 0)
    const end = rotateQuantumVector({ x: 0, y: 0, z: 1 }, rot.axis, rot.angle)
    expect(end.x).toBeCloseTo(1, 5)
    expect(end.y).toBeCloseTo(0, 5)
    expect(end.z).toBeCloseTo(0, 5)
  })

  it('getGateRotation uses runtime theta for RX/RY/RZ rather than hardcoded 90°', () => {
    const rxPi = getGateRotation('RX', Math.PI)!
    expect(rxPi.angle).toBeCloseTo(Math.PI, 6)
    const afterRxPi = rotateQuantumVector({ x: 0, y: 0, z: 1 }, rxPi.axis, rxPi.angle)
    expect(afterRxPi.z).toBeCloseTo(-1, 5)

    const ryQuarter = getGateRotation('RY', Math.PI / 4)!
    expect(ryQuarter.angle).toBeCloseTo(Math.PI / 4, 6)
    const afterRyQuarter = rotateQuantumVector({ x: 0, y: 0, z: 1 }, ryQuarter.axis, ryQuarter.angle)
    expect(afterRyQuarter.x).toBeCloseTo(Math.SQRT1_2, 5)
    expect(afterRyQuarter.z).toBeCloseTo(Math.SQRT1_2, 5)
  })
})

describe('stateLabels', () => {
  it('recognises |0⟩', () => expect(getStateLabel({ x: 0, y: 0, z: 1 })).toBe('|0⟩ (+Z)'))
  it('recognises |1⟩', () => expect(getStateLabel({ x: 0, y: 0, z: -1 })).toBe('|1⟩ (-Z)'))
  it('recognises |+⟩', () => expect(getStateLabel({ x: 1, y: 0, z: 0 })).toBe('|+⟩ (+X)'))
  it('recognises |-⟩', () => expect(getStateLabel({ x: -1, y: 0, z: 0 })).toBe('|-⟩ (-X)'))
  it('recognises |+i⟩', () => expect(getStateLabel({ x: 0, y: 1, z: 0 })).toBe('|+i⟩ (+Y)'))
  it('recognises |-i⟩', () => expect(getStateLabel({ x: 0, y: -1, z: 0 })).toBe('|-i⟩ (-Y)'))
  it('labels superposition', () => expect(getStateLabel({ x: 0.6, y: 0.3, z: 0.5 })).toBe('Superposition'))
})
