import { expect, test } from 'bun:test'
import { Quaternion, Vector3 } from 'three'
import { DRAGON, SPACE_SCENARIOS, SpaceFlight, type SpaceScenario } from './flight'
import { apsides, MEAN_MOTION, PLANET_RADIUS, STATION_ALTITUDE, stationAt } from './orbit'

const FRAME = 1 / 60
const finalApproach = SPACE_SCENARIOS[0]

/** A scenario Dragon starts squarely on the port's line, at rest, with plenty of propellant. */
function lined(range: number, changes: Partial<SpaceScenario> = {}): SpaceScenario {
  return {
    ...finalApproach,
    start: { range, right: 0, up: 0 },
    attitude: { pitch: 0, yaw: 0, roll: 0 },
    drift: { closing: 0, right: 0, up: 0 },
    propellant: 200,
    ...changes
  }
}

/** Steps the flight `seconds`, letting `fly` set the sticks first each frame. */
function run(flight: SpaceFlight, seconds: number, fly?: () => void) {
  for (let time = 0; time < seconds; time += FRAME) {
    fly?.()
    const result = flight.update(FRAME)
    if (result) return result
  }
  return null
}

/**
 * A steady pilot: holds `closing` m/s toward the port, slows near it, and steers out the
 * offsets and angles. The sticks stay inside -1 to 1.
 */
function pilot(flight: SpaceFlight, closing: number) {
  const a = flight.alignment
  const clamp = (value: number) => Math.max(-1, Math.min(1, value))
  const want = Math.min(closing, 0.02 + a.range * 0.02)
  Object.assign(flight.analog, {
    z: clamp((want - a.closing) * -20),
    x: clamp((-a.right * 0.4 - a.rightRate) * 10),
    y: clamp((-a.up * 0.4 - a.upRate) * 10),
    pitch: clamp((-a.pitch * 0.5 - a.pitchRate) * 0.5),
    yaw: clamp((-a.yaw * 0.5 - a.yawRate) * 0.5),
    roll: clamp((-a.roll * 0.5 - a.rollRate) * 0.5)
  })
}

test('the station circles 150 km up once every 39 minutes, nose ahead and top away from the planet', () => {
  const out = { position: new Vector3(), velocity: new Vector3(), quaternion: new Quaternion() }
  stationAt(600, out)
  expect(out.position.length() - PLANET_RADIUS).toBeCloseTo(STATION_ALTITUDE, 3)
  expect((2 * Math.PI) / MEAN_MOTION / 60).toBeCloseTo(38.7, 1)
  const ahead = new Vector3(0, 0, -1).applyQuaternion(out.quaternion)
  const up = new Vector3(0, 1, 0).applyQuaternion(out.quaternion)
  expect(ahead.dot(out.velocity.clone().normalize())).toBeCloseTo(1, 6)
  expect(up.dot(out.position.clone().normalize())).toBeCloseTo(1, 6)
  const { periapsis, apoapsis } = apsides(out.position, out.velocity)
  expect(periapsis).toBeCloseTo(STATION_ALTITUDE, -1)
  expect(apoapsis).toBeCloseTo(STATION_ALTITUDE, -1)
})

test('left alone on the port line, Dragon stays put and keeps facing the port', () => {
  const flight = new SpaceFlight()
  flight.start(lined(30))
  expect(flight.alignment.range).toBeCloseTo(30, 6)
  run(flight, 300)
  expect(flight.alignment.range).toBeCloseTo(30, 1)
  expect(Math.hypot(flight.alignment.right, flight.alignment.up)).toBeLessThan(0.05)
  expect(Math.abs(flight.alignment.yaw)).toBeLessThan(0.2)
})

test('the orbit bends an approach: start above the line and Dragon climbs and falls behind', () => {
  const flight = new SpaceFlight()
  flight.start({ ...lined(100), start: { range: 100, right: 0, up: 10 } })
  run(flight, 600)
  // Hill's equations for a start 10 m up, at rest: about 41 m up and 37 m further back
  expect(flight.alignment.up).toBeCloseTo(41.5, 0)
  expect(flight.alignment.range).toBeCloseTo(62.5, 0)
})

test('a steady pilot docks in both scenarios, with all three stars for a clean contact', () => {
  for (const scenario of SPACE_SCENARIOS.filter(candidate => candidate.kind === 'dock')) {
    const flight = new SpaceFlight()
    flight.start(scenario)
    const result = run(flight, 1200, () => pilot(flight, 0.5))
    expect(result).toMatchObject({ success: true, stars: 3, data: { bumps: 0 } })
    if (!result?.success) return
    expect(result.data.speed).toBeLessThan(0.1)
    expect(result.data.propellantUsed).toBeLessThan(scenario.propellant)
  }
})

test('too fast into the port bounces Dragon off, and far too fast breaks it', () => {
  const bounce = new SpaceFlight()
  bounce.start(lined(1, { drift: { closing: 0.4, right: 0, up: 0 } }))
  expect(run(bounce, 4)).toBeNull()
  expect(bounce.notice?.text).toContain('closing at 0.40 m/s')
  expect(bounce.alignment.range).toBeGreaterThan(0)

  const crash = new SpaceFlight()
  crash.start(lined(1, { drift: { closing: 0.8, right: 0, up: 0 } }))
  expect(run(crash, 10)).toMatchObject({ success: false })
})

test('flying into the station anywhere but the port ends the approach', () => {
  const flight = new SpaceFlight()
  // Off to the side of the port line, level with the science module on the right
  flight.start(lined(10, { start: { range: 10, right: 0, up: 0 } }))
  const result = run(flight, 120, () => {
    flight.analog.x = flight.alignment.right < 7 ? 1 : 0
    flight.analog.z = flight.alignment.right > 6 ? -1 : 0
  })
  expect(result).toMatchObject({ success: false, reason: expect.stringContaining('struck') })
})

test('the thrusters burn propellant, and an empty tank ends the approach', () => {
  const flight = new SpaceFlight()
  flight.start(lined(100, { propellant: 1 }))
  const result = run(flight, 120, () => {
    flight.analog.x = 1
  })
  expect(flight.propellant).toBe(0)
  expect(result).toMatchObject({ success: false, reason: expect.stringContaining('propellant') })
  // A full push for a second burns about the rocket equation's share
  const full = new SpaceFlight()
  full.start(lined(100))
  run(full, 1, () => {
    full.analog.x = 1
  })
  const expected = (DRAGON.mass * DRAGON.push) / (DRAGON.isp * 9.81)
  expect(200 - full.propellant).toBeCloseTo(expected, 1)
})
