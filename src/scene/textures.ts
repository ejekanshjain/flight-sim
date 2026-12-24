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

/** A repeating RGBA texture of `size` pixels a side, with mipmaps. */
function repeating(data: Uint8Array, size: number) {
  const texture = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType)
  texture.wrapS = RepeatWrapping
  texture.wrapT = RepeatWrapping
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}

/**
 * Packs a repeating height map into a texture. Red and green hold its surface normal, with
 * slopes made `steep` times as strong, blue the height itself, and alpha a second pattern.
 */
function packed(height: Float32Array, other: Float32Array, size: number, steep: number) {
  const data = new Uint8Array(size * size * 4)
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)]
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * steep
      const dy = (at(x, y + 1) - at(x, y - 1)) * steep
      const length = Math.hypot(dx, dy, 1)
      const pixel = (y * size + x) * 4
      data[pixel] = (-dx / length) * 127.5 + 127.5
      data[pixel + 1] = (-dy / length) * 127.5 + 127.5
      data[pixel + 2] = height[y * size + x] * 255
      data[pixel + 3] = other[y * size + x] * 255
    }
  }
  return repeating(data, size)
}

/**
 * Seamless detail texture used by the terrain and the sea.
 * Red and green hold a surface normal, blue and alpha hold two independent noise patterns.
 */
function makeDetailTexture() {
  const size = 512
  return packed(tileableNoise(size, 101, 5, 7), tileableNoise(size, 202, 3, 7), size, 8)
}

/**
 * Weathered rock seen on a cliff face: sharp ridges between gullies that run down it, cut
 * across by finer cracks. Alpha holds the stain of the stone. Texture v runs up the cliff.
 */
function makeCragTexture() {
  const size = 512
  const warp = tileableNoise(size, 611, 4, 5)
  const coarse = tileableNoise(size, 612, 6, 5)
  const fine = tileableNoise(size, 613, 17, 5)
  const height = new Float32Array(size * size)
  /** How near a noise is to its middle value, which draws a branching line of ridges. */
  const ridge = (value: number) => 1 - Math.min(1, Math.abs(value * 2 - 1) * 1.6)
  const wrap = (value: number) => ((Math.round(value) % size) + size) % size
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const bend = (warp[y * size + x] - 0.5) * 90
      // Read three times as fast across as up, so the ridges run up and down the face
      const across = wrap(x * 2 + bend)
      const up = wrap(y + bend * 0.5)
      const main = ridge(coarse[up * size + across])
      const cracks = ridge(fine[wrap(y * 2 + bend) * size + wrap(x + bend)])
      height[y * size + x] = Math.min(
        1,
        main * main * 0.55 + cracks * 0.2 + coarse[y * size + x] * 0.35
      )
    }
  }
  return packed(height, tileableNoise(size, 614, 4, 6), size, 7)
}

/**
 * A forest canopy seen from above: round crowns of many sizes packed together, with dark gaps
 * between them. Alpha holds a shade of its own for every tree.
 */
function makeCanopyTexture() {
  const size = 512
  const cells = 20
  const cell = size / cells
  const random = seededRandom(717)
  const trees = Array.from({ length: cells * cells }, () => ({
    x: random(),
    y: random(),
    reach: 0.62 + random() * 0.5,
    tall: 0.7 + random() * 0.3,
    shade: random()
  }))
  const leaves = tileableNoise(size, 718, 40, 3)
  const height = new Float32Array(size * size)
  const shade = new Float32Array(size * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [column, row] = [Math.floor(x / cell), Math.floor(y / cell)]
      const at = y * size + x
      let top = 0
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const tree = trees[((row + dj + cells) % cells) * cells + ((column + di + cells) % cells)]
          const dx = x / cell - (column + di + tree.x)
          const dy = y / cell - (row + dj + tree.y)
          const inside = 1 - (dx * dx + dy * dy) / (tree.reach * tree.reach)
          if (inside <= 0) continue
          const dome = Math.sqrt(inside) * tree.tall
          if (dome <= top) continue
          top = dome
          shade[at] = tree.shade
        }
      }
      height[at] = Math.min(1, top * (0.72 + 0.4 * leaves[at]))
    }
  }
  return packed(height, shade, size, 4)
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
export const cragTexture = makeCragTexture()
export const canopyTexture = makeCanopyTexture()
export const depthTexture = makeDepthTexture()

