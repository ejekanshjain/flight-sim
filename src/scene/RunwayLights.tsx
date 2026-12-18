import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import {
  type BufferAttribute,
  DynamicDrawUsage,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Quaternion,
  TorusGeometry,
  Vector2,
  Vector3
} from 'three'
import { game } from '../game/game'
import type { AircraftSpec } from '../sim/aircraft'
import {
  APPROACHES,
  type Approach,
  onCentreline,
  pathAltitude,
  RUNWAY_ENDS,
  type RunwayEnd
} from '../world/approaches'
import { AIRPORTS, type Airport, fromStrip, heightAt, outside, type Strip } from '../world/island'
import { apronMasts } from './airportBuildings'
import { type Light, lightMaterial, pointScale, pointsGeometry, type Rgb } from './lightPoints'

const WHITE: Rgb = [1, 0.96, 0.86]
const GREEN: Rgb = [0.3, 1, 0.42]
const RED: Rgb = [1, 0.16, 0.1]
const BLUE: Rgb = [0.3, 0.45, 1]
const AMBER: Rgb = [1, 0.72, 0.16]
const DARK: Rgb = [0, 0, 0]
const DEGREES = 180 / Math.PI

/** Light standing on the ground, or a little above the sea on a pier. */
function lightAt(x: number, z: number, color: Rgb, lift = 0.8): Light {
  return { x, y: Math.max(heightAt(x, z), 0) + lift, z, color }
}

/** Fastest glide angle any approach to this runway end uses, or 3° without one. */
function glideOf(end: RunwayEnd) {
  return APPROACHES.find(approach => approach.end === end)?.glide ?? 3 / DEGREES
}

/** True where an ILS serves this runway end, which earns it the full set of lights. */
const hasIls = (end: RunwayEnd) =>
  APPROACHES.some(approach => approach.end === end && approach.kind === 'ILS')

/**
 * The beam of a light that shines back along the approach at arriving aircraft, tilted up
 * so it also shows from overhead.
 */
function beamOf(end: RunwayEnd): [number, number, number] {
  const course = end.heading / DEGREES
  const length = Math.hypot(1, 0.6)
  return [-Math.sin(course) / length, 0.6 / length, Math.cos(course) / length]
}

// Metres between edge lights and between centreline lights, and the length at the far end
// of a runway where the lights change colour to warn that it is running out
const EDGE_SPACING = 60
const CENTRE_SPACING = 30
const CAUTION = 600

/**
 * The steady lights of every runway, each aimed at the aircraft it is for. Seen from each
 * landing direction: white edge lights that turn amber over the last 600 m, a green bar
 * across the threshold with a wing bar either side, and a red bar across the far end. Wide
 * runways add centreline lights that turn red toward the far end. An ILS runway adds
 * touchdown zone lights and 900 m of approach lights with crossbars and red side rows;
 * others get a 420 m row.
 */
function steadyLights() {
  const lights: Light[] = []
  for (const end of RUNWAY_ENDS) {
    const { runway } = end
    const halfWidth = runway.width / 2
    const aim = beamOf(end)
    const add = (distance: number, across: number, color: Rgb, power = 1, lift = 0.5) => {
      const { x, z } = onCentreline(end, distance, across)
      lights.push({ ...lightAt(x, z, color, lift), aim, power })
    }
    // Negative distances run down the runway from this end's threshold
    for (let along = 0; along <= runway.length; along += EDGE_SPACING) {
      const color = along > runway.length - CAUTION ? AMBER : WHITE
      for (const side of [-1, 1]) add(-along, side * (halfWidth + 2), color)
    }
    for (let across = -halfWidth; across <= halfWidth; across += 3) {
      add(1, across, GREEN, 1.1, 0.4)
      add(-runway.length - 1, across, RED, 1.1, 0.4)
    }
    for (const side of [-1, 1]) {
      for (let out = 0; out < 4; out++) add(1, side * (halfWidth + 5 + out * 2.5), GREEN, 1.1)
    }
    if (runway.width >= 45) {
      for (let along = CENTRE_SPACING; along < runway.length; along += CENTRE_SPACING) {
        const left = runway.length - along
        const red = left < 300 || (left < 900 && Math.round(along / CENTRE_SPACING) % 2 === 0)
        add(-along, 0, red ? RED : WHITE, 0.7, 0.15)
      }
    }
    if (hasIls(end)) {
      for (let along = 60; along <= 900; along += 60) {
        for (const side of [-1, 1]) {
          for (let lamp = 0; lamp < 3; lamp++)
            add(-along, side * (9 + lamp * 1.5), WHITE, 0.6, 0.15)
        }
      }
      for (let distance = 30; distance <= 900; distance += 30) {
        const half = distance === 300 ? 15 : distance === 150 ? 11 : 2
        for (let across = -half; across <= half; across += half > 2 ? 2 : 1) {
          add(distance, across, WHITE, 1.2, 1.2)
        }
        // Red rows either side of the centreline over the last 270 m
        if (distance > 270) continue
        for (const side of [-1, 1]) {
          for (let lamp = 0; lamp < 3; lamp++) add(distance, side * (9 + lamp * 1.5), RED, 1, 1.2)
        }
      }
    } else {
      for (let distance = 60; distance <= 420; distance += 60) {
        const half = distance === 300 ? 10 : 2
        for (let across = -half; across <= half; across += 2) add(distance, across, WHITE, 1.2, 1.2)
      }
    }
  }
  return lights
}

