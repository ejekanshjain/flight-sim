import { Matrix4, type Quaternion, Vector3 } from 'three'

/**
 * The planet is scaled down for play: 800 km across the radius instead of Earth's 6,371,
 * with the same gravity at the surface and the same air. Orbits come out at about 2.6 km/s
 * and 39 minutes round, instead of 7.7 km/s and 92 minutes.
 */
export const PLANET_RADIUS = 800_000
export const SURFACE_GRAVITY = 9.81
/** Gravity times the planet's mass, in m³/s². */
export const MU = SURFACE_GRAVITY * PLANET_RADIUS ** 2

/** The station's circular orbit, above the air, round the equator. */
export const STATION_ALTITUDE = 150_000
export const STATION_RADIUS = PLANET_RADIUS + STATION_ALTITUDE
export const STATION_SPEED = Math.sqrt(MU / STATION_RADIUS)
/** Radians per second the station moves round the planet, and turns to keep facing ahead. */
export const MEAN_MOTION = STATION_SPEED / STATION_RADIUS

/** Where the sun lies, fixed among the stars: sunrise for the station comes behind it. */
export const SUN_DIRECTION = new Vector3(0.866, 0.35, -0.5).normalize()

/** Gravity's pull in m/s² at a point measured from the planet's centre, written into `out`. */
export function gravity(position: Vector3, out: Vector3) {
  const r = position.length()
  return out.copy(position).multiplyScalar(-MU / r ** 3)
}

/**
 * The highest and lowest points of an orbit above the surface, in metres. An orbit fast
 * enough to escape has no highest point.
 */
export function apsides(position: Vector3, velocity: Vector3) {
  const r = position.length()
  const energy = velocity.lengthSq() / 2 - MU / r
  const h = new Vector3().crossVectors(position, velocity).length()
  const e = Math.sqrt(Math.max(0, 1 + (2 * energy * h * h) / (MU * MU)))
  const periapsis = (h * h) / (MU * (1 + e)) - PLANET_RADIUS
  const apoapsis = energy >= 0 ? Number.POSITIVE_INFINITY : (-MU / (2 * energy)) * (1 + e)
  return { periapsis, apoapsis: apoapsis - PLANET_RADIUS }
}

const basis = new Matrix4()
const right = new Vector3()
const up = new Vector3()
const back = new Vector3()

/**
 * The station `seconds` into its orbit: position and velocity from the planet's centre, and
 * the way it faces. It keeps its nose along its path and its top away from the planet, so
 * in its own axes x runs along the truss, y up, and -z ahead.
 */
export function stationAt(
  seconds: number,
  out: { position: Vector3; velocity: Vector3; quaternion: Quaternion }
) {
  const angle = MEAN_MOTION * seconds
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  out.position.set(cos, 0, -sin).multiplyScalar(STATION_RADIUS)
  out.velocity.set(-sin, 0, -cos).multiplyScalar(STATION_SPEED)
  up.set(cos, 0, -sin)
  back.set(sin, 0, cos)
  right.crossVectors(up, back)
  out.quaternion.setFromRotationMatrix(basis.makeBasis(right, up, back))
  return out
}

/** The station turns once per orbit about the planet's axis, in the same sense it travels. */
export const STATION_SPIN = new Vector3(0, MEAN_MOTION, 0)
