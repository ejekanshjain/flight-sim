import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BackSide,
  DoubleSide,
  type Group,
  type Mesh,
  type MeshBasicMaterial,
  type Sprite,
  Vector3
} from 'three'
import { game } from '../../game/game'
import { DRAGON } from '../../space/vehicles'
import { smokeTexture } from '../textures'

const SKIN = '#efefeb'
const DARK = '#2a2c30'

// The four thruster pods round the capsule, by their direction out from its axis
const PODS = [
  new Vector3(1, 1, 0),
  new Vector3(-1, 1, 0),
  new Vector3(-1, -1, 0),
  new Vector3(1, -1, 0)
].map(direction => direction.normalize())
const POD_Z = -1.3
const POD_REACH = 1.45
// Parachute canopies: diameters, and metres of line above the capsule's nose
const DROGUE = { size: 4.5, line: 22 }
const MAIN = { size: 35, line: 45 }

/** One canopy, a dome opening toward the capsule hanging below it, on a single line. */
function Canopy(props: { size: number; line: number; at: [number, number]; color: string }) {
  const [x, y] = props.at
  return (
    <group position={[x, y, -2.5 - props.line]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <sphereGeometry args={[props.size / 2, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2.4]} />
        <meshStandardMaterial color={props.color} roughness={0.8} side={DoubleSide} />
      </mesh>
      <mesh position={[-x / 2, -y / 2, props.line / 2]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.04, 0.04, props.line, 4]} />
        <meshBasicMaterial color="#cfcfcf" />
      </mesh>
    </group>
  )
}

/**
 * Crew Dragon in its own axes: capsule, docking ring, open nose cap, and the trunk unless it
 * has been dropped. Thruster puffs show what the controls fire; parachutes and the glow of
 * re-entry show as the flight brings them.
 */
