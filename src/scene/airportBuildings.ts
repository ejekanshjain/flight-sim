import {
  BoxGeometry,
  type BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  Matrix4,
  MeshStandardMaterial
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import {
  AIRPORTS,
  type Airport,
  type Building,
  type CarPark,
  fromStrip,
  type Strip,
  toStrip
} from '../world/island'
import { seededRandom } from '../world/noise'
import { lightLevel, nightUniform } from './atmosphere'
import { painted } from './Scenery'

// Every part is built in its building's own frame: X across the building, toward the runway
// when `air` is 1 and away from it when -1, Y up from the ground, and Z along its length.

/** Solid parts, coloured per corner, and glass parts, whose texture coordinates are metres. */
type Parts = { solid: BufferGeometry[]; glass: BufferGeometry[] }

const CONCRETE = '#d6d3ca'
const TRIM = '#e6e4de'
const ROOF = '#7f868c'
const PLANT = '#aeb3b7'
const STEEL = '#bfc5c9'
// Each airport's hangars carry a band in one of these colours
const LIVERIES = ['#2d5f8f', '#a33b2e', '#2f7a5c', '#c98a1e']
const CAR_PAINTS = ['#e8e8e6', '#2b2d30', '#8d9399', '#a8322b', '#2f4f7a', '#c9c5b8', '#5a6066']

/** A painted box `w` across, `h` tall, and `l` long, standing on height `y` at `x`, `z`. */
function block(color: string, w: number, h: number, l: number, x: number, y: number, z: number) {
  return painted(new BoxGeometry(w, h, l).translate(x, y + h / 2, z), color)
}

/** A box of glass, with texture coordinates in metres so the panes keep their size. */
function glassBlock(w: number, h: number, l: number, x: number, y: number, z: number) {
  const box = new BoxGeometry(w, h, l).translate(x, y + h / 2, z)
  const uv = box.getAttribute('uv')
  // Four corners per face, in the order right, left, top, bottom, front, back
  const sizes = [
    [l, h],
    [l, h],
    [w, l],
    [w, l],
    [w, h],
    [w, h]
  ]
  for (let i = 0; i < uv.count; i++) {
    const [across, up] = sizes[Math.floor(i / 4)]
    uv.setXY(i, uv.getX(i) * across, uv.getY(i) * up)
  }
  return painted(box, '#ffffff')
}

/** A painted drum or cone standing on height `y`, `sides` flat faces around. */
function drum(
  color: string,
  top: number,
  bottom: number,
  h: number,
  y: number,
  sides = 12,
  x = 0,
  z = 0
) {
  return painted(new CylinderGeometry(top, bottom, h, sides).translate(x, y + h / 2, z), color)
}

/** 1 if the runway lies toward the building's +X side, -1 if toward its -X side. */
function airside(building: Strip, airport: Airport) {
  const runway = airport.runways[0]
  return Math.sign(toStrip(building, runway.x, runway.z).across) || 1
}

/** Depth of one double row of parking bays with its lane. */
export const ROW = 16
/** Width of one parking bay. */
export const BAY = 2.6
// Metres of lane between a car park's edge and its first and last rows
const PARK_EDGE = 3

/** Where the line between each double row of bays runs, in metres across a car park. */
export function parkRows(park: CarPark) {
  return Array.from(
    { length: park.rows },
    (_, row) => -park.width / 2 + PARK_EDGE + ROW * (row + 0.5)
  )
}

/** Height in metres of the floodlight masts on each kind of airport's aprons. */
const MAST_HEIGHT = { international: 24, regional: 16, airstrip: 8 }

/** Floodlight masts along the edge of each apron that faces away from the runway. */
export function apronMasts(airport: Airport) {
  const runway = airport.runways[0]
  const height = MAST_HEIGHT[airport.kind]
  return airport.aprons.flatMap(apron => {
    const away = -Math.sign(toStrip(apron, runway.x, runway.z).across) || 1
    const masts = Math.max(2, Math.round(apron.length / 110))
    return Array.from({ length: masts }, (_, mast) => {
      const along = ((mast + 0.5) / masts - 0.5) * apron.length
      return { ...fromStrip(apron, along, away * (apron.width / 2 + 2)), height, apron }
    })
  })
}

/** A roof of two sloping panels over a building `w` across and `l` long, its eaves at `y`. */
function pitchedRoof(color: string, w: number, l: number, y: number, rise: number) {
  const slope = Math.atan2(rise, w / 2)
  const panel = Math.hypot(w / 2, rise) + 0.6
  return [-1, 1].map(side =>
    painted(
      new BoxGeometry(panel, 0.25, l + 1)
        .rotateZ(-side * slope)
        .translate((side * w) / 4, y + rise / 2, 0),
      color
    )
  )
}

/**
 * A barrel roof: half a cylinder flattened to `rise`, its eaves at `y`. The ridge runs
 * along the building's length when `lengthwise`, and across it otherwise.
 */
function barrelRoof(color: string, span: number, run: number, y: number, rise: number) {
  const arch = new CylinderGeometry(span / 2, span / 2, run, 24, 1, false, 0, Math.PI)
    .scale(rise / (span / 2), 1, 1)
    .rotateZ(Math.PI / 2)
  return (lengthwise: boolean) =>
    painted((lengthwise ? arch.rotateY(Math.PI / 2) : arch).translate(0, y, 0), color)
}

function terminalParts(building: Building, airport: Airport, random: () => number): Parts {
  const { width: w, length: l, height: h } = building
  const air = airside(building, airport)
  const grand = h > 14
  const solid = [
    block(CONCRETE, w, h - 1, l, 0, 0, 0),
    // A pale fascia around the roof, which overhangs the walls on every side
    block(TRIM, w + 9, 0.9, l + 9, 0, h - 1, 0),
    block(ROOF, w + 7, 0.25, l + 7, 0, h - 0.1, 0)
  ]
  // Canopy over the doors on the landside, where no hall stands behind the terminal
  if (!grand) solid.push(block(TRIM, 9, 0.5, l * 0.5, -air * (w / 2 + 4.5), 5.2, 0))
  const glass = [
    // The departure hall looks out over the apron through a wall of glass
    glassBlock(0.3, h - 3.7, l - 10, air * (w / 2 + 0.05), 1.5, 0),
    glassBlock(0.3, (h - 1) * 0.4, l - 16, -air * (w / 2 + 0.05), (h - 1) * 0.42, 0),
    glassBlock(w - 14, (h - 1) * 0.4, 0.3, 0, (h - 1) * 0.42, l / 2 + 0.05),
    glassBlock(w - 14, (h - 1) * 0.4, 0.3, 0, (h - 1) * 0.42, -l / 2 - 0.05)
  ]
  // A glazed hall rises through the middle of the roof
  const hall = grand ? { w: w * 0.62, h: 5, l: l * 0.2 } : { w: w * 0.5, h: 2.6, l: l * 0.36 }
  glass.push(glassBlock(hall.w, hall.h, hall.l, 0, h, 0))
  solid.push(block(TRIM, hall.w + 4, 0.6, hall.l + 4, 0, h + hall.h, 0))
  // Columns under the airside overhang
  for (let z = -l / 2 + 6; z <= l / 2 - 6; z += 23) {
    solid.push(block(CONCRETE, 1, h - 1, 1, air * (w / 2 + 3.8), 0, z))
  }
  for (const end of [-1, 1]) {
    // Air handling plant and skylights along both wings of the roof
    for (let z = hall.l / 2 + 18; z < l / 2 - 10; z += 34 + random() * 16) {
      const x = (random() - 0.5) * w * 0.5
      solid.push(block(PLANT, 4 + random() * 3, 1.5 + random(), 6 + random() * 4, x, h, end * z))
    }
    glass.push(glassBlock(3, 0.4, l * 0.26, -air * w * 0.24, h, end * l * 0.31))
  }
  return { solid, glass }
}

/** The check-in hall behind a large terminal: glass walls under one long barrel roof. */
function hallParts(building: Building, airport: Airport): Parts {
  const { width: w, length: l, height: h } = building
  const air = airside(building, airport)
  const eaves = h * 0.55
  const solid = [
    block(CONCRETE, w, 1.2, l, 0, 0, 0),
    barrelRoof('#c7ced4', w + 6, l + 10, eaves, h - eaves)(true),
    // Canopy over the kerb where cars and buses set down
    block(TRIM, 14, 0.5, l * 0.9, -air * (w / 2 + 7), 6, 0)
  ]
  for (let z = -l * 0.42; z <= l * 0.42; z += l * 0.14) {
    solid.push(block(STEEL, 0.5, 6, 0.5, -air * (w / 2 + 13), 0, z))
    // Ribs across the roof, which show as bands from above
    solid.push(block(TRIM, w + 6.4, 0.5, 1.2, 0, eaves - 0.5, z))
  }
  const glass = [
    glassBlock(0.3, eaves - 1.2, l - 2, -air * (w / 2 + 0.05), 1.2, 0),
    glassBlock(0.3, eaves - 1.2, l - 2, air * (w / 2 + 0.05), 1.2, 0)
  ]
  for (const end of [-1, 1]) {
    glass.push(glassBlock(w - 2, eaves - 1.2, 0.3, 0, 1.2, end * (l / 2 + 0.05)))
    // The glazed gable under the arch of the roof
    const gable = new CircleGeometry(w / 2, 24, 0, Math.PI).scale(1, (h - eaves - 0.6) / (w / 2), 1)
    const uv = gable.getAttribute('uv')
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w, uv.getY(i) * w)
    if (end < 0) gable.rotateY(Math.PI)
    glass.push(painted(gable.translate(0, eaves, end * (l / 2 + 0.1)), '#ffffff'))
  }
  return { solid, glass }
}

