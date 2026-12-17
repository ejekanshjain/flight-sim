import {
  AIRPORTS,
  bareAt,
  CELL,
  CITIES,
  forestAt,
  GRID,
  HEIGHTS,
  isClearZone,
  mownAt,
  outside,
  WORLD_SIZE
} from './island'
import { HOUSES } from './scenery'

const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

// Settlements are found on a coarse grid of cells this many metres wide
const SETTLED_CELL = 500
// Fields reach this many metres from the nearest house, runway, or city street
const FARM_REACH = 3200

/** Metres from each coarse grid cell to the nearest house, up to the reach of the fields. */
function settlementDistance() {
  const side = Math.ceil(WORLD_SIZE / SETTLED_CELL)
  const settled = new Uint8Array(side * side)
  const cellOf = (metres: number) =>
    Math.min(side - 1, Math.max(0, Math.floor((metres + WORLD_SIZE / 2) / SETTLED_CELL)))
  for (const house of HOUSES) settled[cellOf(house.z) * side + cellOf(house.x)] = 1
  const reach = Math.ceil(FARM_REACH / SETTLED_CELL)
  const distance = new Float32Array(side * side).fill(FARM_REACH)
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      if (!settled[j * side + i]) continue
      for (let dj = -reach; dj <= reach; dj++) {
        for (let di = -reach; di <= reach; di++) {
          const x = i + di
          const z = j + dj
          if (x < 0 || z < 0 || x >= side || z >= side) continue
          const metres = Math.hypot(di, dj) * SETTLED_CELL
          if (metres < distance[z * side + x]) distance[z * side + x] = metres
        }
      }
    }
  }
  /** Distance at a world position, blended between the four cells around it. */
  return (x: number, z: number) => {
    const gx = Math.min(side - 1.001, Math.max(0, (x + WORLD_SIZE / 2) / SETTLED_CELL - 0.5))
    const gz = Math.min(side - 1.001, Math.max(0, (z + WORLD_SIZE / 2) / SETTLED_CELL - 0.5))
    const i = Math.floor(gx)
    const j = Math.floor(gz)
    const fx = gx - i
    const fz = gz - j
    const top = distance[j * side + i] * (1 - fx) + distance[j * side + i + 1] * fx
    const bottom = distance[(j + 1) * side + i] * (1 - fx) + distance[(j + 1) * side + i + 1] * fx
    return top * (1 - fz) + bottom * fz
  }
}

/** Steepness at every grid corner as rise over run, averaged with its eight neighbours. */
function smoothSlopes() {
  const side = GRID + 1
  const raw = new Float32Array(side * side)
  const at = (i: number, j: number) =>
    HEIGHTS[Math.min(GRID, Math.max(0, j)) * side + Math.min(GRID, Math.max(0, i))]
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      const dx = at(i + 1, j) - at(i - 1, j)
      const dz = at(i, j + 1) - at(i, j - 1)
      raw[j * side + i] = Math.hypot(dx, dz) / (2 * CELL)
    }
  }
  const smooth = new Float32Array(side * side)
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      let sum = 0
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          sum +=
            raw[Math.min(GRID, Math.max(0, j + dj)) * side + Math.min(GRID, Math.max(0, i + di))]
        }
      }
      // The centre counts double, so sharp ridges keep some of their bite
      smooth[j * side + i] = (sum + raw[j * side + i]) / 10
    }
  }
  return smooth
}

/** Steepest slope the land cover can hold, as rise over run. */
export const MAX_SLOPE = 1.5

/**
 * What covers the ground at every terrain grid corner, four bytes each, for the terrain
 * shader: forest canopy, farmland, steepness as a share of `MAX_SLOPE`, and kept or bare
 * ground such as airport grass. Trees stand where the canopy is, and fields keep to flat
 * lowland near houses, runways, and cities.
 */
export function buildLandCover() {
  const side = GRID + 1
  const cover = new Uint8Array(side * side * 4)
  const slopes = smoothSlopes()
  const toHouse = settlementDistance()
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      const vertex = j * side + i
      const height = HEIGHTS[vertex]
      if (height < 0) continue
      const x = i * CELL - WORLD_SIZE / 2
      const z = j * CELL - WORLD_SIZE / 2
      const slope = slopes[vertex]
      const forest = forestAt(x, z)
      const kept = Math.max(mownAt(x, z), bareAt(x, z))
      // The same limits the trees themselves keep to
      const wooded =
        height < 4 || height > 640 || slope > 0.6 || kept > 0.5 || isClearZone(x, z) ? 0 : 1
      let nearest = toHouse(x, z)
      // Villages stand in clearings, among gardens instead of closed forest
      const canopy = wooded * smoothstep(0.4, 0.62, forest) * smoothstep(250, 650, nearest)

      for (const airport of AIRPORTS) {
        const apart = Math.hypot(x - airport.x, z - airport.z)
        if (apart > airport.reach + FARM_REACH) continue
        for (const runway of airport.runways) nearest = Math.min(nearest, outside(runway, x, z))
      }
      for (const city of CITIES) nearest = Math.min(nearest, outside(city, x, z))
      const farm =
        (1 - smoothstep(FARM_REACH * 0.45, FARM_REACH, nearest)) *
        (1 - smoothstep(0.05, 0.11, slope)) *
        smoothstep(5, 9, height) *
        (1 - smoothstep(110, 180, height)) *
        (1 - smoothstep(0.38, 0.5, forest)) *
        (1 - smoothstep(0.05, 0.4, kept))

      cover[vertex * 4] = canopy * 255
      cover[vertex * 4 + 1] = farm * 255
      cover[vertex * 4 + 2] = Math.min(1, slope / MAX_SLOPE) * 255
      cover[vertex * 4 + 3] = Math.min(1, kept) * 255
    }
  }
  return cover
}
