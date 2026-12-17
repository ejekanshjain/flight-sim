import { expect, test } from 'bun:test'
import { AIRPORTS, CELL, CITIES, fromStrip, GRID, HEIGHTS, WORLD_SIZE } from './island'
import { buildLandCover, MAX_SLOPE } from './landcover'
import { TREES } from './scenery'

const cover = buildLandCover()
const side = GRID + 1

/** Land cover at the grid corner nearest a world position: canopy, farmland, slope, kept. */
function coverAt(x: number, z: number) {
  const i = Math.round((x + WORLD_SIZE / 2) / CELL)
  const j = Math.round((z + WORLD_SIZE / 2) / CELL)
  const at = (j * side + i) * 4
  return {
    canopy: cover[at] / 255,
    farm: cover[at + 1] / 255,
    slope: (cover[at + 2] / 255) * MAX_SLOPE,
    kept: cover[at + 3] / 255
  }
}

test('runways and city centres carry no forest or fields', () => {
  for (const airport of AIRPORTS) {
    for (const runway of airport.runways) {
      for (const share of [-0.4, 0, 0.4]) {
        const { x, z } = fromStrip(runway, runway.length * share, 0)
        const here = coverAt(x, z)
        expect(here.canopy).toBe(0)
        expect(here.farm).toBe(0)
        expect(here.kept).toBeGreaterThan(0.9)
      }
    }
  }
  for (const city of CITIES) {
    const here = coverAt(city.x, city.z)
    expect(here.canopy).toBe(0)
    expect(here.farm).toBe(0)
  }
})

test('the sea carries no cover at all', () => {
  for (let vertex = 0; vertex < HEIGHTS.length; vertex += 97) {
    if (HEIGHTS[vertex] >= 0) continue
    expect(cover.subarray(vertex * 4, vertex * 4 + 4).every(value => value === 0)).toBe(true)
  }
})

test('the painted canopy lies where the forests stand', () => {
  // Lone trees dot the open grass, so only the bulk of them must stand under canopy
  const under = TREES.filter(tree => coverAt(tree.x, tree.z).canopy > 0.1).length
  expect(under / TREES.length).toBeGreaterThan(0.6)
})

test('fields keep to gentle, low ground', () => {
  for (let vertex = 0; vertex < HEIGHTS.length; vertex++) {
    if (cover[vertex * 4 + 1] < 128) continue
    expect(HEIGHTS[vertex]).toBeGreaterThan(5)
    expect(HEIGHTS[vertex]).toBeLessThan(180)
    expect((cover[vertex * 4 + 2] / 255) * MAX_SLOPE).toBeLessThan(0.11)
  }
})