/** A multi-storey car park: open decks between slabs, a ramp drum, and cars on the roof. */
function garageParts(building: Building, random: () => number): Parts {
  const { width: w, length: l, height: h } = building
  const floors = Math.max(2, Math.round(h / 3))
  const storey = h / floors
  const solid = [block('#2a2d30', w - 1.5, h - 0.4, l - 1.5, 0, 0, 0)]
  for (let floor = 0; floor <= floors; floor++) {
    solid.push(block(CONCRETE, w, 1.1, l, 0, floor * storey - (floor ? 0.2 : 0), 0))
  }
  for (let z = -l / 2 + 0.4; z <= l / 2; z += (l - 0.8) / 8) {
    for (const side of [-1, 1]) solid.push(block(TRIM, 0.8, h, 0.8, (side * (w - 0.8)) / 2, 0, z))
  }
  solid.push(drum(CONCRETE, 8, 8, h + 2.5, 0, 14, 0, l / 2 + 7))
  for (let x = -w / 2 + 5; x < w / 2 - 4; x += 12) {
    for (let z = -l / 2 + 4; z < l / 2 - 4; z += BAY) {
      if (random() > 0.45) continue
      const paint = CAR_PAINTS[Math.floor(random() * CAR_PAINTS.length)]
      solid.push(block(paint, 4.3, 1.4, 1.8, x, h + 0.9, z))
    }
  }
  return { solid, glass: [] }
}