/** A light that flashes: when in each cycle it comes on, and for what share of the cycle. */
type Flasher = Light & { on: Rgb; cycle: number; from: number; share: number }

/**
 * Lights that flash. Strobes run in toward the threshold along an ILS runway's approach
 * lights twice a second; other runways flash a pair of strobes at the threshold's corners.
 * A pair of amber guard lights flashes in turn at each end of every hold line.
 */
function flashers() {
  const lights: Flasher[] = []
  for (const end of RUNWAY_ENDS) {
    const aim = beamOf(end)
    const strobe = (distance: number, across: number, from: number, share: number) => {
      const { x, z } = onCentreline(end, distance, across)
      lights.push({
        ...lightAt(x, z, DARK, 1.4),
        aim,
        power: 2.6,
        on: WHITE,
        cycle: 0.5,
        from,
        share
      })
    }
    if (hasIls(end)) {
      // The farthest strobe fires first, so the flash runs toward the runway
      for (let distance = 900; distance >= 330; distance -= 30) {
        strobe(distance, 0, ((900 - distance) / 600) * 0.7, 0.07)
      }
    } else {
      for (const side of [-1, 1]) strobe(0, side * (end.runway.width / 2 + 12), 0, 0.12)
    }
  }
  for (const airport of AIRPORTS) {
    for (const hold of airport.holds) {
      const course = hold.heading / DEGREES
      // Guard lights face the taxiing aircraft, which comes the way the hold line points
      const aim: [number, number, number] = [-Math.sin(course) * 0.86, 0.5, Math.cos(course) * 0.86]
      for (const side of [-1, 1]) {
        for (const lamp of [0, 1]) {
          const { x, z } = fromStrip(hold, -3, side * (hold.width / 2 + 2 + lamp * 0.7))
          lights.push({
            ...lightAt(x, z, DARK, 0.9),
            aim,
            power: 1.3,
            on: AMBER,
            cycle: 1,
            from: lamp * 0.5,
            share: 0.5
          })
        }
      }
    }
  }
  return lights
}

/** True where a point lies on pavement other than the strip it belongs to. */
function onOtherPavement(airport: Airport, own: Strip, x: number, z: number) {
  const groups = [airport.runways, airport.taxiways, airport.aprons, airport.pads]
  if (groups.some(group => group.some(strip => strip !== own && outside(strip, x, z) < 1.5)))
    return true
  // A rounded corner is pavement too, out to where its arc starts and ends
  return airport.fillets.some(({ points, reach }) => {
    const [hub] = points
    return Math.hypot(x - hub.x, z - hub.z) < reach + 1.5
  })
}

// Metres between a taxiway's blue edge lights, and between the green lights along its lines
const TAXI_EDGE_SPACING = 40
const TAXI_CENTRE_SPACING = 20

/**
 * Taxiway and apron lights, lit only at night: blue along the edges wherever the edge borders
 * grass, green along the lines aircraft steer by, a red bar of lights at each hold line, and
 * floodlights along the front of each terminal.
 */
