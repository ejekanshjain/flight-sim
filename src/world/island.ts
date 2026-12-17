import type { Ground, Surface } from '../sim/flight-sim'
import { fbm, ridged } from './noise'

/** Side length of the terrain square in metres, centred on the origin. */
export const WORLD_SIZE = 96_000
/** Terrain cells per side. */
export const GRID = 960
export const CELL = WORLD_SIZE / GRID
const HALF = WORLD_SIZE / 2
const SEABED = -40

/** The islands as centres and rough radii. The first is the main island. */
export const ISLES = [
  { x: 0, z: 0, radius: 10_500 },
  { x: 12_800, z: -5500, radius: 3800 },
  { x: -9500, z: 12_000, radius: 3400 },
  { x: -22_000, z: -30_000, radius: 9000 },
  { x: 32_000, z: 12_000, radius: 11_000 },
  { x: 8000, z: 34_000, radius: 7000 },
  { x: -36_000, z: -4000, radius: 4500 },
  { x: 30_000, z: -30_000, radius: 5000 },
  { x: -30_000, z: 30_000, radius: 6000 }
]

/** Rectangle on the ground: centre, direction of its long axis in degrees from north, and size. */
export type Strip = { x: number; z: number; heading: number; length: number; width: number }
export type Building = Strip & { height: number; kind: 'terminal' | 'hangar' | 'tower' }
/** Parking spot. Heading is in radians. */
export type Stand = { x: number; z: number; heading: number }

export type Airport = {
  name: string
  /** Three-letter code shown on the navigation display. */
  code: string
  kind: 'international' | 'regional' | 'airstrip'
  x: number
  z: number
  elevation: number
  /** The first runway is the main one. */
  runways: Strip[]
  /** The taxiway beside the main runway comes first, then the links, exits, and stubs. */
  taxiways: Strip[]
  aprons: Strip[]
  /** Asphalt beside the taxiways: holding bays by the runway ends, and turning pads. */
  pads: Strip[]
  /**
   * Where a taxiing aircraft stops short of a runway: a short strip across the taxiway that
   * points at the runway it guards.
   */
  holds: Strip[]
  /** Yellow lines to steer along, each a run of points: from every stand to the runways. */
  guides: { x: number; z: number }[][]
  buildings: Building[]
  /** Stands at the terminal for airliners, and on the ramp by the hangars for everything else. */
  gates: Stand[]
  ramps: Stand[]
  /** Levelled ground around the terminal, apron, and hangars. */
  grounds: Strip
  /** Everything belonging to the airport lies within this distance of its centre. */
  reach: number
}

/** `home` is the code of the airport the city's road leads to. */
export type City = Strip & { name: string; home: string; elevation: number }

const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const radians = (degrees: number) => (degrees * Math.PI) / 180

/** Natural terrain height before airports and cities are levelled. */
function naturalHeight(x: number, z: number) {
  // Bend the coastline so the islands get bays and headlands
  const warpX = x + 1700 * fbm(x * 0.00015 + 11.3, z * 0.00015 - 4.1, 3, 11)
  const warpZ = z + 1700 * fbm(x * 0.00015 - 7.7, z * 0.00015 + 2.9, 3, 23)
  let land = 0
  for (const isle of ISLES) {
    const reach = Math.hypot(warpX - isle.x, warpZ - isle.z) / isle.radius
    land = Math.max(land, 1 - smoothstep(0.5, 1.1, reach))
  }
  // Open sea: skip the costly hill and mountain noise
  if (land === 0) return SEABED
  const hills = fbm(x * 0.0006, z * 0.0006, 5, 37) * 0.5 + 0.5
  // Mountains gather into ranges, leaving plains and valleys between them
  const ranges = smoothstep(-0.25, 0.35, fbm(x * 0.00022 + 3.1, z * 0.00022 + 8.6, 2, 43))
  const peaks = ridged(x * 0.00026, z * 0.00026, 5, 51)
  return SEABED + land * 70 + land * hills * 70 + land ** 3 * ranges * peaks ** 2.5 * 1500
}

/** Converts a world position to distances along and to the right of a strip's long axis. */
export function toStrip(strip: Strip, x: number, z: number) {
  const angle = radians(strip.heading)
  const dx = x - strip.x
  const dz = z - strip.z
  return {
    along: dx * Math.sin(angle) - dz * Math.cos(angle),
    across: dx * Math.cos(angle) + dz * Math.sin(angle)
  }
}

/** Converts distances along and to the right of a strip's long axis back to a world position. */
export function fromStrip(strip: Strip, along: number, across: number) {
  const angle = radians(strip.heading)
  return {
    x: strip.x + along * Math.sin(angle) + across * Math.cos(angle),
    z: strip.z - along * Math.cos(angle) + across * Math.sin(angle)
  }
}

/** Distance in metres from a point to the edge of a strip, 0 inside it. */
export function outside(strip: Strip, x: number, z: number) {
  const { along, across } = toStrip(strip, x, z)
  return Math.hypot(
    Math.max(Math.abs(along) - strip.length / 2, 0),
    Math.max(Math.abs(across) - strip.width / 2, 0)
  )
}

type AirportPlan = Strip & {
  name: string
  code: string
  kind: Airport['kind']
  /** 1 puts the terminal on the right of the runway heading, -1 on the left. */
  side: 1 | -1
  /**
   * A second runway on the far side from the terminal. It starts `gap` metres from the main
   * runway's centreline, opposite the middle link, and runs away at `heading` degrees to it.
   */
  second?: { heading: number; length: number; width: number; gap: number }
}

/**
 * Sizes that set out each kind of airport, measured from the main runway's centreline. The
 * apron starts at the far edge of the taxiway, or at `apron.from` where there is none.
 */