/** An office block or hotel: glass on every side, with a core and plant on the roof. */
function officeParts(building: Building): Parts {
  const { width: w, length: l, height: h } = building
  return {
    solid: [
      block(CONCRETE, w + 0.6, 4, l + 0.6, 0, 0, 0),
      block(TRIM, w + 1.2, 0.8, l + 1.2, 0, h - 0.8, 0),
      block(PLANT, w * 0.4, 2.6, l * 0.3, 0, h, l * 0.15),
      block(CONCRETE, w * 0.3, h + 1.5, 7, 0, 0, -l / 2 + 6)
    ],
    glass: [glassBlock(w, h - 4.8, l, 0, 4, 0)]
  }
}

/** A cargo shed: big doors onto the apron, truck docks behind, and a low arched roof. */
function cargoParts(building: Building, airport: Airport, livery: string): Parts {
  const { width: w, length: l, height: h } = building
  const air = airside(building, airport)
  const eaves = h * 0.8
  const solid = [
    block(STEEL, w, eaves, l, 0, 0, 0),
    barrelRoof('#8c959b', w, l, eaves, h - eaves)(true),
    block(livery, w + 0.4, 1.4, l + 0.4, 0, eaves - 2.2, 0),
    // Canopies over the apron doors and over the truck docks
    block(TRIM, 5, 0.4, l * 0.9, air * (w / 2 + 2.5), eaves * 0.62, 0),
    block(TRIM, 4, 0.4, l * 0.9, -air * (w / 2 + 2), 5, 0)
  ]
  const doors = Math.round(l / 20)
  for (let door = 0; door < doors; door++) {
    const z = ((door + 0.5) / doors - 0.5) * l * 0.9
    const open = door % 3 === 1
    solid.push(block(open ? '#15181b' : '#a3aaae', 0.5, eaves * 0.6, 13, air * (w / 2 + 0.1), 0, z))
    // Two truck docks behind each apron door
    for (const half of [-4.5, 4.5]) {
      solid.push(block('#3a3f44', 0.4, 3.4, 3.2, -air * (w / 2 + 0.1), 1.2, z + half))
    }
  }
  return { solid, glass: [glassBlock(w * 0.6, 1.6, 0.3, 0, eaves * 0.5, l / 2 + 0.05)] }
}

