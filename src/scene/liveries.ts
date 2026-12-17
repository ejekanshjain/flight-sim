import type { AirlinerShape } from '../sim/aircraft'

/** The airlines whose colours an airliner can fly in. */
export type Airline = Exclude<NonNullable<AirlinerShape['livery']>, 'whale' | 'antonov'>

/** What a livery needs to paint a fuselage skin, which wraps round the body on a canvas. */
export type Painter = {
  ctx: CanvasRenderingContext2D
  shape: AirlinerShape
  /** Metres from nose to tail. */
  length: number
  /** Canvas x of a point this many metres behind the nose. */
  at: (metres: number) => number
  /** Canvas y of a point this share of the way round: 0 at the belly, 0.5 on top. */
  row: (around: number) => number
  /** Canvas pixels per metre along the body and around it. */
  alongScale: number
  aroundScale: number
}

type Draw = (ctx: CanvasRenderingContext2D) => void
/** Paints a fin seen from the left, nose to the left, on a canvas `wide` by `tall` pixels. */
type FinArt = (ctx: CanvasRenderingContext2D, wide: number, tall: number) => void

/**
 * Draws on both sides of the body in the viewer's own frame: X to the right, Y down, in
 * tenths of a metre, with the origin at the left end of a block `wide` metres long whose
 * nose end is `from` metres behind the nose and whose foot is `around` of the way round.
 * Text reads left to right on both sides, as on a real aircraft.
 */
function sides(p: Painter, from: number, around: number, wide: number, draw: Draw) {
  for (const right of [true, false]) {
    p.ctx.save()
    p.ctx.translate(p.at(right ? from + wide : from), p.row(right ? around : 1 - around))
    p.ctx.scale((p.alongScale / 10) * (right ? -1 : 1), (p.aroundScale / 10) * (right ? 1 : -1))
    draw(p.ctx)
    p.ctx.restore()
  }
}

type Lettering = {
  /** Metres behind the nose where the text starts, and its height in metres. */
  from: number
  size: number
  /** Share of the way round from the belly to the foot of the letters. */
  around: number
  color: string
  /** The weight and slant, such as `bold` or `italic`, and the font family. */
  style: string
  family: string
  /** Extra space between letters, as a share of the size. */
  spacing?: number
}

const fontOf = (o: Lettering) => `${o.style} ${o.size * 10}px ${o.family}`

/** Width in metres that `text` takes when written with `write`. */
function widthOf(p: Painter, text: string, o: Lettering) {
  p.ctx.font = fontOf(o)
  const gap = (o.spacing ?? 0) * o.size * 10
  if (!gap) return p.ctx.measureText(text).width / 10
  return ([...text].reduce((sum, char) => sum + p.ctx.measureText(char).width + gap, 0) - gap) / 10
}

/** Writes `text` along both sides of the body, and returns its width in metres. */
function write(p: Painter, text: string, o: Lettering) {
  const wide = widthOf(p, text, o)
  const gap = (o.spacing ?? 0) * o.size * 10
  sides(p, o.from, o.around, wide, ctx => {
    ctx.font = fontOf(o)
    ctx.fillStyle = o.color
    ctx.textBaseline = 'alphabetic'
    ctx.textAlign = 'left'
    if (!gap) {
      ctx.fillText(text, 0, 0)
      return
    }
    let x = 0
    for (const char of text) {
      ctx.fillText(char, x, 0)
      x += ctx.measureText(char).width + gap
    }
  })
  return wide
}

/**
 * Paints the lower body on both sides up to `reach`, which gives the share of the way round
 * from the belly (0 to 0.5) for each share of the length from the nose.
 */
function lower(p: Painter, reach: (along: number) => number, color: string) {
  const { ctx } = p
  const steps = 96
  ctx.fillStyle = color
  for (const top of [false, true]) {
    ctx.beginPath()
    ctx.moveTo(p.at(0), p.row(top ? 1 : 0))
    for (let i = 0; i <= steps; i++) {
      const along = i / steps
      const up = Math.min(0.5, Math.max(0, reach(along)))
      ctx.lineTo(p.at(along * p.length), p.row(top ? 1 - up : up))
    }
    ctx.lineTo(p.at(p.length), p.row(top ? 1 : 0))
    ctx.closePath()
    ctx.fill()
  }
}

const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