function taxiLights() {
  const lights: Light[] = []
  for (const airport of AIRPORTS) {
    for (const taxiway of [...airport.taxiways, ...airport.pads]) {
      const half = taxiway.length / 2
      for (let along = -half; along <= half; along += TAXI_EDGE_SPACING) {
        for (const side of [-1, 1]) {
          const { x, z } = fromStrip(taxiway, along, side * (taxiway.width / 2 + 1))
          if (!onOtherPavement(airport, taxiway, x, z)) lights.push(lightAt(x, z, BLUE, 0.4))
        }
      }
    }
    for (const guide of airport.guides) {
      // Lights fall at even steps along the whole line, across its bends
      let next = TAXI_CENTRE_SPACING / 2
      let walked = 0
      for (let i = 1; i < guide.length; i++) {
        const [from, to] = [guide[i - 1], guide[i]]
        const length = Math.hypot(to.x - from.x, to.z - from.z)
        for (; next <= walked + length; next += TAXI_CENTRE_SPACING) {
          const share = (next - walked) / length
          const x = from.x + (to.x - from.x) * share
          const z = from.z + (to.z - from.z) * share
          lights.push({ ...lightAt(x, z, GREEN, 0.15), power: 0.7 })
        }
        walked += length
      }
    }
    // Floodlights on masts along the back of each apron
    for (const mast of apronMasts(airport)) {
      lights.push({ ...lightAt(mast.x, mast.z, WHITE, mast.height + 0.6), power: 2.4 })
    }
    // Blue lights round each rounded corner, where its arc runs
    for (const { points } of airport.fillets) {
      const arc = points.slice(1)
      for (const point of [arc[0], arc[arc.length >> 1], arc[arc.length - 1]]) {
        lights.push(lightAt(point.x, point.z, BLUE, 0.4))
      }
    }
    for (const hold of airport.holds) {
      for (let across = -hold.width / 2 + 1.5; across < hold.width / 2; across += 3) {
        const { x, z } = fromStrip(hold, -2.2, across)
        lights.push({ ...lightAt(x, z, RED, 0.15), power: 0.8 })
      }
    }
  }
  return lights
}

type Papi = { x: number; y: number; z: number; from: number; facingX: number; facingZ: number }

/**
 * Four glide path lights left of each touchdown zone. Each turns white when seen from above
 * its angle and red from below, so two of each means the approach is on the glide path.
 * `facingX` and `facingZ` point from the unit back along the approach toward arriving aircraft.
 */
function papiUnits() {
  const units: Papi[] = []
  for (const end of RUNWAY_ENDS) {
    const glide = glideOf(end) * DEGREES
    for (let unit = 0; unit < 4; unit++) {
      const { x, z } = onCentreline(end, -300, -(end.runway.width / 2 + 15 + unit * 9))
      // The unit nearest the runway needs the highest angle to show white
      const course = end.heading / DEGREES
      units.push({
        ...lightAt(x, z, RED, 1),
        from: (glide + 0.5 - unit / 3) / DEGREES,
        facingX: -Math.sin(course),
        facingZ: Math.cos(course)
      })
    }
  }
  return units
}

const drawingSize = new Vector2()

