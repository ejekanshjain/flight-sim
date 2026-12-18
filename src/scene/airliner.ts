import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  MeshStandardMaterial,
  SRGBColorSpace
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import {
  type AirlinerFamily,
  type AirlinerShape,
  HUMP_TAPER,
  HUMP_TAPER_DROP,
  HUMP_TAPER_LENGTH
} from '../sim/aircraft'
import { airlinerColours, isAirline, paintAirline, paintFin } from './liveries'
import { shiny } from './reflections'
import {
  curveThrough,
  latheGeometry,
  loftGeometry,
  type Outline,
  plateGeometry,
  roundedTip,
  type Section,
  type SurfaceStation,
  smoothSections,
  surfaceGeometry,
  upperSkin
} from './shapes'

const radians = (degrees: number) => (degrees * Math.PI) / 180
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** One cockpit window as corners of [nose lengths behind the tip, degrees round from the top]. */
type Pane = [number, number][]

/** What sets one family of airliner apart to the eye: its nose, windscreen, and paint. */
type Look = {
  /** Length of the nose in fuselage radii, and the height of its tip in radii. */
  noseLength: number
  noseTip: number
  /**
   * The line of the roof seen from the side, as [nose lengths behind the tip, share of the
   * body's full height]: up over the radome, steeply up the windscreen, then level.
   */
  roof: [number, number][]
  /** How blunt the nose is seen from the side below the tip, and from above. */
  bottom: [number, number]
  side: [number, number]
  /** Cockpit windows on the right-hand side. The left mirrors them. */
  panes: Pane[]
  /** A black band joins the windows, as on the A350. */
  mask?: boolean
  /** How far forward the fin's root fillet reaches, as a share of the fin's root chord. */
  dorsal: number
  /** Metres the wingtip rides above the root in flight, as a share of the half span. */
  flex: number
  /** Airline name along the cabin roof. */
  titles: string
  /** Passenger doors as shares of the body's length from the nose. */
  doors: number[]
}

/**
 * A windscreen of two forward panes and two side windows a side, the forward panes running
 * from `base` to `top` nose lengths behind the tip.
 */
const windscreen = (base: number, top: number): Pane[] => [
  [
    [base, 3],
    [base + 0.01, 30],
    [top - 0.015, 35],
    [top, 3]
  ],
  [
    [base + 0.015, 33],
    [base + 0.05, 60],
    [top + 0.02, 62],
    [top - 0.01, 38]
  ],
  [
    [base + 0.065, 63],
    [base + 0.1, 84],
    [top + 0.05, 82],
    [top + 0.035, 65]
  ]
]
/** A windscreen of one forward pane and one long swept side window a side. */
const sweptWindscreen = (base: number, top: number): Pane[] => [
  [
    [base, 2],
    [base + 0.02, 34],
    [top - 0.03, 40],
    [top, 2]
  ],
  [
    [base + 0.04, 37],
    [base + 0.14, 76],
    [top + 0.08, 72],
    [top - 0.02, 44]
  ]
]

const LOOKS: Record<AirlinerFamily, Look> = {
  a320: {
    noseLength: 2.5,
    noseTip: -0.28,
    roof: [
      [0, -0.27],
      [0.05, -0.1],
      [0.18, 0.14],
      [0.36, 0.36],
      [0.5, 0.5],
      [0.72, 0.88],
      [0.9, 0.98],
      [1.15, 1]
    ],
    bottom: [2.2, 2.2],
    side: [2, 2],
    panes: windscreen(0.56, 0.7),
    dorsal: 0.12,
    flex: 0.03,
    titles: 'AZURE',
    doors: [0.115, 0.37, 0.63, 0.885]
  },
  b737: {
    noseLength: 2.9,
    noseTip: -0.34,
    roof: [
      [0, -0.34],
      [0.05, -0.18],
      [0.2, 0.06],
      [0.4, 0.3],
      [0.52, 0.45],
      [0.72, 0.86],
      [0.9, 0.98],
      [1.12, 1]
    ],
    bottom: [2.1, 1.95],
    side: [1.9, 1.7],
    panes: windscreen(0.57, 0.71),
    dorsal: 0.55,
    flex: 0.03,
    titles: 'SOUTHWIND',
    doors: [0.125, 0.875]
  },
  b787: {
    noseLength: 3.1,
    noseTip: -0.26,
    roof: [
      [0, -0.26],
      [0.05, -0.08],
      [0.2, 0.2],
      [0.4, 0.5],
      [0.6, 0.76],
      [0.8, 0.92],
      [1, 0.985],
      [1.3, 1]
    ],
    bottom: [2.2, 1.9],
    side: [2, 1.8],
    panes: sweptWindscreen(0.46, 0.64),
    dorsal: 0.1,
    flex: 0.075,
    titles: 'NORTHGATE',
    doors: [0.105, 0.3, 0.62, 0.89]
  },
  a350: {
    noseLength: 2.9,
    noseTip: -0.3,
    roof: [
      [0, -0.3],
      [0.05, -0.12],
      [0.2, 0.14],
      [0.38, 0.4],
      [0.5, 0.56],
      [0.7, 0.86],
      [0.9, 0.97],
      [1.2, 1]
    ],
    bottom: [2.2, 2],
    side: [2, 1.9],
    panes: sweptWindscreen(0.5, 0.68),
    mask: true,
    dorsal: 0.1,
    flex: 0.06,
    titles: 'EASTMARK',
    doors: [0.1, 0.29, 0.6, 0.89]
  },
  b777: {
    noseLength: 2.8,
    noseTip: -0.3,
    roof: [
      [0, -0.3],
      [0.05, -0.14],
      [0.2, 0.1],
      [0.4, 0.34],
      [0.52, 0.5],
      [0.72, 0.87],
      [0.9, 0.98],
      [1.12, 1]
    ],
    bottom: [2.15, 2],
    side: [1.95, 1.8],
    panes: windscreen(0.57, 0.71),
    dorsal: 0.14,
    flex: 0.06,
    titles: 'CORAL PACIFIC',
    doors: [0.095, 0.27, 0.5, 0.7, 0.9]
  },
  a330: {
    noseLength: 2.5,
    noseTip: -0.3,
    roof: [
      [0, -0.3],
      [0.05, -0.05],
      [0.2, 0.3],
      [0.45, 0.66],
      [0.7, 0.9],
      [1, 1]
    ],
    bottom: [2.2, 2.2],
    side: [2, 2],
    panes: [],
    dorsal: 0.1,
    flex: 0.04,
    titles: '',
    doors: []
  },
  an225: {
    noseLength: 2.2,
    noseTip: -0.12,
    roof: [
      [0, -0.12],
      [0.04, 0.15],
      [0.15, 0.45],
      [0.35, 0.7],
      [0.5, 0.8],
      [0.66, 0.95],
      [0.85, 1],
      [1, 1]
    ],
    bottom: [2.2, 2.2],
    side: [2.1, 2.1],
    panes: windscreen(0.53, 0.65),
    dorsal: 0,
    flex: 0,
    titles: '',
    doors: []
  },
  atr: {
    noseLength: 3.3,
    noseTip: -0.36,
    roof: [
      [0, -0.36],
      [0.05, -0.2],
      [0.2, 0],
      [0.4, 0.26],
      [0.5, 0.4],
      [0.68, 0.84],
      [0.85, 0.97],
      [1.1, 1]
    ],
    bottom: [2, 1.8],
    side: [1.8, 1.65],
    panes: windscreen(0.55, 0.67),
    dorsal: 0.6,
    flex: 0.012,
    titles: 'SKERRY AIR',
    doors: [0.89]
  }
}
// The roof line of each family as a curve
const ROOFS = Object.fromEntries(
  Object.entries(LOOKS).map(([family, look]) => [family, curveThrough(look.roof)])
) as Record<AirlinerFamily, (behind: number) => number>