const SANS = '"Helvetica Neue", Arial, sans-serif'
const SERIF = 'Georgia, "Times New Roman", serif'
/** Fills a closed shape through `points`, given as shares of a box at (x, y) of `size`. */
function shape(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  points: [number, number][],
  color: string
) {
  ctx.fillStyle = color
  ctx.beginPath()
  points.forEach(([px, py], i) => {
    if (i === 0) ctx.moveTo(x + px * size, y + py * size)
    else ctx.lineTo(x + px * size, y + py * size)
  })
  ctx.closePath()
  ctx.fill()
}

/** A kangaroo in full leap, facing left, in a box at (x, y) of `size`. */
function kangaroo(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const at = (px: number, py: number): [number, number] => [x + px * size, y + py * size]
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.moveTo(...at(0.06, 0.34))
  ctx.quadraticCurveTo(...at(0.14, 0.2), ...at(0.24, 0.2))
  ctx.lineTo(...at(0.25, 0.12))
  ctx.lineTo(...at(0.3, 0.22))
  // Along the back to the rump, and out along the tail
  ctx.quadraticCurveTo(...at(0.5, 0.26), ...at(0.66, 0.44))
  ctx.quadraticCurveTo(...at(0.84, 0.42), ...at(1, 0.14))
  ctx.quadraticCurveTo(...at(0.9, 0.5), ...at(0.7, 0.58))
  // Down the hind leg to the long foot
  ctx.quadraticCurveTo(...at(0.66, 0.7), ...at(0.5, 0.74))
  ctx.lineTo(...at(0.58, 0.92))
  ctx.lineTo(...at(0.3, 0.98))
  ctx.lineTo(...at(0.31, 0.93))
  ctx.lineTo(...at(0.48, 0.88))
  ctx.quadraticCurveTo(...at(0.38, 0.7), ...at(0.42, 0.56))
  // Under the chest and up the throat
  ctx.quadraticCurveTo(...at(0.3, 0.5), ...at(0.24, 0.36))
  ctx.quadraticCurveTo(...at(0.16, 0.34), ...at(0.06, 0.34))
  ctx.closePath()
  ctx.fill()
}

/** An oryx's head with its long swept horns, facing left, in a box at (x, y) of `size`. */
function oryx(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string) {
  const at = (px: number, py: number): [number, number] => [x + px * size, y + py * size]
  ctx.fillStyle = color
  // Two horns sweep up and back from the crown
  for (const lift of [0, 0.07]) {
    ctx.beginPath()
    ctx.moveTo(...at(0.4, 0.5))
    ctx.quadraticCurveTo(...at(0.62 + lift, 0.2), ...at(0.98, 0.02 + lift))
    ctx.quadraticCurveTo(...at(0.66 + lift, 0.28), ...at(0.47, 0.53))
    ctx.closePath()
    ctx.fill()
  }
  ctx.beginPath()
  ctx.moveTo(...at(0.38, 0.48))
  ctx.lineTo(...at(0.5, 0.5))
  // The ear, then the neck falling away behind
  ctx.lineTo(...at(0.64, 0.46))
  ctx.lineTo(...at(0.55, 0.57))
  ctx.quadraticCurveTo(...at(0.74, 0.74), ...at(0.7, 1))
  ctx.lineTo(...at(0.42, 1))
  ctx.quadraticCurveTo(...at(0.46, 0.8), ...at(0.36, 0.72))
  // The long face down to the muzzle
  ctx.lineTo(...at(0.14, 0.93))
  ctx.lineTo(...at(0.08, 0.88))
  ctx.quadraticCurveTo(...at(0.22, 0.66), ...at(0.38, 0.48))
  ctx.closePath()
  ctx.fill()
}

/** Delta's widget: a triangle over a chevron, in a box at (x, y) of `size`. */
function widget(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  shape(
    ctx,
    x,
    y,
    size,
    [
      [0.5, 0],
      [0.76, 0.5],
      [0.24, 0.5]
    ],
    '#e3132c'
  )
  shape(
    ctx,
    x,
    y,
    size,
    [
      [0.2, 0.58],
      [0.5, 0.76],
      [0.8, 0.58],
      [1, 0.98],
      [0, 0.98]
    ],
    '#9b1631'
  )
}

