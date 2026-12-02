import { Matrix4, type Quaternion, Vector3 } from 'three'
import { heightAt, LAUNCH_SITE, WORLD_SIZE } from '../world/island'
import { PLANET_RADIUS } from './orbit'

/**
 * The flat island map lies on the planet's equator. The launch complex sits exactly on the
 * equator at angle 0 round it, east is the way the station travels, and north is the
 * planet's axis. Map x runs east and -z north, as everywhere else in the game.
 */

// Standard atmosphere densities in kg/m³ every few kilometres up, from sea level to 200 km
const DENSITY: [height: number, density: number][] = [
  [0, 1.225],
  [10_000, 0.4135],
  [20_000, 0.0889],
  [30_000, 0.0184],
  [40_000, 0.004],
  [50_000, 0.00103],
  [60_000, 3.1e-4],
  [70_000, 8.28e-5],
  [80_000, 1.85e-5],
  [90_000, 3.4e-6],
  [100_000, 5.6e-7],
  [120_000, 2.2e-8],
  [140_000, 3.8e-9]
]

/**
 * Air density in kg/m³ at a height in metres, between the standard atmosphere's values.
 * Above 140 km it is taken as none, so the station's orbit and Dragon's beside it do not
 * decay apart.
 */
export function airDensity(height: number) {
  if (height <= 0) return DENSITY[0][1]
  if (height > 140_000) return 0
  for (let i = 1; i < DENSITY.length; i++) {
    const [top, upper] = DENSITY[i]
    if (height > top) continue
    const [bottom, lower] = DENSITY[i - 1]
    // Density falls off evenly on a log scale between the table's heights
    return lower * (upper / lower) ** ((height - bottom) / (top - bottom))
  }
  return 0
}

/** Air pressure as a share of sea level, for engine thrust and the flame's spread. */
export const pressureShare = (height: number) => airDensity(height) / 1.225

/** Height of the launch mount's deck above the apron, where the engines sit. */
export const MOUNT_HEIGHT = 7
/** The mount's deck on the map: where Falcon 9 stands. */
export const PAD = new Vector3(LAUNCH_SITE.x, LAUNCH_SITE.elevation + MOUNT_HEIGHT, LAUNCH_SITE.z)

/** The landing barge, east of the launch complex, its deck 3 m above the sea. */
export const BARGE = { x: 47_000, z: 11_000, deck: 3, length: 91, width: 52 }

/**
 * The recovery ship waiting for Dragon to splash down, in the sea east of the launch site,
 * on the equator under the orbit's track.
 */
export const RECOVERY = { x: 44_000, z: LAUNCH_SITE.z }

const HALF = WORLD_SIZE / 2

/** A point on the map, x and z with height y above the sea, as a point from the planet's centre. */
export function mapToPlanet(x: number, y: number, z: number, out: Vector3) {
  const angle = (x - PAD.x) / PLANET_RADIUS
  const latitude = -(z - PAD.z) / PLANET_RADIUS
  const r = PLANET_RADIUS + y
  const across = Math.cos(latitude)
  return out.set(
    r * across * Math.cos(angle),
    r * Math.sin(latitude),
    -r * across * Math.sin(angle)
  )
}

/** A point from the planet's centre as a point on the map: x, z, and height above the sea. */
export function planetToMap(position: Vector3, out: Vector3) {
  const r = position.length()
  const latitude = Math.asin(position.y / r)
  const angle = Math.atan2(-position.z, position.x)
  return out.set(PAD.x + angle * PLANET_RADIUS, r - PLANET_RADIUS, PAD.z - latitude * PLANET_RADIUS)
}

const east = new Vector3()
const up = new Vector3()
const south = new Vector3()
const basis = new Matrix4()

/**
 * The turn from the map's axes to the planet's at a point: map x east, y up, and z south.
 * Multiply a facing on the planet by its inverse to get the facing on the map.
 */
export function mapAxes(position: Vector3, out: Quaternion) {
  up.copy(position).normalize()
  const angle = Math.atan2(-position.z, position.x)
  east.set(-Math.sin(angle), 0, -Math.cos(angle))
  south.crossVectors(east, up)
  return out.setFromRotationMatrix(basis.makeBasis(east, up, south))
}

const flat = new Vector3()

/**
 * Height of the ground or sea under a point from the planet's centre, in metres above the
 * sea: the islands where the map covers, open sea everywhere else.
 */
export function groundUnder(position: Vector3) {
  planetToMap(position, flat)
  if (Math.abs(flat.x) > HALF || Math.abs(flat.z) > HALF) return 0
  return Math.max(0, heightAt(flat.x, flat.z))
}
