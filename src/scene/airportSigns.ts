import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  MeshBasicMaterial,
  SRGBColorSpace
} from 'three'
import { AIRPORTS, heightAt, type Sign } from '../world/island'

type Panel = Sign['panels'][number]

// Each panel is painted this many pixels tall on the sheet, and stands this tall in metres
// with its foot this far off the ground
const CELL = 64
const SHEET = 1024
const PANEL_HEIGHT = 1.3
const PANEL_FOOT = 0.45
const YELLOW = '#f5cd17'
const PAINTS: Record<Panel['kind'], { back: string; ink: string }> = {
  location: { back: '#0b0b0b', ink: YELLOW },
  direction: { back: YELLOW, ink: '#0b0b0b' },
  mandatory: { back: '#c41626', ink: '#ffffff' },
  distance: { back: '#0b0b0b', ink: '#ffffff' }
}
const FONT = `bold ${CELL * 0.72}px sans-serif`

/** An arrow `size` pixels long pointing left or right, its middle at (x, y). */
function arrow(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, way: number) {
  ctx.beginPath()
  ctx.moveTo(x - (way * size) / 2, y)
  ctx.lineTo(x + (way * size) / 2, y)
  ctx.moveTo(x + way * size * 0.1, y - size * 0.34)
  ctx.lineTo(x + (way * size) / 2, y)
  ctx.lineTo(x + way * size * 0.1, y + size * 0.34)
  ctx.stroke()
}

/**
 * Paints every different panel once on one sheet, and returns where each lies on it as
 * shares of the sheet, plus a plain dark patch for the backs and legs of the signs.
 */
function paintSheet(panels: Panel[]) {
  const canvas = document.createElement('canvas')
  canvas.width = SHEET
  canvas.height = SHEET
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Airport signs need a 2D canvas, which this browser refused')
  ctx.fillStyle = '#17191b'
  ctx.fillRect(0, 0, SHEET, SHEET)
  ctx.font = FONT
  ctx.textBaseline = 'middle'
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const size = CELL * 0.62
  const widthOf = (word: string) =>
    word === '<' || word === '>' ? size : ctx.measureText(word).width
  const gap = CELL * 0.2
  const cells = new Map<string, { u: number; v: number; width: number; height: number }>()
  let x = 0
  // The top row stays plain, for the backs of the signs
  let y = CELL + 8
  for (const panel of panels) {
    const key = `${panel.kind} ${panel.text}`
    if (cells.has(key)) continue
    const words = panel.text.split(' ')
    const inner = words.reduce((sum, word) => sum + widthOf(word), gap * (words.length - 1))
    const width = Math.ceil(Math.max(CELL * 0.95, inner + CELL * 0.5))
    if (x + width > SHEET) {
      x = 0
      y += CELL + 8
    }
    if (y + CELL > SHEET) throw new Error('Airport signs outgrew their sheet of panels')
    const { back, ink } = PAINTS[panel.kind]
    ctx.fillStyle = back
    ctx.fillRect(x, y, width, CELL)
    ctx.strokeStyle = panel.kind === 'location' ? YELLOW : '#0b0b0b'
    ctx.lineWidth = 3
    ctx.strokeRect(x + 3.5, y + 3.5, width - 7, CELL - 7)
    ctx.fillStyle = ink
    ctx.strokeStyle = ink
    ctx.lineWidth = CELL * 0.11
    let pen = x + (width - inner) / 2
    for (const word of words) {
      const wide = widthOf(word)
      if (word === '<' || word === '>')
        arrow(ctx, pen + wide / 2, y + CELL / 2, size, word === '<' ? -1 : 1)
      else ctx.fillText(word, pen, y + CELL * 0.54)
      pen += wide + gap
    }
    cells.set(key, {
      u: x / SHEET,
      v: 1 - (y + CELL) / SHEET,
      width: width / SHEET,
      height: CELL / SHEET
    })
    x += width + 8
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 8
  return { texture, cells, plain: { u: 8 / SHEET, v: 1 - 40 / SHEET } }
}

/**
 * The signs of every airport as one mesh: lit panels facing the aircraft that read them,
 * with dark backs and legs. They glow at night as real ones do, and nothing collides with
 * them.
 */
export function airportSigns() {
  const signs = AIRPORTS.flatMap(airport => airport.signs)
  const { texture, cells, plain } = paintSheet(signs.flatMap(sign => sign.panels))
  const positions: number[] = []
  const uvs: number[] = []
  const index: number[] = []
  for (const sign of signs) {
    const course = (sign.heading * Math.PI) / 180
    // Toward the reader's right, and from the sign back toward the reader
    const right = [Math.cos(course), Math.sin(course)]
    const facing = [-Math.sin(course), Math.cos(course)]
    const y = heightAt(sign.x, sign.z)
    const sizes = sign.panels.map(panel => {
      const cell = cells.get(`${panel.kind} ${panel.text}`)
      if (!cell) throw new Error(`Airport sign panel ${panel.text} was never painted`)
      return { cell, wide: (cell.width / cell.height) * PANEL_HEIGHT }
    })
    const total = sizes.reduce((sum, size) => sum + size.wide, 0)
    /** An upright rectangle from `from` to `to` metres along the sign, front or back. */
    const face = (
      from: number,
      to: number,
      foot: number,
      top: number,
      front: boolean,
      uv: number[]
    ) => {
      const corner = positions.length / 3
      const out = front ? 0.08 : -0.08
      for (const [along, up] of [
        [from, foot],
        [to, foot],
        [to, top],
        [from, top]
      ]) {
        positions.push(
          sign.x + right[0] * along + facing[0] * out,
          y + up,
          sign.z + right[1] * along + facing[1] * out
        )
      }
      uvs.push(...uv)
      if (front) index.push(corner, corner + 1, corner + 2, corner, corner + 2, corner + 3)
      else index.push(corner, corner + 2, corner + 1, corner, corner + 3, corner + 2)
    }
    const dark = Array.from({ length: 4 }, () => [plain.u, plain.v]).flat()
    let from = -total / 2
    for (const { cell, wide } of sizes) {
      const [u0, u1, v0, v1] = [cell.u, cell.u + cell.width, cell.v, cell.v + cell.height]
      face(from, from + wide, PANEL_FOOT, PANEL_FOOT + PANEL_HEIGHT, true, [
        u0,
        v0,
        u1,
        v0,
        u1,
        v1,
        u0,
        v1
      ])
      from += wide
    }
    face(-total / 2, total / 2, PANEL_FOOT, PANEL_FOOT + PANEL_HEIGHT, false, dark)
    for (const leg of [-total / 2 + 0.25, total / 2 - 0.25]) {
      for (const front of [true, false]) face(leg - 0.08, leg + 0.08, 0, PANEL_FOOT, front, dark)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
  geometry.setIndex(index)
  return { geometry, material: new MeshBasicMaterial({ map: texture }) }
}