/** American's flight symbol: a red and blue eagle's head, in a box at (x, y) of `size`. */
function flightSymbol(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  shape(
    ctx,
    x,
    y,
    size,
    [
      [0.5, 0],
      [0.98, 0],
      [0.6, 0.5],
      [0.44, 0.34]
    ],
    '#0078d2'
  )
  shape(
    ctx,
    x,
    y,
    size,
    [
      [0.02, 0.5],
      [0.36, 0.42],
      [0.54, 0.6],
      [0.28, 1],
      [0.0, 1]
    ],
    '#c30019'
  )
  shape(
    ctx,
    x,
    y,
    size,
    [
      [0.3, 0.3],
      [0.46, 0.36],
      [0.58, 0.52],
      [0.36, 0.42]
    ],
    '#9da6af'
  )
}

type Livery = {
  /** Fuselage, belly, engine cowl, and winglet colours. */
  paint: string
  belly: string
  cowl: string
  winglet: string
  fuselage: (p: Painter) => void
  fin: FinArt
}

const EMIRATES_GOLD = '#b39355'
const QATAR_MAROON = '#7a1638'
const QANTAS_RED = '#e0001b'
const AMERICAN_SILVER = '#c9cdd2'
const AIR_INDIA_RED = '#d6102b'
const AIR_INDIA_GOLD = '#c8a55a'
const AIR_INDIA_PURPLE = '#5b2a7a'
const INDIGO_BLUE = '#12206b'
const INDIGO_SKY = '#35a5dc'
const DELTA_NAVY = '#0b2350'
const SWISS_RED = '#d8001d'

