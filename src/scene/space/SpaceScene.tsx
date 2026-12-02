import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  Color,
  type DirectionalLight,
  type Group,
  type PerspectiveCamera,
  Quaternion,
  Vector3
} from 'three'
import { game, useGame } from '../../game/game'
import type { Debris } from '../../space/flight'
import { SUN_DIRECTION } from '../../space/orbit'
import { ascentPitch } from '../../space/planner'
import { airDensity, mapAxes, PAD, planetToMap } from '../../space/site'
import { LAYOUT, type Stack } from '../../space/vehicles'
import { type MarkerName, placeMarker } from '../../ui/spaceMarkers'
import { DragonModel } from './DragonModel'
import { Planet, Sky, warmPlanet } from './Planet'
import { DebrisParts, Plume, RocketParts } from './Rocket'
import { Station } from './StationModel'

// Chase camera: metres behind and above, for Dragon and for each rocket stack
const CHASE: Record<Stack, { back: number; up: number }> = {
  full: { back: 95, up: 30 },
  upper: { back: 55, up: 18 },
  dragon: { back: 16, up: 3.5 },
  capsule: { back: 14, up: 3 },
  booster: { back: 80, up: 25 }
}
const CHASE_FOV = 55
// The docking camera looks out through the nose, just ahead of the ring
const DOCK_EYE = new Vector3(0, 0, -2.6)
const DOCK_FOV = 50
// Sunlit metres round the vehicle that cast and catch shadows
const SHADOW_REACH = 70
// Sky colour by height: deep blue at the edge of the air, black above it
const HIGH_SKY = new Color('#000005')
const EDGE_SKY = new Color('#0d2a5c')

const planetAxes = new Quaternion()
const local = new Vector3()

/**
 * Places a group for something at `position` and `quaternion` round the planet: in the low
 * view, on the map; in the high view, measured from the vehicle at the middle of the scene.
 */
function place(group: Group, position: Vector3, quaternion: Quaternion, low: boolean) {
  if (low) {
    planetToMap(position, group.position)
    mapAxes(position, planetAxes)
    group.quaternion.copy(planetAxes.invert()).multiply(quaternion)
  } else {
    group.position.copy(position).sub(game.space.position)
    group.quaternion.copy(quaternion)
  }
}

/** Air thickness at the vehicle as a share of sea level, for the flame's spread. */
const airShare = () => airDensity(game.space.altitude) / 1.225

/** The rocket, booster, or Dragon being flown, with its engine flame. */
function Vehicle({ low }: { low: boolean }) {
  const group = useRef<Group>(null)
  const stack = useGame(state => state.spaceStack)
  const legs = useGame(state => state.spaceLegs)
  useFrame(() => {
    const flight = game.space
    if (group.current) place(group.current, flight.position, flight.quaternion, low)
  })
  const engine = stack === 'full' || stack === 'upper' || stack === 'booster'
  const full = stack === 'upper' ? 200_000 : stack === 'booster' ? 900_000 : 1_800_000
  return (
    <group ref={group}>
      <RocketParts stack={stack} legs={legs} fins={stack === 'booster'} dragon={<DragonModel />} />
      {engine && (
        <Plume
          at={LAYOUT.base[stack] - (stack === 'upper' ? 2.5 : 0.6)}
          power={() => game.space.firing.thrust / full}
          spread={() => 1 - Math.min(1, airShare() * 4)}
          small={stack === 'booster'}
        />
      )}
    </group>
  )
}

/** One dropped piece, tumbling on its own. */
function DebrisPiece({ piece, low }: { piece: Debris; low: boolean }) {
  const group = useRef<Group>(null)
  useFrame(() => {
    if (group.current) place(group.current, piece.position, piece.quaternion, low)
  })
  return (
    <group ref={group}>
      <DebrisParts kind={piece.kind} />
    </group>
  )
}

/** Every dropped stage and trunk still falling or drifting nearby. */
function DebrisField({ low }: { low: boolean }) {
  const pieces = useGame(state => state.spaceDebris)
  return (
    <>
      {pieces.map(piece => (
        <DebrisPiece key={piece.kind} piece={piece} low={low} />
      ))}
    </>
  )
}