const LAYOUTS = {
  international: {
    taxiway: 190,
    lane: 26,
    apron: { from: 203, to: 380, half: 380 },
    // The line aircraft follow along the apron, behind the parked tails
    taxilane: 251,
    terminal: { across: 425, length: 460, depth: 60, height: 17 },
    gates: { across: 345, spacing: 85, count: 7 },
    hangars: { along: 560, across: 345, spacing: 90, count: 3, length: 70, depth: 55, height: 19 },
    ramp: 250,
    tower: { along: -330, across: 430, height: 48 },
    edge: 520
  },
  regional: {
    taxiway: 120,
    lane: 18,
    apron: { from: 129, to: 240, half: 170 },
    taxilane: 160,
    terminal: { across: 272, length: 130, depth: 34, height: 10 },
    gates: { across: 215, spacing: 80, count: 3 },
    hangars: { along: 270, across: 220, spacing: 60, count: 2, length: 44, depth: 38, height: 12 },
    ramp: 165,
    tower: { along: -120, across: 275, height: 24 },
    edge: 340
  },
  airstrip: {
    taxiway: 0,
    lane: 12,
    apron: { from: 55, to: 125, half: 45 },
    taxilane: 0,
    terminal: { across: 0, length: 0, depth: 0, height: 0 },
    gates: { across: 92, spacing: 30, count: 1 },
    hangars: { along: 0, across: 132, spacing: 0, count: 1, length: 32, depth: 26, height: 9 },
    ramp: 92,
    tower: { along: 0, across: 0, height: 0 },
    edge: 200
  }
}

/** A point on an airport: metres along its main runway, and toward its terminal. */
type Local = [along: number, toward: number]

/** Metres from a runway's centreline to where aircraft hold short of it. */
export const holdDistance = (runway: Strip) => runway.width / 2 + (runway.width > 45 ? 45 : 30)

// High-speed exits leave the runway at this angle, about this far past the threshold
const EXIT_ANGLE = radians(30)
const EXIT_AFTER = 2000
// Radius of the guide line where it peels off the runway into an exit, and where it joins
// the taxiway
const EXIT_TURN = 150
const EXIT_JOIN = 70

/**
 * Points along a path through `corners`, with each inner corner rounded off to its radius
 * in `radii`, the way a taxi line curves from one taxiway onto the next.
 */
function rounded(corners: Local[], radii: number[]): Local[] {
  const path: Local[] = [corners[0]]
  for (let i = 1; i < corners.length - 1; i++) {
    const [before, corner, after] = [corners[i - 1], corners[i], corners[i + 1]]
    const inLength = Math.hypot(corner[0] - before[0], corner[1] - before[1])
    const outLength = Math.hypot(after[0] - corner[0], after[1] - corner[1])
    const inward = [(corner[0] - before[0]) / inLength, (corner[1] - before[1]) / inLength]
    const outward = [(after[0] - corner[0]) / outLength, (after[1] - corner[1]) / outLength]
    const cross = inward[0] * outward[1] - inward[1] * outward[0]
    const bend = Math.acos(
      Math.min(1, Math.max(-1, inward[0] * outward[0] + inward[1] * outward[1]))
    )
    if (bend < 0.01) {
      path.push(corner)
      continue
    }
    // The curve starts and ends this far from the corner, and never past either neighbour
    const run = Math.min(radii[i - 1] * Math.tan(bend / 2), inLength, outLength)
    const radius = run / Math.tan(bend / 2)
    const turn = Math.sign(cross)
    const centre = [
      corner[0] - inward[0] * run - inward[1] * radius * turn,
      corner[1] - inward[1] * run + inward[0] * radius * turn
    ]
    const from = Math.atan2(
      corner[1] - inward[1] * run - centre[1],
      corner[0] - inward[0] * run - centre[0]
    )
    const steps = Math.max(2, Math.ceil(bend / 0.1))
    for (let step = 0; step <= steps; step++) {
      const angle = from + (turn * bend * step) / steps
      path.push([centre[0] + Math.cos(angle) * radius, centre[1] + Math.sin(angle) * radius])
    }
  }
  path.push(corners[corners.length - 1])
  return path
}

/**
 * Sets out an airport around its main runway the way real ones are: a taxiway beside the
 * runway with a link and a holding bay at each end, a middle link, and angled high-speed
 * exits; an apron behind it with a taxi lane and a curved lead-in line to every stand; and
 * hangars with their own apron. An airstrip gets a stub to a small apron and a turning pad
 * at each end of its runway.
 */