let puff: Texture | null = null

/**
 * A billowing puff used for clouds, smoke, dust, and fire: many rounded heads of all sizes
 * piled together, fraying to wisps at the edge. Alpha holds its shape. Red and green hold
 * which way its surface faces, so clouds can be lit from the sun's side, and blue how open
 * it is to the sky, which darkens the folds between the heads.
 */
export function puffTexture() {
  if (puff) return puff
  const size = 256
  const random = seededRandom(303)
  const wisps = tileableNoise(size, 404, 6, 5)
  // The front of the pile, in pixels toward the eye, and its outward slope
  const front = new Float32Array(size * size)
  const slope = new Float32Array(size * size * 2)
  const cover = new Float32Array(size * size)
  for (let i = 0; i < 420; i++) {
    // Big heads fill the middle, and ever smaller ones crowd out toward the rim
    const share = i / 420
    const radius = 34 * (1 - share) ** 2 + 8 + random() * 9
    const angle = random() * Math.PI * 2
    const reach = Math.sqrt(random()) * Math.max(12, 92 - radius * 0.9)
    const x = size / 2 + Math.cos(angle) * reach
    const y = size / 2 + Math.sin(angle) * reach
    const depth = Math.sqrt(Math.max(0, 1 - (reach / 100) ** 2)) * 52
    for (let v = Math.max(0, Math.floor(y - radius)); v < Math.min(size, y + radius); v++) {
      for (let u = Math.max(0, Math.floor(x - radius)); u < Math.min(size, x + radius); u++) {
        const inside = 1 - ((u - x) ** 2 + (v - y) ** 2) / radius ** 2
        if (inside <= 0) continue
        const at = v * size + u
        cover[at] += (1 - cover[at]) * 0.2 * inside
        const height = depth + Math.sqrt(inside) * radius
        // Heads melt into each other a little, so their joints are soft
        const share = smooth(Math.min(1, Math.max(0, (height - front[at]) / 14)))
        front[at] += (height - front[at]) * share
        slope[at * 2] += ((u - x) / radius - slope[at * 2]) * share
        slope[at * 2 + 1] += ((v - y) / radius - slope[at * 2 + 1]) * share
      }
    }
  }
  /** The mean height of the pile round a pixel, which stands above it in a fold. */
  const around = (x: number, y: number) => {
    let sum = 0
    for (let k = 0; k < 12; k++) {
      const angle = (k / 12) * Math.PI * 2
      const far = k % 2 ? 7 : 14
      const u = Math.min(size - 1, Math.max(0, Math.round(x + Math.cos(angle) * far)))
      const v = Math.min(size - 1, Math.max(0, Math.round(y + Math.sin(angle) * far)))
      sum += front[v * size + u]
    }
    return sum / 12
  }
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const at = y * size + x
      const rim = Math.hypot(x - size / 2, y - size / 2) / (size / 2)
      const thick = cover[at] * 1.2 - (1 - cover[at] * 0.7) * wisps[at] * 0.62
      const alpha =
        Math.min(1, Math.max(0, thick)) *
        (1 - smooth(Math.min(1, Math.max(0, (rim - 0.72) / 0.18))))
      const open = 1 - Math.min(1, Math.max(0, (around(x, y) - front[at]) / 16))
      data[at * 4] = slope[at * 2] * 115 + 127.5
      data[at * 4 + 1] = slope[at * 2 + 1] * 115 + 127.5
      data[at * 4 + 2] = (0.35 + 0.65 * open) * 255
      data[at * 4 + 3] = alpha * 255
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
