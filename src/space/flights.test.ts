import { expect, test } from 'bun:test'
import { Vector3 } from 'three'
import { SPACE_SCENARIOS, SpaceFlight, type SpaceResult, type SpaceScenario } from './flight'
import { apsides } from './orbit'
import { BARGE, mapToPlanet, planetToMap } from './site'

const FRAME = 1 / 60
const scenario = (id: string) =>
  SPACE_SCENARIOS.find(candidate => candidate.id === id) as SpaceScenario
const clamp = (value: number) => Math.max(-1, Math.min(1, value))

/** Steps the flight up to `seconds` of real time, letting `fly` work the controls each frame. */
function run(flight: SpaceFlight, seconds: number, fly: () => void): SpaceResult | null {
  for (let time = 0; time < seconds; time += FRAME) {
    fly()
    const result = flight.update(FRAME)
    if (result) return result
  }
  return null
}

/** A pilot holding the burn the planner asks for, and speeding up time while waiting. */
function followBurns(flight: SpaceFlight) {
  const plan = flight.plan
  flight.release('KeyB')
  if (!plan?.burn) return
  const nose = new Vector3(0, 0, -1).applyQuaternion(flight.quaternion)
  if (plan.burn.inSeconds === 0) {
    if (plan.burn.deltaV > 0.2 && nose.dot(plan.burn.direction) > 0.995) flight.press('KeyB')
    return
  }
  const wait = plan.burn.inSeconds
  flight.warp = wait > 600 ? 256 : wait > 120 ? 64 : wait > 30 ? 16 : wait > 8 ? 4 : 1
}

test('following the pitch guide flies Falcon 9 from the pad to orbit', () => {
  const flight = new SpaceFlight()
  flight.start(scenario('launch'))
  flight.press('Space')
  const up = new Vector3()
  const nose = new Vector3()
  const result = run(flight, 900, () => {
    const plan = flight.plan
    up.copy(flight.position).normalize()
    nose.set(0, 0, -1).applyQuaternion(flight.quaternion)
    const pitch = Math.asin(Math.min(1, nose.dot(up))) * (180 / Math.PI)
    flight.analog.pitch = clamp(((plan?.pitch ?? 90) - pitch) * 0.15 - flight.spin.x * 17)
    const text = plan?.text ?? ''
    if (flight.stack === 'full') flight.lever = flight.pressure > 24_000 ? 0.75 : 1
    if (text.includes('drop it')) flight.press('Space')
    if (flight.stack === 'upper') {
      if (text.includes('cut the engine') || text.includes('is round')) flight.lever = 0
      else if (/Burn along|Keep burning|Light the engine|round it out/.test(text)) {
        flight.lever = 1
      }
    }
  })
  expect(result).toMatchObject({ success: true, headline: 'In Orbit' })
  if (!result?.success) return
  expect(result.data.periapsis).toBeGreaterThan(100_000)
  // The guide keeps the air's push under the limit that breaks the rocket up
  expect(result.data.pressure).toBeLessThan(35_000)
  // Second stage propellant to spare for a pilot less exact than this one
  expect(flight.tanks.second).toBeGreaterThan(300)
})

test('following the planner brings Dragon from its first orbit to 200 m from the port', () => {
  const flight = new SpaceFlight()
  flight.start(scenario('rendezvous'))
  flight.assist = 'burn'
  let reached = false
  run(flight, 1500, () => {
    const plan = flight.plan
    Object.assign(flight.analog, { x: 0, y: 0, z: 0 })
    if (plan?.cue) {
      // Close in: match the cue with the thrusters, pointing at the station
      flight.assist = 'target'
      flight.release('KeyB')
      const cue = plan.cue.clone().applyQuaternion(flight.quaternion.clone().invert())
      Object.assign(flight.analog, {
        x: clamp(cue.x * 3),
        y: clamp(cue.y * 3),
        z: clamp(cue.z * 3)
      })
      flight.warp = 1
    } else {
      flight.assist = 'burn'
      followBurns(flight)
    }
    if (plan?.step === 'Dock') reached = true
    if (reached) flight.done = true
  })
  expect(reached).toBe(true)
  // Thruster propellant to spare for the docking itself
  expect(flight.propellant).toBeGreaterThan(100)
}, 30_000)