const eye = new Vector3()
const ahead = new Vector3()
const middle = new Vector3()
const axes = new Quaternion()
const facing = new Quaternion()
const ground = new Vector3()

/**
 * The view: behind the vehicle, circled with the mouse; out through Dragon's nose for the
 * docking camera; or, for a rocket low down, from a camera on the ground west of the pad
 * that zooms to follow it up.
 */
function SpaceCamera({ low }: { low: boolean }) {
  const camera = useThree(state => state.camera) as PerspectiveCamera
  useEffect(() => {
    const { near, far, fov } = camera
    camera.near = low ? 0.5 : 0.05
    camera.far = low ? 60_000 : 5_000_000
    camera.updateProjectionMatrix()
    return () => {
      Object.assign(camera, { near, far, fov })
      camera.up.set(0, 1, 0)
      camera.updateProjectionMatrix()
    }
  }, [camera, low])
  useFrame(() => {
    const flight = game.space
    const { look } = game
    const docking = flight.camera === 'docking' && !low
    const tower = flight.camera === 'docking' && low
    // Where the vehicle is drawn, and its facing in the scene's axes
    if (low) {
      planetToMap(flight.position, middle)
      mapAxes(flight.position, axes)
      facing.copy(axes.invert()).multiply(flight.quaternion)
    } else {
      middle.set(0, 0, 0)
      facing.copy(flight.quaternion)
    }
    if (tower) {
      ground.set(PAD.x + 260, PAD.y + 20, PAD.z + 380)
      const distance = ground.distanceTo(middle)
      camera.fov = Math.max(3, Math.min(50, (2 * Math.atan(60 / distance) * 180) / Math.PI))
      camera.updateProjectionMatrix()
      camera.position.copy(ground)
      camera.up.set(0, 1, 0)
      camera.lookAt(middle)
      return
    }
    const fov = docking ? DOCK_FOV : CHASE_FOV
    if (camera.fov !== fov) {
      camera.fov = fov
      camera.updateProjectionMatrix()
    }
    if (docking) {
      camera.position.copy(DOCK_EYE).applyQuaternion(facing)
      camera.quaternion.copy(facing)
      camera.up.set(0, 1, 0).applyQuaternion(facing)
      return
    }
    const chase = CHASE[flight.stack]
    const hanging = flight.chutes !== 'stowed'
    if (low || hanging) {
      // Low down, the camera keeps the sky's top, circling from the south-west
      camera.up.set(0, 1, 0)
      eye
        .set(0, chase.up, chase.back)
        .multiplyScalar(look.distance * (hanging ? 3 : 1))
        .applyAxisAngle(local.set(1, 0, 0), look.pitch * 0.8 - 0.15)
        .applyAxisAngle(local.set(0, 1, 0), look.yaw - Math.PI / 4)
      ahead.copy(middle)
    } else {
      // In orbit it turns with the vehicle, keeping the vehicle's top up
      camera.up.set(0, 1, 0).applyQuaternion(facing)
      eye
        .set(0, chase.up, chase.back)
        .multiplyScalar(look.distance)
        .applyAxisAngle(local.set(1, 0, 0), look.pitch * 0.8)
        .applyAxisAngle(local.set(0, 1, 0), look.yaw)
        .applyQuaternion(facing)
      ahead
        .set(0, 0, -chase.back * 0.15)
        .applyQuaternion(facing)
        .add(middle)
    }
    camera.position.copy(middle).add(eye)
    camera.lookAt(ahead)
  })
  return null
}

const toScene = new Quaternion()
const directions: Record<MarkerName, Vector3> = {
  nose: new Vector3(),
  guide: new Vector3(),
  prograde: new Vector3(),
  retrograde: new Vector3(),
  burn: new Vector3(),
  station: new Vector3()
}
const skyward = new Vector3()
const east = new Vector3()

/**
 * Moves the marks over the view after the camera is placed: the nose and the pitch guide on
 * a rocket, along and against the motion, the planned burn, and the station far off.
 */
