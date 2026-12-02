import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import { CanvasTexture, type Group, RepeatWrapping, SRGBColorSpace } from 'three'
import { game } from '../../game/game'
import { type Part, PORT, STATION_PARTS, TRUSS_Y, TRUSS_Z } from '../../space/station'

const WHITE = '#e6e3da'
const STEEL = '#8d9095'
const DARK = '#2a2c30'

/** A grid of cells for the solar arrays, gold-brown with darker lines between. */
function arrayTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 256
  const context = canvas.getContext('2d')
  if (!context) throw new Error('The solar arrays need a 2D canvas, which this browser refused')
  context.fillStyle = '#4a3418'
  context.fillRect(0, 0, 64, 256)
  context.fillStyle = '#9c6a2c'
  for (let row = 0; row < 16; row++) {
    for (let column = 0; column < 4; column++)
      context.fillRect(column * 16 + 1, row * 16 + 1, 14, 14)
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.wrapS = RepeatWrapping
  texture.wrapT = RepeatWrapping
  return texture
}

/** One piece of the station, drawn as a cylinder or a box. */
function PartMesh({ part, color }: { part: Part; color: string }) {
  const [sx, sy, sz] = part.size
  if (part.axis) {
    const length = part.axis === 'z' ? sz : sx
    const radius = (part.axis === 'z' ? sx : sy) / 2
    return (
      <mesh
        position={part.center}
        rotation={part.axis === 'z' ? [Math.PI / 2, 0, 0] : [0, 0, Math.PI / 2]}
        castShadow
        receiveShadow
      >
        <cylinderGeometry args={[radius, radius, length, 32]} />
        <meshStandardMaterial color={color} roughness={0.55} metalness={0.25} />
      </mesh>
    )
  }
  return (
    <mesh position={part.center} castShadow receiveShadow>
      <boxGeometry args={part.size} />
      <meshStandardMaterial color={color} roughness={0.6} metalness={0.35} />
    </mesh>
  )
}

/**
 * The station, where it is from Dragon, with its solar arrays turned to the sun and the
 * docking target in the forward port: a cross on a post in front of a disc. Centred on the
 * disc, Dragon is on the port's line.
 */
export function Station() {
  const group = useRef<Group>(null)
  const joints = useRef<(Group | null)[]>([])
  const cells = useMemo(arrayTexture, [])
  const arrays = STATION_PARTS.filter(part => part.kind === 'array')
  const solid = STATION_PARTS.filter(part => part.kind !== 'array')
  useFrame(() => {
    const flight = game.space
    if (!group.current) return
    flight.offset(group.current.position).negate()
    group.current.quaternion.copy(flight.station.quaternion)
    for (const joint of joints.current) joint?.rotation.set(flight.jointAngle, 0, 0)
  })
  const color = (part: Part) =>
    part.kind === 'truss' ? STEEL : part.kind === 'adapter' ? DARK : WHITE
  return (
    <group ref={group}>
      {solid.map(part => (
        <PartMesh key={part.center.join()} part={part} color={color(part)} />
      ))}
      {/* Strut from the truss down to the lab */}
      <mesh position={[0, 2.5, TRUSS_Z]} castShadow>
        <boxGeometry args={[1.6, 1.2, 1.6]} />
        <meshStandardMaterial color={STEEL} roughness={0.6} metalness={0.4} />
      </mesh>
      {arrays.map(part => (
        <group
          key={part.center.join()}
          ref={joint => {
            joints.current[part.joint ?? 0] = joint
          }}
          position={[part.center[0], TRUSS_Y, TRUSS_Z]}
        >
          <mesh position={[0, part.center[1] - TRUSS_Y, 0]} castShadow receiveShadow>
            <boxGeometry args={part.size} />
            <meshStandardMaterial map={cells} roughness={0.35} metalness={0.5} />
          </mesh>
        </group>
      ))}
      {/* The port's ring, and the target inside it */}
      <mesh position={PORT} castShadow>
        <torusGeometry args={[0.85, 0.08, 12, 48]} />
        <meshStandardMaterial color="#c9ccd2" roughness={0.3} metalness={0.8} />
      </mesh>
      <mesh position={[0, 0, PORT.z + 0.75]}>
        <circleGeometry args={[0.32, 32]} />
        <meshBasicMaterial color="#111" />
      </mesh>
      <mesh position={[0, 0, PORT.z + 0.75 - 0.01]}>
        <ringGeometry args={[0.26, 0.3, 32]} />
        <meshBasicMaterial color="#f2f2f2" />
      </mesh>
      <group position={[0, 0, PORT.z + 0.35]}>
        <mesh>
          <boxGeometry args={[0.3, 0.04, 0.02]} />
          <meshBasicMaterial color="#f2f2f2" />
        </mesh>
        <mesh>
          <boxGeometry args={[0.04, 0.3, 0.02]} />
          <meshBasicMaterial color="#f2f2f2" />
        </mesh>
      </group>
    </group>
  )
}
