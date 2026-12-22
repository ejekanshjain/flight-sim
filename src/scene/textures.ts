import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RedFormat,
  RepeatWrapping,
  RGBAFormat,
  type Texture,
  UnsignedByteType
} from 'three'
import { CLOUD_DEPTH, CLOUDS } from '../world/clouds'
import { GRID, HEIGHTS, WORLD_SIZE } from '../world/island'
import { seededRandom } from '../world/noise'

const smooth = (t: number) => t * t * (3 - 2 * t)

/** Layered value noise from 0 to 1 that repeats seamlessly at the edges. */
function tileableNoise(size: number, seed: number, cells: number, octaves: number) {
  const random = seededRandom(seed)
  const out = new Float32Array(size * size)
  let amplitude = 1
  let total = 0
  for (let octave = 0; octave < octaves; octave++) {
    const lattice = new Float32Array(cells * cells)
    for (let i = 0; i < lattice.length; i++) lattice[i] = random()
    for (let y = 0; y < size; y++) {
      const gy = (y / size) * cells
      const iy = Math.floor(gy)
      const fy = smooth(gy - iy)
      const row0 = iy * cells
      const row1 = ((iy + 1) % cells) * cells
      for (let x = 0; x < size; x++) {
        const gx = (x / size) * cells
        const ix = Math.floor(gx)
        const fx = smooth(gx - ix)
        const ix1 = (ix + 1) % cells
        const top = lattice[row0 + ix] + (lattice[row0 + ix1] - lattice[row0 + ix]) * fx
        const bottom = lattice[row1 + ix] + (lattice[row1 + ix1] - lattice[row1 + ix]) * fx
        out[y * size + x] += (top + (bottom - top) * fy) * amplitude
      }
    }
    total += amplitude
    amplitude *= 0.5
    cells *= 2
  }
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.min(1, Math.max(0, (out[i] / total - 0.5) * 1.7 + 0.5))
  }
  return out
}

/**
 * Seamless detail texture used by the terrain and the sea.
 * Red and green hold a surface normal, blue and alpha hold two independent noise patterns.
 */
function makeDetailTexture() {
  const size = 256
  const bumps = tileableNoise(size, 101, 4, 6)
  const patches = tileableNoise(size, 202, 3, 5)
  const data = new Uint8Array(size * size * 4)
  const at = (x: number, y: number) => bumps[((y + size) % size) * size + ((x + size) % size)]
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * 5
      const dy = (at(x, y + 1) - at(x, y - 1)) * 5
      const length = Math.hypot(dx, dy, 1)
      const pixel = (y * size + x) * 4
      data[pixel] = (-dx / length) * 127.5 + 127.5
      data[pixel + 1] = (-dy / length) * 127.5 + 127.5
      data[pixel + 2] = bumps[y * size + x] * 255
      data[pixel + 3] = patches[y * size + x] * 255
    }
  }
  const texture = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType)
  texture.wrapS = RepeatWrapping
  texture.wrapT = RepeatWrapping
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}

/** Water depth in metres that the depth texture can hold. */
export const MAX_DEPTH = 40

/**
 * Sea depth over the terrain grid, one texel per grid corner.
 * Stores the square root of depth so shallows keep centimetre precision.
 */
function makeDepthTexture() {
  const data = new Uint8Array(HEIGHTS.length)
  for (let i = 0; i < HEIGHTS.length; i++) {
    data[i] = Math.sqrt(Math.min(MAX_DEPTH, Math.max(0, -HEIGHTS[i])) / MAX_DEPTH) * 255
  }
  const texture = new DataTexture(data, GRID + 1, GRID + 1, RedFormat, UnsignedByteType)
  texture.magFilter = LinearFilter
  texture.minFilter = LinearFilter
  texture.unpackAlignment = 1
  texture.needsUpdate = true
  return texture
}

export const detailTexture = makeDetailTexture()
export const depthTexture = makeDepthTexture()

let puff: Texture | null = null

/**
 * Soft, lumpy blob used for clouds, smoke, dust, and fire. Alpha holds its shape. Red and
 * green hold which way its surface faces, so clouds can be lit from the sun's side.
 */