/** The fire station: red doors facing the runway, and a watch room on the roof. */
function fireParts(building: Building, airport: Airport): Parts {
  const { width: w, length: l, height: h } = building
  const air = airside(building, airport)
  const solid = [
    block('#d2cec4', w, h * 0.72, l, 0, 0, 0),
    block(ROOF, w + 1, 0.3, l + 1, 0, h * 0.72, 0),
    block('#d2cec4', w * 0.3, h * 0.2, l * 0.2, air * w * 0.3, h * 0.72, -l * 0.3),
    block(ROOF, w * 0.3 + 1.6, 0.3, l * 0.2 + 1.6, air * w * 0.3, h, -l * 0.3)
  ]
  const bays = Math.max(2, Math.round(l / 9))
  for (let bay = 0; bay < bays; bay++) {
    const z = ((bay + 0.5) / bays - 0.5) * l * 0.9
    solid.push(block('#b3261e', 0.4, h * 0.56, (l * 0.9) / bays - 1.2, air * (w / 2 + 0.1), 0, z))
  }
  return {
    solid,
    glass: [glassBlock(w * 0.3 + 0.3, h * 0.16, l * 0.2 + 0.3, air * w * 0.3, h * 0.76, -l * 0.3)]
  }
}

/** A fuel tank: a white drum with a shallow cone for a roof, inside a low wall. */
function tankParts(building: Building): Parts {
  const { width: w, height: h } = building
  const r = w * 0.42
  return {
    solid: [
      drum('#e9ebec', r, r, h, 0, 20),
      drum('#d7dadc', 0.3, r, h * 0.1, h, 20),
      drum('#c4423a', r + 0.06, r + 0.06, h * 0.07, h * 0.82, 20),
      block('#9a9d9c', w + 2, 0.9, 0.4, 0, 0, w / 2 + 1),
      block('#9a9d9c', w + 2, 0.9, 0.4, 0, 0, -w / 2 - 1),
      block('#9a9d9c', 0.4, 0.9, w + 2, w / 2 + 1, 0, 0),
      block('#9a9d9c', 0.4, 0.9, w + 2, -w / 2 - 1, 0, 0)
    ],
    glass: []
  }
}

/** A flying club: a low house with a pitched roof and a glazed lookout on top. */
function clubParts(building: Building, airport: Airport): Parts {
  const { width: w, length: l, height: h } = building
  const air = airside(building, airport)
  const walls = h * 0.7
  return {
    solid: [
      block('#e3dccb', w, walls, l, 0, 0, 0),
      ...pitchedRoof('#8a4b3a', w + 1, l, walls, h - walls),
      block('#e3dccb', 4.4, 1.2, 4.4, 0, h - 0.4, -l / 2 + 4),
      block(ROOF, 5.6, 0.25, 5.6, 0, h + 3, -l / 2 + 4),
      block('#6a4a36', 0.2, 2.1, 1.1, air * (w / 2 + 0.05), 0, l * 0.3)
    ],
    glass: [
      glassBlock(4.2, 2.2, 4.2, 0, h + 0.8, -l / 2 + 4),
      glassBlock(0.3, 1.3, l * 0.4, air * (w / 2 + 0.05), 1.1, -l * 0.1)
    ]
  }
}