export function DragonModel() {
  const puffs = useRef<(Sprite | null)[]>([])
  const trunk = useRef<Group>(null)
  const drogues = useRef<Group>(null)
  const mains = useRef<Group>(null)
  const glow = useRef<Mesh>(null)
  const puff = useMemo(smokeTexture, [])
  useFrame(() => {
    const flight = game.space
    if (trunk.current) trunk.current.visible = flight.stack !== 'capsule'
    if (drogues.current) drogues.current.visible = flight.chutes === 'drogue'
    if (mains.current) mains.current.visible = flight.chutes === 'main'
    if (glow.current) {
      const strength = Math.min(1, flight.heat / 3)
      glow.current.visible = strength > 0.03
      ;(glow.current.material as MeshBasicMaterial).opacity = strength * 0.85
      glow.current.scale.setScalar(1 + strength * 0.25 + Math.random() * 0.04)
    }
    // Each pod puffs when its thrusters would fire for the push or turn asked for
    const { push, turn, burn } = flight.firing
    const dragon = flight.stack === 'dragon' || flight.stack === 'capsule'
    PODS.forEach((out, index) => {
      const sprite = puffs.current[index]
      if (!sprite) return
      const firing = !dragon
        ? 0
        : Math.min(
            1,
            Math.max(0, -(push.x * out.x + push.y * out.y)) +
              Math.abs(push.z) * 0.6 +
              (burn ? 1 : 0) +
              Math.abs(turn.x * out.y) +
              Math.abs(turn.y * out.x) +
              Math.abs(turn.z) * 0.5
          )
      sprite.visible = firing > 0.05
      const size = 0.35 + firing * 0.5 + Math.random() * 0.1
      sprite.scale.set(size, size, size)
      const along = burn ? 1 : Math.sign(push.z)
      sprite.position
        .copy(out)
        .multiplyScalar(POD_REACH + size * 0.6)
        .setZ(POD_Z + along * size * 0.5)
      sprite.material.opacity = 0.35 + firing * 0.45
    })
  })
  return (
    <group>
      <mesh position={[0, 0, -0.5]} rotation={[-Math.PI / 2, 0, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.95, 1.85, 3, 48]} />
        <meshStandardMaterial color={SKIN} roughness={0.45} metalness={0.1} />
      </mesh>
      {/* Heat shield, and the glow round it as the air burns past on re-entry */}
      <mesh position={[0, 0, 1.12]} rotation={[-Math.PI / 2, 0, 0]} castShadow>
        <cylinderGeometry args={[1.86, 1.86, 0.25, 48]} />
        <meshStandardMaterial color={DARK} roughness={0.8} />
      </mesh>
      <mesh ref={glow} position={[0, 0, 1.6]} visible={false}>
        <sphereGeometry args={[2.6, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshBasicMaterial
          color={[4, 1.6, 0.6]}
          transparent
          depthWrite={false}
          blending={AdditiveBlending}
          side={BackSide}
          toneMapped={false}
        />
      </mesh>
      <group ref={trunk}>
        <mesh position={[0, 0, 2.65]} rotation={[-Math.PI / 2, 0, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[1.85, 1.85, 2.8, 48, 1, true]} />
          <meshStandardMaterial color="#e8e8e4" roughness={0.5} side={DoubleSide} />
        </mesh>
        <mesh position={[0, 0, 2.65]} rotation={[-Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[1.87, 1.87, 2.7, 48, 1, true, 0, Math.PI]} />
          <meshStandardMaterial color="#1c2a44" roughness={0.3} metalness={0.6} side={DoubleSide} />
        </mesh>
        <mesh position={[0, 0, 4.04]}>
          <circleGeometry args={[1.85, 48]} />
          <meshStandardMaterial color="#9a9ca0" roughness={0.6} metalness={0.3} />
        </mesh>
        {[0, 1, 2, 3].map(index => (
          <mesh
            key={index}
            position={[
              Math.cos((index * Math.PI) / 2) * 2.1,
              Math.sin((index * Math.PI) / 2) * 2.1,
              3.6
            ]}
            rotation={[0, 0, (index * Math.PI) / 2]}
            castShadow
          >
            <boxGeometry args={[0.6, 0.08, 0.8]} />
            <meshStandardMaterial color="#e8e8e4" roughness={0.5} />
          </mesh>
        ))}
      </group>
      {/* Docking adapter and its ring at the nose */}
      <mesh position={[0, 0, -2.2]} rotation={[-Math.PI / 2, 0, 0]} castShadow>
        <cylinderGeometry args={[0.72, 0.8, 0.45, 32]} />
        <meshStandardMaterial color="#b8bbc0" roughness={0.35} metalness={0.7} />
      </mesh>
      <mesh position={DRAGON.port}>
        <torusGeometry args={[0.72, 0.06, 10, 40]} />
        <meshStandardMaterial color="#d6d8dc" roughness={0.3} metalness={0.8} />
      </mesh>
      {/* The nose cap, swung up and open on its hinge */}
      <mesh position={[0, 1.15, -2.05]} rotation={[-0.35, 0, 0]} castShadow>
        <sphereGeometry args={[0.95, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshStandardMaterial color={SKIN} roughness={0.45} side={DoubleSide} />
      </mesh>
      {PODS.map(out => (
        <mesh
          key={out.toArray().join()}
          position={out.clone().multiplyScalar(1.35).setZ(POD_Z)}
          rotation={[0, 0, Math.atan2(out.y, out.x)]}
        >
          <boxGeometry args={[0.25, 0.35, 0.35]} />
          <meshStandardMaterial color={DARK} roughness={0.7} />
        </mesh>
      ))}
      {PODS.map((out, index) => (
        <sprite
          key={out.toArray().join()}
          ref={sprite => {
            puffs.current[index] = sprite
          }}
          visible={false}
        >
          <spriteMaterial map={puff} transparent depthWrite={false} />
        </sprite>
      ))}
      <group ref={drogues} visible={false}>
        <Canopy size={DROGUE.size} line={DROGUE.line} at={[-1.5, 0]} color="#f0f0ea" />
        <Canopy size={DROGUE.size} line={DROGUE.line} at={[1.5, 0]} color="#f0f0ea" />
      </group>
      <group ref={mains} visible={false}>
        {[
          [-12, -12],
          [12, -12],
          [12, 12],
          [-12, 12]
        ].map(([x, y], index) => (
          <Canopy
            key={`${x},${y}`}
            size={MAIN.size}
            line={MAIN.line}
            at={[x, y]}
            color={index % 2 ? '#f2f2ec' : '#e2503a'}
          />
        ))}
      </group>
    </group>
  )
}