/** Runway, approach, taxiway, and glide path lights at every airport. */
export function RunwayLights() {
  // Runway lights are the brightest on the field: they glow at night and carry for miles,
  // while the taxiway and apron lights fade with distance
  const material = useMemo(() => lightMaterial(1.2, false, { bold: true, shine: [0.95, 1.5] }), [])
  const papiMaterial = useMemo(() => lightMaterial(2, false, { bold: true, shine: [1, 1.5] }), [])
  const nightMaterial = useMemo(() => lightMaterial(0.8, true, { carry: 0.3, shine: [1, 0.9] }), [])
  const steady = useMemo(() => pointsGeometry(steadyLights()), [])
  const taxi = useMemo(() => pointsGeometry(taxiLights()), [])
  const units = useMemo(papiUnits, [])
  const papi = useMemo(() => {
    const geometry = pointsGeometry(units.map(unit => ({ ...unit, color: RED })))
    ;(geometry.getAttribute('color') as BufferAttribute).setUsage(DynamicDrawUsage)
    return geometry
  }, [units])
  const flashing = useMemo(() => {
    const lights = flashers()
    const geometry = pointsGeometry(lights)
    ;(geometry.getAttribute('color') as BufferAttribute).setUsage(DynamicDrawUsage)
    return { lights, geometry }
  }, [])
  useFrame(({ gl, camera, clock }) => {
    gl.getDrawingBufferSize(drawingSize)
    pointScale.value = (drawingSize.y * camera.projectionMatrix.elements[5]) / 2
    const colors = papi.getAttribute('color') as BufferAttribute
    const eye = camera.position
    units.forEach((unit, i) => {
      const dx = eye.x - unit.x
      const dz = eye.z - unit.z
      // The lights shine only back along the approach
      const facing = dx * unit.facingX + dz * unit.facingZ > 0
      const angle = Math.atan2(eye.y - unit.y, Math.hypot(dx, dz))
      colors.setXYZ(i, ...(!facing ? DARK : angle > unit.from ? WHITE : RED))
    })
    colors.needsUpdate = true
    const flashes = flashing.geometry.getAttribute('color') as BufferAttribute
    flashing.lights.forEach((light, i) => {
      const phase = (clock.elapsedTime / light.cycle) % 1
      const lit = (phase - light.from + 1) % 1 < light.share
      flashes.setXYZ(i, ...(lit ? light.on : DARK))
    })
    flashes.needsUpdate = true
  })
  return (
    <>
      <points geometry={steady} material={material} frustumCulled={false} />
      <points geometry={flashing.geometry} material={material} frustumCulled={false} />
      <points geometry={papi} material={papiMaterial} frustumCulled={false} />
      <points geometry={taxi} material={nightMaterial} frustumCulled={false} />
    </>
  )
}

// Rings along the selected approach, every this many metres
const RING_SPACING = 1000
const RING_COUNT = 20
// Rings closer than this to the camera, in metres, are hidden
const NEAR_RING = 260
const ringMatrix = new Matrix4()
const ringTurn = new Quaternion()
const ringScale = new Vector3()
const Y_AXIS = new Vector3(0, 1, 0)

/** Magenta rings down the glide path of the selected approach, to fly through. */
export function ApproachPath() {
  const mesh = useMemo(() => {
    const rings = new InstancedMesh(
      new TorusGeometry(1, 0.025, 4, 32),
      new MeshBasicMaterial({
        color: '#e06bf0',
        transparent: true,
        opacity: 0.55,
        depthWrite: false
      }),
      RING_COUNT
    )
    rings.frustumCulled = false
    rings.visible = false
    return rings
  }, [])
  const shown = useRef<{ approach: Approach | null; spec: AircraftSpec | null }>({
    approach: null,
    spec: null
  })
  const centres = useMemo(() => Array.from({ length: RING_COUNT }, () => new Vector3()), [])
  const hidden = useRef(-1)
  useFrame(({ camera }) => {
    const { approach } = game.nav
    const spec = game.sim.spec
    if (approach !== shown.current.approach || spec !== shown.current.spec) {
      shown.current = { approach, spec }
      // No ring index matches this, so the rings are placed on this frame
      hidden.current = -2
      mesh.visible = approach !== null
      if (!approach) return
      const { end, glide } = approach
      for (let i = 0; i < RING_COUNT; i++) {
        const distance = (i + 1) * RING_SPACING
        const { x, z } = onCentreline(end, distance)
        centres[i].set(x, pathAltitude(end, glide, distance), z)
      }
    }
    if (!approach) return
    // A ring close to the camera would fill the view, so it hides while the aircraft passes
    let near = -1
    for (let i = 0; i < RING_COUNT; i++) {
      if (centres[i].distanceTo(camera.position) < NEAR_RING) near = i
    }
    if (near === hidden.current) return
    hidden.current = near
    // Rings are bigger for bigger aircraft, so the path stays flyable
    const radius = Math.max(20, game.sim.spec.wingSpan * 0.9)
    ringTurn.setFromAxisAngle(Y_AXIS, -approach.end.heading / DEGREES)
    for (let i = 0; i < RING_COUNT; i++) {
      ringScale.setScalar(i === near ? 0 : radius)
      mesh.setMatrixAt(i, ringMatrix.compose(centres[i], ringTurn, ringScale))
    }
    mesh.instanceMatrix.needsUpdate = true
  })
  return <primitive object={mesh} />
}
