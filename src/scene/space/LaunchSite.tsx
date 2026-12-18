import { useMemo } from 'react'
import { BoxGeometry, CanvasTexture, SRGBColorSpace } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { useGame } from '../../game/game'
import { BARGE, MOUNT_HEIGHT, RECOVERY } from '../../space/site'
import { LAUNCH_SITE } from '../../world/island'
import { useDisposal } from '../dispose'

const CONCRETE = '#a5a39c'
const STEEL = '#7d6f5e'
const DARK = '#2b2c2f'

/**
 * A square lattice tower: four corner legs with cross bracing on each face, every 6 m.
 * The legs are one mesh and the bracing another, since only the legs cast shadows.
 */
function Lattice(props: { x: number; z: number; width: number; height: number; color: string }) {
  const { width, height } = props
  const parts = useMemo(() => {
    const half = width / 2
    const legs = [
      [-half, -half],
      [half, -half],
      [half, half],
      [-half, half]
    ].map(([x, z]) => new BoxGeometry(0.6, height, 0.6).translate(x, height / 2, z))
    const braces = Array.from(
      { length: Math.floor(height / 6) },
      (_, level) => (level + 1) * 6
    ).flatMap(y =>
      [0, 1, 2, 3].map(side =>
        new BoxGeometry(width, 0.4, 0.4)
          .rotateY((side * Math.PI) / 2)
          .translate(
            side === 1 ? half : side === 3 ? -half : 0,
            y,
            side === 0 ? half : side === 2 ? -half : 0
          )
      )
    )
    return { legs: mergeGeometries(legs), braces: mergeGeometries(braces) }
  }, [width, height])
  useDisposal(parts)
  return (
    <group position={[props.x, 0, props.z]}>
      <mesh geometry={parts.legs} castShadow>
        <meshStandardMaterial color={props.color} roughness={0.7} metalness={0.3} />
      </mesh>
      <mesh geometry={parts.braces}>
        <meshStandardMaterial color={props.color} roughness={0.7} metalness={0.3} />
      </mesh>
    </group>
  )
}

/**
 * Launch Complex 1 on the east coast of the eastern island: the concrete mount over the flame
 * trench, the service tower with its crew access arm reaching to Dragon's hatch, three
 * lightning masts round the pad, and a water tower for the sound suppression deluge.
 */
export function LaunchComplex() {
  const ground = LAUNCH_SITE.elevation
  return (
    <group position={[LAUNCH_SITE.x, ground, LAUNCH_SITE.z]}>
      {/* The mount, with the trench opening to the north */}
      <mesh position={[0, MOUNT_HEIGHT / 2, 0]} receiveShadow castShadow>
        <boxGeometry args={[22, MOUNT_HEIGHT, 22]} />
        <meshStandardMaterial color={CONCRETE} roughness={0.9} />
      </mesh>
      <mesh position={[0, MOUNT_HEIGHT - 0.4, -18]} receiveShadow>
        <boxGeometry args={[9, 1, 18]} />
        <meshStandardMaterial color={DARK} roughness={0.95} />
      </mesh>
      {/* The service tower west of the rocket, and the arm to Dragon's hatch 66 m up */}
      <Lattice x={-16} z={0} width={10} height={86} color={STEEL} />
      <mesh position={[-8, MOUNT_HEIGHT + 64, 0]} castShadow>
        <boxGeometry args={[9, 2.6, 2.6]} />
        <meshStandardMaterial color="#d8d6cf" roughness={0.6} />
      </mesh>
      {[0, (2 * Math.PI) / 3, (4 * Math.PI) / 3].map(angle => (
        <mesh
          key={angle}
          position={[Math.cos(angle + 0.4) * 120, 55, Math.sin(angle + 0.4) * 120]}
          castShadow
        >
          <cylinderGeometry args={[0.6, 1.2, 110, 8]} />
          <meshStandardMaterial color="#c9c9c9" roughness={0.6} metalness={0.5} />
        </mesh>
      ))}
      <group position={[160, 0, 90]}>
        <mesh position={[0, 30, 0]} castShadow>
          <cylinderGeometry args={[1, 1.4, 60, 10]} />
          <meshStandardMaterial color="#c9c9c9" roughness={0.6} metalness={0.4} />
        </mesh>
        <mesh position={[0, 66, 0]} castShadow>
          <sphereGeometry args={[9, 20, 12]} />
          <meshStandardMaterial color="#ececea" roughness={0.5} />
        </mesh>
      </group>
    </group>
  )
}

/** The landing target painted on the barge: a white circle and cross on dark grey. */
function targetTexture() {
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')
  if (!context) throw new Error('The barge needs a 2D canvas, which this browser refused')
  context.fillStyle = '#3a3b3e'
  context.fillRect(0, 0, size, size)
  context.strokeStyle = '#f2f2ee'
  context.lineWidth = 10
  context.beginPath()
  context.arc(size / 2, size / 2, size * 0.36, 0, Math.PI * 2)
  context.stroke()
  context.lineWidth = 16
  context.beginPath()
  context.moveTo(size * 0.3, size * 0.3)
  context.lineTo(size * 0.7, size * 0.7)
  context.moveTo(size * 0.7, size * 0.3)
  context.lineTo(size * 0.3, size * 0.7)
  context.stroke()
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

/** The landing barge and the recovery ship, at sea while a spaceflight is on. */
export function SpaceShips() {
  const space = useGame(state => state.mode === 'space')
  const target = useMemo(targetTexture, [])
  if (!space) return null
  return (
    <>
      <group position={[BARGE.x, 0, BARGE.z]}>
        <mesh position={[0, BARGE.deck / 2 - 1, 0]} receiveShadow castShadow>
          <boxGeometry args={[BARGE.length, BARGE.deck + 2, BARGE.width]} />
          <meshStandardMaterial color="#2a2c30" roughness={0.8} />
        </mesh>
        <mesh position={[0, BARGE.deck + 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[BARGE.width * 0.95, BARGE.width * 0.95]} />
          <meshStandardMaterial map={target} roughness={0.9} />
        </mesh>
        {/* Blast walls at either end, sheltering the thrusters that hold it on station */}
        {[-1, 1].map(side => (
          <mesh key={side} position={[side * (BARGE.length / 2 - 2), BARGE.deck + 2, 0]} castShadow>
            <boxGeometry args={[3, 4, BARGE.width]} />
            <meshStandardMaterial color="#4a4c50" roughness={0.8} />
          </mesh>
        ))}
      </group>
      <group position={[RECOVERY.x, 0, RECOVERY.z]} rotation={[0, Math.PI / 2, 0]}>
        <mesh position={[0, 3, 0]} castShadow receiveShadow>
          <boxGeometry args={[14, 6, 60]} />
          <meshStandardMaterial color="#e9e7e1" roughness={0.6} />
        </mesh>
        <mesh position={[0, 9, 12]} castShadow>
          <boxGeometry args={[10, 7, 14]} />
          <meshStandardMaterial color="#f3f2ee" roughness={0.5} />
        </mesh>
        <mesh position={[0, 7, -20]} castShadow>
          <boxGeometry args={[12, 2, 16]} />
          <meshStandardMaterial color="#3a6ea5" roughness={0.6} />
        </mesh>
      </group>
    </>
  )
}