function layoutAirport(plan: AirportPlan): Airport {
  const layout = LAYOUTS[plan.kind]
  const { side } = plan
  const { lane, taxiway: beside } = layout
  const half = plan.length / 2
  const at = ([along, toward]: Local) => fromStrip(plan, along, toward * side)
  /** Strip placed by distances along and toward the terminal, pointing along or across. */
  const strip = (
    along: number,
    toward: number,
    length: number,
    width: number,
    crosswise = false
  ): Strip => ({
    ...at([along, toward]),
    heading: plan.heading + (crosswise ? 90 : 0),
    length,
    width
  })
  /** Strip running from one point to another. */
  const run = (from: Local, to: Local, width: number): Strip => {
    const [a, b] = [at(from), at(to)]
    return {
      x: (a.x + b.x) / 2,
      z: (a.z + b.z) / 2,
      heading: (Math.atan2(b.x - a.x, a.z - b.z) * 180) / Math.PI,
      length: Math.hypot(b.x - a.x, b.z - a.z),
      width
    }
  }
  const stand = (along: number, toward: number, facing: number): Stand => ({
    ...at([along, toward]),
    heading: radians(plan.heading + facing * side)
  })

  const runways: Strip[] = [
    { x: plan.x, z: plan.z, heading: plan.heading, length: plan.length, width: plan.width }
  ]
  const taxiways: Strip[] = []
  const pads: Strip[] = []
  const holds: Strip[] = []
  const lines: Local[][] = []
  const hold = holdDistance(plan)
  /** A hold line across a taxiway that meets the main runway square on, at `along`. */
  const holdAt = (along: number, toward = 1) =>
    holds.push(run([along, (hold + 2) * toward], [along, (hold - 2) * toward], lane))
  // Radius of the guide line through a square junction
  const turn = lane * 1.4

  if (beside > 0) {
    taxiways.push(strip(0, beside, plan.length, lane))
    const ends = half - lane / 2
    lines.push([
      [-ends + turn * 2, beside],
      [ends - turn * 2, beside]
    ])
    for (const end of [-1, 1]) {
      // A link at each end, where departures line up, with a bay to hold or pass in
      taxiways.push(strip(end * ends, beside / 2, beside + lane, lane, true))
      const inward = end * (ends - turn * 2)
      lines.push(
        rounded(
          [
            [inward, beside],
            [end * ends, beside],
            [end * ends, 0],
            [inward, 0]
          ],
          [turn, turn]
        )
      )
      holdAt(end * ends)
      const bay = lane * 2.1
      const deep = beside - lane / 2 - hold - 6
      pads.push(strip(end * (ends - lane / 2 - bay / 2), hold + 6 + deep / 2, bay, deep))
    }
    // The middle link, which runs on into the apron
    taxiways.push(strip(0, beside / 2, beside + lane, lane, true))
    holdAt(0)
    for (const way of [-1, 1]) {
      lines.push(
        rounded(
          [
            [way * turn * 2, beside],
            [0, beside],
            [0, beside / 2]
          ],
          [turn]
        ),
        rounded(
          [
            [0, beside / 2],
            [0, 0],
            [way * turn * 2, 0]
          ],
          [turn]
        )
      )
    }
    if (plan.kind === 'international') {
      // One high-speed exit for each landing direction, angled the way the landing rolls
      for (const way of [-1, 1]) {
        const exit = way * (Math.min(EXIT_AFTER, plan.length * 0.62) - half)
        const join = exit + (way * beside) / Math.tan(EXIT_ANGLE)
        const along = (toward: number): Local => [
          exit + (way * toward) / Math.tan(EXIT_ANGLE),
          toward
        ]
        taxiways.push(run([exit, 0], [join, beside], lane))
        lines.push(
          rounded(
            [
              [exit - way * EXIT_TURN * Math.tan(EXIT_ANGLE / 2), 0],
              [exit, 0],
              [join, beside],
              [join + way * EXIT_JOIN * Math.tan(EXIT_ANGLE / 2), beside]
            ],
            [EXIT_TURN, EXIT_JOIN]
          )
        )
        holds.push(run(along(hold + 2), along(hold - 2), lane))
      }
    }
  }

  const second = plan.second
  if (second) {
    // The second runway starts across the main one from the middle link
    const course = radians(plan.heading + second.heading)
    const start = at([0, -second.gap])
    runways.push({
      x: start.x + (Math.sin(course) * second.length) / 2,
      z: start.z - (Math.cos(course) * second.length) / 2,
      heading: plan.heading + second.heading,
      length: second.length,
      width: second.width
    })
    const reach = second.gap + 20
    taxiways.push(strip(0, -reach / 2, reach, lane, true))
    holdAt(0, -1)
    const turning = radians(second.heading)
    lines.push(
      rounded(
        [
          [0, 0],
          [0, -second.gap],
          [Math.cos(turning) * 90, -second.gap + Math.sin(turning) * side * 90]
        ],
        [turn]
      )
    )
    // With no taxiway of its own, it needs room to turn round at the far end
    const [runway] = runways.slice(-1)
    pads.push({
      ...fromStrip(runway, runway.length / 2 - 40, side * (runway.width / 2 + 13)),
      heading: runway.heading,
      length: 80,
      width: 26
    })
  }

  const { apron } = layout
  const aprons = [strip(0, (apron.from + apron.to) / 2, apron.half * 2, apron.to - apron.from)]
  const buildings: Building[] = []
  const gates: Stand[] = []
  const ramps: Stand[] = []
  const gateAlong = (i: number) => (i - (layout.gates.count - 1) / 2) * layout.gates.spacing
  for (let i = 0; i < layout.gates.count; i++) {
    // Airliners park nose-in at the terminal and push back to leave
    gates.push(stand(gateAlong(i), layout.gates.across, plan.kind === 'airstrip' ? -90 : 90))
  }
  if (beside > 0) {
    const { taxilane } = layout
    // The taxi lane runs the length of the apron and joins the taxiway at both ends and in
    // the middle, where the link comes through
    const ends = apron.half - 45
    const bend = Math.min(turn, (taxilane - beside) / 2 - 1)
    lines.push([
      [-ends + bend * 2, taxilane],
      [ends - bend * 2, taxilane]
    ])
    for (const way of [-1, 1]) {
      lines.push(
        rounded(
          [
            [way * (ends + bend * 3), beside],
            [way * ends, beside],
            [way * ends, taxilane],
            [way * (ends - bend * 2), taxilane]
          ],
          [bend, bend]
        ),
        rounded(
          [
            [0, beside / 2],
            [0, taxilane],
            [way * bend * 2, taxilane]
          ],
          [bend]
        )
      )
      // A lead-in line curves off the taxi lane to each gate from both directions
      for (let i = 0; i < layout.gates.count; i++) {
        lines.push(
          rounded(
            [
              [gateAlong(i) + way * 40, taxilane],
              [gateAlong(i), taxilane],
              [gateAlong(i), layout.gates.across]
            ],
            [18]
          )
        )
      }
    }
  } else {
    // An airstrip: a stub from the runway to the apron, and room to turn round at each end
    taxiways.push(strip(0, apron.from / 2, apron.from, lane, true))
    holdAt(0)
    for (const way of [-1, 1]) {
      lines.push(
        rounded(
          [
            [0, layout.gates.across],
            [0, 0],
            [way * 50, 0]
          ],
          [22]
        )
      )
      pads.push(strip(way * (half - 30), plan.width / 2 + 9, 60, 18))
    }
  }
  if (layout.terminal.length > 0) {
    const { terminal, tower } = layout
    buildings.push({
      ...strip(0, terminal.across, terminal.length, terminal.depth),
      height: terminal.height,
      kind: 'terminal'
    })
    buildings.push({
      ...strip(tower.along, tower.across, 11, 11),
      height: tower.height,
      kind: 'tower'
    })
  }
  const { hangars } = layout
  if (hangars.along > 0) {
    const span = hangars.spacing * (hangars.count - 1) + hangars.length + 60
    const middle = hangars.along + (hangars.count - 1) * hangars.spacing * 0.5
    aprons.push(strip(middle, (apron.from + hangars.across) / 2, span, hangars.across - apron.from))
  }
  for (let i = 0; i < hangars.count; i++) {
    const along = hangars.along + i * hangars.spacing
    buildings.push({
      ...strip(along, hangars.across + hangars.depth / 2, hangars.length, hangars.depth),
      height: hangars.height,
      kind: 'hangar'
    })
    // Light aircraft and fighters park in front of the hangars, pointing at the taxiway
    ramps.push(stand(along, layout.ramp, -90))
    if (beside === 0) continue
    // Each rolls straight out and curves onto the taxiway either way
    for (const way of [-1, 1]) {
      lines.push(
        rounded(
          [
            [along, layout.ramp],
            [along, beside],
            [along + way * turn * 2, beside]
          ],
          [turn * 0.8]
        )
      )
    }
  }

  const farthest = runways.map(
    runway => Math.hypot(runway.x - plan.x, runway.z - plan.z) + runway.length / 2
  )
  return {
    name: plan.name,
    code: plan.code,
    kind: plan.kind,
    x: plan.x,
    z: plan.z,
    elevation: Math.round(Math.max(naturalHeight(plan.x, plan.z), 12)),
    runways,
    taxiways,
    aprons,
    pads,
    holds,
    guides: lines.map(line => line.map(at)),
    buildings,
    gates,
    ramps,
    grounds: strip(
      hangars.along / 2,
      (layout.edge - 80) / 2,
      plan.length * 0.5 + hangars.along + 300,
      layout.edge + 80
    ),
    reach: Math.max(...farthest) + 900
  }
}