/** The look of an airliner's family. One without a family takes the plain narrow-body look. */
const lookOf = (shape: AirlinerShape) => LOOKS[shape.family ?? 'a320']

/** A curve from 0 to 1 over `t` from 0 to 1 that starts steep and levels off. */
const swell = (t: number, [flat, round]: [number, number]) =>
  t >= 1 ? 1 : t <= 0 ? 0 : (1 - (1 - t) ** flat) ** (1 / round)

// The tail cone takes this many fuselage radii, and its tip rides this many radii high
const TAIL_LENGTH = 6
const TAIL_LIFT = 0.75

/** The fuselage's half width and its top and bottom heights at `z` along the body. */
function fuselageSection(shape: AirlinerShape, z: number) {
  const look = lookOf(shape)
  const { radius, tall, noseZ, tailZ } = shape
  const nose = look.noseLength * radius
  const behind = (z - noseZ) / nose
  const tip = look.noseTip * radius
  const height = radius * tall
  let half = radius * swell(behind, look.side)
  let top = behind <= 0 ? tip : height * ROOFS[shape.family ?? 'a320'](behind)
  let bottom = tip - (height + tip) * swell(behind, look.bottom)
  // The tail cone narrows faster than it flattens, and sweeps up to clear the runway
  const intoTail = Math.max(0, (z - (tailZ - radius * TAIL_LENGTH)) / (radius * TAIL_LENGTH))
  if (intoTail > 0) {
    const lift = radius * TAIL_LIFT * intoTail ** 2
    const deep = height * (1 - 0.9 * intoTail ** 1.5)
    half = radius * (1 - 0.93 * intoTail ** 1.35)
    top = lift + deep
    bottom = lift - deep
  }
  return { half, top, bottom }
}

// Points around each ring of the fuselage, and where the nose breaks from the body
const AROUND = 40
const NOSE_BREAK = 0.2

/**
 * Fuselage from nose to tail in two pieces, split where the aircraft breaks apart.
 * Texture coordinates run along the body (u) and around it from the belly (v).
 */
