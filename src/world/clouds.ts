import { WORLD_SIZE } from './island'
import { seededRandom } from './noise'

/** A fair-weather cumulus cloud: a flat base with a dome on top. Sizes are in metres. */
export type Cloud = { x: number; z: number; base: number; width: number; tall: number }

/** Share of its width that a cloud measures from north to south. */
export const CLOUD_DEPTH = 0.64
const COUNT = 340
const LOWEST = 1650
const HIGHEST = 3500

export const CLOUDS: readonly Cloud[] = (() => {
  const random = seededRandom(21)
  return Array.from({ length: COUNT }, () => {
    const width = 550 + random() ** 1.6 * 1300
    return {
      x: (random() - 0.5) * WORLD_SIZE,
      z: (random() - 0.5) * WORLD_SIZE,
      base: LOWEST + random() * 650,
      width,
      tall: width * (0.32 + random() * 0.24)
    }
  })
})()

/** How deep a point is inside the nearest cumulus: 1 in its heart, 0 outside. */
export function insideCloud(x: number, y: number, z: number) {
  if (y < LOWEST - 100 || y > HIGHEST) return 0
  let deepest = 0
  for (const cloud of CLOUDS) {
    const across = (x - cloud.x) / (cloud.width * 0.5)
    if (across > 1 || across < -1) continue
    const along = (z - cloud.z) / (cloud.width * 0.5 * CLOUD_DEPTH)
    const up = (y - cloud.base - cloud.tall * 0.35) / (cloud.tall * 0.75)
    deepest = Math.max(deepest, 1 - (across * across + along * along + up * up))
  }
  return Math.min(1, deepest * 2)
}
