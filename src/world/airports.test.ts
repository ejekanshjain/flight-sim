import { expect, test } from 'bun:test'
import { AIRPORTS, fromStrip, HELIPADS, heightAt, isPaved, outside, type Strip } from './island'

/** Middle of a strip, and its corners moved `inset` metres in. */
const spots = (strip: Strip, inset = 0) =>
  [
    [0, 0],
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1]
  ].map(([along, across]) =>
    fromStrip(strip, along * (strip.length / 2 - inset), across * (strip.width / 2 - inset))
  )

/** True inside a closed loop of points. */
function inside(loop: { x: number; z: number }[], x: number, z: number) {
  let hit = false
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [a, b] = [loop[i], loop[j]]
    if (a.z > z !== b.z > z && x < a.x + ((b.x - a.x) * (z - a.z)) / (b.z - a.z)) hit = !hit
  }
  return hit
}

test('every stand is on pavement inside the fence', () => {
  for (const airport of AIRPORTS) {
    for (const stand of [...airport.gates, ...airport.ramps, ...airport.spots]) {
      expect(isPaved(stand.x, stand.z)).toBe(true)
      expect(inside(airport.boundary, stand.x, stand.z)).toBe(true)
    }
  }
})

test('the fence encloses all pavement and stands clear of it', () => {
  for (const airport of AIRPORTS) {
    const paved = [...airport.runways, ...airport.taxiways, ...airport.aprons, ...airport.pads]
    for (const strip of paved) {
      for (const spot of spots(strip)) expect(inside(airport.boundary, spot.x, spot.z)).toBe(true)
    }
    for (const [from, to] of airport.fence) {
      for (const point of [from, to]) {
        expect(paved.every(strip => outside(strip, point.x, point.z) > 10)).toBe(true)
      }
    }
  }
})

test('the fence and the service road lie on level ground', () => {
  for (const airport of AIRPORTS) {
    for (const point of [...airport.fence.flat(), ...airport.track]) {
      expect(Math.abs(heightAt(point.x, point.z) - airport.elevation)).toBeLessThan(0.5)
    }
  }
})

test('no building stands on pavement, on a helipad, or in another building', () => {
  for (const airport of AIRPORTS) {
    const pad = HELIPADS.find(candidate => candidate.airport === airport.code)
    for (const building of airport.buildings) {
      // A hangar's doors open straight onto its apron, so its front wall is the apron's edge
      for (const spot of spots(building, 1)) {
        expect(isPaved(spot.x, spot.z)).toBe(false)
        for (const other of airport.buildings) {
          if (other !== building) expect(outside(other, spot.x, spot.z)).toBeGreaterThan(0)
        }
      }
      if (pad) expect(outside(building, pad.x, pad.z)).toBeGreaterThan(pad.radius * 2)
    }
  }
})

test('cars park and drive outside the fence', () => {
  for (const airport of AIRPORTS) {
    for (const strip of [...airport.roads, ...airport.carParks]) {
      for (const spot of spots(strip)) expect(inside(airport.boundary, spot.x, spot.z)).toBe(false)
    }
    expect(inside(airport.boundary, airport.kerb.x, airport.kerb.z)).toBe(false)
  }
})

test('a rounded corner is pavement, and the grass beyond its arc is not', () => {
  const [airport] = AIRPORTS
  for (const { points } of airport.fillets) {
    const [hub, first] = points
    const last = points[points.length - 1]
    // Just inside the corner, between its two edges
    const x = hub.x + (first.x - hub.x + (last.x - hub.x)) * 0.1
    const z = hub.z + (first.z - hub.z + (last.z - hub.z)) * 0.1
    expect(isPaved(x, z)).toBe(true)
    // Past the middle of the arc, on the far side from the corner
    const middle = points[(points.length + 1) >> 1]
    const beyond = { x: hub.x + (middle.x - hub.x) * 1.6, z: hub.z + (middle.z - hub.z) * 1.6 }
    expect(isPaved(beyond.x, beyond.z)).toBe(false)
  }
})

test('every sign stands in the grass inside the fence, clear of the pavement', () => {
  for (const airport of AIRPORTS) {
    const paved = [...airport.runways, ...airport.taxiways, ...airport.aprons, ...airport.pads]
    for (const sign of airport.signs) {
      expect(inside(airport.boundary, sign.x, sign.z)).toBe(true)
      expect(paved.every(strip => outside(strip, sign.x, sign.z) > 2.5)).toBe(true)
      expect(isPaved(sign.x, sign.z)).toBe(false)
    }
  }
})

test("a hold sign names the runway end that lies to its reader's left first", () => {
  // Port Azure's runway points north, and aircraft reach it taxiing east from the terminal
  const azure = AIRPORTS.find(airport => airport.code === 'PAZ')
  const signs = azure?.signs.filter(sign => sign.panels.some(panel => panel.kind === 'mandatory'))
  expect(signs?.length).toBe(azure?.holds.length)
  for (const sign of signs ?? []) {
    // East, give or take the angle of a high-speed exit
    expect(Math.abs(sign.heading - 90)).toBeLessThan(70)
    expect(sign.panels.find(panel => panel.kind === 'mandatory')?.text).toBe('18-36')
  }
})
