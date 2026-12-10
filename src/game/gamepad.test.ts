import { expect, test } from 'bun:test'
import { HANGAR, KNOT } from '../sim/aircraft'
import { FlightSim, type Ground } from '../sim/flight-sim'
import { Controller, type MenuPad, padKind } from './gamepad'
import { Look } from './look'
import { Pilot } from './pilot'

const FLAT: Ground = { heightAt: () => 0.01, surfaceAt: () => 'runway' }

/** A flying aircraft, a controller with nothing pressed, and a log of the keys it works. */
function setup() {
  const spec = HANGAR.find(candidate => candidate.retractableGear) ?? HANGAR[0]
  const sim = new FlightSim(FLAT, spec)
  sim.placeInAir(0, 1000, 0, 0, spec.airStartSpeed * KNOT)
  const pilot = new Pilot()
  pilot.resetForAir(spec, sim)
  const used: string[] = []
  const host = {
    pilot,
    look: new Look(),
    sim,
    menu: null as MenuPad | null,
    space: { analog: { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0 } },
    mode: 'air' as 'air' | 'space',
    getState: () => ({ status: 'flying', camera: 'chase' as const, mode: host.mode }),
    pressKey: (code: string, { shift = false } = {}) => {
      used.push(shift ? `Shift ${code}` : code)
      return pilot.press(code, false, sim, undefined, shift)
    },
    releaseKey: (code: string) => pilot.release(code),
    toggleEngines: () => used.push('engines')
  }
  const pad = {
    id: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)',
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
  /** Keeps the buttons as they are for a while, past the wait for Create. */
  const wait = (seconds = 0.2) => {
    for (let time = 0; time < seconds; time += 0.02) step()
  }
  return { sim, pilot, used, host, pad, pads, step, hold, wait }
}

test('a drone-style controller steers, and each button works its key once per press', () => {
  const { pilot, used, pad, pads, step, hold, wait } = setup()
  // Left stick full up and a little right, right stick full right, the rest resting
  pad.axes = [0.5, -1, 1, 0.05]
  expect(step()).toBe('ps5')
  expect(pilot.analog).toMatchObject({ lever: 1, roll: 1, pitch: 0 })
  // Softened near the middle: half travel gives less than half
  expect(pilot.analog.yaw).toBeGreaterThan(0)
  expect(pilot.analog.yaw).toBeLessThan(0.5)

  // Square lowers the gear once, however long it is held; L3 starts the engines
  const gear = pilot.controls.gearDown
  hold(2, 10)
  wait()
  expect(pilot.controls.gearDown).toBe(!gear)
  expect(used).toEqual(['KeyG', 'engines'])

  // Unplugged, the controls centre
  pads.pop()
  expect(step()).toBe(null)
  expect(pilot.analog).toEqual({ pitch: 0, roll: 0, yaw: 0, lever: 0 })
})

test('Create changes what the other buttons do, and works the bombsight on its own', () => {
  const { sim, pilot, used, host, step, hold, wait } = setup()
  step()
  // Circle held alone brakes. Create pressed well after it changes nothing, and the brakes
  // let go with the button.
  hold(1)
  wait()
  hold(1, 8)
  hold(8)
  pilot.update(0.02, sim)
  expect(pilot.controls.brake).toBe(0)
  hold()
  expect(used).toEqual(['Space'])

  // With Create, Circle sets the parking brake: Create first, or Circle a moment before it
  used.length = 0
  hold(8, 1)
  hold(8)
  hold()
  wait()
  hold(1)
  step()
  hold(1, 8)
  hold()
  wait()
  expect(used).toEqual(['KeyP', 'KeyP'])
  expect(pilot.controls.brake).toBe(0)

  // A quick tap of Circle alone still brakes, once it is clear Create is not coming
  used.length = 0
  hold(1)
  hold()
  expect(used).toEqual(['Space'])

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
  const { used, host, pad, step, hold, wait } = setup()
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
  wait()
  expect(used).toEqual(['Escape'])
})

test('Sony controllers are named as PS5 ones, and every other as an Xbox one', () => {
  expect(padKind('DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c)')).toBe('ps5')
  expect(padKind('054c-0ce6-Wireless Controller')).toBe('ps5')
  expect(padKind('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)')).toBe(
    'xbox'
  )
  expect(padKind('8BitDo Pro 2 (STANDARD GAMEPAD)')).toBe('xbox')
})

test('Create (View on Xbox) with Options (Menu) opens the map, for pads with no touchpad', () => {
  const { used, hold, wait } = setup()
  hold(8)
  hold(8, 9)
  hold()
  wait()
  expect(used).toEqual(['KeyM'])
})

test('in orbit the sticks slide and turn Dragon, and the triggers move it forward and back', () => {
  const { pilot, used, host, pad, step, hold } = setup()
  host.mode = 'space'
  step()
  // Left stick right and up, right stick pulled back and pushed left
  pad.axes = [1, -1, -1, 1]
  hold(7)
  expect(host.space.analog).toMatchObject({ x: 1, y: 1, pitch: 1, yaw: 1 })
  expect(pilot.analog).toEqual({ pitch: 0, roll: 0, yaw: 0, lever: 0 })
  hold(6)
  expect(used).toEqual(['KeyW', 'KeyS'])
})