/** The first airport is the home base where flights start. */
export const AIRPORTS: Airport[] = [
  layoutAirport({
    name: 'Coral Bay International',
    code: 'CBI',
    kind: 'international',
    x: 1300,
    z: -4900,
    heading: 90,
    length: 3400,
    width: 60,
    side: -1,
    second: { heading: 50, length: 2240, width: 45, gap: 150 }
  }),
  layoutAirport({
    name: 'Port Azure International',
    code: 'PAZ',
    kind: 'international',
    x: -3300,
    z: 2600,
    heading: 0,
    length: 3000,
    width: 60,
    side: -1
  }),
  layoutAirport({
    name: 'Ridge Field',
    code: 'RDG',
    kind: 'regional',
    x: 6800,
    z: -1700,
    heading: 70,
    length: 1800,
    width: 40,
    side: 1
  }),
  layoutAirport({
    name: 'Skerry Island',
    code: 'SKY',
    kind: 'regional',
    x: 13_000,
    z: -2300,
    heading: 85,
    length: 1500,
    width: 36,
    side: -1
  }),
  layoutAirport({
    name: 'Mango Creek',
    code: 'MGC',
    kind: 'airstrip',
    x: -1200,
    z: 6800,
    heading: 100,
    length: 1000,
    width: 24,
    side: -1
  }),
  layoutAirport({
    name: 'Southwind',
    code: 'SWD',
    kind: 'airstrip',
    x: -10_000,
    z: 10_700,
    heading: 90,
    length: 1100,
    width: 24,
    side: 1
  }),
  layoutAirport({
    name: 'Eastmark International',
    code: 'EMK',
    kind: 'international',
    x: 33_500,
    z: 15_500,
    heading: 150,
    length: 3000,
    width: 60,
    side: -1
  }),
  layoutAirport({
    name: 'Northgate International',
    code: 'NGT',
    kind: 'international',
    x: -23_500,
    z: -31_500,
    heading: 45,
    length: 3000,
    width: 60,
    side: 1
  }),
  layoutAirport({
    name: 'Cape Verity',
    code: 'CVY',
    kind: 'regional',
    x: 11_000,
    z: 37_000,
    heading: 105,
    length: 1800,
    width: 40,
    side: 1
  }),
  layoutAirport({
    name: 'Saltmarsh',
    code: 'SMH',
    kind: 'regional',
    x: -30_500,
    z: 32_500,
    heading: 165,
    length: 1800,
    width: 40,
    side: 1
  }),
  layoutAirport({
    name: 'Lantern Rock',
    code: 'LRK',
    kind: 'airstrip',
    x: -37_000,
    z: -4500,
    heading: 135,
    length: 1100,
    width: 24,
    side: 1
  }),
  layoutAirport({
    name: 'Gull Point',
    code: 'GPT',
    kind: 'airstrip',
    x: 29_000,
    z: -31_500,
    heading: 90,
    length: 1100,
    width: 24,
    side: -1
  })
]

/** Where a city sits: its distance from the main runway, its shift along it, and its size. */
type CityPlan = { away: number; shift: number; length: number; width: number }

/** Lays a city out on the terminal side of an airport's main runway, on its flattest ground. */
function cityBeside(name: string, home: string, plan: CityPlan): City {
  const airport = AIRPORTS.find(candidate => candidate.code === home)
  if (!airport) throw new Error(`City ${name} needs airport ${home}, which does not exist`)
  const runway = airport.runways[0]
  // The terminal stands on the same side as the middle of the airport grounds
  const side = Math.sign(toStrip(runway, airport.grounds.x, airport.grounds.z).across)
  const { x, z } = fromStrip(runway, plan.shift, side * plan.away)
  const { length, width } = plan
  const city = { x, z, heading: runway.heading, length, width }
  // Level the city at the middle of the ground it covers, so cuts and fills stay small
  const heights: number[] = []
  for (let i = -5; i <= 5; i++) {
    for (let j = -5; j <= 5; j++) {
      const spot = fromStrip(city, (i / 10) * length, (j / 10) * width)
      heights.push(naturalHeight(spot.x, spot.z))
    }
  }
  heights.sort((a, b) => a - b)
  const elevation = Math.round(Math.max(heights[heights.length >> 1], 10))
  return { name, home, ...city, elevation }
}

/**
 * Cities on street grids beside the larger airports. Each sits on the flattest nearby
 * ground that keeps clear of the airport and the approach paths of its runways.
 */
export const CITIES: City[] = [
  cityBeside('Coral Bay', 'CBI', { away: 2800, shift: 900, length: 3000, width: 1000 }),
  cityBeside('Port Azure', 'PAZ', { away: 2200, shift: -1200, length: 1800, width: 1000 }),
  cityBeside('Eastmark', 'EMK', { away: 1800, shift: -600, length: 1800, width: 1600 }),
  cityBeside('Northgate', 'NGT', { away: 1800, shift: 1200, length: 1800, width: 1600 }),
  cityBeside('Verity', 'CVY', { away: 1600, shift: -300, length: 1800, width: 1600 })
]

const DEMOLITION_CITY = CITIES.find(city => city.name === 'Port Azure') ?? CITIES[1]

/**
 * The demolition site: a fenced lot of bare earth 250 m past the north end of Port Azure,
 * where a half-built tower has stood empty for years. It runs along the city's axes, and
 * trees and houses keep off it.
 */
export const DEMOLITION_GROUNDS: Strip = {
  ...fromStrip(DEMOLITION_CITY, 1150, 450),
  heading: DEMOLITION_CITY.heading,
  length: 240,
  width: 240
}

/**
 * Bombing range on the quiet east side of Gull Point: a level, cleared circle of bare
 * earth well away from the airstrip and any houses, where the B-2 missions drop.
 */