function MarkerProjector({ low }: { low: boolean }) {
  const size = useThree(state => state.size)
  useFrame(({ camera }) => {
    const flight = game.space
    // Directions round the planet, turned into the scene's axes
    if (low) mapAxes(flight.position, toScene).invert()
    else toScene.identity()
    const show = (name: MarkerName, direction: Vector3 | null) =>
      placeMarker(
        name,
        camera,
        direction?.applyQuaternion(toScene) ?? null,
        size.width,
        size.height
      )
    const rocket = flight.stack === 'full' || flight.stack === 'upper'
    show('nose', directions.nose.set(0, 0, -1).applyQuaternion(flight.quaternion))
    if (rocket && !flight.clamped) {
      const pitch = (ascentPitch(flight) * Math.PI) / 180
      skyward.copy(flight.position).normalize()
      const angle = Math.atan2(-flight.position.z, flight.position.x)
      east.set(-Math.sin(angle), 0, -Math.cos(angle))
      show(
        'guide',
        directions.guide
          .copy(skyward)
          .multiplyScalar(Math.sin(pitch))
          .addScaledVector(east, Math.cos(pitch))
      )
    } else show('guide', null)
    const moving = flight.velocity.lengthSq() > 4 && !flight.clamped
    flight.travel(directions.prograde)
    show('prograde', moving ? directions.prograde : null)
    show('retrograde', moving ? directions.retrograde.copy(directions.prograde).negate() : null)
    const burn = flight.plan?.burn
    show('burn', burn ? directions.burn.copy(burn.direction) : null)
    const away = flight.offset(directions.station).negate()
    const far = away.length() > 300 && (flight.stack === 'dragon' || flight.stack === 'capsule')
    show('station', far && flight.scenario.kind !== 'return' ? away : null)
  })
  return null
}

/** Sunlight with shadows round the vehicle, light thrown back up from the planet, and a little fill. */
function SpaceLights() {
  const sun = useRef<DirectionalLight>(null)
  const earthshine = useRef<DirectionalLight>(null)
  const shadows = useGame(state => state.graphics.shadows)
  useEffect(() => {
    const light = sun.current
    if (!light) return
    light.target.position.set(0, 0, 0)
    light.target.updateMatrixWorld()
  }, [])
  const below = useMemo(() => new Vector3(), [])
  useFrame(() => {
    // From the planet's centre toward the vehicle
    below.copy(game.space.position).normalize()
    earthshine.current?.position.copy(below).multiplyScalar(-100)
  })
  return (
    <>
      <directionalLight
        ref={sun}
        key={shadows}
        position={SUN_DIRECTION.clone().multiplyScalar(200)}
        intensity={3.2}
        castShadow={shadows !== 'off'}
        shadow-mapSize={shadows === 'sharp' ? [4096, 4096] : [2048, 2048]}
        shadow-camera-left={-SHADOW_REACH}
        shadow-camera-right={SHADOW_REACH}
        shadow-camera-top={SHADOW_REACH}
        shadow-camera-bottom={-SHADOW_REACH}
        shadow-camera-near={1}
        shadow-camera-far={400}
        shadow-bias={-0.0004}
      />
      <directionalLight ref={earthshine} intensity={0.35} color="#7fa6d8" />
      <ambientLight intensity={0.06} />
    </>
  )
}

/** The sky's colour high up: deep blue at the top of the air, fading to black in orbit. */
function HighSky() {
  const scene = useThree(state => state.scene)
  const color = useMemo(() => new Color(), [])
  useFrame(() => {
    const share = Math.min(1, Math.max(0, (game.space.altitude - 18_000) / 60_000))
    color.copy(EDGE_SKY).lerp(HIGH_SKY, share ** 0.6)
    if (scene.background instanceof Color) scene.background.copy(color)
  })
  return <color attach="background" args={['#000005']} />
}

/**
 * Everything in a spaceflight. Low over the islands the vehicle flies over the map, which the
 * scene keeps drawing; higher up, the planet, the stars, and the station surround it.
 */
export function SpaceScene() {
  const low = useGame(state => state.spaceView === 'low')
  // Low down, paint the planet in spare moments for when the flight climbs to it
  useEffect(() => {
    if (low) warmPlanet()
  }, [low])
  return (
    <>
      <SpaceCamera key={String(low)} low={low} />
      <MarkerProjector low={low} />
      <Vehicle low={low} />
      <DebrisField low={low} />
      {!low && (
        <>
          <HighSky />
          <SpaceLights />
          <Sky />
          <Planet />
          <Station />
        </>
      )}
    </>
  )
}