/** A row of small hangars under one long pitched roof, each with its own door. */
function shedParts(building: Building, airport: Airport): Parts {
  const { width: w, length: l, height: h } = building
  const air = airside(building, airport)
  const walls = h * 0.72
  const solid = [
    block('#b9bfc4', w, walls, l, 0, 0, 0),
    ...pitchedRoof('#7f868c', w + 0.8, l, walls, h - walls)
  ]
  const doors = Math.round(l / 12.5)
  for (let door = 0; door < doors; door++) {
    const z = ((door + 0.5) / doors - 0.5) * l
    solid.push(
      block(
        door % 2 ? '#a3aaae' : '#959da1',
        0.3,
        walls - 0.5,
        l / doors - 0.8,
        air * (w / 2 + 0.05),
        0,
        z
      )
    )
  }
  return { solid, glass: [] }
}

/**
 * Ground service gear against the terminal wall between the gates: baggage trains, cargo
 * containers, steps, and a bus. `gap` is the width of the service strip in metres.
 */
function serviceGear(building: Building, airport: Airport, gap: number, random: () => number) {
  const solid: BufferGeometry[] = []
  const air = airside(building, airport)
  const wall = building.width / 2
  const stands = airport.gates
    .map(stand => -toStrip(building, stand.x, stand.z).along)
    .sort((a, b) => a - b)
  for (let i = 0; i < stands.length - 1; i++) {
    const middle = (stands[i] + stands[i + 1]) / 2
    const inner = air * (wall + 3)
    const outer = air * (wall + Math.min(gap - 3, 9))
    const pick = Math.floor(random() * 4)
    if (pick === 0) {
      // Baggage train: a tug and three loaded carts
      solid.push(block('#e0b020', 1.4, 1.3, 2.6, inner, 0.2, middle - 6))
      for (let cart = 0; cart < 3; cart++) {
        const z = middle - 2.4 + cart * 3.2
        solid.push(block('#5a5f64', 1.5, 0.5, 2.7, inner, 0.35, z))
        const load = ['#3f5f8a', '#8a3f3a', '#4d7a52'][Math.floor(random() * 3)]
        solid.push(block(load, 1.4, 0.9, 2.3, inner, 0.85, z))
      }
    } else if (pick === 1) {
      // Cargo containers in two rows
      for (let n = 0; n < 4 + Math.floor(random() * 4); n++) {
        const x = n % 2 ? inner : inner + air * 2
        solid.push(block('#c9cdd1', 1.6, 1.6, 1.5, x, 0, middle - 4 + Math.floor(n / 2) * 2))
      }
    } else if (pick === 2) {
      // Passenger steps on a truck, and a tug beside it
      solid.push(block('#e8e8e2', 2.2, 1.1, 5.2, inner, 0.3, middle))
      solid.push(
        painted(
          new BoxGeometry(1.6, 0.4, 5.6).rotateX(-0.5).translate(inner, 2.6, middle - 0.4),
          '#d4d6d8'
        )
      )
      solid.push(block('#e0b020', 1.6, 1.2, 3, outer, 0.2, middle + 7))
    } else {
      // Apron bus with a band of dark windows
      solid.push(block('#f0f0ee', 2.6, 2.9, 11.5, outer, 0.35, middle))
      solid.push(block('#22303a', 2.68, 1, 10.3, outer, 1.7, middle))
    }
  }
  return solid
}

/** Cargo containers on the apron side of a shed, and trucks backed up to its docks. */
function cargoGear(building: Building, airport: Airport, random: () => number) {
  const solid: BufferGeometry[] = []
  const air = airside(building, airport)
  const wall = building.width / 2
  for (let z = -building.length * 0.42; z < building.length * 0.42; z += 2.1) {
    if (random() > 0.55) continue
    const paint = ['#c9cdd1', '#b8bcc0', '#d9d3c4'][Math.floor(random() * 3)]
    for (let row = 0; row < 1 + Math.floor(random() * 2); row++) {
      solid.push(block(paint, 1.6, 1.6, 1.6, air * (wall + 5 + row * 2.2), 0, z))
    }
  }
  for (let z = -building.length * 0.4; z < building.length * 0.4; z += 9) {
    if (random() > 0.5) continue
    // A trailer at the dock with its cab pointing away from the shed
    const paint = ['#f0f0ee', '#2f4f7a', '#a8322b', '#d9d3c4'][Math.floor(random() * 4)]
    solid.push(block('#e8e8e6', 12, 2.7, 2.5, -air * (wall + 6.5), 1.2, z))
    solid.push(block(paint, 2.4, 2.6, 2.4, -air * (wall + 14), 0.5, z))
  }
  return solid
}