export const RANGE = {
  name: 'Gull Point Range',
  x: 31_750,
  z: -31_250,
  /** Radius of the level ground, which blends into the hills over the next 450 m. */
  radius: 650,
  elevation: Math.round(naturalHeight(31_750, -31_250))
}

/**
 * The launch complex on the east coast of the eastern island, on the equator so a rocket
 * flying due east reaches the station's orbit. Falcon 9 stands on its mount in the middle.
 */
export const LAUNCH_SITE = {
  name: 'Launch Complex 1',
  x: 40_000,
  z: 13_000,
  /** Radius of the level concrete apron, which blends into the land over the next 350 m. */
  radius: 260,
  elevation: Math.max(6, Math.round(naturalHeight(40_000, 13_000)))
}

/** 1 on the level ground of the launch complex, fading to 0 over the 350 m around it. */
function launchBlend(x: number, z: number) {
  const distance = Math.hypot(x - LAUNCH_SITE.x, z - LAUNCH_SITE.z)
  return 1 - smoothstep(LAUNCH_SITE.radius, LAUNCH_SITE.radius + 350, distance)
}

/** 1 on the level ground of the bombing range, fading to 0 over the 450 m around it. */
function rangeBlend(x: number, z: number) {
  return 1 - smoothstep(RANGE.radius, RANGE.radius + 450, Math.hypot(x - RANGE.x, z - RANGE.z))
}

/** 1 on ground that an airport levels, fading to 0 over the surrounding 450 m. */
function airportBlend(airport: Airport, x: number, z: number) {
  if (Math.hypot(x - airport.x, z - airport.z) > airport.reach + 600) return 0
  let nearest = outside(airport.grounds, x, z) - 60
  for (const runway of airport.runways) {
    const { along, across } = toStrip(runway, x, z)
    nearest = Math.min(
      nearest,
      Math.hypot(
        Math.max(Math.abs(along) - runway.length / 2 - 200, 0),
        Math.max(Math.abs(across) - 170, 0)
      )
    )
  }
  return 1 - smoothstep(0, 450, nearest)
}

// Hills are lowered this far past each runway end, in metres
const APPROACH_CLEARING = 7500

/** Lowers hills under the approach paths so both ends of every runway stay usable. */
function clearApproach(airport: Airport, x: number, z: number, height: number) {
  let cleared = height
  for (const runway of airport.runways) {
    const { along, across } = toStrip(runway, x, z)
    const overrun = Math.abs(along) - runway.length / 2
    if (overrun <= 0 || overrun > APPROACH_CLEARING) continue
    const ceiling = airport.elevation + 3 + overrun * 0.035
    if (cleared > ceiling) {
      // The cut narrows and fades out toward its far end, so no cliff is left behind
      const width = 1 - smoothstep(120, 400, Math.abs(across))
      const fade = 1 - smoothstep(APPROACH_CLEARING - 1500, APPROACH_CLEARING, overrun)
      cleared = lerp(cleared, ceiling, width * fade)
    }
  }
  return cleared
}

function buildHeights() {
  const heights = new Float32Array((GRID + 1) * (GRID + 1))
  for (let j = 0; j <= GRID; j++) {
    for (let i = 0; i <= GRID; i++) {
      const x = i * CELL - HALF
      const z = j * CELL - HALF
      let height = naturalHeight(x, z)
      for (const city of CITIES) {
        height = lerp(height, city.elevation, 1 - smoothstep(0, 350, outside(city, x, z)))
      }
      height = lerp(height, RANGE.elevation, rangeBlend(x, z))
      height = lerp(height, LAUNCH_SITE.elevation, launchBlend(x, z))
      for (const airport of AIRPORTS) {
        if (Math.hypot(x - airport.x, z - airport.z) > airport.reach + APPROACH_CLEARING) continue
        height = clearApproach(airport, x, z, height)
        height = lerp(height, airport.elevation, airportBlend(airport, x, z))
      }
      heights[j * (GRID + 1) + i] = height
    }
  }
  return heights
}

/** Terrain heights at grid corners, row by row from the north-west corner. */
export const HEIGHTS = buildHeights()

/** Terrain height in metres. Matches the triangles of the rendered terrain. */
export function heightAt(x: number, z: number) {
  const gx = (x + HALF) / CELL
  const gz = (z + HALF) / CELL
  if (gx < 0 || gz < 0 || gx >= GRID || gz >= GRID) return SEABED
  const i = Math.floor(gx)
  const j = Math.floor(gz)
  const fx = gx - i
  const fz = gz - j
  const row = j * (GRID + 1) + i
  const h10 = HEIGHTS[row + 1]
  const h01 = HEIGHTS[row + GRID + 1]
  if (fx + fz <= 1) {
    const h00 = HEIGHTS[row]
    return h00 + (h10 - h00) * fx + (h01 - h00) * fz
  }
  const h11 = HEIGHTS[row + GRID + 2]
  return h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz)
}

/** True on any runway, taxiway, or apron. */
export function isPaved(x: number, z: number) {
  for (const airport of AIRPORTS) {
    if (Math.hypot(x - airport.x, z - airport.z) > airport.reach) continue
    for (const group of [airport.runways, airport.taxiways, airport.aprons, airport.pads]) {
      for (const strip of group) if (outside(strip, x, z) === 0) return true
    }
  }
  return false
}

/**
 * A solid box whose flat top is ground you can land on, such as a roof or a ship's deck.
 * Heights are metres above sea level. `part` tells the renderer what to draw.
 */
export type Deck = Strip & {
  base: number
  top: number
  part:
    | 'tower'
    | 'wing'
    | 'hull'
    | 'bow'
    | 'bridge'
    | 'helideck'
    | 'deck'
    | 'module'
    | 'quarters'
    | 'block'
}

/** Upright cylinder that is solid but no place to land, such as a platform leg or a mast. */
export type Post = {
  x: number
  z: number
  base: number
  top: number
  radius: number
  part: 'leg' | 'mast' | 'derrick' | 'flare'
}

/**
 * A building, ship, or platform made of decks and posts. `heading` is in degrees from north
 * and sets the axes its parts are laid out on. Every part lies within `reach` of its centre.
 */
export type Structure = {
  kind: 'hospital' | 'ship' | 'platform' | 'condemned'
  name: string
  x: number
  z: number
  heading: number
  reach: number
  decks: Deck[]
  posts: Post[]
}

