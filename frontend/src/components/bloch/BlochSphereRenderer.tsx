/**
 * BlochSphereRenderer — Three.js Bloch sphere visualization.
 *
 * Physics correctness:
 *   Quantum frame: +Z=|0⟩, -Z=|1⟩, +X=|+⟩, +Y=|+i⟩
 *   Three.js Y-up:  quantum(x,y,z) → three(x, z, -y)
 *
 * Animation model:
 *   Each gate has a canonical rotation axis AND rotation angle in quantum frame.
 *   The arrow animates using applyAxisAngle(axis, angle * ease) — the TRUE
 *   physical rotation, not the shortest geodesic arc.
 *
 * Trail: persists until the NEXT gate is applied (not on a timer).
 * Axis: shown during and after animation for AXIS_LINGER_MS.
 * Resize: ResizeObserver keeps canvas in sync with panel drag.
 */

import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { BlochVector } from '../../types/simulation'
import { blochMagnitude, getGateRotation, qToThree } from '../../utils/blochCoordinates'
import { useUIStore } from '../../store/uiStore'

interface Props {
  blochVector: BlochVector
  magnitude?: number
  /** Raw gate type key — only triggers rotation physics when the state changes. */
  gateType?: string
  /** Rotation angle in radians for parameterized gates (RX, RY, RZ). */
  gateAngle?: number
  /** When true, reverses the gate rotation angle (used when stepping backward). */
  invertAngle?: boolean
  /** Optional starting quantum vector when animating a single-step transition from initial state. */
  initialVectorOverride?: BlochVector
  /** Non-empty token signals an explicit reset (clears dotted trail & snaps immediately). */
  resetSignal?: string
  /** Key identifying which qubit/mode is active so switching tabs snaps without drawing a false trail. */
  stateKey?: string
  className?: string
}

const ANIM_DURATION      = 50       // frames (~833ms at 60fps)
const MAX_TRAIL          = 150
const MAX_DOTS           = 72
const DOT_SPACING        = 0.095    // arc distance between 3D dotted trajectory spheres
const TRAIL_RADIUS_SCALE = 1.018    // lift trail just outside sphere wireframe so it never clips
const AXIS_LINGER_MS     = 2500     // ms axis stays visible after animation ends