export function puffTexture() {
  if (puff) return puff
  const size = 128
  const random = seededRandom(303)
  const billows = tileableNoise(size, 404, 5, 4)
  const cover = new Float32Array(size * size)
  for (let i = 0; i < 46; i++) {
    const angle = random() * Math.PI * 2
    const reach = random() ** 0.7 * 30
    const x = size / 2 + Math.cos(angle) * reach
    const y = size / 2 + Math.sin(angle) * reach
    const radius = 12 + random() * 20
    for (let v = Math.max(0, Math.floor(y - radius)); v < Math.min(size, y + radius); v++) {
      for (let u = Math.max(0, Math.floor(x - radius)); u < Math.min(size, x + radius); u++) {
        const lit = 0.42 * Math.max(0, 1 - Math.hypot(u - x, v - y) / radius)
        const at = v * size + u
        cover[at] += (1 - cover[at]) * lit
      }
    }
  }
  // Billows eat into the thin edges, which turns a smooth ball into a cauliflower
  const height = new Float32Array(size * size)
  for (let i = 0; i < cover.length; i++) {
    cover[i] = Math.min(1, Math.max(0, cover[i] * 1.18 - (1 - cover[i]) * billows[i] * 0.5))
    height[i] = Math.sqrt(cover[i]) * 26 + billows[i] * 9 * cover[i]
  }
  const data = new Uint8Array(size * size * 4)
  const at = (x: number, y: number) =>
    height[Math.min(size - 1, Math.max(0, y)) * size + Math.min(size - 1, Math.max(0, x))]
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) / 2
      const dy = (at(x, y + 1) - at(x, y - 1)) / 2
      const length = Math.hypot(dx, dy, 1)
      const pixel = (y * size + x) * 4
      data[pixel] = (-dx / length) * 127.5 + 127.5
      data[pixel + 1] = (-dy / length) * 127.5 + 127.5
      data[pixel + 2] = 255
      data[pixel + 3] = cover[y * size + x] * 255
    }
  }
  puff = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType)
  puff.magFilter = LinearFilter
  puff.minFilter = LinearMipmapLinearFilter
  puff.generateMipmaps = true
  puff.needsUpdate = true
  return puff
}

let smoke: Texture | null = null

/** The same blob in plain white, for sprites that take their colour from the texture. */
export function smokeTexture() {
  if (smoke) return smoke
  const shape = puffTexture() as DataTexture
  const data = Uint8Array.from(shape.image.data as Uint8Array, (value, i) =>
    i % 4 === 3 ? value : 255
  )
  smoke = new DataTexture(data, shape.image.width, shape.image.height, RGBAFormat, UnsignedByteType)
  smoke.magFilter = LinearFilter
  smoke.minFilter = LinearFilter
  smoke.needsUpdate = true
  return smoke
}

/**
 * Where fair-weather clouds shade the ground, seen straight down on the whole map. Shaders
 * shift it along the sun's rays, from the height of the clouds to the ground.
 */
function makeCloudMap() {
  const size = 1024
  const cells = WORLD_SIZE / size
  const billows = tileableNoise(size, 505, 48, 3)
  const shade = new Float32Array(size * size)
  for (const cloud of CLOUDS) {
    const wide = (cloud.width * 0.56) / cells
    const deep = wide * CLOUD_DEPTH
    const x = (cloud.x / WORLD_SIZE + 0.5) * size
    const y = (cloud.z / WORLD_SIZE + 0.5) * size
    for (let v = Math.max(0, Math.floor(y - deep)); v <= Math.min(size - 1, y + deep); v++) {
      for (let u = Math.max(0, Math.floor(x - wide)); u <= Math.min(size - 1, x + wide); u++) {
        const at = v * size + u
        const inside = 1 - ((u - x) / wide) ** 2 - ((v - y) / deep) ** 2
        const thick = Math.min(1, Math.max(0, inside * 2.4 - billows[at] * 0.7))
        shade[at] = Math.max(shade[at], thick)
      }
    }
  }
  const texture = new DataTexture(
    Uint8Array.from(shade, value => value * 255),
    size,
    size,
    RedFormat,
    UnsignedByteType
  )
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.unpackAlignment = 1
  texture.needsUpdate = true
  return texture
}

export const cloudMap = makeCloudMap()