/** Adds decks and posts to a structure by their distances along and across its axes. */
function layOut(frame: Omit<Structure, 'decks' | 'posts'>) {
  const axes: Strip = { ...frame, length: 0, width: 0 }
  const structure: Structure = { ...frame, decks: [], posts: [] }
  return {
    structure,
    deck(
      along: number,
      across: number,
      size: [length: number, width: number],
      base: number,
      top: number,
      part: Deck['part']
    ) {
      const [length, width] = size
      structure.decks.push({
        ...fromStrip(axes, along, across),
        heading: frame.heading,
        length,
        width,
        base,
        top,
        part
      })
    },
    post(
      along: number,
      across: number,
      radius: number,
      base: number,
      top: number,
      part: Post['part']
    ) {
      structure.posts.push({ ...fromStrip(axes, along, across), base, top, radius, part })
    }
  }
}

const HOSPITAL_CITY = CITIES.find(city => city.name === 'Coral Bay') ?? CITIES[0]

/**
 * The hospital grounds: one city block on the seaward edge of Coral Bay, among low houses,
 * 400 m from the shore. The city leaves the block empty for the hospital.
 */
export const HOSPITAL_GROUNDS: Strip = {
  ...fromStrip(HOSPITAL_CITY, 1147, -394),
  heading: HOSPITAL_CITY.heading,
  length: 86,
  width: 66
}

/** Ten-storey hospital tower with a helipad on its roof, and a four-storey wing beside it. */
function buildHospital() {
  const { x, z, heading } = HOSPITAL_GROUNDS
  const site = layOut({ kind: 'hospital', name: 'Coral Bay Hospital', x, z, heading, reach: 50 })
  // Stand on the lowest corner of the grounds, so no wall floats above a dip
  let base = heightAt(x, z)
  for (const [along, across] of [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1]
  ]) {
    const corner = fromStrip(HOSPITAL_GROUNDS, along * 43, across * 33)
    base = Math.min(base, heightAt(corner.x, corner.z))
  }
  base -= 0.5
  site.deck(-9, -8, [52, 40], base, base + 36, 'tower')
  site.deck(28, 1, [22, 54], base, base + 14, 'wing')
  return site.structure
}

/** Rescue ship at anchor 2.6 km off Coral Bay, its helideck raised over the stern. */
function buildShip() {
  const site = layOut({
    kind: 'ship',
    name: 'Rescue Ship Petrel',
    x: 3400,
    z: -11_000,
    heading: 300,
    reach: 50
  })
  // The bow points along the heading. The hull narrows to a point over its last 16 m.
  site.deck(-8, 0, [76, 16], 0, 7, 'hull')
  site.deck(38, 0, [16, 9], 0, 7, 'bow')
  site.deck(17, 0, [22, 13], 7, 17, 'bridge')
  site.deck(-33, 0, [26, 20], 7, 12, 'helideck')
  site.post(20, 0, 0.8, 17, 27, 'mast')
  return site.structure
}

/** Gas platform on four legs 11 km out to sea, with its helideck over the living quarters. */
function buildPlatform() {
  const site = layOut({
    kind: 'platform',
    name: 'Coral Bank Platform',
    x: 3500,
    z: -20_000,
    heading: 30,
    reach: 45
  })
  site.deck(0, 0, [40, 32], 22, 26, 'deck')
  site.deck(8, -5, [20, 18], 26, 34, 'module')
  site.deck(-12, 0, [12, 24], 26, 34, 'quarters')
  // The helideck reaches 15 m past the end of the main deck, clear of the derrick and flare
  site.deck(-22, 0, [26, 26], 34, 37, 'helideck')
  for (const along of [-15, 15]) {
    for (const across of [-12, 12]) site.post(along, across, 1.8, 0, 22, 'leg')
  }
  site.post(12, 10, 4.5, 26, 62, 'derrick')
  site.post(17, -13, 1.2, 26, 56, 'flare')
  return site.structure
}

/**
 * Each block of the condemned tower: half its side in metres, and the heights of its floor
 * and roof above the ground. Each block steps back from the one below, leaving a terrace.
 */
export const CONDEMNED_BLOCKS: [half: number, base: number, top: number][] = [
  [42, 0, 33],
  [26, 33, 75],
  [10, 75, 105]
]

/**
 * Azure Heights, the half-built tower in the middle of the demolition site: three blocks of
 * bare concrete. Its terraces and roof are solid ground, like any deck.
 */
function buildCondemned() {
  const { x, z, heading } = DEMOLITION_GROUNDS
  const [[foot]] = CONDEMNED_BLOCKS
  const site = layOut({ kind: 'condemned', name: 'Azure Heights', x, z, heading, reach: 62 })
  // Stand on the lowest corner, so no wall floats above a dip
  let base = heightAt(x, z)
  for (const [along, across] of [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1]
  ]) {
    const corner = fromStrip(DEMOLITION_GROUNDS, along * foot, across * foot)
    base = Math.min(base, heightAt(corner.x, corner.z))
  }
  base -= 0.5
  for (const [half, from, to] of CONDEMNED_BLOCKS) {
    site.deck(0, 0, [half * 2, half * 2], base + from, base + to, 'block')
  }
  return site.structure
}

export const HOSPITAL = buildHospital()
export const RESCUE_SHIP = buildShip()
export const PLATFORM = buildPlatform()
export const CONDEMNED = buildCondemned()
/** Structures whose decks are ground for the flight model. */
export const STRUCTURES = [HOSPITAL, RESCUE_SHIP, PLATFORM, CONDEMNED]

/** Each structure's decks with their axes worked out ahead, for lookups every physics step. */
const DECK_SITES = STRUCTURES.map(structure => ({
  x: structure.x,
  z: structure.z,
  reachSquared: structure.reach ** 2,
  decks: structure.decks.map(deck => ({
    x: deck.x,
    z: deck.z,
    top: deck.top,
    sin: Math.sin(radians(deck.heading)),
    cos: Math.cos(radians(deck.heading)),
    halfLength: deck.length / 2,
    halfWidth: deck.width / 2
  }))
}))

/** Height of the highest deck over a point in metres, or -Infinity away from every structure. */
export function deckTopAt(x: number, z: number) {
  let top = Number.NEGATIVE_INFINITY
  for (const site of DECK_SITES) {
    if ((x - site.x) ** 2 + (z - site.z) ** 2 > site.reachSquared) continue
    for (const deck of site.decks) {
      if (deck.top <= top) continue
      const dx = x - deck.x
      const dz = z - deck.z
      if (Math.abs(dx * deck.sin - dz * deck.cos) > deck.halfLength) continue
      if (Math.abs(dx * deck.cos + dz * deck.sin) > deck.halfWidth) continue
      top = deck.top
    }
  }
  return top
}