const LIVERIES: Record<Airline, Livery> = {
  emirates: {
    paint: '#f7f7f4',
    belly: '#eceef0',
    cowl: '#f7f7f4',
    winglet: '#d71a21',
    fuselage: p => {
      const { radius } = p.shape
      const arabic = { from: p.length * 0.085, size: radius * 0.5, around: 0.34 }
      const wide = write(p, 'الإمارات', {
        ...arabic,
        color: EMIRATES_GOLD,
        style: 'bold',
        family: SANS
      })
      write(p, 'Emirates', {
        from: arabic.from + wide + radius * 0.6,
        size: radius * 0.86,
        around: 0.325,
        color: EMIRATES_GOLD,
        style: 'bold',
        family: SERIF
      })
    },
    // The flag of the Emirates flying back from the leading edge
    fin: (ctx, w, h) => {
      const band = (from: number, to: number, color: string) => {
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.moveTo(0, h * from)
        ctx.bezierCurveTo(
          w * 0.4,
          h * (from - 0.07),
          w * 0.7,
          h * (from + 0.07),
          w,
          h * (from - 0.02)
        )
        ctx.lineTo(w, h * (to - 0.02))
        ctx.bezierCurveTo(w * 0.7, h * (to + 0.07), w * 0.4, h * (to - 0.07), 0, h * to)
        ctx.closePath()
        ctx.fill()
      }
      band(-0.1, 0.36, '#00843d')
      band(0.36, 0.64, '#ffffff')
      band(0.64, 1.1, '#111111')
      ctx.fillStyle = '#d71a21'
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.lineTo(w * 0.86, 0)
      ctx.bezierCurveTo(w * 0.62, h * 0.3, w * 0.56, h * 0.6, w * 0.27, h)
      ctx.lineTo(0, h)
      ctx.closePath()
      ctx.fill()
    }
  },
  qatar: {
    paint: '#dcdfe4',
    belly: '#cfd3d9',
    cowl: '#dcdfe4',
    winglet: QATAR_MAROON,
    fuselage: p => {
      const { radius } = p.shape
      const from = p.length * 0.13
      const wide = write(p, 'QATAR', {
        from,
        size: radius * 0.8,
        around: 0.325,
        color: QATAR_MAROON,
        style: 'bold',
        family: SERIF,
        spacing: 0.08
      })
      write(p, 'القطرية', {
        from: from + wide + radius * 0.7,
        size: radius * 0.44,
        around: 0.335,
        color: '#8d939b',
        style: 'bold',
        family: SANS
      })
    },
    fin: (ctx, w, h) => {
      ctx.fillStyle = '#e4e6ea'
      ctx.fillRect(0, 0, w, h)
      oryx(ctx, w * 0.36, h * 0.2, h * 0.56, QATAR_MAROON)
    }
  },
  qantas: {
    paint: '#f8f8f6',
    belly: '#eceef0',
    cowl: '#f8f8f6',
    winglet: QANTAS_RED,
    fuselage: p => {
      const { radius } = p.shape
      // The tail's red sweeps down the rear fuselage and forward under the belly, behind a
      // thin silver edge
      const sweep = (shift: number) => (along: number) =>
        smoothstep(0.7 + shift, 0.855 + shift, along) * 0.5
      lower(p, sweep(-0.006), '#b4b8bd')
      lower(p, sweep(0), QANTAS_RED)
      const from = p.length * 0.1
      const wide = write(p, 'QANTAS', {
        from,
        size: radius * 0.46,
        around: 0.33,
        color: '#17181a',
        style: '600',
        family: SANS,
        spacing: 0.12
      })
      write(p, 'Spirit of Australia', {
        from: from + wide + radius * 0.9,
        size: radius * 0.17,
        around: 0.335,
        color: '#17181a',
        style: 'italic',
        family: SANS
      })
    },
    fin: (ctx, w, h) => {
      ctx.fillStyle = QANTAS_RED
      ctx.fillRect(0, 0, w, h)
      kangaroo(ctx, w * 0.3, h * 0.2, h * 0.58)
    }
  },
  american: {
    paint: AMERICAN_SILVER,
    belly: '#b9bdc3',
    cowl: AMERICAN_SILVER,
    winglet: AMERICAN_SILVER,
    fuselage: p => {
      const { radius } = p.shape
      const from = p.length * 0.13
      const size = radius * 0.78
      sides(p, from, 0.3, size * 0.9, ctx => flightSymbol(ctx, 0, -size * 10, size * 9))
      write(p, 'American', {
        from: from + size * 1.05,
        size,
        around: 0.325,
        color: '#4b5f76',
        style: '500',
        family: SANS
      })
    },
    // Bars of the flag: blue over red, with silver between
    fin: (ctx, w, h) => {
      const bars = [
        '#00467f',
        '#0a6cb8',
        '#00467f',
        '#0a6cb8',
        '#00467f',
        '#d9dde1',
        '#c30019',
        '#e2364f',
        '#c30019',
        '#e2364f',
        '#c30019'
      ]
      ctx.fillStyle = '#d9dde1'
      ctx.fillRect(0, 0, w, h)
      const deep = (h * 0.94) / bars.length
      bars.forEach((color, i) => {
        ctx.fillStyle = color
        ctx.fillRect(0, i * deep, w, deep * 0.86)
      })
    }
  },
  airindia: {
    paint: '#f7f3ea',
    belly: '#ece8de',
    cowl: AIR_INDIA_RED,
    winglet: AIR_INDIA_RED,
    fuselage: p => {
      const { radius } = p.shape
      // Red runs back along the belly from the wing and climbs to the tail, under a gold
      // line, with purple at the very back
      const belly = (lift: number) => (along: number) =>
        smoothstep(0.34, 0.5, along) * 0.1 + smoothstep(0.72, 0.95, along) * 0.2 + lift
      lower(p, along => (along > 0.34 ? belly(0.014)(along) : 0), AIR_INDIA_GOLD)
      lower(p, along => (along > 0.345 ? belly(0)(along) : 0), AIR_INDIA_RED)
      lower(p, along => (along > 0.9 ? belly(0)(along) * 0.6 : 0), AIR_INDIA_PURPLE)
      write(p, 'AIR INDIA', {
        from: p.length * 0.2,
        size: radius * 0.66,
        around: 0.325,
        color: AIR_INDIA_RED,
        style: '900',
        family: SANS,
        spacing: 0.04
      })
    },
    // Red, with the frame of a palace window in darker red, a gold band, and purple behind
    fin: (ctx, w, h) => {
      ctx.fillStyle = AIR_INDIA_RED
      ctx.fillRect(0, 0, w, h)
      ctx.strokeStyle = '#b00d24'
      ctx.lineWidth = h * 0.012
      for (let ring = 0; ring < 5; ring++) {
        const size = h * (0.16 + ring * 0.09)
        const [cx, cy] = [w * 0.58, h * 0.5]
        ctx.beginPath()
        ctx.moveTo(cx - size * 0.5, cy + size * 0.6)
        ctx.lineTo(cx - size * 0.5, cy - size * 0.1)
        ctx.quadraticCurveTo(cx - size * 0.5, cy - size * 0.5, cx, cy - size * 0.7)
        ctx.quadraticCurveTo(cx + size * 0.5, cy - size * 0.5, cx + size * 0.5, cy - size * 0.1)
        ctx.lineTo(cx + size * 0.5, cy + size * 0.6)
        ctx.stroke()
      }
      const band = (from: number, to: number, color: string) => {
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.moveTo(w * from, h)
        ctx.lineTo(w * to, h)
        ctx.lineTo(w * (to + 0.55), 0)
        ctx.lineTo(w * (from + 0.55), 0)
        ctx.closePath()
        ctx.fill()
      }
      band(0.62, 0.69, AIR_INDIA_GOLD)
      band(0.69, 1.4, AIR_INDIA_PURPLE)
    }
  },
  indigo: {
    paint: '#f6f7f8',
    belly: INDIGO_BLUE,
    cowl: INDIGO_BLUE,
    winglet: INDIGO_BLUE,
    fuselage: p => {
      const { radius } = p.shape
      // Blue covers the belly and climbs to take the whole rear fuselage, under a paler line
      const belly = (lift: number) => (along: number) =>
        smoothstep(0.02, 0.1, along) * 0.17 + smoothstep(0.62, 0.9, along) * 0.33 + lift
      lower(p, belly(0.016), INDIGO_SKY)
      lower(p, belly(0), INDIGO_BLUE)
      const from = p.length * 0.16
      const size = radius * 0.74
      const wide = write(p, 'Indi', {
        from,
        size,
        around: 0.325,
        color: INDIGO_BLUE,
        style: 'bold',
        family: SANS
      })
      write(p, 'Go', {
        from: from + wide,
        size,
        around: 0.325,
        color: INDIGO_SKY,
        style: 'bold',
        family: SANS
      })
    },
    // Blue, with a paler wave and an aeroplane picked out in dots
    fin: (ctx, w, h) => {
      ctx.fillStyle = INDIGO_BLUE
      ctx.fillRect(0, 0, w, h)
      ctx.fillStyle = INDIGO_SKY
      ctx.beginPath()
      ctx.moveTo(0, h * 0.78)
      ctx.bezierCurveTo(w * 0.4, h * 0.62, w * 0.6, h * 0.92, w, h * 0.7)
      ctx.lineTo(w, h * 0.78)
      ctx.bezierCurveTo(w * 0.6, h, w * 0.4, h * 0.7, 0, h * 0.86)
      ctx.closePath()
      ctx.fill()
      // Rows of dots that narrow toward the nose and widen into wings and a tail
      const rows = [1, 1, 2, 2, 5, 7, 3, 2, 2, 4, 2]
      rows.forEach((count, row) => {
        for (let dot = 0; dot < count; dot++) {
          const across = (dot - (count - 1) / 2) * h * 0.045
          ctx.beginPath()
          ctx.arc(w * 0.42 + row * h * 0.04, h * 0.42 + across, h * 0.013, 0, Math.PI * 2)
          ctx.fill()
        }
      })
    }
  },
  delta: {
    paint: '#f5f5f2',
    belly: DELTA_NAVY,
    cowl: DELTA_NAVY,
    winglet: DELTA_NAVY,
    fuselage: p => {
      const { radius } = p.shape
      // A navy belly that climbs a little toward the tail
      lower(p, along => 0.13 + smoothstep(0.7, 0.98, along) * 0.1, DELTA_NAVY)
      const from = p.length * 0.1
      const size = radius * 0.4
      sides(p, from, 0.33, size * 1.1, ctx => widget(ctx, 0, -size * 10.5, size * 11))
      write(p, 'DELTA', {
        from: from + size * 1.7,
        size,
        around: 0.33,
        color: DELTA_NAVY,
        style: 'bold',
        family: SANS,
        spacing: 0.32
      })
    },
    fin: (ctx, w, h) => {
      ctx.fillStyle = DELTA_NAVY
      ctx.fillRect(0, 0, w, h)
      widget(ctx, w * 0.36, h * 0.24, h * 0.5)
    }
  },
  swiss: {
    paint: '#f8f8f6',
    belly: '#eceef0',
    cowl: '#f8f8f6',
    winglet: SWISS_RED,
    fuselage: p => {
      const { radius } = p.shape
      write(p, 'SWISS', {
        from: p.length * 0.17,
        size: radius * 0.8,
        around: 0.325,
        color: SWISS_RED,
        style: 'bold',
        family: SANS
      })
    },
    fin: (ctx, w, h) => {
      ctx.fillStyle = SWISS_RED
      ctx.fillRect(0, 0, w, h)
      swissCross(ctx, w * 0.6, h * 0.48, h * 0.34)
    }
  }
}