/** Two fire engines on the forecourt, ready to roll. */
function fireEngines(building: Building, airport: Airport) {
  const air = airside(building, airport)
  const wall = building.width / 2
  return [-1, 1].flatMap(side => [
    block('#c8d62a', 9.5, 2.6, 3, air * (wall + 9), 0.5, side * building.length * 0.22),
    block('#22303a', 2.2, 1, 3.06, air * (wall + 12.6), 2.1, side * building.length * 0.22)
  ])
}

/** Rows of parked cars in a car park's own frame, a box each. */
function parkedCars(park: CarPark, random: () => number) {
  const solid: BufferGeometry[] = []
  for (const spine of parkRows(park)) {
    // Two lines of bays nose to nose, with a lane between this pair and the next
    for (const line of [-1, 1]) {
      for (let z = -park.length / 2 + 4; z < park.length / 2 - 4; z += BAY) {
        if (random() > 0.6) continue
        const paint = CAR_PAINTS[Math.floor(random() * CAR_PAINTS.length)]
        solid.push(block(paint, 4.3, 1.3 + random() * 0.4, 1.8, spine + line * 2.6, 0.1, z))
      }
    }
  }
  return solid
}

function hangarParts(building: Building, airport: Airport, livery: string): Parts {
  const { width: w, length: l, height: h } = building
  const air = airside(building, airport)
  const eaves = h * 0.7
  const solid = [
    block(STEEL, w, eaves, l, 0, 0, 0),
    // Arched roof: half a cylinder lying along the hangar's depth, flattened to the height
    barrelRoof('#8c959b', l, w, eaves, h - eaves)(false),
    block(livery, w + 0.4, 1, l + 0.4, 0, eaves - 1.8, 0),
    // Door frame across the front, and an office along the back
    block('#7d858a', 0.4, h * 0.64, l * 0.88, air * (w / 2 + 0.1), 0, 0),
    block(CONCRETE, 7, 4.5, l * 0.5, -air * (w / 2 + 3.5), 0, 0),
    block(ROOF, 7.6, 0.3, l * 0.5 + 0.6, -air * (w / 2 + 3.5), 4.5, 0)
  ]
  // Six sliding door leaves. The middle pair stands open on the dark inside.
  const leaf = (l * 0.86) / 6
  for (let n = 0; n < 6; n++) {
    const open = n === 2 || n === 3
    const paint = open ? '#15181b' : n % 2 ? '#a3aaae' : '#959da1'
    const z = (n - 2.5) * leaf
    solid.push(block(paint, open ? 0.45 : 0.6, h * 0.62, leaf - 0.3, air * (w / 2 + 0.2), 0, z))
  }
  const glass = [
    glassBlock(0.3, 1.6, l * 0.5 - 3, -air * (w / 2 + 7.05), 1.6, 0),
    glassBlock(w * 0.7, 1.8, 0.3, 0, eaves * 0.55, l / 2 + 0.05),
    glassBlock(w * 0.7, 1.8, 0.3, 0, eaves * 0.55, -l / 2 - 0.05)
  ]
  return { solid, glass }
}

