import { expect, test } from 'bun:test'
import { HANGAR } from '../sim/aircraft'
import { FlightSim, type Ground } from '../sim/flight-sim'
import { Controller, type MenuPad } from './gamepad'
import { Look } from './look'
import { Pilot } from './pilot'

const FLAT: Ground = { heightAt: () => 0.01, surfaceAt: () => 'runway' }

/** A flying aircraft, a controller with nothing pressed, and a log of the keys it works. */
function setup() {
  const spec = HANGAR.find(candidate => candidate.retractableGear) ?? HANGAR[0]
  const sim = new FlightSim(FLAT, spec)
  sim.placeInAir(0, 1000, 0, 0, spec.cruiseSpeed)
  const pilot = new Pilot()
  pilot.resetForAir(spec, sim)
  const used: string[] = []
  const host = {
    pilot,
    look: new Look(),
    sim,
    menu: null as MenuPad | null,
    getState: () => ({ status: 'flying', camera: 'chase' as const }),
    pressKey: (code: string, { shift = false } = {}) => {
      used.push(shift ? `Shift ${code}` : code)
      return pilot.press(code, false, sim, undefined, shift)
    },
    releaseKey: (code: string) => pilot.release(code),
    toggleEngines: () => used.push('engines')
  }
  const pad = {
    connected: true,
    mapping: 'standard',
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 }))
  }
  const pads = [pad]
  Object.defineProperty(navigator, 'getGamepads', { value: () => pads, configurable: true })
  const controller = new Controller()
  const step = () => controller.update(0.02, host)
  const hold = (...buttons: number[]) => {
    pad.buttons.forEach((button, index) => {
      button.pressed = buttons.includes(index)
    })
    step()
  }
  return { sim, pilot, used, host, pad, pads, step, hold }
}

test('a drone-style controller steers, and each button works its key once per press', () => {
  const { pilot, used, pad, pads, step, hold } = setup()
  // Left stick full up and a little right, right stick full right, the rest resting
  pad.axes = [0.5, -1, 1, 0.05]
  expect(step()).toBe(true)
  expect(pilot.analog).toMatchObject({ lever: 1, roll: 1, pitch: 0 })
  // Softened near the middle: half travel gives less than half
  expect(pilot.analog.yaw).toBeGreaterThan(0)
  expect(pilot.analog.yaw).toBeLessThan(0.5)

  // Square lowers the gear once, however long it is held; L3 starts the engines
  const gear = pilot.controls.gearDown
  hold(2, 10)
  step()
  expect(pilot.controls.gearDown).toBe(!gear)
  expect(used).toEqual(['KeyG', 'engines'])

  // Unplugged, the controls centre
  pads.pop()
  expect(step()).toBe(false)
  expect(pilot.analog).toEqual({ pitch: 0, roll: 0, yaw: 0, lever: 0 })
})

test('Create changes what the other buttons do, and works the bombsight on its own', () => {
  const { sim, pilot, used, host, step, hold } = setup()
  step()
  // Circle brakes, and with Create sets the parking brake. The brakes let go with the button,
  // even once Create is down.
  hold(1)
  hold(1, 8)
  hold(8)
  pilot.update(0.02, sim)
  expect(pilot.controls.brake).toBe(0)
  hold(8, 1)
  hold(8)
  hold()
  expect(used).toEqual(['Space', 'KeyP'])

  used.length = 0
  hold(8)
  expect(used).toEqual([])
  hold()
  expect(used).toEqual(['Tab'])

  // With Create the D-pad works the engines and leaves the view alone: off first, then, on
  // fire, the extinguisher
  used.length = 0
  sim.engines[0].fire = true
  hold(8, 14)
  hold(8)
  hold(8, 14)
  expect(used).toEqual(['Digit1', 'Shift Digit1'])
  expect(sim.engines[0].fire).toBe(false)
  expect(host.look.moved).toBe(false)
})

test('a menu takes the buttons, and the press that wakes the controller does nothing', () => {
  const { used, host, pad, step, hold } = setup()
  const did: string[] = []
  host.menu = {
    move: direction => did.push(direction),
    press: () => did.push('press'),
    back: () => did.push('back'),
    scroll: pixels => did.push(pixels > 0 ? 'scroll down' : 'scroll up')
  }
  pad.buttons[0].pressed = true
  step()
  hold()
  expect(did).toEqual([])
  hold(0)
  hold(1)
  hold(13)
  expect(did).toEqual(['press', 'back', 'down'])
  // Held, a direction repeats after a pause
  for (let time = 0; time < 0.5; time += 0.02) step()
  expect(did.filter(entry => entry === 'down')).toHaveLength(2)
  hold()
  pad.axes = [0.9, 0, 0, -1]
  step()
  expect(did.slice(-2)).toEqual(['right', 'scroll up'])
  // Options still resumes the flight
  hold(9)
  expect(used).toEqual(['Escape'])
})