export type HelipadId = 'hospital' | 'ship' | 'platform' | `airport-${string}`

/** A marked landing pad. Missions find one by `id` with `helipad`. */
export type Helipad = {
  id: HelipadId
  name: string
  kind: 'rooftop' | 'ship' | 'platform' | 'ground'
  /** Centre of the pad. */
  x: number
  z: number
  /** Height of the pad surface above sea level, in metres. */
  elevation: number
  /** Direction the H faces, in degrees from north. The pad's square and the H line up with it. */
  heading: number
  /** Half the side of the marked square, in metres. The painted circle is two thirds as wide. */
  radius: number
  /** Code of the airport a ground pad stands at. */
  airport?: string
}

/** Pad on a structure's helideck or tower roof, centred on that deck. */
function deckPad(
  id: HelipadId,
  structure: Structure,
  kind: Helipad['kind'],
  radius: number
): Helipad {
  const deck = structure.decks.find(
    candidate => candidate.part === 'helideck' || candidate.part === 'tower'
  )
  if (!deck) throw new Error(`Helipad ${id} needs a deck on ${structure.name}, which has none`)
  return {
    id,
    name: structure.name,
    kind,
    x: deck.x,
    z: deck.z,
    elevation: deck.top,
    heading: structure.heading,
    radius
  }
}

// Gap between the end of the apron and the pad, by kind of airport
const PAD_GAP = { international: 100, regional: 70, airstrip: 50 }
const PAD_RADIUS = { international: 15, regional: 15, airstrip: 12 }

/**
 * Ground pad on the grass past the far end of the apron from the hangars, level with the
 * middle of the apron, so it keeps clear of the runways, taxiways, and parking stands.
 */
function airportPad(airport: Airport): Helipad {
  const runway = airport.runways[0]
  const layout = LAYOUTS[airport.kind]
  // The apron stands on the same side as the middle of the airport grounds
  const side = Math.sign(toStrip(runway, airport.grounds.x, airport.grounds.z).across)
  const { x, z } = fromStrip(
    runway,
    -(layout.apron.half + PAD_GAP[airport.kind]),
    (side * (layout.apron.from + layout.apron.to)) / 2
  )
  return {
    id: `airport-${airport.code.toLowerCase()}`,
    name: `${airport.name} Helipad`,
    kind: 'ground',
    x,
    z,
    elevation: heightAt(x, z),
    heading: runway.heading,
    radius: PAD_RADIUS[airport.kind],
    airport: airport.code
  }
}

/** Every helipad: the hospital roof, the rescue ship, the gas platform, and one per airport. */
export const HELIPADS: Helipad[] = [
  deckPad('hospital', HOSPITAL, 'rooftop', 13),
  deckPad('ship', RESCUE_SHIP, 'ship', 10),
  deckPad('platform', PLATFORM, 'platform', 13),
  ...AIRPORTS.map(airportPad)
]

/**
 * A place to refuel: a stand with a fuel truck beside it. `heading` is in radians, as for a
 * stand, and the truck parks `aside` metres to the right of it.
 */
export type FuelStand = { airport: string; x: number; z: number; heading: number; aside: number }

/** Stop within this many metres of a fuel stand, with the parking brake set, to refuel. */
export const FUEL_REACH = 15

/**
 * Every airport refuels at the stands its aircraft start from: the middle terminal gate for
 * airliners, the middle hangar stand for everything else, and its helipad.
 */
export const FUEL_STANDS: FuelStand[] = AIRPORTS.flatMap(airport => {
  const middle = (stands: Stand[]) => stands[Math.floor(stands.length / 2)]
  const stands: FuelStand[] = []
  const gate = airport.kind === 'airstrip' ? undefined : middle(airport.gates)
  if (gate) stands.push({ airport: airport.code, ...gate, aside: 30 })
  const ramp = middle(airport.ramps)
  if (ramp) stands.push({ airport: airport.code, ...ramp, aside: 14 })
  const pad = HELIPADS.find(candidate => candidate.airport === airport.code)
  if (pad) {
    const heading = (pad.heading * Math.PI) / 180
    stands.push({ airport: airport.code, x: pad.x, z: pad.z, heading, aside: pad.radius + 6 })
  }
  return stands
})

/** The helipad with this id. Throws for an id that names no pad. */
export function helipad(id: HelipadId) {
  const pad = HELIPADS.find(candidate => candidate.id === id)
  if (!pad) throw new Error(`Helipad ${id} does not exist, so nothing can fly to it`)
  return pad
}

const GROUND_PADS = HELIPADS.filter(pad => pad.kind === 'ground')

/** True on the hard surface of a ground pad or anywhere on a structure's decks. */
function onPad(x: number, z: number) {
  if (deckTopAt(x, z) > Number.NEGATIVE_INFINITY) return true
  for (const pad of GROUND_PADS) {
    // The square turns with the pad, so its corners reach the radius times root two
    const reach = pad.radius * Math.SQRT2
    if (Math.abs(x - pad.x) > reach || Math.abs(z - pad.z) > reach) continue
    const square = { ...pad, length: pad.radius * 2, width: pad.radius * 2 }
    if (outside(square, x, z) === 0) return true
  }
  return false
}

/** Ground height for the flight model: the terrain, or the top of a deck standing over it. */
function groundHeightAt(x: number, z: number) {
  return Math.max(heightAt(x, z), deckTopAt(x, z))
}

export function surfaceAt(x: number, z: number): Surface {
  if (isPaved(x, z) || onPad(x, z)) return 'runway'
  return heightAt(x, z) < 0 ? 'water' : 'grass'
}

/**
 * The ground the flight model lands on: the terrain plus the decks of the hospital, ship,
 * and platform. Use plain `heightAt` for the terrain alone.
 */
export const ISLAND_GROUND: Ground = { heightAt: groundHeightAt, surfaceAt }

/** Steepness of the terrain as rise over run. */
export function slopeAt(x: number, z: number) {
  const dx = heightAt(x + CELL, z) - heightAt(x - CELL, z)
  const dz = heightAt(x, z + CELL) - heightAt(x, z - CELL)
  return Math.hypot(dx, dz) / (2 * CELL)
}

