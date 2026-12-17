import {
  BoxGeometry,
  type BufferGeometry,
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
  outside,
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

/**
 * The paved forecourt and car park behind a terminal, as a strip beside it, or null where
 * the levelled ground behind the terminal is too narrow. The pavement only dresses the
 * scene: no aircraft taxis here.
 */
export function carPark(airport: Airport): (Strip & { rows: number }) | null {
  const terminal = airport.buildings.find(building => building.kind === 'terminal')
  if (!terminal) return null
  const air = airside(terminal, airport)
  const angle = (terminal.heading * Math.PI) / 180
  for (const rows of [3, 2, 1]) {
    const width = FORECOURT + rows * ROW
    const across = -air * (terminal.width / 2 + width / 2 + 1)
    const length = terminal.length * 0.8
    const strip = {
      x: terminal.x + across * Math.cos(angle),
      z: terminal.z + across * Math.sin(angle),
      heading: terminal.heading,
      length,
      width,
      rows
    }
    // The far edge must still stand on the airport's level ground
    const edge = -air * (terminal.width / 2 + width + 6)
    const level = [-0.5, 0, 0.5].every(share => {
      const x = terminal.x + edge * Math.cos(angle) + share * length * Math.sin(angle)
      const z = terminal.z + edge * Math.sin(angle) - share * length * Math.cos(angle)
      return outside(airport.grounds, x, z) === 0
    })
    if (level) return strip
  }
  return null
}

/** Metres from the terminal wall to the first row of cars, for the road past the doors. */
export const FORECOURT = 13
/** Depth of one double row of parking bays with its lane. */
export const ROW = 16
/** Width of one parking bay. */
export const BAY = 2.6

function terminalParts(building: Building, airport: Airport, random: () => number): Parts {
  const { width: w, length: l, height: h } = building
  const air = airside(building, airport)
  const grand = h > 14
  const solid = [
    block(CONCRETE, w, h - 1, l, 0, 0, 0),
    // A pale fascia around the roof, which overhangs the walls on every side
    block(TRIM, w + 9, 0.9, l + 9, 0, h - 1, 0),
    block(ROOF, w + 7, 0.25, l + 7, 0, h - 0.1, 0),
    // Canopy over the doors on the landside
    block(TRIM, 9, 0.5, l * 0.5, -air * (w / 2 + 4.5), 5.2, 0)
  ]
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

/** Rows of parked cars behind the terminal, a box each, where there is room for a car park. */
function parkedCars(building: Building, airport: Airport, random: () => number) {
  const solid: BufferGeometry[] = []
  const park = carPark(airport)
  if (!park) return solid
  const air = airside(building, airport)
  for (let row = 0; row < park.rows; row++) {
    // Two lines of bays nose to nose, with a lane between this pair and the next
    for (const line of [0, 1]) {
      const x = -air * (building.width / 2 + 1 + FORECOURT + row * ROW + 2.6 + line * 5)
      for (let z = -park.length / 2 + 4; z < park.length / 2 - 4; z += BAY) {
        if (random() > 0.6) continue
        const paint = CAR_PAINTS[Math.floor(random() * CAR_PAINTS.length)]
        solid.push(block(paint, 4.3, 1.3 + random() * 0.4, 1.8, x, 0.1, z))
      }
    }
  }
  return solid
}

function hangarParts(building: Building, airport: Airport, livery: string): Parts {
  const { width: w, length: l, height: h } = building
  const air = airside(building, airport)
  const eaves = h * 0.7
  // Arched roof: half a cylinder lying along the hangar's depth, flattened to the height
  const roof = new CylinderGeometry(l / 2, l / 2, w, 18, 1, false, 0, Math.PI)
    .scale((0.3 * h) / (l / 2), 1, 1)
    .rotateZ(Math.PI / 2)
    .translate(0, eaves, 0)
  const solid = [
    block(STEEL, w, eaves, l, 0, 0, 0),
    painted(roof, '#8c959b'),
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
 * Terminals, hangars, and control towers of every airport as two meshes: painted walls and
 * roofs, and glass. They stand on the footprints in the airport data, which the aircraft
 * collide with, and add service gear and parked cars that nothing collides with.
 */
export function airportBuildings() {
  const solid: BufferGeometry[] = []
  const glass: BufferGeometry[] = []
  const place = new Matrix4()
  AIRPORTS.forEach((airport, index) => {
    const random = seededRandom(1200 + index)
    const livery = LIVERIES[index % LIVERIES.length]
    const apron = airport.aprons[0]
    for (const building of airport.buildings) {
      let parts: Parts
      if (building.kind === 'terminal') {
        parts = terminalParts(building, airport, random)
        const apart = Math.abs(toStrip(building, apron.x, apron.z).across)
        const gap = apart - apron.width / 2 - building.width / 2
        if (gap > 8) parts.solid.push(...serviceGear(building, airport, gap, random))
        parts.solid.push(...parkedCars(building, airport, random))
      } else if (building.kind === 'hangar') parts = hangarParts(building, airport, livery)
      else parts = towerParts(building)
      // Local Z runs back along the building's heading, as the original models did
      place
        .makeRotationY((-building.heading * Math.PI) / 180)
        .setPosition(building.x, airport.elevation, building.z)
      for (const part of parts.solid) solid.push(part.applyMatrix4(place))
      for (const part of parts.glass) glass.push(part.applyMatrix4(place))
    }
  })
  return { solid: mergeGeometries(solid), glass: mergeGeometries(glass) }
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