function towerParts(building: Building): Parts {
  const { width: w, height: h } = building
  const cab = Math.max(3.4, h * 0.08)
  // The cab, its roof, and the plant on top are set down from the full height
  const deck = h - cab - 1.9
  const flare = h * 0.07
  const base = Math.max(4, h * 0.1)
  const solid = [
    block(CONCRETE, w * 1.7, base, w * 1.7, 0, 0, 0),
    block(ROOF, w * 1.7 + 0.6, 0.3, w * 1.7 + 0.6, 0, base, 0),
    drum('#e1ddd2', w * 0.27, w * 0.33, deck - flare, 0, 10),
    // The shaft flares out under a walkway that rings the cab
    drum('#c6c2b8', w * 0.64, w * 0.28, flare, deck - flare),
    drum('#70767b', w * 0.74, w * 0.74, 0.4, deck),
    drum(ROOF, w * 0.76, w * 0.8, 0.6, deck + 0.4 + cab),
    drum(PLANT, w * 0.3, w * 0.5, 0.9, deck + 1 + cab),
    // Radar drum and a radio mast
    drum('#f0f0ec', 1.1, 1.1, 1, deck + 1 + cab, 10, w * 0.45, 0),
    drum('#c9ced3', 0.1, 0.14, h * 0.1, deck + 1.9 + cab, 6)
  ]
  // Windows lean outward, so the controllers see the apron below without glare
  const panes = new CylinderGeometry(w * 0.7, w * 0.56, cab, 16, 1, true).translate(
    0,
    deck + 0.4 + cab / 2,
    0
  )
  const uv = panes.getAttribute('uv')
  const around = Math.PI * 2 * w * 0.63
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * around, uv.getY(i) * cab)
  const glass = [
    painted(panes, '#ffffff'),
    glassBlock(w * 1.7 + 0.3, 1.5, w * 1.7 + 0.3, 0, base * 0.4, 0)
  ]
  return { solid, glass }
}

/**
 * Field equipment that nothing collides with, in world coordinates: floodlight masts on the
 * aprons, and the row of landing-aid aerials past each end of a larger airport's main runway.
 */
function fieldGear(airport: Airport) {
  const solid: BufferGeometry[] = []
  const y = airport.elevation
  for (const mast of apronMasts(airport)) {
    solid.push(block('#8f969b', 0.5, mast.height, 0.5, mast.x, y, mast.z))
    solid.push(block('#d9dcde', 2.6, 0.5, 2.6, mast.x, y + mast.height, mast.z))
  }
  if (airport.kind === 'airstrip') return solid
  const runway = airport.runways[0]
  for (const end of [-1, 1]) {
    for (let across = -19.5; across <= 19.5; across += 3) {
      const spot = fromStrip(runway, end * (runway.length / 2 + 120), across)
      solid.push(block('#e0641f', 0.25, 2.6, 0.25, spot.x, y, spot.z))
    }
    const hut = fromStrip(runway, end * (runway.length / 2 + 120), 30)
    solid.push(block('#e8e4d8', 3, 2.6, 3, hut.x, y, hut.z))
  }
  return solid
}

/** Rotation and place of a strip's own frame: X across it, Z back along its heading. */
function frameOf(strip: Strip, y: number) {
  return new Matrix4()
    .makeRotationY((-strip.heading * Math.PI) / 180)
    .setPosition(strip.x, y, strip.z)
}

/**
 * The buildings of each airport as two meshes, painted walls and roofs, and glass, plus
 * one mesh of small things for each airport: service gear, trucks, parked cars, masts, and
 * aerials. Buildings stand on the footprints in the airport data, which the aircraft
 * collide with. Nothing collides with the small things, which show only from close by.
 */