/** Tree cover from 0 (open grass) to 1 (dense forest). */
export function forestAt(x: number, z: number) {
  return fbm(x * 0.0011 + 40, z * 0.0011 - 17, 3, 71) * 0.5 + 0.5
}

/**
 * True where trees and houses must not stand: airports, their approach paths, cities, the
 * demolition site, and the bombing range.
 */
export function isClearZone(x: number, z: number) {
  for (const city of CITIES) if (outside(city, x, z) < 60) return true
  if (outside(DEMOLITION_GROUNDS, x, z) < 50) return true
  if (Math.hypot(x - RANGE.x, z - RANGE.z) < RANGE.radius + 200) return true
  if (Math.hypot(x - LAUNCH_SITE.x, z - LAUNCH_SITE.z) < LAUNCH_SITE.radius + 250) return true
  for (const airport of AIRPORTS) {
    if (Math.hypot(x - airport.x, z - airport.z) > airport.reach + 1200) continue
    if (outside(airport.grounds, x, z) < 80) return true
    for (const runway of airport.runways) {
      const { along, across } = toStrip(runway, x, z)
      const overrun = Math.abs(along) - runway.length / 2
      if (overrun < 250 && Math.abs(across) < 260) return true
      if (overrun < 1800 && Math.abs(across) < 110) return true
    }
  }
  return false
}

type Rgb = [number, number, number]
const SAND: Rgb = [0.8, 0.75, 0.61]
const SEABED_SAND: Rgb = [0.45, 0.47, 0.4]
const MEADOW: Rgb = [0.36, 0.41, 0.22]
const LUSH: Rgb = [0.28, 0.38, 0.19]
const DRY_GRASS: Rgb = [0.53, 0.5, 0.31]
const DUNE_GRASS: Rgb = [0.56, 0.55, 0.36]
const MARSH: Rgb = [0.25, 0.31, 0.19]
const HEATH: Rgb = [0.39, 0.38, 0.24]
const TUNDRA: Rgb = [0.43, 0.4, 0.3]
const FOREST_FLOOR: Rgb = [0.17, 0.25, 0.13]
const FARMLAND: Rgb = [0.45, 0.46, 0.27]
const MOWN: Rgb = [0.36, 0.42, 0.22]
const SCREE: Rgb = [0.45, 0.42, 0.38]
const SNOW: Rgb = [0.93, 0.95, 0.98]
const RANGE_EARTH: Rgb = [0.5, 0.42, 0.31]
const CONCRETE: Rgb = [0.62, 0.61, 0.58]

function mix(out: Rgb, to: Rgb, t: number) {
  out[0] = lerp(out[0], to[0], t)
  out[1] = lerp(out[1], to[1], t)
  out[2] = lerp(out[2], to[2], t)
}

/** 1 on the kept grass of an airport or a city, fading to 0 over the ground around it. */
export function mownAt(x: number, z: number) {
  let mown = 0
  for (const airport of AIRPORTS) mown = Math.max(mown, airportBlend(airport, x, z))
  for (const city of CITIES) mown = Math.max(mown, 1 - smoothstep(0, 300, outside(city, x, z)))
  return mown
}

/** 1 on the bare ground of the bombing range, the launch complex, and the demolition site. */
export function bareAt(x: number, z: number) {
  return Math.max(
    rangeBlend(x, z),
    launchBlend(x, z),
    1 - smoothstep(0, 120, outside(DEMOLITION_GROUNDS, x, z))
  )
}

/**
 * Broad ground colour as sRGB values from 0 to 1, written into `out`. `farm` is the share
 * of the ground under crops, from 0 to 1. The terrain shader adds the fields, the forest
 * canopy, the beaches, fine detail, and bare rock on steep slopes.
 */
export function groundColor(x: number, z: number, out: Rgb, farm = 0) {
  const height = heightAt(x, z)
  if (height < 0) {
    out[0] = SAND[0]
    out[1] = SAND[1]
    out[2] = SAND[2]
    mix(out, SEABED_SAND, smoothstep(0, 25, -height))
    return
  }
  const patchy = fbm(x * 0.004, z * 0.004, 2, 91)
  // Rain gathers in the hollows and lowlands, and the wind dries the exposed uplands
  const moisture = fbm(x * 0.0009 - 9, z * 0.0009 + 31, 3, 83)
  const dryness = fbm(x * 0.0017 + 5, z * 0.0017 - 12, 3, 87)
  out[0] = MEADOW[0]
  out[1] = MEADOW[1]
  out[2] = MEADOW[2]
  mix(out, LUSH, smoothstep(0, 0.45, moisture) * 0.75)
  mix(out, DRY_GRASS, smoothstep(-0.1, 0.45, dryness - moisture * 0.5) * 0.62)
  // Reeds and dark, wet ground on the flats a little above the beaches
  const flat = 1 - smoothstep(0.015, 0.05, slopeAt(x, z))
  mix(out, MARSH, flat * smoothstep(0.05, 0.3, moisture) * (1 - smoothstep(9, 16, height)) * 0.8)
  // Pale, salt-dried grass behind the beaches
  mix(out, DUNE_GRASS, (1 - smoothstep(4, 9, height + patchy * 2)) * 0.7)
  // Rough heath above the meadows, then thin tundra below the scree
  mix(out, HEATH, smoothstep(110, 300, height + patchy * 50) * 0.8)
  mix(out, TUNDRA, smoothstep(380, 560, height + patchy * 60) * 0.85)
  mix(out, FARMLAND, farm * 0.9)
  mix(out, FOREST_FLOOR, smoothstep(0.36, 0.58, forestAt(x, z)) * (1 - farm))
  mix(out, MOWN, smoothstep(0.5, 0.9, mownAt(x, z)))
  // The range and the demolition site are bare, churned earth
  mix(out, RANGE_EARTH, smoothstep(0.75, 1, rangeBlend(x, z)) * (0.8 + patchy * 0.2))
  mix(out, CONCRETE, smoothstep(0.85, 1, launchBlend(x, z)))
  mix(
    out,
    RANGE_EARTH,
    (1 - smoothstep(0, 60, outside(DEMOLITION_GROUNDS, x, z))) * (0.7 + patchy * 0.2)
  )
  mix(out, SCREE, smoothstep(520, 720, height + patchy * 60))
  mix(out, SNOW, smoothstep(900, 1010, height + patchy * 50))
  mix(out, SAND, 1 - smoothstep(0.8, 2.4, height))
}