/** Paints a white cross on a red field, centred at (x, y), `size` across. */
function swissCross(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(x - size / 2, y - size * 0.16, size, size * 0.32)
  ctx.fillRect(x - size * 0.16, y - size / 2, size * 0.32, size)
}

/** True for a livery that is an airline's, with its own titles and tail. */
export const isAirline = (livery: AirlinerShape['livery']): livery is Airline =>
  livery !== undefined && livery in LIVERIES

/** The colours of an airliner's paint: its airline's, or its own plain scheme. */
export function airlinerColours(shape: AirlinerShape) {
  if (isAirline(shape.livery)) {
    const { paint, belly, cowl, winglet } = LIVERIES[shape.livery]
    return { paint, belly, cowl, winglet }
  }
  return { paint: shape.paint, belly: '#c3c8cd', cowl: shape.paint, winglet: shape.accent }
}

/** Paints an airline's stripes and titles on a fuselage skin already filled with its paint. */
export const paintAirline = (airline: Airline, painter: Painter) =>
  LIVERIES[airline].fuselage(painter)

/** Paints an airline's tail on a canvas that shows the fin from the left, nose to the left. */
export const paintFin = (airline: Airline, ...canvas: Parameters<FinArt>) =>
  LIVERIES[airline].fin(...canvas)