function fuselageGeometry(shape: AirlinerShape) {
  const look = lookOf(shape)
  const { radius, noseZ, tailZ } = shape
  const length = tailZ - noseZ
  const nose = look.noseLength * radius * look.roof[look.roof.length - 1][0]
  const tail = radius * TAIL_LENGTH
  // Rings sit close together where the body curves, and far apart along the cabin
  const places = new Set<number>([noseZ + length * NOSE_BREAK])
  for (let i = 0; i <= 30; i++) places.add(noseZ + nose * (0.0015 + 0.9985 * (i / 30) ** 1.7))
  for (let i = 1; i < 10; i++) places.add(noseZ + nose + ((length - nose - tail) * i) / 10)
  for (let i = 0; i <= 22; i++) places.add(tailZ - tail * (1 - i / 22))
  const rings = [...places].sort((a, b) => a - b)
  const positions: number[] = []
  const uvs: number[] = []
  for (const z of rings) {
    const { half, top, bottom } = fuselageSection(shape, z)
    const centre = (top + bottom) / 2
    const deep = (top - bottom) / 2
    for (let j = 0; j <= AROUND; j++) {
      const angle = (j / AROUND) * Math.PI * 2
      positions.push(half * Math.sin(angle), centre - deep * Math.cos(angle), z)
      uvs.push((z - noseZ) / length, j / AROUND)
    }
  }
  const split = rings.indexOf(noseZ + length * NOSE_BREAK)
  const section = (from: number, to: number) => {
    const index: number[] = []
    for (let i = from; i < to; i++) {
      for (let j = 0; j < AROUND; j++) {
        const a = i * (AROUND + 1) + j
        const b = a + AROUND + 1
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
  return { nose: section(0, split), body: section(split, rings.length - 1) }
}

/**
 * A cargo hump over the fuselage as a closed tube: a rounded front above the cockpit, full
 * width through the middle, then narrowing and dropping into the tail. Texture coordinates
 * run along it (u) and around it from the bottom (v).
 */
function humpGeometry(hump: NonNullable<AirlinerShape['hump']>) {
  const stations = 48
  const { radius, centreY, frontZ, backZ } = hump
  const frontLength = radius * 1.1
  const taperLength = (backZ - frontZ) * HUMP_TAPER_LENGTH
  const positions: number[] = []
  const uvs: number[] = []
  for (let i = 0; i <= stations; i++) {
    const along = i / stations
    const z = frontZ + along * (backZ - frontZ)
    const intoFront = Math.max(0, 1 - (z - frontZ) / frontLength)
    const intoTaper = Math.max(0, (z - (backZ - taperLength)) / taperLength)
    const r = radius * Math.max(0.05, Math.sqrt(1 - intoFront ** 2)) * (1 - HUMP_TAPER * intoTaper)
    const y = centreY * (1 - HUMP_TAPER_DROP * intoTaper)
    for (let j = 0; j <= AROUND; j++) {
      const angle = (j / AROUND) * Math.PI * 2
      positions.push(r * Math.sin(angle), y - r * Math.cos(angle), z)
      uvs.push(along, j / AROUND)
    }
  }
  const index: number[] = []
  for (let i = 0; i < stations; i++) {
    for (let j = 0; j < AROUND; j++) {
      const a = i * (AROUND + 1) + j
      const b = a + AROUND + 1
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

// The BelugaXL's face: near-black navy for the smile and eye outline, a grey-blue iris
const FACE_NAVY = '#0d1428'
const FACE_IRIS = '#7a8fa3'
const GLASS = '#111a22'
const BELLY = '#c3c8cd'

/** A blank canvas to paint a skin on. */
function paintCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Airliner paint needs a 2D canvas, which this browser refused')
  return { canvas, ctx }
}

/** A painted canvas as a colour texture, sharp at a glancing angle. */
function skinTexture(canvas: HTMLCanvasElement) {
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 8
  return texture
}

/** `color` mixed `share` of the way to white. */
const tint = (color: string, share: number) =>
  `#${new Color(color).lerp(new Color('#ffffff'), share).getHexString()}`

/**
 * Draws one whale eye centred at (x, y) on a canvas, `rx` and `ry` pixels across. `up` is -1
 * where the canvas runs upward along the body, as on the right side, and 1 on the left.
 */
function drawEye(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  up: number
) {
  const ellipse = (dx: number, dy: number, sx: number, sy: number, color: string) => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.ellipse(x + dx * rx, y + dy * ry * up, sx * rx, sy * ry, 0, 0, Math.PI * 2)
    ctx.fill()
  }
  ellipse(0, 0, 1, 1, FACE_NAVY)
  ellipse(0, 0, 0.8, 0.8, FACE_IRIS)
  // The pupil sits forward and low, leaving a crescent of iris behind it
  ellipse(-0.12, -0.08, 0.66, 0.66, FACE_NAVY)
  ellipse(0.22, 0.28, 0.2, 0.2, '#ffffff')
  ellipse(-0.3, -0.3, 0.09, 0.09, '#ffffff')
}

/** Paints the hump white, with the whale's eyes for a face livery. */
function humpTexture(shape: AirlinerShape) {
  const { canvas, ctx } = paintCanvas(1024, 512)
  const { width, height } = canvas
  ctx.fillStyle = shape.paint
  ctx.fillRect(0, 0, width, height)
  const hump = shape.hump
  if (shape.livery === 'whale' && hump) {
    // An eye 1.8 m across, 15 m behind the nose and 2.4 m below the hump's centre
    const length = hump.backZ - hump.frontZ
    const around = Math.PI * 2 * hump.radius
    const along = (shape.noseZ + 15 - hump.frontZ) / length
    const angle = Math.acos(Math.min(1, 2.4 / hump.radius)) / (Math.PI * 2)
    const rx = (0.9 / length) * width
    const ry = (0.9 / around) * height
    drawEye(ctx, along * width, (1 - angle) * height, rx, ry, -1)
    drawEye(ctx, along * width, angle * height, rx, ry, 1)
    // The tail end of the hump takes the fin's colour, sweeping up from the belly
    ctx.fillStyle = shape.accent
    ctx.beginPath()
    ctx.moveTo(width, 0)
    for (let i = 0; i <= 32; i++) {
      const around = i / 32
      ctx.lineTo(width * (0.8 + 0.16 * Math.abs(around - 0.5) * 2), (1 - around) * height)
    }
    ctx.lineTo(width, height)
    ctx.closePath()
    ctx.fill()
  }
  return skinTexture(canvas)
}

/**
 * The whale's smile: a navy band along the low cockpit windows on each side, 0.8 m deep at
 * the nose and narrowing over 10 m to an upturned tip. The windows sit inside it.
 */
function smile(
  ctx: CanvasRenderingContext2D,
  shape: AirlinerShape,
  row: (around: number) => number
) {
  const { width } = ctx.canvas
  const length = shape.tailZ - shape.noseZ
  const around = Math.PI * 2 * shape.radius
  const start = (1.5 / length) * width
  const end = (11.5 / length) * width
  // Window level sits 1.1 m below the centreline, a fifth of the way round from the belly
  for (const [side, up] of [
    [0.19, 1],
    [0.81, -1]
  ]) {
    const deep = (depth: number) => (depth / around) * (row(0) - row(1))
    const centre = row(side)
    ctx.fillStyle = FACE_NAVY
    ctx.beginPath()
    ctx.moveTo(start, centre - deep(0.4))
    ctx.lineTo(end, centre - deep(0.15) - up * deep(0.2))
    // The tip curls up into a dimple
    ctx.quadraticCurveTo(
      end + deep(0.5),
      centre - up * deep(0.5),
      end + deep(0.2),
      centre - up * deep(0.9)
    )
    ctx.lineTo(end - deep(0.1), centre + deep(0.15) - up * deep(0.2))
    ctx.lineTo(start, centre + deep(0.4))
    ctx.closePath()
    ctx.fill()
  }
}

// Antonov Airlines colours: the cheatline's yellow and royal blue
const ANTONOV_YELLOW = '#ffd100'
const ANTONOV_BLUE = '#0047ab'

/**
 * Antonov's paint: a grey belly under a yellow-over-blue cheatline low on each side, which
 * sweeps up the rear fuselage to the tailplane, and the "МРІЯ" and "ANTONOV 225" titles.
 */
function antonovLivery(
  ctx: CanvasRenderingContext2D,
  shape: AirlinerShape,
  row: (around: number) => number
) {
  const { width, height } = ctx.canvas
  const length = shape.tailZ - shape.noseZ
  const around = Math.PI * 2 * shape.radius * shape.tall
  // Canvas pixels per metre along the body and around it
  const alongScale = width / length
  const aroundScale = height / around
  const at = (metres: number) => metres * alongScale
  const tall = (metres: number) => metres * aroundScale
  // The cheatline runs at cargo floor level, then climbs the last fifth of the body
  const climbFrom = at(length * 0.75)
  const climbTo = at(length * 0.93)
  for (const [side, up] of [
    [0.18, -1],
    [0.82, 1]
  ]) {
    const line = row(side)
    const rise = tall(4) * up
    // Grey belly from the cheatline down
    ctx.fillStyle = BELLY
    ctx.fillRect(0, up < 0 ? line : 0, width, up < 0 ? height - line : line)
    /** One stripe `from` to `to` metres above the line, narrowing as it climbs. */
    const stripe = (from: number, to: number, color: string) => {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.moveTo(at(1), line + tall(from) * up)
      ctx.lineTo(climbFrom, line + tall(from) * up)
      ctx.lineTo(climbTo, line + rise + tall(from * 0.4) * up)
      ctx.lineTo(climbTo, line + rise + tall(to * 0.4) * up)
      ctx.lineTo(climbFrom, line + tall(to) * up)
      ctx.lineTo(at(1), line + tall(to) * up)
      ctx.closePath()
      ctx.fill()
    }
    stripe(0.1, 0.65, ANTONOV_BLUE)
    stripe(0.75, 1.4, ANTONOV_YELLOW)
  }
  title(ctx, shape, row, 'ANTONOV 225', 4, 0.9, 0.2, ANTONOV_BLUE)
  title(ctx, shape, row, 'МРІЯ', 16, 2.6, 0.2, ANTONOV_BLUE)
}

/**
 * Writes `text` on both sides of the body, `from` metres behind the nose and `size` metres
 * tall, its foot `around` of the way round from the belly. The right side reads from the
 * nose backward, so its text is mirrored; the left side runs upward down the canvas, so its
 * text flips.
 */
function title(
  ctx: CanvasRenderingContext2D,
  shape: AirlinerShape,
  row: (around: number) => number,
  text: string,
  from: number,
  size: number,
  around: number,
  color: string
) {
  const { width, height } = ctx.canvas
  const alongScale = width / (shape.tailZ - shape.noseZ)
  const aroundScale = height / (Math.PI * 2 * shape.radius * shape.tall)
  for (const right of [true, false]) {
    ctx.save()
    ctx.translate(from * alongScale, row(right ? around : 1 - around))
    // Drawn in decimetres, so the font size stays a whole number of pixels
    ctx.scale((alongScale / 10) * (right ? -1 : 1), (aroundScale / 10) * (right ? 1 : -1))
    ctx.fillStyle = color
    ctx.font = `italic bold ${size * 10}px sans-serif`
    ctx.textAlign = right ? 'right' : 'left'
    ctx.textBaseline = 'bottom'
    ctx.fillText(text, 0, 0)
    ctx.restore()
  }
}

// Cabin windows: metres between them, their width and height, and their height on the body
// as a share of the way round from the belly
const WINDOW_PITCH = 0.53
const WINDOW_WIDTH = 0.24
const WINDOW_HEIGHT = 0.34
const WINDOW_ROW = 0.285
// A passenger door's width and height in metres
const DOOR_WIDTH = 0.85
const DOOR_HEIGHT = 1.85

/** Paints the fuselage: belly, cabin windows and doors, the windscreen, titles, and tail colours. */
function liveryTexture(shape: AirlinerShape, sharp: boolean) {
  const look = lookOf(shape)
  const { canvas, ctx } = sharp ? paintCanvas(4096, 512) : paintCanvas(2048, 256)
  const { width, height } = canvas
  const length = shape.tailZ - shape.noseZ
  const girth = Math.PI * 2 * shape.radius * shape.tall
  // Canvas rows run around the fuselage: 0 at the belly, 0.25 on the right, 0.5 on top
  const row = (around: number) => (1 - around) * height
  const at = (metres: number) => (metres / length) * width
  const tall = (metres: number) => (metres / girth) * height
  const colours = airlinerColours(shape)
  ctx.fillStyle = colours.paint
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = colours.belly
  ctx.fillRect(0, row(0.085), width, height)
  ctx.fillRect(0, 0, width, row(0.915))

  if (shape.livery === 'whale') {
    // The tail's colour sweeps down the rear fuselage and along the belly
    ctx.fillStyle = shape.accent
    ctx.beginPath()
    ctx.moveTo(width, 0)
    for (let i = 0; i <= 32; i++) {
      const around = i / 32
      ctx.lineTo(width * (0.62 + 0.3 * (Math.abs(around - 0.5) * 2) ** 2), row(around))
    }
    ctx.lineTo(width, height)
    ctx.closePath()
    ctx.fill()
    smile(ctx, shape, row)
    return skinTexture(canvas)
  }
  if (shape.livery === 'antonov') antonovLivery(ctx, shape, row)
  else if (isAirline(shape.livery)) {
    paintAirline(shape.livery, {
      ctx,
      shape,
      length,
      at,
      row,
      alongScale: width / length,
      aroundScale: height / girth
    })
  } else {
    // The fin's colour sweeps down the rear fuselage, further forward toward the belly,
    // behind a paler pinstripe
    const sweep = (shift: number, color: string) => {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.moveTo(width, 0)
      for (let i = 0; i <= 48; i++) {
        const around = i / 48
        const low = (Math.abs(around - 0.5) * 2) ** 1.6
        ctx.lineTo(width * (0.86 - 0.17 * low + shift), row(around))
      }
      ctx.lineTo(width, height)
      ctx.closePath()
      ctx.fill()
    }
    sweep(-0.03, tint(shape.accent, 0.55))
    sweep(-0.022, shape.paint)
    sweep(0, shape.accent)
    if (look.titles) {
      const size = shape.radius * 0.62
      title(ctx, shape, row, look.titles, length * 0.15, size, 0.335, shape.accent)
    }
  }

  // Cabin windows along each side, except on a freighter, with gaps at the doors
  const doors = shape.freighter ? [] : look.doors.map(share => share * length)
  if (!shape.freighter) {
    const from = look.noseLength * shape.radius * 1.25
    const to = length - shape.radius * TAIL_LENGTH * 0.72
    for (const around of [WINDOW_ROW, 1 - WINDOW_ROW]) {
      for (let x = from; x < to; x += WINDOW_PITCH) {
        if (doors.some(door => Math.abs(x + WINDOW_WIDTH / 2 - door) < DOOR_WIDTH * 0.8)) continue
        const [left, top] = [at(x), row(around) - tall(WINDOW_HEIGHT) / 2]
        ctx.fillStyle = '#9aa3ab'
        ctx.beginPath()
        ctx.roundRect(left - 1, top - 1, at(WINDOW_WIDTH) + 2, tall(WINDOW_HEIGHT) + 2, 4)
        ctx.fill()
        ctx.fillStyle = GLASS
        ctx.beginPath()
        ctx.roundRect(left, top, at(WINDOW_WIDTH), tall(WINDOW_HEIGHT), 3)
        ctx.fill()
      }
    }
  }
  // Each door is an outline with a small window, its sill below the cabin windows
  ctx.lineWidth = 1.5
  for (const door of doors) {
    for (const around of [WINDOW_ROW, 1 - WINDOW_ROW]) {
      const up = around < 0.5 ? -1 : 1
      const sill = row(around) - up * tall(DOOR_HEIGHT * 0.62)
      ctx.strokeStyle = '#7d858d'
      ctx.beginPath()
      ctx.roundRect(
        at(door - DOOR_WIDTH / 2),
        Math.min(sill, sill + up * tall(DOOR_HEIGHT)),
        at(DOOR_WIDTH),
        tall(DOOR_HEIGHT),
        3
      )
      ctx.stroke()
      ctx.fillStyle = GLASS
      ctx.beginPath()
      ctx.roundRect(at(door - 0.1), row(around) - tall(0.14), at(0.2), tall(0.28), 2)
      ctx.fill()
    }
  }

  // Cockpit windows wrap the top of the nose
  const nose = look.noseLength * shape.radius
  const corner = ([behind, degrees]: [number, number], right: boolean): [number, number] => [
    at(behind * nose),
    row(0.5 + (right ? -1 : 1) * (degrees / 360))
  ]
  ctx.lineJoin = 'round'
  for (const right of [true, false]) {
    for (const pane of look.panes) {
      ctx.beginPath()
      pane.forEach((point, i) => {
        const [x, y] = corner(point, right)
        if (i === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      })
      ctx.closePath()
      // A wide black surround joins the panes into a mask; otherwise a thin frame
      ctx.strokeStyle = look.mask ? '#0b0f13' : '#59626b'
      ctx.lineWidth = look.mask ? 9 : 2.5
      ctx.stroke()
      ctx.fillStyle = GLASS
      ctx.fill()
    }
  }
  return skinTexture(canvas)
}

/**
 * Paints a fin. An airline's tail is drawn as it looks from the side, then stretched row by
 * row to fit the fin's skin, which runs from the leading edge to the trailing edge at every
 * height. Other fins take their own colour with two paler bands sweeping up them.
 */
function finTexture(shape: AirlinerShape, stations: SurfaceStation[]) {
  if (isAirline(shape.livery)) {
    const [foot, tip] = [stations[0].y, stations[stations.length - 1].y]
    const front = Math.min(...stations.map(station => station.z))
    const back = Math.max(...stations.map(station => station.z + station.chord))
    const tall = 512
    const scale = tall / (tip - foot)
    const wide = Math.ceil((back - front) * scale)
    const side = paintCanvas(wide, tall)
    paintFin(shape.livery, side.ctx, wide, tall)
    const { canvas, ctx } = paintCanvas(256, tall)
    for (let row = 0; row < tall; row++) {
      // The fin's leading edge and chord at this row's height
      const y = tip - (row + 0.5) / scale
      const above = Math.max(
        1,
        stations.findIndex(station => station.y >= y)
      )
      const [low, high] = [stations[above - 1], stations[above]]
      const share = (y - low.y) / (high.y - low.y || 1)
      const lead = low.z + (high.z - low.z) * share
      const chord = low.chord + (high.chord - low.chord) * share
      ctx.drawImage(side.canvas, (lead - front) * scale, row, chord * scale, 1, 0, row, 256, 1)
    }
    return skinTexture(canvas)
  }
  const { canvas, ctx } = paintCanvas(256, 256)
  ctx.fillStyle = shape.accent
  ctx.fillRect(0, 0, 256, 256)
  // The canvas runs from the leading edge across to the trailing edge, and from the fin's
  // tip down to its root. Each band climbs toward the trailing edge.
  const band = (from: number, deep: number, color: string) => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(0, 256 * from)
    ctx.quadraticCurveTo(128, 256 * (from - 0.1), 256, 256 * (from - 0.55))
    ctx.lineTo(256, 256 * (from - 0.55 + deep * 1.6))
    ctx.quadraticCurveTo(128, 256 * (from - 0.1 + deep * 1.2), 0, 256 * (from + deep))
    ctx.closePath()
    ctx.fill()
  }
  if (!shape.livery) {
    band(0.5, 0.1, tint(shape.accent, 0.3))
    band(0.66, 0.07, tint(shape.accent, 0.62))
  }
  return skinTexture(canvas)
}

let wingSkin: CanvasTexture | null = null
let fanSkin: CanvasTexture | null = null

/** Paints a wing: grey skin, a bright leading edge, and the joints of its moving panels. */
function wingTexture() {
  if (wingSkin) return wingSkin
  const { canvas, ctx } = paintCanvas(256, 256)
  ctx.fillStyle = '#b9bdc2'
  ctx.fillRect(0, 0, 256, 256)
  // u runs across the canvas from the leading edge; the canvas's top is the wingtip
  const edge = ctx.createLinearGradient(0, 0, 26, 0)
  edge.addColorStop(0, '#e9ecef')
  edge.addColorStop(0.8, '#dfe2e6')
  edge.addColorStop(1, '#b9bdc2')
  ctx.fillStyle = edge
  ctx.fillRect(0, 0, 26, 256)
  ctx.fillStyle = '#a4a9af'
  ctx.fillRect(160, 70, 96, 186)
  ctx.strokeStyle = '#7f858c'
  ctx.lineWidth = 1.5
  for (const [x1, y1, x2, y2] of [
    [26, 0, 26, 256],
    [176, 70, 176, 240],
    [190, 22, 190, 68],
    [160, 70, 256, 70],
    [190, 22, 256, 22],
    [176, 168, 256, 168]
  ]) {
    ctx.beginPath()
    ctx.moveTo(x1, y1)
    ctx.lineTo(x2, y2)
    ctx.stroke()
  }
  wingSkin = skinTexture(canvas)
  return wingSkin
}

/** Paints a fan seen from the front: dark blades swept round a hub. */
function fanTexture() {
  if (fanSkin) return fanSkin
  const { canvas, ctx } = paintCanvas(256, 256)
  ctx.fillStyle = '#0c0e10'
  ctx.fillRect(0, 0, 256, 256)
  ctx.translate(128, 128)
  const blades = 20
  for (let i = 0; i < blades; i++) {
    ctx.rotate((Math.PI * 2) / blades)
    const shade = ctx.createLinearGradient(0, -8, 0, 22)
    shade.addColorStop(0, '#565d64')
    shade.addColorStop(1, '#1a1d20')
    ctx.fillStyle = shade
    ctx.beginPath()
    ctx.moveTo(26, -3)
    ctx.quadraticCurveTo(80, -16, 127, 4)
    ctx.lineTo(127, 26)
    ctx.quadraticCurveTo(80, 6, 26, 5)
    ctx.closePath()
    ctx.fill()
  }
  fanSkin = skinTexture(canvas)
  return fanSkin
}

let fanBlur: CanvasTexture | null = null

/**
 * Paints a fan turning too fast to see its blades: a dark disc with soft rings of shine and
 * the faint ghosts of its blades.
 */
function fanBlurTexture() {
  if (fanBlur) return fanBlur
  const { canvas, ctx } = paintCanvas(256, 256)
  const shade = ctx.createRadialGradient(128, 128, 28, 128, 128, 128)
  shade.addColorStop(0, '#08090a')
  shade.addColorStop(0.45, '#23272c')
  shade.addColorStop(0.62, '#15181b')
  shade.addColorStop(0.86, '#2b3036')
  shade.addColorStop(1, '#0c0d0f')
  ctx.fillStyle = shade
  ctx.fillRect(0, 0, 256, 256)
  ctx.translate(128, 128)
  ctx.fillStyle = 'rgb(170 180 192 / 0.3)'
  for (let ghost = 0; ghost < FAN_BLADES; ghost++) {
    ctx.rotate((Math.PI * 2) / FAN_BLADES)
    ctx.beginPath()
    ctx.moveTo(30, 0)
    ctx.lineTo(128, -10)
    ctx.lineTo(128, 14)
    ctx.closePath()
    ctx.fill()
  }
  fanBlur = skinTexture(canvas)
  return fanBlur
}

/** The wing's outline and shape at any distance out, in the tilted wing's own axes. */
export function wingForm(shape: AirlinerShape) {
  const { wing, radius } = shape
  const look = lookOf(shape)
  const rootX = radius * 0.85
  const reach = wing.halfSpan - rootX
  // The trailing edge kinks a third of the way out, where the inboard flap ends
  const kinkX = rootX + reach * 0.32
  const kinkZ = wing.rootZ + wing.rootChord * 0.78
  const share = (x: number) => (x - rootX) / reach
  // A raked tip sweeps the last tenth of the leading edge back to a point
  const rake = (x: number) =>
    wing.tip === 'raked' ? wing.tipChord * 0.78 * Math.max(0, (share(x) - 0.9) / 0.1) ** 1.6 : 0
  const leading = (x: number) => wing.rootZ + (wing.tipZ - wing.rootZ) * share(x) + rake(x)
  const trailing = (x: number) =>
    x < kinkX
      ? wing.rootZ + wing.rootChord + ((kinkZ - wing.rootZ - wing.rootChord) * share(x)) / 0.32
      : kinkZ + ((wing.tipZ + wing.tipChord - kinkZ) * (x - kinkX)) / (wing.halfSpan - kinkX)
  const chord = (x: number) => trailing(x) - leading(x)
  /** Height the wing bends up to under its own lift. */
  const height = (x: number) => look.flex * wing.halfSpan * Math.max(0, share(x)) ** 2
  const thick = (x: number) => lerp(0.15, 0.1, Math.min(1, Math.max(0, share(x)) * 1.6))
  const station = (x: number): SurfaceStation => ({
    x,
    y: height(x),
    z: leading(x),
    chord: chord(x),
    thick: thick(x),
    twist: lerp(0.03, -0.035, Math.max(0, share(x)))
  })
  return { rootX, kinkX, reach, share, leading, trailing, chord, height, thick, station }
}

// The wing section's curve, as a share of its chord
const WING_CAMBER = 0.02

/** Stations that turn a wingtip up into a blended winglet, starting from the tip itself. */
function wingletStations(
  tip: SurfaceStation,
  options: {
    height: number
    /** Radians from level that the winglet stands at. */
    cant: number
    /** Radius of the curve from the wing into the winglet, as a share of its height. */
    curve: number
    sweep: number
    /** Chord at the top as a share of the tip's. */
    taper: number
  }
): SurfaceStation[] {
  const { height, cant, curve, sweep, taper } = options
  const radius = height * curve
  const stations: SurfaceStation[] = [{ ...tip, twist: 0 }]
  const arc = radius * cant
  const straight = Math.max(0, (height - radius * (1 - Math.cos(cant))) / Math.sin(cant))
  const total = arc + straight
  const place = (run: number, x: number, y: number) => {
    const done = run / total
    stations.push({
      x: tip.x + x,
      y: tip.y + y,
      z: tip.z + run * Math.tan(sweep),
      chord: tip.chord * lerp(1, taper, done ** 0.8),
      thick: 0.09
    })
  }
  for (let i = 1; i <= 4; i++) {
    const angle = (cant * i) / 4
    place(radius * angle, radius * Math.sin(angle), radius * (1 - Math.cos(angle)))
  }
  for (let i = 1; i <= 3; i++) {
    const run = (straight * i) / 3
    place(
      arc + run,
      radius * Math.sin(cant) + run * Math.cos(cant),
      radius * (1 - Math.cos(cant)) + run * Math.sin(cant)
    )
  }
  return stations
}

/** A moving panel on its hinge: where the hinge starts, and how the hinge line lies. */
export type Hinged = {
  geometry: BufferGeometry
  pivot: [number, number, number]
  /** Radians about the vertical that turn the panel's own X axis along the hinge. */
  sweep: number
  /** Radians the hinge line climbs toward the wingtip. */
  rise: number
  /** Metres from the hinge to the panel's trailing edge. */
  chord: number
  /** Radians the panel lies nose-up at rest, to sit flush with the skin. */
  rest: number
}

/**
 * Wings, their tips, and their moving panels for both sides: index 0 is the left wing.
 * Everything is in the tilted wing's own axes, the root on the centreline.
 */
function wingParts(shape: AirlinerShape) {
  const { wing, radius } = shape
  const form = wingForm(shape)
  const family = shape.family ?? 'a320'
  // Wingtips that fold hinge this far from the centreline; others end at the tip
  const hinge = wing.halfSpan - (wing.fold ?? 0)
  const spans = [radius * 0.3, form.rootX, ...[0.14, 0.32, 0.46, 0.6, 0.74, 0.86].map(at)]
  function at(share: number) {
    return form.rootX + form.reach * share
  }
  const outer = [0.91, 0.94, 0.97, 0.99, 1].map(at)
  const main = [...spans, ...outer.filter(x => x < hinge - 0.01), hinge].map(form.station)
  const tipStation = form.station(wing.halfSpan)
  const beyond = outer.filter(x => x > hinge + 0.01).map(form.station)
  // What carries on past the hinge, or past the tip: a folding tip, and a tip device
  let tipStations: SurfaceStation[][] = []
  if (wing.fold) tipStations = [[form.station(hinge), ...beyond]]
  else if (wing.tip === 'plain') main.push(...roundedTip(tipStation))
  else if (wing.tip === 'sharklet') {
    tipStations = [
      wingletStations(
        tipStation,
        family === 'a350'
          ? { height: wing.tipChord * 1.25, cant: radians(62), curve: 1, sweep: 0.9, taper: 0.22 }
          : {
              height: Math.min(wing.tipChord * 1.5, 2.9),
              cant: radians(80),
              curve: 0.38,
              sweep: 0.62,
              taper: 0.34
            }
      )
    ]
  } else if (wing.tip === 'split') {
    const down: SurfaceStation[] = [0, 0.5, 1].map(run => ({
      x: tipStation.x + run * wing.tipChord * 0.6,
      y: tipStation.y - run * wing.tipChord * 0.62,
      z: tipStation.z + wing.tipChord * (0.38 + run * 0.75),
      chord: wing.tipChord * lerp(0.6, 0.2, run),
      thick: 0.09
    }))
    tipStations = [
      wingletStations(tipStation, {
        height: wing.tipChord * 1.85,
        cant: radians(64),
        curve: 0.4,
        sweep: 0.68,
        taper: 0.3
      }),
      down
    ]
  }

  /** A flap between two shares of the span: a slim section tucked inside the wing's rear. */
  const flap = (from: number, to: number, side: 1 | -1): Hinged => {
    const stations = [from, (from + to) / 2, to].map(share => {
      const x = at(share)
      const chord = form.chord(x) * 0.26
      return { x, y: form.height(x), z: form.trailing(x) - chord * 1.02, chord, thick: 0.15 }
    })
    const [first, last] = [stations[0], stations[2]]
    const sweep = -Math.atan2(last.z - first.z, last.x - first.x) * side
    const geometry = surfaceGeometry(stations, { side, caps: 'both' })
    geometry.translate(-first.x * side, -first.y, -first.z).rotateY(-sweep)
    return {
      geometry,
      pivot: [first.x * side, first.y, first.z],
      sweep,
      rise: 0,
      chord: (stations[0].chord + stations[2].chord) / 2,
      rest: 0
    }
  }
  /** A spoiler panel lying on the upper skin ahead of the flaps. */
  const spoiler = (from: number, to: number, side: 1 | -1): Hinged => {
    const line = [from, to].map(share => {
      const x = at(share)
      const chord = form.chord(x)
      const skin = (c: number) => form.height(x) + upperSkin(c, form.thick(x), WING_CAMBER) * chord
      return { x, y: skin(0.62), z: form.leading(x) + chord * 0.62, chord, drop: skin(0.76) }
    })
    const [a, b] = line
    const length = Math.hypot(b.x - a.x, b.z - a.z)
    const outline: Outline = [
      [0, 0],
      [length * side, 0],
      [length * side, b.chord * 0.14],
      [0, a.chord * 0.14]
    ]
    const geometry = plateGeometry(side === 1 ? outline : outline.reverse(), 0.035)
    geometry.translate(0, 0.03, 0)
    return {
      geometry,
      pivot: [a.x * side, a.y, a.z],
      sweep: -Math.atan2(b.z - a.z, b.x - a.x) * side,
      rise: Math.atan2(b.y - a.y, length) * side,
      chord: a.chord * 0.14,
      rest: Math.atan2(a.y - a.drop, a.chord * 0.14)
    }
  }
  /** Fairings under the wing that cover the flap tracks. */
  const canoes = (side: 1 | -1) =>
    mergeGeometries(
      [0.17, 0.43, 0.62].map(share => {
        const x = at(share)
        const chord = form.chord(x)
        const long = chord * 0.42
        const wide = Math.max(0.16, chord * 0.035)
        const canoe = latheGeometry(
          [
            [0.001, 0],
            [wide * 0.6, long * 0.08],
            [wide, long * 0.35],
            [wide * 0.8, long * 0.7],
            [0.001, long]
          ],
          10
        )
        canoe.scale(0.7, 1, 1)
        canoe.translate(
          x * side,
          form.height(x) - chord * form.thick(x) * 0.32,
          form.trailing(x) - long * 0.82
        )
        return canoe
      })
    )
  const sides: (1 | -1)[] = [-1, 1]
  const lowWing = wing.y <= 0
  return {
    form,
    hinge,
    wings: sides.map(side => surfaceGeometry(main, { side, camber: WING_CAMBER, caps: 'tip' })),
    tips: sides.map(side =>
      tipStations.length
        ? mergeGeometries(
            tipStations.map(stations =>
              surfaceGeometry(stations, { side, camber: wing.fold ? WING_CAMBER : 0, caps: 'tip' })
            )
          )
        : null
    ),
    flaps: sides.map(side => [flap(0.07, 0.31, side), flap(0.34, 0.72, side)]),
    spoilers: sides.map(side => [spoiler(0.36, 0.7, side)]),
    // Turboprops hide their short flap tracks inside the wing
    canoes: sides.map(side => (lowWing || !shape.props ? canoes(side) : null))
  }
}

// Blades on a turbofan's fan
const FAN_BLADES = 18

/**
 * A fan's blades as one piece round the engine's axis: wide, swept, and twisted from
 * nearly fore and aft at the root to nearly flat at the tip. They turn anticlockwise seen
 * from ahead.
 */
function fanBlades(radius: number) {
  const stations: SurfaceStation[] = [0.3, 0.45, 0.62, 0.8, 0.93, 1].map(share => ({
    x: 0,
    y: radius * share,
    z: -radius * (0.14 + 0.05 * share),
    chord: radius * (0.2 + 0.12 * Math.sin(share * 2.4)),
    thick: lerp(0.1, 0.035, share),
    twist: lerp(0.45, 1.1, share)
  }))
  const blade = surfaceGeometry(stations, { side: -1, pivot: 0.5, caps: 'tip' })
  return mergeGeometries(
    Array.from({ length: FAN_BLADES }, (_, i) =>
      blade.clone().rotateZ((i / FAN_BLADES) * Math.PI * 2)
    )
  )
}

/** The white swirl painted on a spinner, a strip winding round it from near the tip to the base. */
function swirlGeometry(profile: [radius: number, z: number][]) {
  const first = profile[0][1]
  const last = profile[profile.length - 1][1]
  const radiusAt = (z: number) => {
    const next = Math.max(
      1,
      profile.findIndex(([, at]) => at >= z)
    )
    const [[r0, z0], [r1, z1]] = [profile[next - 1], profile[next]]
    return lerp(r0, r1, (z - z0) / (z1 - z0))
  }
  const positions: number[] = []
  const index: number[] = []
  const steps = 12
  for (let step = 0; step <= steps; step++) {
    const share = lerp(0.3, 0.96, step / steps)
    const z = lerp(first, last, share)
    // Proud of the spinner's skin by a few millimetres, so the two never flicker
    const radius = radiusAt(z) * 1.02 + 0.004
    for (const edge of [-0.3, 0.3]) {
      const angle = share * 3.8 + edge
      positions.push(Math.cos(angle) * radius, Math.sin(angle) * radius, z - 0.004)
    }
    if (step > 0) {
      const corner = step * 2
      index.push(corner - 2, corner - 1, corner, corner - 1, corner + 1, corner)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

/** A turbofan in its nacelle, the intake at z = 0: each piece takes its own paint. */
function turbofanParts(radius: number, length: number) {
  const r = radius
  const l = length
  const spinner: [radius: number, z: number][] = [
    [0.001, 0.085 * l],
    [0.1 * r, 0.11 * l],
    [0.2 * r, 0.155 * l],
    [0.26 * r, 0.2 * l]
  ]
  return {
    cowl: latheGeometry([
      [0.905 * r, 0.035 * l],
      [0.965 * r, 0.1 * l],
      [r, 0.3 * l],
      [0.99 * r, 0.5 * l],
      [0.93 * r, 0.7 * l],
      [0.84 * r, 0.84 * l],
      [0.8 * r, 0.88 * l]
    ]),
    // The intake's bare metal lip, from inside the duct round to the cowl
    lip: latheGeometry([
      [0.8 * r, 0.045 * l],
      [0.815 * r, 0.014 * l],
      [0.852 * r, 0],
      [0.888 * r, 0.012 * l],
      [0.905 * r, 0.035 * l]
    ]),
    duct: latheGeometry([
      [0.78 * r, 0.2 * l + 0.36 * r],
      [0.78 * r, 0.2 * l],
      [0.79 * r, 0.1 * l],
      [0.8 * r, 0.045 * l]
    ]),
    // A fan painted on a disc, for aircraft seen only from afar
    fan: new CircleGeometry(0.78 * r, 28).rotateY(Math.PI).translate(0, 0, 0.2 * l),
    // The player's own fan: blades that turn in front of the fixed vanes behind them, and
    // a disc that stands in for the blades once they turn too fast to see
    blades: fanBlades(0.775 * r).translate(0, 0, 0.2 * l + 0.12 * r),
    vanes: new CircleGeometry(0.78 * r, 28).rotateY(Math.PI).translate(0, 0, 0.2 * l + 0.34 * r),
    blur: new CircleGeometry(0.775 * r, 32).rotateY(Math.PI).translate(0, 0, 0.2 * l - 0.05 * r),
    swirl: swirlGeometry(spinner),
    spinner: latheGeometry(spinner, 16),
    // The hot end: the back of the fan duct, the core cowl, its nozzle, and the plug
    core: mergeGeometries([
      latheGeometry([
        [0.8 * r, 0.88 * l],
        [0.58 * r, 0.8 * l]
      ]),
      latheGeometry([
        [0.58 * r, 0.8 * l],
        [0.52 * r, 0.9 * l],
        [0.42 * r, 1.02 * l],
        [0.34 * r, 1.1 * l]
      ]),
      latheGeometry([
        [0.34 * r, 1.1 * l],
        [0.22 * r, 1.04 * l]
      ]),
      latheGeometry([
        [0.22 * r, 1.04 * l],
        [0.12 * r, 1.16 * l],
        [0.001, 1.26 * l]
      ])
    ])
  }
}

/** A propeller blade along +Y from the hub: broad in the middle, twisted flatter to the tip. */
export function bladeGeometry(radius: number) {
  const stations: SurfaceStation[] = [0.14, 0.3, 0.5, 0.7, 0.88, 1].map(share => ({
    x: 0,
    y: radius * share,
    z: -radius * 0.13 * Math.sin(share * 2.6) * (0.5 + share * 0.5),
    chord: radius * 0.2 * Math.sin(Math.min(1, share * 1.5) * 1.9) ** 0.8 * (1.12 - share * 0.55),
    thick: lerp(0.24, 0.07, share),
    twist: lerp(0.55, 1.15, share)
  }))
  return surfaceGeometry(stations, { pivot: 0.4, caps: 'tip' })
}

/** A turboprop's nacelle under a high wing, the propeller's hub at z = 0. */
function turbopropParts(shape: AirlinerShape, wingUnder: number) {
  const r = shape.engineRadius
  const l = shape.engineLength
  const roof = Math.max(r * 0.9, wingUnder - shape.engineY + 0.06)
  const sections: Section[] = [
    [0, 0.5 * r, 0.42 * r, -0.62 * r, 2.2],
    [0.08 * l, 0.82 * r, 0.75 * r, -1.08 * r, 2.5],
    [0.25 * l, r, lerp(r, roof, 0.6), -1.2 * r, 2.6],
    [0.45 * l, r, roof, -1.15 * r, 2.6],
    [0.75 * l, 0.72 * r, roof, -0.7 * r, 2.4],
    [l, 0.22 * r, roof * 0.98, roof * 0.55, 2]
  ]
  const hub = r * 0.42
  return {
    nacelle: loftGeometry(smoothSections(sections, 3), 0, l, undefined, 20),
    // The air intake under the spinner
    intake: new CircleGeometry(1, 16)
      .scale(r * 0.42, r * 0.2, 1)
      .rotateY(Math.PI)
      .translate(0, -r * 0.78, 0.045 * l),
    spinner: latheGeometry(
      [
        [0.001, -0.62],
        [hub * 0.45, -0.52],
        [hub * 0.85, -0.25],
        [hub, 0.02],
        [hub * 0.98, 0.12]
      ],
      16
    ),
    blade: bladeGeometry(shape.props?.radius ?? 2)
  }
}

/** The pylon that hangs a nacelle ahead of and below the wing, in the nacelle's own axes. */
function pylonGeometry(shape: AirlinerShape, form: ReturnType<typeof wingForm>, x: number) {
  const { engineRadius: r, engineLength: l, engineY, wing } = shape
  const [, front] = shape.engines.find(([out]) => out === x) ?? [x, 0]
  const under = wing.y + x * Math.sin(wing.dihedral) + form.height(x) - engineY
  const lead = form.leading(x) - front
  const chord = form.chord(x)
  return surfaceGeometry(
    [
      { x: 0, y: r * 0.55, z: l * 0.2, chord: l * 0.78, thick: 0.1 },
      {
        x: 0,
        y: Math.min(r * 0.95, under - 0.05),
        z: l * 0.3,
        chord: lead - l * 0.3 + chord * 0.55,
        thick: 0.07
      },
      { x: 0, y: under, z: lead + chord * 0.02, chord: chord * 0.55, thick: 0.06 }
    ],
    { caps: 'none' }
  )
}

/** Fairing that blends the wing into the body: under a low wing, or over a high one. */
function fairingGeometry(shape: AirlinerShape) {
  const { wing, radius, tall } = shape
  const from = wing.rootZ - wing.rootChord * 0.22
  const to = wing.rootZ + wing.rootChord * 1.25
  const long = to - from
  const height = radius * tall
  const low = wing.y <= 0
  // Its deep side reaches past the body's skin; its other side hides inside the body
  const deep = low ? -height * 1.07 : height * 1.1
  const shallow = low ? wing.y + radius * 0.34 : wing.y - radius * 0.3
  const section = (share: number, wide: number, swell: number): Section => {
    const reach = lerp(low ? -height * 0.9 : height * 0.9, deep, swell)
    const inner = lerp(low ? -height * 0.85 : height * 0.85, shallow, swell)
    const half = radius * wide * (low ? 1 : 0.72)
    return [from + long * share, half, Math.max(reach, inner), Math.min(reach, inner), 2.7]
  }
  return loftGeometry(
    smoothSections(
      [
        section(0, 0.3, 0),
        section(0.12, 0.92, 0.6),
        section(0.3, 1.13, 1),
        section(0.7, 1.13, 1),
        section(0.88, 0.9, 0.6),
        section(1, 0.3, 0)
      ],
      3
    ),
    from,
    to,
    undefined,
    24
  )
}

/**
 * Geometry and paint for an airliner's fuselage, wings, moving panels, engines, and tail.
 * `sharp` paints the fuselage at full detail, for the aircraft the player flies.
 */
export function airlinerParts(shape: AirlinerShape, sharp = true) {
  const { radius } = shape
  const look = lookOf(shape)
  const wings = wingParts(shape)
  const { form } = wings
  const stabChord = shape.tailSpan * 0.36
  const stabZ = shape.tailZ - stabChord - radius * 0.9
  const stabTip = { x: shape.tailSpan / 2, z: stabZ + shape.tailSpan * 0.3 }
  const stab: SurfaceStation[] = [
    { x: radius * 0.1, y: 0, z: stabZ - stabChord * 0.04, chord: stabChord * 1.04, thick: 0.1 },
    {
      x: stabTip.x * 0.55,
      y: 0,
      z: lerp(stabZ, stabTip.z, 0.53),
      chord: stabChord * 0.68,
      thick: 0.09
    },
    { x: stabTip.x, y: 0, z: stabTip.z, chord: stabChord * 0.4, thick: 0.09 },
    {
      x: stabTip.x + stabChord * 0.03,
      y: 0,
      z: stabTip.z + stabChord * 0.1,
      chord: stabChord * 0.26,
      thick: 0.07
    }
  ]
  const finChord = shape.finHeight * 0.95
  const finZ = shape.tailZ - finChord - radius * 0.6
  const finTipZ = finZ + shape.finHeight * 0.72
  // A fillet runs forward from the foot of the fin along the top of the body
  const fillet = finChord * look.dorsal
  const fin: SurfaceStation[] = [
    {
      x: 0,
      y: -radius * 0.35,
      z: finZ - fillet * 1.5,
      chord: finChord + fillet * 1.5,
      thick: 0.05
    },
    { x: 0, y: 0, z: finZ - fillet, chord: finChord + fillet, thick: 0.07 },
    {
      x: 0,
      y: shape.finHeight * 0.14,
      z: lerp(finZ, finTipZ, 0.14) - fillet * 0.12,
      chord: lerp(finChord, finChord * 0.36, 0.14) + fillet * 0.12,
      thick: 0.1
    },
    {
      x: 0,
      y: shape.finHeight * 0.55,
      z: lerp(finZ, finTipZ, 0.55),
      chord: lerp(finChord, finChord * 0.36, 0.55),
      thick: 0.1
    },
    { x: 0, y: shape.finHeight, z: finTipZ, chord: finChord * 0.36, thick: 0.09 },
    {
      x: 0,
      y: shape.finHeight + finChord * 0.02,
      z: finTipZ + finChord * 0.08,
      chord: finChord * 0.26,
      thick: 0.06
    }
  ]
  // Fins on the tailplane tips: swept back, their root as long as 85% of their height
  const end = shape.endFins ?? 0
  const endFin: SurfaceStation[] = [
    { x: 0, y: 0, z: 0, chord: end * 0.85, thick: 0.09 },
    { x: 0, y: end, z: end * 0.45, chord: end * 0.4, thick: 0.08 }
  ]
  const sides: (1 | -1)[] = [-1, 1]
  const paint = { roughness: 0.38, metalness: 0.1 }
  return {
    colours: airlinerColours(shape),
    fuselage: fuselageGeometry(shape),
    skin: shiny(new MeshStandardMaterial({ map: liveryTexture(shape, sharp), ...paint }), 0.5),
    fairing: fairingGeometry(shape),
    ...wings,
    wingSkin: shiny(new MeshStandardMaterial({ map: wingTexture(), roughness: 0.45 }), 0.4),
    // Where a T-tail's tailplane sits: the leading edge at the top of the fin
    finTipZ,
    stabRootZ: stabZ,
    stabs: sides.map(side => surfaceGeometry(stab, { side })),
    fin: surfaceGeometry(fin, { caps: 'tip' }),
    finSkin: shiny(new MeshStandardMaterial({ map: finTexture(shape, fin), ...paint }), 0.5),
    hump: shape.hump ? humpGeometry(shape.hump) : null,
    humpSkin: shape.hump
      ? shiny(new MeshStandardMaterial({ map: humpTexture(shape), ...paint }), 0.5)
      : null,
    endFin: shape.endFins ? surfaceGeometry(endFin, { caps: 'both' }) : null,
    stabTip,
    turbofan: shape.props ? null : turbofanParts(shape.engineRadius, shape.engineLength),
    fanSkin: shape.props ? null : new MeshStandardMaterial({ map: fanTexture(), roughness: 0.5 }),
    fanBlur: shape.props ? null : fanBlurTexture(),
    turboprop: shape.props
      ? turbopropParts(
          shape,
          shape.wing.y + shape.engines[0][0] * Math.sin(shape.wing.dihedral) - 0.12
        )
      : null,
    pylons: shape.props ? [] : shape.engines.map(([x]) => pylonGeometry(shape, form, x)),
    // Depth of the wing at the root, which sets how far the legs reach up into it
    thick: shape.wing.rootChord * 0.055
  }
}

export type AirlinerParts = ReturnType<typeof airlinerParts>
