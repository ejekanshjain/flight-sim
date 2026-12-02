import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  CanvasTexture,
  DoubleSide,
  type Group,
  type Mesh,
  type MeshBasicMaterial,
  SRGBColorSpace
} from 'three'
import { LAYOUT, type Stack } from '../../space/vehicles'

const WHITE = '#ecebe6'
const BLACK = '#1d1e21'
const METAL = '#5d6066'
const RADIUS = 1.83

/**
 * Pieces drawn along the rocket. Heights are metres up from the first stage's engines, and
 * the rocket points along -z, so a piece at height h sits at z = -h before the group is moved
 * to its reference point.
 */
function Body(props: { bottom: number; top: number; color: string; radius?: number }) {
  const radius = props.radius ?? RADIUS
  const length = props.top - props.bottom
  return (
    <mesh
      position={[0, 0, -(props.bottom + length / 2)]}
      rotation={[Math.PI / 2, 0, 0]}
      castShadow
      receiveShadow
    >
      <cylinderGeometry args={[radius, radius, length, 32]} />
      <meshStandardMaterial color={props.color} roughness={0.5} metalness={0.15} />
    </mesh>
  )
}

/** The engine bell of the second stage, far wider than the first stage's nine. */
function VacuumNozzle() {
  return (
    <mesh position={[0, 0, -45]} rotation={[-Math.PI / 2, 0, 0]}>
      <cylinderGeometry args={[0.45, 1.6, 5.5, 32, 1, true]} />
      <meshStandardMaterial color="#3b3530" roughness={0.4} metalness={0.8} side={DoubleSide} />
    </mesh>
  )
}

// The nine engines: one in the middle and eight round it, as on the real octaweb
const ENGINES = [
  [0, 0],
  ...Array.from({ length: 8 }, (_, i) => [
    Math.cos((i * Math.PI) / 4) * 1.15,
    Math.sin((i * Math.PI) / 4) * 1.15
  ])
]

/** The first stage: tank, black interstage, the nine engines, grid fins, and four legs. */
function FirstStage(props: { legs: boolean; fins: boolean }) {
  return (
    <group>
      <Body bottom={0.4} top={41.2} color={WHITE} />
      <Body bottom={41.2} top={LAYOUT.firstStage.top} color={BLACK} />
      {ENGINES.map(([x, y]) => (
        <mesh key={`${x},${y}`} position={[x, y, 0.4]} rotation={[-Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.25, 0.45, 1.2, 16, 1, true]} />
          <meshStandardMaterial color="#2c2a28" roughness={0.4} metalness={0.8} side={DoubleSide} />
        </mesh>
      ))}
      {[0, 1, 2, 3].map(i => {
        const angle = (i * Math.PI) / 2 + Math.PI / 4
        // Hinged at the base and folded up the side, or swung down and out 35° from straight down
        const swing = props.legs ? -2.53 : 0
        return (
          <group
            key={i}
            position={[Math.cos(angle) * RADIUS, Math.sin(angle) * RADIUS, -1.5]}
            rotation={[0, 0, angle]}
          >
            <group rotation={[0, swing, 0]}>
              <mesh position={[0.15, 0, -5]} castShadow>
                <boxGeometry args={[0.3, 0.9, 10]} />
                <meshStandardMaterial color={BLACK} roughness={0.6} />
              </mesh>
            </group>
          </group>
        )
      })}
      {[0, 1, 2, 3].map(i => {
        const angle = (i * Math.PI) / 2
        const out = props.fins ? 1.6 : 0.4
        return (
          <mesh
            key={i}
            position={[
              Math.cos(angle) * (RADIUS + out / 2),
              Math.sin(angle) * (RADIUS + out / 2),
              -45.5
            ]}
            rotation={[0, 0, angle]}
            castShadow
          >
            <boxGeometry args={[out, 1.4, 1.2]} />
            <meshStandardMaterial color={METAL} roughness={0.5} metalness={0.7} />
          </mesh>
        )
      })}
    </group>
  )
}

function SecondStage() {
  return (
    <group>
      <Body bottom={LAYOUT.firstStage.top} top={LAYOUT.secondStage.top} color={WHITE} />
      <VacuumNozzle />
    </group>
  )
}