export function airportBuildings() {
  return AIRPORTS.map((airport, index) => {
    const solid: BufferGeometry[] = []
    const glass: BufferGeometry[] = []
    const random = seededRandom(1200 + index)
    const livery = LIVERIES[index % LIVERIES.length]
    const apron = airport.aprons[0]
    const small = fieldGear(airport)
    for (const building of airport.buildings) {
      const place = frameOf(building, airport.elevation)
      const gear: BufferGeometry[] = []
      let parts: Parts
      if (building.kind === 'terminal') {
        parts = terminalParts(building, airport, random)
        const apart = Math.abs(toStrip(building, apron.x, apron.z).across)
        const gap = apart - apron.width / 2 - building.width / 2
        if (gap > 8) gear.push(...serviceGear(building, airport, gap, random))
      } else if (building.kind === 'hangar') parts = hangarParts(building, airport, livery)
      else if (building.kind === 'hall') parts = hallParts(building, airport)
      else if (building.kind === 'garage') parts = garageParts(building, random)
      else if (building.kind === 'office') parts = officeParts(building)
      else if (building.kind === 'cargo') {
        parts = cargoParts(building, airport, livery)
        gear.push(...cargoGear(building, airport, random))
      } else if (building.kind === 'fire') {
        parts = fireParts(building, airport)
        gear.push(...fireEngines(building, airport))
      } else if (building.kind === 'tank') parts = tankParts(building)
      else if (building.kind === 'club') parts = clubParts(building, airport)
      else if (building.kind === 'shed') parts = shedParts(building, airport)
      else parts = towerParts(building)
      for (const part of parts.solid) solid.push(part.applyMatrix4(place))
      for (const part of parts.glass) glass.push(part.applyMatrix4(place))
      for (const part of gear) small.push(part.applyMatrix4(place))
    }
    for (const park of airport.carParks) {
      const place = frameOf(park, airport.elevation)
      for (const car of parkedCars(park, random)) small.push(car.applyMatrix4(place))
    }
    return {
      x: airport.x,
      z: airport.z,
      solid: mergeGeometries(solid),
      glass: glass.length > 0 ? mergeGeometries(glass) : null,
      details: mergeGeometries(small)
    }
  })
}

const GLASS_PARS = /* glsl */ `
  uniform float night;
  uniform float daylight;
  varying vec2 vPane;
  float paneHash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
`
const GLASS_COLOR = /* glsl */ `
  #include <color_fragment>
  // Panes 2.4 m wide and a storey tall, between thin mullions and a band at each floor
  vec2 pane = vPane / vec2(2.4, 3.6);
  vec2 toFrame = (0.5 - abs(fract(pane) - 0.5)) * vec2(2.4, 3.6);
  float paneSpan = length(vViewPosition);
  float blur = 0.03 + paneSpan * 0.0012;
  float frame = max(1.0 - smoothstep(0.06, 0.06 + blur, toFrame.x), 1.0 - smoothstep(0.3, 0.3 + blur, toFrame.y));
  frame *= 1.0 - 0.6 * smoothstep(500.0, 1600.0, paneSpan);
  vec3 tint = ${glslColor('#2c4a5a')} * (0.8 + 0.4 * paneHash(floor(pane)));
  diffuseColor.rgb = mix(tint, ${glslColor('#aab0b4')}, frame);
`
const GLASS_LIGHT = /* glsl */ `
  #include <emissivemap_fragment>
  {
    // At night about half the panes are lit from inside, some rooms brighter than others.
    // By day the glass mirrors the sky, more the more steeply you look across it.
    float room = paneHash(floor(pane) + 7.0);
    float lit = step(0.5, room) * (0.35 + 0.65 * fract(room * 7.0));
    totalEmissiveRadiance += vec3(1.0, 0.8, 0.52) * lit * (1.0 - frame) * night * 0.5;
    float facing = abs(dot(normalize(vViewPosition), normal));
    totalEmissiveRadiance += vec3(0.45, 0.58, 0.72) * (0.1 + 0.45 * pow(max(1.0 - facing, 0.0), 3.0)) * daylight * (1.0 - frame);
  }
`

/** A colour as a GLSL vector in the linear space the shaders work in. */
function glslColor(hex: string) {
  const { r, g, b } = new Color(hex)
  return `vec3(${r.toFixed(4)}, ${g.toFixed(4)}, ${b.toFixed(4)})`
}

/** Materials for the two building meshes: painted surfaces, and glass with lit windows. */
export function buildingMaterials() {
  const paintedMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.82 })
  const glazed = new MeshStandardMaterial({ roughness: 0.14, metalness: 0.5 })
  glazed.onBeforeCompile = shader => {
    shader.uniforms.night = nightUniform
    shader.uniforms.daylight = lightLevel
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPane;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPane = uv;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLASS_PARS}`)
      .replace('#include <color_fragment>', GLASS_COLOR)
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.6, frame);'
      )
      .replace(
        '#include <metalnessmap_fragment>',
        '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.2, frame);'
      )
      .replace('#include <emissivemap_fragment>', GLASS_LIGHT)
  }
  glazed.customProgramCacheKey = () => 'airport-glass'
  return { painted: paintedMaterial, glazed }
}
