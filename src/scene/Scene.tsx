import { advance, Canvas, useFrame, useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import type { WebGLRenderer } from 'three'
import { game, useGame } from '../game/game'
import { refreshesPerFrame } from '../game/settings'
import { AirCombat } from './AirCombat'
import { Aircraft } from './Aircraft'
import { Airports } from './Airports'
import { FOG_DENSITY, HORIZON_COLOR } from './atmosphere'
import { Bombing } from './Bombing'
import { CameraRig } from './CameraRig'
import { CityStreets } from './CityStreets'
import { DemolitionSite } from './Demolition'
import { Effects } from './Effects'
import { Output } from './Glow'
import { Helipads } from './Helipads'
import { Overflights, VapourCone } from './HighAir'
import { reversedDepth } from './logDepth'
import { MissionGates } from './MissionGates'
import { AircraftLights, LandingLight, TownLights } from './NightLights'
import { PhotoCamera } from './PhotoCamera'
import { RescueBoat } from './Rescue'
import { ApproachPath, RunwayLights } from './RunwayLights'
import { Reflections } from './reflections'
import { Balloons, Birds, Boats, Cities, Lighthouse, Roads, Villages } from './Scenery'
import { Storm } from './Storm'
import { LaunchComplex, SpaceShips } from './space/LaunchSite'
import { SpaceScene } from './space/SpaceScene'
import { TrafficAircraft } from './Traffic'
import { CloudDeck, Environment, Rain, Wisps } from './Weather'
import { Clouds, Lights, Sea, Sky, Terrain, Trees } from './World'

/** Steps the flight model before anything else reads it this frame. */
function Simulation() {
  useFrame((_, delta) => game.frame(delta), -1)
  return null
}

// Refresh intervals kept to work out how fast the screen refreshes
const INTERVALS_KEPT = 31

/**
 * Draws each frame in place of the renderer's own loop. A frame rate cap shows each frame
 * for a whole number of screen refreshes, so a fast screen runs cooler and frames still
 * come in a steady rhythm.
 * Photo mode holds the scene clock still, which freezes the water and blinking lights.
 */
function FrameLoop() {
  const clock = useThree(state => state.clock)
  useEffect(() => {
    let last: number | null = null
    let previous: number | null = null
    let refresh = 0
    const intervals: number[] = []
    let id = requestAnimationFrame(function draw(now) {
      id = requestAnimationFrame(draw)
      const { frameCap, photo } = game.getState()
      // The screen's refresh interval is the middle one of the last few between callbacks
      if (previous !== null) {
        intervals.push(now - previous)
        if (intervals.length > INTERVALS_KEPT) intervals.shift()
      }
      previous = now
      refresh++
      if (frameCap !== 'unlimited' && intervals.length > 8) {
        const middle = [...intervals].sort((a, b) => a - b)[intervals.length >> 1]
        if (refresh % refreshesPerFrame(frameCap, 1000 / middle) !== 0) return
      }
      const seconds = last === null || photo ? 0 : (now - last) / 1000
      last = now
      advance(clock.elapsedTime + seconds)
    })
    return () => cancelAnimationFrame(id)
  }, [clock])
  return null
}

/** True when the browser draws with the processor instead of the graphics card. */
function drawsInSoftware(gl: WebGLRenderer) {
  const context = gl.getContext()
  const info = context.getExtension('WEBGL_debug_renderer_info')
  const name = String(context.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : context.RENDERER))
  return /swiftshader|llvmpipe|softpipe|software|basic render driver/i.test(name)
}

export function Scene() {
  const shadows = useGame(state => state.graphics.shadows !== 'off')
  // Sharp draws every pixel of a high-density screen
  const sharp = useGame(state => state.graphics.sharp)
  const glow = useGame(state => state.graphics.glow)
  // The islands stay built while in orbit, hidden, so coming back is instant
  const space = useGame(state => state.mode === 'space')
  // Low over the islands a spaceflight is drawn on the map
  const map = useGame(state => state.mode === 'air' || state.spaceView === 'low')
  const reversed = reversedDepth()
  return (
    <Canvas
      shadows={shadows}
      dpr={sharp ? [1, 2] : 1}
      camera={{ fov: 58, near: 1, far: 60_000 }}
      // Depth stays precise from 1 m to 60 km, so the sea and gently sloping beaches far
      // away stay apart instead of flickering through each other: with a reversed depth
      // buffer where the browser has one, or else a logarithmic one. The reversed buffer is
      // always drawn through `Output`, so the screen itself needs no smoothing. Laptops
      // with two graphics chips use the faster one.
      gl={{
        reversedDepthBuffer: true,
        logarithmicDepthBuffer: true,
        antialias: !reversed,
        powerPreference: 'high-performance'
      }}
      frameloop="never"
      onCreated={({ gl }) => game.setSoftwareGraphics(drawsInSoftware(gl))}
    >
      <FrameLoop />
      <Simulation />
      {space && <SpaceScene />}
      {map && (
        <>
          <color attach="background" args={[HORIZON_COLOR]} />
          <fogExp2 attach="fog" args={[HORIZON_COLOR, FOG_DENSITY]} />
        </>
      )}
      <Environment />
      <Reflections />
      <CameraRig />
      <PhotoCamera />
      <group visible={map}>
        <Sky />
        <LaunchComplex />
        <SpaceShips />
        <Lights />
        <Terrain />
        <Sea />
        <Airports />
        <RunwayLights />
        <TownLights />
        <AircraftLights />
        <LandingLight />
        <ApproachPath />
        <MissionGates />
        <RescueBoat />
        <DemolitionSite />
        <Bombing />
        <AirCombat />
        <Trees />
        <Villages />
        <Cities />
        <CityStreets />
        <Helipads />
        <Roads />
        <Lighthouse />
        <Boats />
        <Balloons />
        <Birds />
        <Overflights />
        <Clouds />
        <CloudDeck />
        <Wisps />
        <Rain />
        <Storm />
        <TrafficAircraft />
        <Aircraft />
        <VapourCone />
        <Effects />
      </group>
      {(glow || reversed) && <Output glow={glow} />}
    </Canvas>
  )
}