/** A soft round glow for the flame's core, drawn once. */
function flameTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 32
  canvas.height = 128
  const context = canvas.getContext('2d')
  if (!context) throw new Error('The engine flame needs a 2D canvas, which this browser refused')
  // Brightest at the bottom of the picture, which wraps onto the end at the nozzle
  const fade = context.createLinearGradient(0, 128, 0, 0)
  fade.addColorStop(0, 'rgba(255,255,255,1)')
  fade.addColorStop(0.15, 'rgba(255,220,160,0.9)')
  fade.addColorStop(0.6, 'rgba(255,140,60,0.35)')
  fade.addColorStop(1, 'rgba(255,90,30,0)')
  context.fillStyle = fade
  context.fillRect(0, 0, 32, 128)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

let flame: CanvasTexture | null = null

/**
 * The engine flame out of the base, `power` from 0 to 1 of full thrust. In thick air it is a
 * tight spear; in the near vacuum higher up it balloons out wide and faint.
 */
export function Plume(props: {
  at: number
  power: () => number
  spread: () => number
  small?: boolean
}) {
  const group = useRef<Group>(null)
  const core = useRef<Mesh>(null)
  const map = useMemo(() => {
    flame ??= flameTexture()
    return flame
  }, [])
  useFrame(() => {
    const power = props.power()
    if (!group.current) return
    group.current.visible = power > 0.01
    if (power <= 0.01) return
    const spread = props.spread()
    const flicker = 0.92 + Math.random() * 0.16
    const length = (props.small ? 14 : 32) * (0.5 + power * 0.7) * flicker * (1 + spread * 0.6)
    const width = (props.small ? 1.2 : 2.2) * (1 + spread * 1.8)
    group.current.scale.set(width, width, length)
    const material = core.current?.material as MeshBasicMaterial | undefined
    if (material) material.opacity = (0.95 - spread * 0.75) * Math.min(1, power + 0.3)
  })
  return (
    <group ref={group} position={[0, 0, props.at]} visible={false}>
      <mesh ref={core} position={[0, 0, 0.5]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.25, 1, 1, 24, 1, true]} />
        <meshBasicMaterial
          map={map}
          color={[3, 2.4, 1.6]}
          transparent
          depthWrite={false}
          blending={AdditiveBlending}
          side={DoubleSide}
          toneMapped={false}
        />
      </mesh>
    </group>
  )
}

/**
 * The parts of a stack, with the group moved so its reference point sits at the origin. The
 * Dragon model comes from the caller, placed at Dragon's own middle.
 */
export function RocketParts(props: {
  stack: Stack
  legs?: boolean
  fins?: boolean
  dragon: React.ReactNode
}) {
  const { stack } = props
  const reference = LAYOUT.reference[stack]
  const first = stack === 'full' || stack === 'booster'
  const second = stack === 'full' || stack === 'upper'
  const capsule = stack !== 'booster'
  return (
    <group position={[0, 0, reference]}>
      {first && <FirstStage legs={props.legs ?? false} fins={props.fins ?? false} />}
      {second && <SecondStage />}
      {capsule && <group position={[0, 0, -LAYOUT.dragon]}>{props.dragon}</group>}
    </group>
  )
}

/** A dropped piece on its own: the first or second stage, or the trunk. */
export function DebrisParts({ kind }: { kind: 'first' | 'second' | 'trunk' }) {
  if (kind === 'first') {
    return (
      <group position={[0, 0, LAYOUT.reference.booster]}>
        <FirstStage legs={false} fins />
      </group>
    )
  }
  if (kind === 'second') {
    const middle = (LAYOUT.secondStage.bottom + LAYOUT.secondStage.top) / 2
    return (
      <group position={[0, 0, middle]}>
        <SecondStage />
      </group>
    )
  }
  return (
    <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
      <cylinderGeometry args={[1.85, 1.85, 2.8, 32, 1, true]} />
      <meshStandardMaterial color="#e8e8e4" roughness={0.5} side={DoubleSide} />
    </mesh>
  )
}
