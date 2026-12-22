import { expect, test } from 'bun:test'
import { Vector3 } from 'three'
import { HANGAR, KNOT } from '../sim/aircraft'
import { FlightSim } from '../sim/flight-sim'
import { ISLAND_GROUND } from '../world/island'
import { WEATHER } from '../world/weather'
import { CameraFeel } from './cameraFeel'
import { Storm } from './storm'

const STEP = 1 / 60

function airborne() {
  const spec = HANGAR.find(candidate => candidate.id === 'a321') ?? HANGAR[0]
  const sim = new FlightSim(ISLAND_GROUND, spec)
  sim.placeInAir(-9000, 900, -4900, Math.PI / 2, 200 * KNOT)
  return sim
}

/** The deepest dip of the view after touching down at `sink` m/s, and where it settles. */
function land(sink: number) {
  const sim = airborne()
  const feel = new CameraFeel()
  sim.onGround = false
  sim.verticalSpeed = -sink
  feel.update(STEP, sim)
  sim.onGround = true
  sim.verticalSpeed = 0
  let deepest = 0
  for (let t = 0; t < 2; t += STEP) {
    feel.update(STEP, sim)
    deepest = Math.min(deepest, feel.thump)
  }
  return { deepest, settled: feel.thump }
}

test('a hard landing thumps the view more than a smooth one, and both settle', () => {
  const smooth = land(0.6)
  const hard = land(3.2)
  expect(smooth.deepest).toBeLessThan(0)
  expect(hard.deepest).toBeLessThan(smooth.deepest * 2)
  expect(Math.abs(hard.settled)).toBeLessThan(0.001)
})

test('the view shakes near a stall and holds still in smooth flight', () => {
  const sim = airborne()
  const feel = new CameraFeel()
  sim.onGround = false
  const shaking = () => {
    let most = 0
    for (let t = 0; t < 1; t += STEP) {
      feel.update(STEP, sim)
      most = Math.max(most, Math.abs(feel.shakeX))
    }
    return most
  }
  expect(shaking()).toBe(0)
  sim.stallWarning = true
  expect(shaking()).toBeGreaterThan(0.2)
})

test('cloud and rain are bumpy, clear air is smooth, and a storm is the roughest', () => {
  const strength = (weather: keyof typeof WEATHER) => {
    const storm = new Storm()
    const sim = airborne()
    const wind = new Vector3()
    let sum = 0
    for (let i = 0; i < 6000; i++) {
      storm.addWind(STEP, sim, WEATHER[weather], null, wind.set(0, 0, 0))
      sum += wind.lengthSq()
    }
    return Math.sqrt(sum / 6000)
  }
  expect(strength('clear')).toBe(0)
  expect(strength('cloudy')).toBeGreaterThan(0.2)
  expect(strength('rain')).toBeGreaterThan(strength('cloudy'))
  expect(strength('storm')).toBeGreaterThan(0.8)
})