test('the full mission flies from the pad to the station, by the guide and the planner', () => {
  const flight = new SpaceFlight()
  flight.start(scenario('mission'))
  flight.press('Space')
  const up = new Vector3()
  const nose = new Vector3()
  let reached = false
  run(flight, 4000, () => {
    const plan = flight.plan
    const text = plan?.text ?? ''
    if (flight.stack === 'full' || flight.stack === 'upper') {
      up.copy(flight.position).normalize()
      nose.set(0, 0, -1).applyQuaternion(flight.quaternion)
      const pitch = Math.asin(Math.min(1, nose.dot(up))) * (180 / Math.PI)
      flight.analog.pitch = clamp(((plan?.pitch ?? 90) - pitch) * 0.15 - flight.spin.x * 17)
      if (flight.stack === 'full') flight.lever = flight.pressure > 24_000 ? 0.75 : 1
      if (text.includes('drop it')) flight.press('Space')
      if (flight.stack === 'upper') {
        if (text.includes('cut the engine') || text.includes('is round')) flight.lever = 0
        else if (/Burn along|Keep burning|Light the engine|round it out/.test(text))
          flight.lever = 1
        if (text.includes('Separate Dragon')) {
          flight.press('Space')
          flight.analog.pitch = 0
        }
      }
      return
    }
    Object.assign(flight.analog, { x: 0, y: 0, z: 0 })
    if (plan?.cue) {
      flight.assist = 'target'
      flight.release('KeyB')
      const cue = plan.cue.clone().applyQuaternion(flight.quaternion.clone().invert())
      Object.assign(flight.analog, {
        x: clamp(cue.x * 3),
        y: clamp(cue.y * 3),
        z: clamp(cue.z * 3)
      })
      flight.warp = 1
    } else {
      flight.assist = 'burn'
      followBurns(flight)
    }
    if (plan?.step === 'Dock') reached = true
    if (reached) flight.done = true
  })
  expect(reached).toBe(true)
  expect(flight.propellant).toBeGreaterThan(100)
}, 60_000)

test('following the planner brings Dragon home by the recovery ship', () => {
  const flight = new SpaceFlight()
  flight.start(scenario('return'))
  flight.press('Space')
  flight.press('Digit3')
  const result = run(flight, 3000, () => {
    if (flight.plan?.burn) followBurns(flight)
    else {
      flight.release('KeyB')
      flight.warp = flight.altitude > 100_000 ? 64 : 1
    }
  })
  expect(result).toMatchObject({ success: true, headline: 'Splashdown' })
  if (!result?.success) return
  expect(result.data.miss).toBeLessThan(5000)
  expect(result.data.load).toBeLessThan(4.5)
  expect(result.data.speed).toBeLessThan(8)
}, 30_000)

test('Dragon re-entering with the trunk still on breaks up', () => {
  const flight = new SpaceFlight()
  flight.start(scenario('return'))
  // Straight down into the air from 80 km
  const start = new Vector3()
  mapToPlanet(0, 80_000, 13_000, start)
  flight.position.copy(start)
  flight.velocity.copy(start).normalize().multiplyScalar(-2000)
  const result = run(flight, 120, () => {})
  expect(result).toMatchObject({ success: false, reason: expect.stringContaining('trunk') })
})

test('the landing burn, lit when the planner says, sets the booster down on the barge', () => {
  const flight = new SpaceFlight()
  flight.start(scenario('booster'))
  // Straight above the middle of the deck, falling engines first
  mapToPlanet(BARGE.x, 5000, BARGE.z, flight.position)
  const up = flight.position.clone().normalize()
  flight.velocity.copy(up).multiplyScalar(-220)
  flight.legs = true
  flight.assist = 'retrograde'
  const map = new Vector3()
  const result = run(flight, 120, () => {
    planetToMap(flight.position, map)
    const sinking = -flight.velocity.dot(up)
    if (flight.plan?.step === 'Light the engine' || flight.throttle > 0) {
      // Slow to 1.5 m/s at the deck, the legs 22 m below the middle
      const height = Math.max(0.5, map.y - BARGE.deck - 22)
      const slowing = (sinking * sinking - 2.25) / (2 * height) + 9.81
      flight.lever = Math.max(0.41, Math.min(1, (slowing * flight.mass) / 914_000))
    }
  })
  expect(result).toMatchObject({ success: true, headline: 'Booster Landed' })
})

test('the grid fins steer a falling booster: tilt the nose east and it drifts east', () => {
  const drift = (pitch: number) => {
    const flight = new SpaceFlight()
    flight.start(scenario('booster'))
    const east = new Vector3(0, 0, -1)
    const before = flight.velocity.dot(east)
    // Down arrow tilts the top toward the east, from the barge's side of the booster
    run(flight, 4, () => {
      flight.analog.pitch = pitch
    })
    run(flight, 4, () => {
      flight.analog.pitch = 0
    })
    return flight.velocity.dot(east) - before
  }
  expect(drift(-0.5)).toBeGreaterThan(drift(0) + 5)
  expect(drift(0.5)).toBeLessThan(drift(0) - 5)
})

test('staging goes in order: engines, first stage, Dragon, trunk, each leaving debris behind', () => {
  const flight = new SpaceFlight()
  flight.start(scenario('launch'))
  expect(flight.clamped).toBe(true)
  flight.press('Space')
  // Still on the pad until the engines push harder than the rocket weighs
  flight.update(0.5)
  expect(flight.clamped).toBe(true)
  run(flight, 4, () => {})
  expect(flight.clamped).toBe(false)
  expect(flight.altitude).toBeGreaterThan(10)
  flight.press('Space')
  flight.update(FRAME)
  expect(flight.stack).toBe('upper')
  expect(flight.debris.map(piece => piece.kind)).toEqual(['first'])
  // The second stage lights by itself a moment later
  run(flight, 3, () => {})
  expect(flight.throttle).toBeGreaterThan(0)
  flight.press('Space')
  flight.update(FRAME)
  expect(flight.stack).toBe('dragon')
  flight.press('Space')
  flight.update(FRAME)
  expect(flight.stack).toBe('capsule')
  expect(flight.debris.map(piece => piece.kind)).toEqual(['first', 'second', 'trunk'])
  void apsides
})
