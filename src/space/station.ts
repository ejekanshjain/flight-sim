import { Vector3 } from 'three'

/**
 * A piece of the station in its own axes, in metres: x along the truss, y up, -z ahead.
 * Modules are cylinders along `axis`; the rest are boxes. Every piece is solid except the
 * docking adapter, which the docking checks handle.
 */
export type Part = {
  kind: 'module' | 'truss' | 'array' | 'radiator' | 'adapter'
  center: [number, number, number]
  /** Full size along x, y, and z. A module's diameter fills the two axes across it. */
  size: [number, number, number]
  axis?: 'x' | 'z'
  /** Solar arrays turn about the truss to face the sun: index of the turning joint. */
  joint?: number
}

/** Where the forward docking port sits: the face of its ring, pointing straight ahead. */
export const PORT = new Vector3(0, 0, -22)
/** The port faces ahead, along the station's path. */
export const PORT_AXIS = new Vector3(0, 0, -1)
/** Inner radius of the port's ring, which Dragon's own ring must meet. */
export const PORT_RADIUS = 0.8

const node = (z: number, length: number, diameter = 4.4): Part => ({
  kind: 'module',
  center: [0, 0, z],
  size: [diameter, diameter, length],
  axis: 'z'
})

/** The line along the middle of the truss, which the solar arrays turn about. */
export const TRUSS_Y = 4.2
export const TRUSS_Z = -9
const X_AXIS = new Vector3(1, 0, 0)

/**
 * A wing of solar cells on one of the four joints, reaching up or down from the truss before
 * the joint turns it. The centre is where it sits with the joint at rest.
 */
const wing = (x: number, side: 1 | -1, joint: number): Part => ({
  kind: 'array',
  center: [x, TRUSS_Y + side * 18.3, TRUSS_Z],
  size: [11.6, 34, 0.3],
  joint
})

/**
 * The station, laid out like the real one: the Harmony node ahead with the docking port,
 * the US lab, Unity, then the Russian modules behind. Two science modules reach out to the
 * sides of Harmony, and the truss across the top carries the radiators and eight wings of
 * solar cells.
 */
export const STATION_PARTS: Part[] = [
  node(-17.5, 7),
  { kind: 'adapter', center: [0, 0, -21.5], size: [1.9, 1.9, 1], axis: 'z' },
  node(-9.5, 9, 4.3),
  node(-2.5, 5),
  node(7, 12.6, 4.1),
  node(19.5, 13, 4.15),
  { kind: 'module', center: [5.6, 0, -17.5], size: [7, 4.5, 4.5], axis: 'x' },
  { kind: 'module', center: [-8.4, 0, -17.5], size: [11.6, 4.4, 4.4], axis: 'x' },
  { kind: 'truss', center: [0, TRUSS_Y, TRUSS_Z], size: [109, 2.6, 2.6] },
  { kind: 'radiator', center: [19, -5.5, TRUSS_Z], size: [12, 13, 0.25] },
  { kind: 'radiator', center: [-19, -5.5, TRUSS_Z], size: [12, 13, 0.25] },
  ...[-1, 1].flatMap(side =>
    [36, 50].flatMap((x, index) => {
      const joint = (side < 0 ? 0 : 2) + index
      return [wing(side * x, 1, joint), wing(side * x, -1, joint)]
    })
  )
]

const point = new Vector3()

/**
 * True when a sphere, given in the station's axes, touches a solid piece. `jointAngle` is how
 * far the solar arrays have turned about the truss, in radians.
 */
export function touchesStation(center: Vector3, radius: number, jointAngle: number) {
  for (const part of STATION_PARTS) {
    if (part.kind === 'adapter') continue
    const [cx, cy, cz] = part.center
    point.set(center.x - cx, center.y - cy, center.z - cz)
    if (part.joint !== undefined) {
      // Into the wing's own axes: undo the joint's turn about the truss line
      point.set(center.x - cx, center.y - TRUSS_Y, center.z - TRUSS_Z)
      point.applyAxisAngle(X_AXIS, -jointAngle)
      point.y -= cy - TRUSS_Y
    }
    const [sx, sy, sz] = part.size
    const dx = Math.max(0, Math.abs(point.x) - sx / 2)
    const dy = Math.max(0, Math.abs(point.y) - sy / 2)
    const dz = Math.max(0, Math.abs(point.z) - sz / 2)
    if (dx * dx + dy * dy + dz * dz < radius * radius) return true
  }
  return false
}