export default function BlochSphereRenderer({
  blochVector,
  magnitude = 1,
  gateType = '',
  gateAngle,
  invertAngle = false,
  initialVectorOverride,
  resetSignal,
  stateKey = 'playground',
  className = '',
}: Props) {
  const mountRef = useRef<HTMLDivElement>(null)

  const rendererRef   = useRef<THREE.WebGLRenderer | null>(null)
  const cameraRef     = useRef<THREE.PerspectiveCamera | null>(null)
  const controlsRef   = useRef<OrbitControls | null>(null)
  const sceneRef      = useRef<THREE.Scene | null>(null)
  const stateArrowRef  = useRef<THREE.ArrowHelper | null>(null)
  const mixedCoreRef   = useRef<THREE.Mesh | null>(null)
  const rotAxisRef     = useRef<THREE.Line | null>(null)
  const trailRef       = useRef<THREE.Line | null>(null)
  const trailDotsRef   = useRef<THREE.InstancedMesh | null>(null)
  const startDotRef    = useRef<THREE.Mesh | null>(null)
  const startRadialRef = useRef<THREE.Line | null>(null)
  const themeTargetsRef = useRef<{
    sphereFill: THREE.MeshBasicMaterial
    sphereWire: THREE.MeshBasicMaterial
    eqRing: THREE.MeshBasicMaterial
    gridRings: THREE.MeshBasicMaterial[]
    labels: {
      sprite: THREE.Sprite
      text: string
      lightColor: string
      darkColor: string
    }[]
  } | null>(null)
  const resolvedTheme = useUIStore((s) => s.resolvedTheme)
  const rafRef        = useRef<number>(0)
  const axisLingerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Animation state — mutated inside the RAF loop, never triggers React renders
  const animRef = useRef({
    isAnimating:  false,
    animProgress: 0,
    animAngle:    0,
    animAxis:     new THREE.Vector3(0, 1, 0),
    startVec:     new THREE.Vector3(0, 1, 0),   // Three.js normalized coords at start of rotation
    startMag:     1,
    targetDir:    new THREE.Vector3(0, 1, 0),   // Three.js normalized coords at end of rotation
    targetMag:    1,
    settledDir:   new THREE.Vector3(0, 1, 0),   // Committed backend direction across animations
    settledMag:   1,
    lastStateKey: stateKey,
    currentVec:   new THREE.Vector3(0, 1, 0),   // Live direction in animation loop
    trailCount:   0,
    dotCount:     0,
    lastDotPos:   new THREE.Vector3(0, 1, 0),
  })

  // ─── Scene setup (runs once on mount) ───────────────────────────────────────
  useEffect(() => {
    const mount = mountRef.current
    if (!mount) return

    // ── Renderer ─────────────────────────────────────────────────────────────
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    })
    renderer.setClearColor(0x000000, 0)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(mount.clientWidth || 400, mount.clientHeight || 400)
    mount.appendChild(renderer.domElement)
    rendererRef.current = renderer

    // ── Camera ────────────────────────────────────────────────────────────────
    const camera = new THREE.PerspectiveCamera(
      45,
      (mount.clientWidth || 400) / (mount.clientHeight || 400),
      0.1, 100,
    )
    camera.position.set(2.9, 2.1, 3.1)
    cameraRef.current = camera

    // ── Scene ─────────────────────────────────────────────────────────────────
    const scene = new THREE.Scene()
    sceneRef.current = scene

    // ── OrbitControls ─────────────────────────────────────────────────────────
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.06
    controls.enablePan     = false
    controls.minDistance   = 2.0
    controls.maxDistance   = 8.0
    controlsRef.current = controls

    // ── Translucent sphere + wireframe ────────────────────────────────────────
    const sphereGroup = new THREE.Group()
    scene.add(sphereGroup)
    const sphereFill = new THREE.MeshBasicMaterial({
      color: 0x0f62fe,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
    })
    const sphereWire = new THREE.MeshBasicMaterial({
      color: 0x0f62fe,
      wireframe: true,
      transparent: true,
      opacity: 0.14,
    })
    sphereGroup.add(new THREE.Mesh(new THREE.SphereGeometry(1, 48, 48), sphereFill))
    sphereGroup.add(new THREE.Mesh(new THREE.SphereGeometry(1.001, 24, 24), sphereWire))

    // Equatorial rings
    const addRing = (rotX: number, rotY: number, color: number, opacity = 0.35) => {
      const mat = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity })
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.998, 1.003, 64), mat)
      ring.rotation.x = rotX
      ring.rotation.y = rotY
      sphereGroup.add(ring)
      return mat
    }
    const eqRing = addRing(Math.PI / 2, 0, 0x0f62fe) // equatorial (XY)
    const xzRing = addRing(0, 0, 0x6f6f6f, 0.28)     // XZ plane
    const yzRing = addRing(0, Math.PI / 2, 0x6f6f6f, 0.28) // YZ plane

    // ── Cardinal axis arrows ──────────────────────────────────────────────────
    const addAxis = (qDir: { x: number; y: number; z: number }, color: number) => {
      const t = qToThree(qDir)
      const dir = new THREE.Vector3(t.x, t.y, t.z).normalize()
      const o   = new THREE.Vector3(0, 0, 0)
      scene.add(new THREE.ArrowHelper(dir,              o, 1.32, color, 0.09, 0.055))
      scene.add(new THREE.ArrowHelper(dir.clone().negate(), o, 1.32, color, 0.055, 0.03))
    }
    addAxis({ x: 1, y: 0, z: 0 }, 0xda1e28)   // ±X  red
    addAxis({ x: 0, y: 1, z: 0 }, 0x24a148)   // ±Y  green
    addAxis({ x: 0, y: 0, z: 1 }, 0x0f62fe)   // ±Z  blue

    // ── Axis labels ───────────────────────────────────────────────────────────
    const labelEntries: {
      sprite: THREE.Sprite
      text: string
      lightColor: string
      darkColor: string
    }[] = []
    const makeLabel = (
      text: string,
      qPos: { x: number; y: number; z: number },
      lightColor: string,
      darkColor: string,
    ) => {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false }))
      const tp = qToThree(qPos)
      sp.position.set(tp.x, tp.y, tp.z)
      sp.scale.set(0.76, 0.38, 1)
      scene.add(sp)
      labelEntries.push({ sprite: sp, text, lightColor, darkColor })
    }
    makeLabel('|0\u27e9',  { x: 0,     y: 0,     z:  1.52 }, '#0043ce', '#93c5fd')
    makeLabel('|1\u27e9',  { x: 0,     y: 0,     z: -1.52 }, '#0043ce', '#93c5fd')
    makeLabel('|+\u27e9',  { x:  1.56, y: 0,     z:  0    }, '#da1e28', '#fca5a5')
    makeLabel('|-\u27e9',  { x: -1.56, y: 0,     z:  0    }, '#da1e28', '#fca5a5')
    makeLabel('|+i\u27e9', { x: 0,     y:  1.56, z:  0    }, '#198038', '#86efac')
    makeLabel('|-i\u27e9', { x: 0,     y: -1.56, z:  0    }, '#198038', '#86efac')

    themeTargetsRef.current = {
      sphereFill,
      sphereWire,
      eqRing,
      gridRings: [xzRing, yzRing],
      labels: labelEntries,
    }

    // ── State vector arrow (yellow/amber) & maximally-mixed origin marker ─────
    const initDir = new THREE.Vector3(0, 1, 0)   // |0⟩ → Three.js (0,1,0)
    const stateArrow = new THREE.ArrowHelper(initDir, new THREE.Vector3(), 1.0, 0xfacc15, 0.14, 0.08)
    scene.add(stateArrow)
    stateArrowRef.current = stateArrow

    const mixedCore = new THREE.Mesh(
      new THREE.SphereGeometry(0.085, 20, 20),
      new THREE.MeshBasicMaterial({ color: 0xfb923c, transparent: true, opacity: 0.92 }),
    )
    mixedCore.visible = false
    scene.add(mixedCore)
    mixedCoreRef.current = mixedCore

    // ── Rotation axis (cyan/blue dashed, initially hidden) ────────────────────
    const axisGeo  = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, -1.5, 0),
      new THREE.Vector3(0,  1.5, 0),
    ])
    const axisMat  = new THREE.LineDashedMaterial({
      color:     0x22d3ee,
      dashSize:  0.08,
      gapSize:   0.05,
      linewidth: 2,
    })
    const axisLine = new THREE.Line(axisGeo, axisMat)
    axisLine.computeLineDistances()
    axisLine.visible = false
    scene.add(axisLine)
    rotAxisRef.current = axisLine

    // ── Initial-state anchor marker & dashed ghost radial (|ψ₀⟩) ──────────────
    const startDot = new THREE.Mesh(
      new THREE.SphereGeometry(0.042, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xf472b6, transparent: true, opacity: 0.95 }),
    )
    startDot.visible = false
    scene.add(startDot)
    startDotRef.current = startDot

    const startRadialGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 1, 0),
    ])
    const startRadialMat = new THREE.LineDashedMaterial({
      color:       0xf472b6,
      dashSize:    0.05,
      gapSize:     0.035,
      transparent: true,
      opacity:     0.78,
    })
    const startRadial = new THREE.Line(startRadialGeo, startRadialMat)
    startRadial.computeLineDistances()
    startRadial.visible = false
    scene.add(startRadial)
    startRadialRef.current = startRadial

    // ── Dotted rotation trail (dashed curve + 3D spherical dot markers) ────────
    const trailPositions = new Float32Array(MAX_TRAIL * 3)
    const trailDistances = new Float32Array(MAX_TRAIL)
    const trailGeo  = new THREE.BufferGeometry()
    trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3))
    trailGeo.setAttribute('lineDistance', new THREE.BufferAttribute(trailDistances, 1))
    trailGeo.setDrawRange(0, 0)
    const trailLine = new THREE.Line(
      trailGeo,
      new THREE.LineDashedMaterial({
        color:       0xfde047,
        dashSize:    0.055,
        gapSize:     0.04,
        transparent: true,
        opacity:     0.95,
      }),
    )
    trailLine.visible = false
    trailLine.frustumCulled = false
    trailLine.renderOrder = 3
    scene.add(trailLine)
    trailRef.current = trailLine

    const dotGeo  = new THREE.SphereGeometry(0.032, 12, 12)
    const dotMat  = new THREE.MeshBasicMaterial({
      color:       0xfde047,
      transparent: true,
      opacity:     0.98,
    })
    const trailDots = new THREE.InstancedMesh(dotGeo, dotMat, MAX_DOTS)
    trailDots.count = 0
    trailDots.visible = false
    trailDots.frustumCulled = false
    trailDots.renderOrder = 3
    scene.add(trailDots)
    trailDotsRef.current = trailDots

    const dummy = new THREE.Object3D()
    const appendTrailPoint = (pt: THREE.Vector3, forceDot = false) => {
      const anim = animRef.current
      if (anim.trailCount < MAX_TRAIL) {
        const posArr = trailGeo.attributes.position.array as Float32Array
        const distArr = trailGeo.attributes.lineDistance.array as Float32Array
        const idx = anim.trailCount
        posArr[idx * 3]     = pt.x
        posArr[idx * 3 + 1] = pt.y
        posArr[idx * 3 + 2] = pt.z
        if (idx === 0) {
          distArr[0] = 0
        } else {
          const dx = pt.x - posArr[(idx - 1) * 3]
          const dy = pt.y - posArr[(idx - 1) * 3 + 1]
          const dz = pt.z - posArr[(idx - 1) * 3 + 2]
          distArr[idx] = distArr[idx - 1] + Math.hypot(dx, dy, dz)
        }
        anim.trailCount++
        trailGeo.attributes.position.needsUpdate = true
        trailGeo.attributes.lineDistance.needsUpdate = true
        trailGeo.setDrawRange(0, anim.trailCount)
        trailGeo.computeBoundingSphere()
      }

      const movedEnough = pt.distanceTo(anim.lastDotPos) >= DOT_SPACING
      if ((movedEnough || forceDot) && anim.dotCount < MAX_DOTS && pt.length() > 0.04) {
        dummy.position.copy(pt)
        dummy.updateMatrix()
        trailDots.setMatrixAt(anim.dotCount, dummy.matrix)
        anim.dotCount++
        trailDots.count = anim.dotCount
        trailDots.instanceMatrix.needsUpdate = true
        anim.lastDotPos.copy(pt)
      }
    }

    // ── Animation / render loop ───────────────────────────────────────────────
    const animate = () => {
      rafRef.current = requestAnimationFrame(animate)
      const anim = animRef.current
      const sa   = stateArrowRef.current!
      const mc   = mixedCoreRef.current!

      if (anim.isAnimating) {
        anim.animProgress += 1 / ANIM_DURATION
        const done = anim.animProgress >= 1
        if (done) {
          anim.animProgress = 1
          anim.isAnimating  = false
          // Linger: keep axis visible for AXIS_LINGER_MS after animation ends
          if (axisLingerRef.current) clearTimeout(axisLingerRef.current)
          axisLingerRef.current = setTimeout(() => {
            if (rotAxisRef.current) rotAxisRef.current.visible = false
          }, AXIS_LINGER_MS)
        }

        // Cubic ease-in-out
        const t    = anim.animProgress
        const ease = t < 0.5 ? 4*t*t*t : 1 - Math.pow(-2*t + 2, 3) / 2

        // Rotate start vector around the gate axis by (gate_angle * ease)
        anim.currentVec = anim.startVec
          .clone()
          .applyAxisAngle(anim.animAxis, anim.animAngle * ease)

        const r   = anim.startMag + (anim.targetMag - anim.startMag) * ease
        const dir = done ? anim.targetDir.clone() : anim.currentVec.clone().normalize()

        if (done && anim.targetMag < 1e-4) {
          sa.visible = false
          mc.visible = true
          anim.currentVec.copy(anim.targetDir)
        } else {
          mc.visible = false
          sa.visible = true
          const len = Math.max(done ? anim.targetMag : r, 0.04)
          sa.setDirection(dir)
          sa.setLength(len, 0.14 * len, 0.08 * len)
          if (done) anim.currentVec.copy(anim.targetDir)
        }

        const rawR   = done ? anim.targetMag : r
        const trailR = rawR >= 0.1 ? Math.min(1.03, rawR * TRAIL_RADIUS_SCALE) : rawR
        const tipPos = dir.clone().multiplyScalar(trailR)
        appendTrailPoint(tipPos, done && tipPos.distanceTo(anim.lastDotPos) >= 0.03)
      }

      controls.update()
      renderer.render(scene, camera)
    }
    animate()

    // ── ResizeObserver ────────────────────────────────────────────────────────
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        const { width: w, height: h } = e.contentRect
        if (w > 0 && h > 0) {
          renderer.setSize(w, h)
          camera.aspect = w / h
          camera.updateProjectionMatrix()
        }
      }
    })
    ro.observe(mount)

    return () => {
      ro.disconnect()
      cancelAnimationFrame(rafRef.current)
      if (axisLingerRef.current) clearTimeout(axisLingerRef.current)
      themeTargetsRef.current = null
      renderer.dispose()
      if (mount.contains(renderer.domElement)) mount.removeChild(renderer.domElement)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ─── Sync sphere palette & sprite labels when Light/Dark theme changes ──────
  useEffect(() => {
    const targets = themeTargetsRef.current
    if (!targets) return
    const isDark = resolvedTheme === 'dark'

    targets.sphereFill.color.setHex(isDark ? 0x4589ff : 0x0f62fe)
    targets.sphereFill.opacity = isDark ? 0.09 : 0.06
    targets.sphereWire.color.setHex(isDark ? 0x4589ff : 0x0f62fe)
    targets.sphereWire.opacity = isDark ? 0.14 : 0.12
    targets.eqRing.color.setHex(isDark ? 0x4589ff : 0x0f62fe)
    targets.gridRings.forEach((m) => m.color.setHex(isDark ? 0x6f6f6f : 0x8d8d8d))

    if (stateArrowRef.current) {
      stateArrowRef.current.setColor(isDark ? 0xfacc15 : 0xd97706)
    }
    if (mixedCoreRef.current) {
      ;(mixedCoreRef.current.material as THREE.MeshBasicMaterial).color.setHex(
        isDark ? 0xfb923c : 0xea580c,
      )
    }
    if (rotAxisRef.current) {
      ;(rotAxisRef.current.material as THREE.LineDashedMaterial).color.setHex(
        isDark ? 0x22d3ee : 0x0284c7,
      )
    }
    if (trailRef.current) {
      ;(trailRef.current.material as THREE.LineDashedMaterial).color.setHex(
        isDark ? 0xfde047 : 0xeab308,
      )
    }
    if (trailDotsRef.current) {
      ;(trailDotsRef.current.material as THREE.MeshBasicMaterial).color.setHex(
        isDark ? 0xfde047 : 0xeab308,
      )
    }
    if (startDotRef.current) {
      ;(startDotRef.current.material as THREE.MeshBasicMaterial).color.setHex(
        isDark ? 0xf472b6 : 0xdb2777,
      )
    }
    if (startRadialRef.current) {
      ;(startRadialRef.current.material as THREE.LineDashedMaterial).color.setHex(
        isDark ? 0xf472b6 : 0xdb2777,
      )
    }

    for (const entry of targets.labels) {
      const c = document.createElement('canvas')
      c.width = 256
      c.height = 128
      const ctx = c.getContext('2d')!
      ctx.fillStyle = isDark ? entry.darkColor : entry.lightColor
      ctx.font = 'bold 34px "IBM Plex Sans", "Segoe UI", Arial'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(entry.text, 128, 64)
      const mat = entry.sprite.material as THREE.SpriteMaterial
      mat.map?.dispose()
      mat.map = new THREE.CanvasTexture(c)
      mat.needsUpdate = true
    }
  }, [resolvedTheme])

  // ─── Trigger animation whenever the backend sends a new Bloch vector ─────────
  // gateType / gateAngle / invertAngle / initialVectorOverride are synced via refs
  // so changing dropdown options never cancels an existing trail until Apply is clicked.
  const gateParamsRef = useRef({ gateType, gateAngle, invertAngle, initialVectorOverride })
  useEffect(() => {
    gateParamsRef.current = { gateType, gateAngle, invertAngle, initialVectorOverride }
  })

  useEffect(() => {
    const anim        = animRef.current
    const stateArrow  = stateArrowRef.current
    const mixedCore   = mixedCoreRef.current
    const rotAxis     = rotAxisRef.current
    const trail       = trailRef.current
    const trailDots   = trailDotsRef.current
    const startDot    = startDotRef.current
    const startRadial = startRadialRef.current
    if (!stateArrow || !mixedCore || !rotAxis || !trail || !trailDots || !startDot || !startRadial) return

    // ── Convert new target Bloch vector to Three.js coords ───────────────────
    const targetMag = Math.min(1, Math.max(0, magnitude))
    const rawTgt    = qToThree(blochVector)
    const rawVec    = new THREE.Vector3(rawTgt.x, rawTgt.y, rawTgt.z)
    const targetDir = rawVec.length() > 1e-6 ? rawVec.clone().normalize() : new THREE.Vector3(0, 1, 0)

    const { gateType: gt, gateAngle: gAngle, invertAngle: invert, initialVectorOverride: originBV } = gateParamsRef.current
    const stateKeyChanged = anim.lastStateKey !== stateKey
    anim.lastStateKey = stateKey

    const snapWithoutTrail = Boolean(resetSignal) || (stateKeyChanged && !originBV)

    if (snapWithoutTrail) {
      anim.isAnimating = false
      anim.settledDir.copy(targetDir)
      anim.settledMag = targetMag
      anim.currentVec.copy(targetDir)
      trail.visible = false
      trail.geometry.setDrawRange(0, 0)
      trailDots.visible = false
      trailDots.count = 0
      startDot.visible = false
      startRadial.visible = false
      rotAxis.visible = false
      if (targetMag < 1e-4) {
        stateArrow.visible = false
        mixedCore.visible = true
      } else {
        mixedCore.visible = false
        stateArrow.visible = true
        stateArrow.setDirection(targetDir)
        stateArrow.setLength(targetMag, 0.14 * targetMag, 0.08 * targetMag)
      }
      return
    }

    // Starting point for this transition: explicit circuit origin OR committed previous target
    const startDir = originBV
      ? (() => {
          const o = qToThree(originBV)
          const v = new THREE.Vector3(o.x, o.y, o.z)
          return v.length() > 1e-6 ? v.normalize() : new THREE.Vector3(0, 1, 0)
        })()
      : anim.settledDir.clone()
    const startMag = originBV ? blochMagnitude(originBV) : anim.settledMag

    // Commit new settled destination immediately so rapid clicks start cleanly from target
    anim.settledDir.copy(targetDir)
    anim.settledMag = targetMag

    // ── Determine gate rotation axis and angle ────────────────────────────────
    const physics = getGateRotation(gt, gAngle)

    if (physics && startMag >= 1e-4 && targetMag >= 1e-4) {
      const ta = qToThree(physics.axis)
      const threeAxis = new THREE.Vector3(ta.x, ta.y, ta.z).normalize()

      const p1 = threeAxis.clone().multiplyScalar(-1.5)
      const p2 = threeAxis.clone().multiplyScalar( 1.5)
      rotAxis.geometry.setFromPoints([p1, p2])
      rotAxis.computeLineDistances()
      rotAxis.visible = true
      if (axisLingerRef.current) clearTimeout(axisLingerRef.current)

      anim.animAxis.copy(threeAxis)
      anim.animAngle = invert ? -physics.angle : physics.angle
    } else {
      // Geodesic arc fallback (multi-qubit change or non-unitary/unknown transition)
      const cross = startDir.clone().cross(targetDir)
      if (cross.length() > 1e-5) {
        anim.animAxis.copy(cross.normalize())
        const p1 = anim.animAxis.clone().multiplyScalar(-1.5)
        const p2 = anim.animAxis.clone().multiplyScalar( 1.5)
        rotAxis.geometry.setFromPoints([p1, p2])
        rotAxis.computeLineDistances()
        rotAxis.visible = true
        if (axisLingerRef.current) clearTimeout(axisLingerRef.current)
      } else {
        anim.animAxis.set(0, 1, 0)
      }
      const dot = Math.max(-1, Math.min(1, startDir.dot(targetDir)))
      anim.animAngle = Math.acos(dot)
    }

    // ── Edge-case: zero-angle gate or identical state with no gate physics ───
    const dot = Math.max(-1, Math.min(1, startDir.dot(targetDir)))
    const noRotation = Math.abs(anim.animAngle) < 1e-6 || (Math.abs(dot - 1) < 1e-6 && !physics && Math.abs(startMag - targetMag) < 1e-4)
    if (noRotation) {
      anim.isAnimating = false
      rotAxis.visible = false
      startDot.visible = false
      startRadial.visible = false
      trail.visible = false
      trailDots.visible = false
      if (targetMag < 1e-4) {
        stateArrow.visible = false
        mixedCore.visible = true
      } else {
        mixedCore.visible = false
        stateArrow.visible = true
        stateArrow.setDirection(targetDir)
        stateArrow.setLength(targetMag, 0.14 * targetMag, 0.08 * targetMag)
      }
      anim.currentVec.copy(targetDir)
      return
    }

    // ── Show |ψ₀⟩ start state anchor + dashed radial ──────────────────────────
    const startTrailR = startMag >= 0.1 ? Math.min(1.03, startMag * TRAIL_RADIUS_SCALE) : startMag
    const startTip    = startDir.clone().multiplyScalar(startTrailR)
    if (startMag >= 1e-4) {
      startDot.position.copy(startTip)
      startDot.visible = true
      startRadial.geometry.setFromPoints([new THREE.Vector3(0, 0, 0), startTip])
      startRadial.computeLineDistances()
      startRadial.visible = true
    } else {
      startDot.visible = false
      startRadial.visible = false
    }

    // ── Initialize animation & seed trail at |ψ₀⟩ ─────────────────────────────
    anim.startVec.copy(startDir)
    anim.startMag = startMag
    anim.targetDir.copy(targetDir)
    anim.targetMag = targetMag
    anim.currentVec.copy(startDir)
    anim.animProgress = 0
    anim.isAnimating  = true

    // Reset trail line + 3D dots cleanly and place origin point
    const posArr = trail.geometry.attributes.position.array as Float32Array
    const distArr = trail.geometry.attributes.lineDistance.array as Float32Array
    posArr[0] = startTip.x
    posArr[1] = startTip.y
    posArr[2] = startTip.z
    distArr[0] = 0
    trail.geometry.attributes.position.needsUpdate = true
    trail.geometry.attributes.lineDistance.needsUpdate = true
    trail.geometry.setDrawRange(0, 1)
    trail.geometry.computeBoundingSphere()
    trail.visible = true

    anim.trailCount = 1
    anim.dotCount   = 0
    anim.lastDotPos.copy(startTip)
    trailDots.count = 0
    trailDots.visible = true
  }, [blochVector.x, blochVector.y, blochVector.z, magnitude, stateKey, resetSignal]) // ← primitive deps prevent redundant WS object wipes

  return (
    <div
      ref={mountRef}
      className={`w-full h-full ${className}`}
      style={{ cursor: 'grab' }}
    />
  )
}
