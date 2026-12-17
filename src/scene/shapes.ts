import {
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  LatheGeometry,
  Matrix4,
  Quaternion,
  Vector2,
  Vector3
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

/** Corner points of a flat panel as (x, z) pairs in metres. */
export type Outline = [number, number][]

/** Flat panel with the outline `points` (x, z pairs) in the XZ plane, `thickness` tall. */
export function plateGeometry(points: Outline, thickness: number) {
  const half = thickness / 2
  const positions: number[] = []
  const corner = (index: number, y: number) => {
    const [x, z] = points[index % points.length]
    positions.push(x, y, z)
  }
  for (let i = 1; i < points.length - 1; i++) {
    // Top and bottom faces, fanned out from the first corner
    for (const index of [0, i + 1, i]) corner(index, half)
    for (const index of [0, i, i + 1]) corner(index, -half)
  }
  for (let i = 0; i < points.length; i++) {
    for (const [index, y] of [
      [i, half],
      [i + 1, half],
      [i, -half],
      [i + 1, half],
      [i + 1, -half],
      [i, -half]
    ]) {
      corner(index, y)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.computeVertexNormals()
  return geometry
}

/** Mirrors an outline across the centreline for the left-hand side. */
export const mirrored = (points: Outline): Outline =>
  points.map(([x, z]) => [-x, z] as [number, number]).reverse()

/** Cross-section of a lofted body: z, half width, top and bottom heights, and squareness. */
export type Section = [z: number, halfWidth: number, top: number, bottom: number, square: number]

/** The section at `z`, interpolated in a straight line between the two around it. */
export function sectionAt(sections: Section[], z: number): Section {
  const next = sections.findIndex(([at]) => at >= z)
  // Past the last section the body keeps its last shape
  const i = next < 0 ? sections.length - 1 : Math.max(0, next - 1)
  const [a, b] = [sections[i], sections[Math.min(i + 1, sections.length - 1)]]
  const t = b[0] === a[0] ? 0 : Math.min(1, Math.max(0, (z - a[0]) / (b[0] - a[0])))
  const mix = (k: 1 | 2 | 3 | 4) => a[k] + (b[k] - a[k]) * t
  return [z, mix(1), mix(2), mix(3), mix(4)]
}

/**
 * Slopes for a curve through `values` at `at` that never overshoots its points, so a body
 * drawn through its sections swells and narrows without bulging past them.
 */
function monotoneSlopes(at: number[], values: number[]) {
  const count = at.length
  const secants = Array.from(
    { length: count - 1 },
    (_, i) => (values[i + 1] - values[i]) / (at[i + 1] - at[i] || 1)
  )
  const slopes = values.map((_, i) => {
    if (i === 0) return secants[0] ?? 0
    if (i === count - 1) return secants[count - 2] ?? 0
    return secants[i - 1] * secants[i] <= 0 ? 0 : (secants[i - 1] + secants[i]) / 2
  })
  for (let i = 0; i < count - 1; i++) {
    if (secants[i] === 0) {
      slopes[i] = 0
      slopes[i + 1] = 0
      continue
    }
    const a = slopes[i] / secants[i]
    const b = slopes[i + 1] / secants[i]
    const reach = Math.hypot(a, b)
    if (reach > 3) {
      slopes[i] = (3 * a * secants[i]) / reach
      slopes[i + 1] = (3 * b * secants[i]) / reach
    }
  }
  return slopes
}

/**
 * A smooth curve through `points`, as a function of the first number in each. It never
 * overshoots a point, and holds the end values beyond the ends.
 */
export function curveThrough(points: [number, number][]) {
  const at = points.map(point => point[0])
  const values = points.map(point => point[1])
  const slopes = monotoneSlopes(at, values)
  return (x: number) => {
    if (x <= at[0]) return values[0]
    const last = at.length - 1
    if (x >= at[last]) return values[last]
    const i = Math.max(0, at.findIndex(next => next >= x) - 1)
    const span = at[i + 1] - at[i]
    const t = (x - at[i]) / span
    return (
      (2 * t ** 3 - 3 * t ** 2 + 1) * values[i] +
      (t ** 3 - 2 * t ** 2 + t) * span * slopes[i] +
      (-2 * t ** 3 + 3 * t ** 2) * values[i + 1] +
      (t ** 3 - t ** 2) * span * slopes[i + 1]
    )
  }
}

/** Sections with `extra` more between each pair, following a smooth curve through them all. */
export function smoothSections(sections: Section[], extra: number): Section[] {
  if (extra <= 0 || sections.length < 3) return sections
  const at = sections.map(section => section[0])
  const fields = ([1, 2, 3, 4] as const).map(k => {
    const values = sections.map(section => section[k])
    return { values, slopes: monotoneSlopes(at, values) }
  })
  const out: Section[] = []
  for (let i = 0; i < sections.length - 1; i++) {
    const span = at[i + 1] - at[i]
    for (let step = 0; step <= extra; step++) {
      const t = step / (extra + 1)
      const [h00, h10, h01, h11] = [
        2 * t ** 3 - 3 * t ** 2 + 1,
        t ** 3 - 2 * t ** 2 + t,
        -2 * t ** 3 + 3 * t ** 2,
        t ** 3 - t ** 2
      ]
      const value = ({ values, slopes }: (typeof fields)[number]) =>
        h00 * values[i] + h10 * span * slopes[i] + h01 * values[i + 1] + h11 * span * slopes[i + 1]
      out.push([
        at[i] + span * t,
        value(fields[0]),
        value(fields[1]),
        value(fields[2]),
        value(fields[3])
      ])
    }
  }
  out.push(sections[sections.length - 1])
  return out
}

/**
 * Skin of a body through `sections` from `from` to `to` along it. Each section is a
 * superellipse: 2 is an ellipse, higher is squarer. `arc` limits the skin to a band of
 * angles around the body, measured from the belly toward the right side, so stripes and
 * a dark belly can take their own paint. Texture u runs along the body and v around it.
 */
export function loftGeometry(
  sections: Section[],
  from: number,
  to: number,
  arc: [number, number] = [0, Math.PI * 2],
  around = 32
) {
  const rings = [from, ...sections.map(([z]) => z).filter(z => z > from && z < to), to]
  const positions: number[] = []
  const uvs: number[] = []
  for (const z of rings) {
    const [, halfWidth, top, bottom, square] = sectionAt(sections, z)
    const centre = (top + bottom) / 2
    const half = (top - bottom) / 2
    const power = 2 / square
    for (let j = 0; j <= around; j++) {
      const angle = arc[0] + ((arc[1] - arc[0]) * j) / around
      const sin = Math.sin(angle)
      const cos = Math.cos(angle)
      positions.push(
        halfWidth * Math.sign(sin) * Math.abs(sin) ** power,
        centre - half * Math.sign(cos) * Math.abs(cos) ** power,
        z
      )
      uvs.push((z - from) / (to - from || 1), angle / (Math.PI * 2))
    }
  }
  const index: number[] = []
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < around; j++) {
      const a = i * (around + 1) + j
      const b = a + around + 1
      index.push(a, a + 1, b, b, a + 1, b + 1)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

/**
 * Cross-section of a body with a hard edge along each side, as on a stealth fighter: z, half
 * width, the heights of the top, the edge, and the bottom, and the squareness above and below.
 */
export type ChineSection = [
  z: number,
  halfWidth: number,
  top: number,
  chine: number,
  bottom: number,
  squareTop: number,
  squareBottom: number
]

/** Skin of a body through `sections`, creased along the edge where its two halves meet. */
export function chinedLoft(sections: ChineSection[], from: number, to: number, around = 14) {
  const upper = sections.map(
    ([z, w, top, chine, , square]): Section => [z, w, top, 2 * chine - top, square]
  )
  const lower = sections.map(
    ([z, w, , chine, bottom, , square]): Section => [z, w, 2 * chine - bottom, bottom, square]
  )
  return mergeGeometries([
    loftGeometry(smoothSections(upper, 2), from, to, [Math.PI / 2, Math.PI * 1.5], around),
    loftGeometry(smoothSections(lower, 2), from, to, [-Math.PI / 2, Math.PI / 2], around)
  ])
}

/**
 * One section of a wing, fin, winglet, or blade. `x` and `y` place it across and above the
 * aircraft, so a surface can run flat, climb as a winglet, or stand upright as a fin. `z` is
 * its leading edge along the body.
 */
export type SurfaceStation = {
  x: number
  y: number
  z: number
  chord: number
  /** Thickness as a share of the chord. */
  thick: number
  /** Radians the section turns nose-up about the span. */
  twist?: number
}

export type SurfaceOptions = {
  /** -1 mirrors the surface to the left-hand side. */
  side?: 1 | -1
  /** Height of the section's curve as a share of the chord. 0 is a symmetric section. */
  camber?: number
  /** Share of the chord from the leading edge that the section twists about. */
  pivot?: number
  /** Closes the last station with a flat face, the first one too, or neither. */
  caps?: 'tip' | 'both' | 'none'
}

// Points along each skin of a section, from one edge to the other
const PROFILE_STEPS = 10
// Where along the chord the curve of a cambered section is highest
const CAMBER_PEAK = 0.4

/** Half the thickness of an aerofoil at `c` along its chord, for a thickness of 1. */
const halfThickness = (c: number) =>
  5 * (0.2969 * Math.sqrt(c) - 0.126 * c - 0.3516 * c ** 2 + 0.2843 * c ** 3 - 0.1036 * c ** 4)

/** Height of a cambered section's mean line at `c` along its chord, for a camber of 1. */
const camberLine = (c: number) =>
  c < CAMBER_PEAK
    ? (2 * CAMBER_PEAK * c - c * c) / CAMBER_PEAK ** 2
    : (1 - 2 * CAMBER_PEAK + 2 * CAMBER_PEAK * c - c * c) / (1 - CAMBER_PEAK) ** 2

/** Height above the chord line of a section's upper skin at `c`, as a share of the chord. */
export const upperSkin = (c: number, thick: number, camber = 0) =>
  halfThickness(c) * thick + camberLine(c) * camber

/**
 * Lifting surface through `stations` with a true aerofoil section: a rounded leading edge,
 * its deepest point a third of the way back, and a sharp trailing edge. The section stays
 * square to the span, so stations that climb make a winglet and stations that only climb
 * make a fin. Texture u runs from the leading edge to the trailing edge, v along the span.
 */
export function surfaceGeometry(stations: SurfaceStation[], options: SurfaceOptions = {}) {
  const { side = 1, camber = 0, pivot = 0.25, caps = 'tip' } = options
  const ring = PROFILE_STEPS * 2
  const positions: number[] = []
  const uvs: number[] = []
  let travelled = 0
  const lengths = stations.map((station, i) => {
    if (i > 0) travelled += Math.hypot(station.x - stations[i - 1].x, station.y - stations[i - 1].y)
    return travelled
  })
  stations.forEach((station, i) => {
    const before = stations[Math.max(0, i - 1)]
    const after = stations[Math.min(stations.length - 1, i + 1)]
    const along = Math.hypot(after.x - before.x, after.y - before.y) || 1
    // The section's own "up": square to the span as seen from ahead
    const upX = -(after.y - before.y) / along
    const upY = (after.x - before.x) / along
    const cos = Math.cos(station.twist ?? 0)
    const sin = Math.sin(station.twist ?? 0)
    for (let k = 0; k < ring; k++) {
      // Over the top from the trailing edge to the leading edge, then back underneath
      const upper = k <= PROFILE_STEPS
      const c = upper
        ? (1 + Math.cos((Math.PI * k) / PROFILE_STEPS)) / 2
        : (1 - Math.cos((Math.PI * (k - PROFILE_STEPS)) / PROFILE_STEPS)) / 2
      const height =
        ((upper ? 1 : -1) * halfThickness(c) * station.thick + camberLine(c) * camber) *
        station.chord
      const back = (c - pivot) * station.chord
      const lift = height * cos - back * sin
      const aft = back * cos + height * sin
      positions.push(
        (station.x + upX * lift) * side,
        station.y + upY * lift,
        station.z + pivot * station.chord + aft
      )
      uvs.push(c, travelled ? lengths[i] / travelled : 0)
    }
  })
  const index: number[] = []
  for (let i = 0; i < stations.length - 1; i++) {
    for (let k = 0; k < ring; k++) {
      const a = i * ring + k
      const b = i * ring + ((k + 1) % ring)
      const c = a + ring
      const d = b + ring
      if (side === 1) index.push(a, c, b, b, c, d)
      else index.push(a, b, c, b, d, c)
    }
  }
  // A flat face over an open end, on its own corners so its shading stays apart from the skin
  const cap = (station: number, outward: boolean) => {
    const first = positions.length / 3
    for (let k = 0; k < ring; k++) {
      const from = (station * ring + k) * 3
      positions.push(positions[from], positions[from + 1], positions[from + 2])
      uvs.push(uvs[(station * ring + k) * 2], uvs[(station * ring + k) * 2 + 1])
    }
    const flip = outward === (side === 1)
    const add = (...corners: number[]) => index.push(...(flip ? corners : corners.reverse()))
    add(first, first + ring - 1, first + 1)
    // Each point on top pairs with the one below it, so the face is a strip of quads
    for (let k = 1; k < PROFILE_STEPS; k++) {
      const [a, b, c, d] = [first + k, first + k + 1, first + ring - k, first + ring - k - 1]
      add(a, c, b)
      if (k < PROFILE_STEPS - 1) add(b, c, d)
    }
  }
  if (caps !== 'none') cap(stations.length - 1, true)
  if (caps === 'both') cap(0, false)
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

/**
 * Body of revolution about the Z axis through `profile`, a list of [radius, z] points from
 * front to back. The skin faces outward where the radius grows toward the back of the list
 * in the usual way: list an outer skin front to back, and an inner duct back to front.
 */
export function latheGeometry(profile: [radius: number, z: number][], around = 28) {
  const geometry = new LatheGeometry(
    profile.map(([radius, z]) => new Vector2(radius, z)),
    around
  )
  // The lathe spins about Y; lay it along the body, nose toward -Z
  geometry.rotateX(Math.PI / 2)
  return geometry
}

/** Stations that round off a plain wingtip. */
export const roundedTip = (tip: SurfaceStation): SurfaceStation[] => [
  { ...tip, x: tip.x + tip.chord * 0.05, z: tip.z + tip.chord * 0.04, chord: tip.chord * 0.9 },
  {
    ...tip,
    x: tip.x + tip.chord * 0.09,
    z: tip.z + tip.chord * 0.16,
    chord: tip.chord * 0.62,
    thick: tip.thick * 0.6
  }
]

/** A moving panel in its hinge's own axes: X runs along the hinge, Z back toward the trailing edge. */
export type Hinge = { geometry: BufferGeometry; position: Vector3; quaternion: Quaternion }

/**
 * A control surface through `stations` that swings about its own leading edge, wherever
 * that edge lies: along a swept wing, or up a leaning fin. Place a group at `position` with
 * `quaternion`, and turn a child group about X to move the panel: positive droops the
 * trailing edge of a wing panel, and swings a rudder's to the right.
 */
export function hingedSurface(stations: SurfaceStation[], options: SurfaceOptions = {}): Hinge {
  const side = options.side ?? 1
  const geometry = surfaceGeometry(stations, { caps: 'both', ...options })
  const [first, last] = [stations[0], stations[stations.length - 1]]
  const position = new Vector3(first.x * side, first.y, first.z)
  const along = new Vector3(last.x * side, last.y, last.z).sub(position).normalize()
  // The hinge's X points the same way on both wings, so both panels turn the same way
  if (side === -1) along.negate()
  const back = new Vector3(0, 0, 1).addScaledVector(along, -along.z).normalize()
  const up = back.clone().cross(along)
  const quaternion = new Quaternion().setFromRotationMatrix(
    new Matrix4().makeBasis(along, up, back)
  )
  geometry.translate(-position.x, -position.y, -position.z)
  geometry.applyQuaternion(quaternion.clone().invert())
  return { geometry, position, quaternion }
}

/** Spanwise wing stations from root to tip as [x, leading edge z, trailing edge z, thickness]. */
export type WingStation = [number, number, number, number]

/**
 * One half of a wing through spanwise stations, with an aerofoil section. `side` -1 mirrors
 * it to the left, and `skins` picks the top, the bottom, or both, so the two can take
 * different paint.
 */
export function wingGeometry(
  stations: WingStation[],
  side: 1 | -1,
  skins: 'both' | 'top' | 'bottom' = 'both'
) {
  if (skins === 'both') {
    return surfaceGeometry(
      stations.map(([x, lead, trail, deep]) => ({
        x,
        y: 0,
        z: lead,
        chord: trail - lead,
        thick: deep / (trail - lead || 1)
      })),
      { side, caps: 'tip' }
    )
  }
  const sign = skins === 'top' ? 1 : -1
  const positions: number[] = []
  for (const [x, lead, trail, deep] of stations) {
    for (let k = 0; k <= PROFILE_STEPS; k++) {
      const c = (1 - Math.cos((Math.PI * k) / PROFILE_STEPS)) / 2
      positions.push(x * side, sign * halfThickness(c) * deep, lead + c * (trail - lead))
    }
  }
  const index: number[] = []
  const row = PROFILE_STEPS + 1
  for (let i = 0; i < stations.length - 1; i++) {
    for (let k = 0; k < PROFILE_STEPS; k++) {
      const [a, b, c, d] = [i * row + k, i * row + k + 1, (i + 1) * row + k, (i + 1) * row + k + 1]
      // The top faces up on the right wing; the bottom, and the mirrored wing, turn over
      if ((side === 1) === (skins === 'top')) index.push(a, b, c, b, d, c)
      else index.push(a, c, b, b, c, d)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

/**
 * A thick wing through stations that give the skin's height above and below the chord line,
 * as on a flying wing: [distance out, leading edge z, trailing edge z, top, bottom].
 */
export function thickWingGeometry(
  stations: [x: number, lead: number, trail: number, top: number, bottom: number][],
  side: 1 | -1
) {
  const ring = PROFILE_STEPS * 2
  const positions: number[] = []
  for (const [x, lead, trail, top, bottom] of stations) {
    for (let k = 0; k < ring; k++) {
      const upper = k <= PROFILE_STEPS
      const c = upper
        ? (1 + Math.cos((Math.PI * k) / PROFILE_STEPS)) / 2
        : (1 - Math.cos((Math.PI * (k - PROFILE_STEPS)) / PROFILE_STEPS)) / 2
      // The section's deepest point reaches the station's full height
      const height = 2 * halfThickness(c) * (upper ? top : -bottom)
      positions.push(x * side, height, lead + c * (trail - lead))
    }
  }
  const index: number[] = []
  for (let i = 0; i < stations.length - 1; i++) {
    for (let k = 0; k < ring; k++) {
      const a = i * ring + k
      const b = i * ring + ((k + 1) % ring)
      const c = a + ring
      const d = b + ring
      if (side === 1) index.push(a, c, b, b, c, d)
      else index.push(a, b, c, b, d, c)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

/**
 * A fin, tailplane, or control surface with the outline `points` (x, z pairs) in the XZ
 * plane, like `plateGeometry`, but with an aerofoil section `thickness` deep: a rounded
 * leading edge at the lowest z and a sharp trailing edge.
 */
export function foilPlate(points: Outline, thickness: number) {
  const spans = [...new Set(points.map(([x]) => Math.round(x * 1000) / 1000))].sort((a, b) => a - b)
  if (spans.length < 2) return plateGeometry(points, thickness)
  /** Where the outline crosses the line at `x`, as its lowest and highest z. */
  const extent = (x: number) => {
    const crossings: number[] = []
    points.forEach(([x1, z1], i) => {
      const [x2, z2] = points[(i + 1) % points.length]
      if (Math.abs(x1 - x) < 0.0006) crossings.push(z1)
      else if ((x1 - x) * (x2 - x) < 0) crossings.push(z1 + ((z2 - z1) * (x - x1)) / (x2 - x1))
    })
    return [Math.min(...crossings), Math.max(...crossings)]
  }
  // An outline drawn for the left-hand side runs from the centreline outward too
  const left = spans[spans.length - 1] <= 0.0006
  const stations = (left ? [...spans].reverse() : spans).map(x => {
    const [lead, trail] = extent(x)
    const chord = Math.max(0.02, trail - lead)
    return { x: Math.abs(x), y: 0, z: lead, chord, thick: Math.min(0.3, (thickness * 1.3) / chord) }
  })
  return surfaceGeometry(stations, { side: left ? -1 : 1, caps: 'both' })
}

const UP = new Vector3(0, 1, 0)

/** Cylinder running from one point to another, for struts and gear legs. */
export function strutGeometry(
  from: [number, number, number],
  to: [number, number, number],
  radius: number,
  around = 8
) {
  const start = new Vector3(...from)
  const span = new Vector3(...to).sub(start)
  const geometry = new CylinderGeometry(radius, radius, span.length(), around)
  geometry.applyQuaternion(new Quaternion().setFromUnitVectors(UP, span.clone().normalize()))
  const middle = start.addScaledVector(span, 0.5)
  return geometry.translate(middle.x, middle.y, middle.z)
}

/** Disc `wide` metres thick with its axle across the aircraft, centred on `at`. */
export function wheelGeometry(at: [number, number, number], radius: number, wide: number) {
  return new CylinderGeometry(radius, radius, wide, 18).rotateZ(Math.PI / 2).translate(...at)
}

/**
 * One geometry from many, each painted its own colour and moved into place, for a material
 * that reads vertex colours. Many small parts then cost one draw between them.
 */
export function paintedParts(
  parts: { geometry: BufferGeometry; color: string; place?: Matrix4 }[]
) {
  return mergeGeometries(
    parts.map(({ geometry, color, place }) => {
      const flat = geometry.index ? geometry.toNonIndexed() : geometry.clone()
      if (place) flat.applyMatrix4(place)
      if (!flat.getAttribute('normal')) flat.computeVertexNormals()
      for (const name of Object.keys(flat.attributes)) {
        if (name !== 'position' && name !== 'normal') flat.deleteAttribute(name)
      }
      const { r, g, b } = new Color(color)
      const colors = new Float32Array(flat.getAttribute('position').count * 3)
      for (let i = 0; i < colors.length; i += 3) colors.set([r, g, b], i)
      flat.setAttribute('color', new BufferAttribute(colors, 3))
      return flat
    })
  )
}

/** One geometry from many that share a material, each moved into place first. */
export function placedParts(parts: { geometry: BufferGeometry; place?: Matrix4 }[]) {
  return mergeGeometries(
    parts.map(({ geometry, place }) => (place ? geometry.clone().applyMatrix4(place) : geometry))
  )
}