const BRITISH_NAVY = '#0a1f5c'
const BRITISH_RED = '#c8102e'

/**
 * British Airways titles for Concorde: the red and blue ribbon, then the name in navy
 * capitals, above the windows on both sides.
 */
export function paintBritishAirways(p: Painter) {
  const { radius } = p.shape
  const from = p.length * 0.14
  const size = radius * 0.52
  sides(p, from, 0.36, size * 1.9, ctx => {
    // The ribbon: a blue stroke over a red one, both sweeping up to the right
    for (const [color, drop] of [
      [BRITISH_RED, 0],
      [BRITISH_NAVY, -size * 3.4]
    ] as const) {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.moveTo(0, drop)
      ctx.quadraticCurveTo(size * 9, drop - size * 1.5, size * 19, drop - size * 5)
      ctx.quadraticCurveTo(size * 10, drop + size * 0.8, 0, drop + size * 1.6)
      ctx.closePath()
      ctx.fill()
    }
  })
  write(p, 'BRITISH AIRWAYS', {
    from: from + size * 2.4,
    size,
    around: 0.36,
    color: BRITISH_NAVY,
    style: '500',
    family: SANS,
    spacing: 0.06
  })
}

/**
 * British Airways' flag tail on a square canvas that runs from the fin's leading edge
 * across to its trailing edge, and from its tip down to its root.
 */
export function paintBritishTail(ctx: CanvasRenderingContext2D, size: number) {
  ctx.fillStyle = '#f4f4f1'
  ctx.fillRect(0, 0, size, size)
  const ribbon = (from: number, deep: number, color: string) => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(0, size * from)
    ctx.bezierCurveTo(
      size * 0.35,
      size * (from - 0.2),
      size * 0.6,
      size * (from - 0.1),
      size,
      size * (from - 0.5)
    )
    ctx.lineTo(size, size * (from - 0.5 + deep))
    ctx.bezierCurveTo(
      size * 0.6,
      size * (from - 0.1 + deep),
      size * 0.35,
      size * (from - 0.2 + deep),
      0,
      size * (from + deep)
    )
    ctx.closePath()
    ctx.fill()
  }
  // The flag flies up and back: a navy field above, red ribbons below, white between
  ribbon(-0.2, 0.62, BRITISH_NAVY)
  ribbon(0.5, 0.13, BRITISH_RED)
  ribbon(0.72, 0.22, BRITISH_RED)
  ribbon(1.02, 0.6, BRITISH_NAVY)
}
