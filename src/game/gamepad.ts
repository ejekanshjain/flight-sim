import type { FlightSim } from '../sim/flight-sim'
import type { SpaceAnalog } from '../space/flight'
import type { Look, LookView } from './look'
import type { Pilot } from './pilot'

/** An open menu, worked with the controller instead of the mouse. */
export type MenuPad = {
  move(direction: Direction): void
  press(): void
  back(): void
  scroll(pixels: number): void
}
export type Direction = 'up' | 'down' | 'left' | 'right'

/** What the controller reads and works in the game. */
export type ControllerHost = {
  readonly pilot: Pilot
  readonly look: Look
  readonly sim: FlightSim
  /** The menu on screen, or null while flying. It takes every button but Options. */
  readonly menu: MenuPad | null
  /** Crew Dragon's sticks, used while the mode is space. */
  readonly space: { analog: SpaceAnalog }
  getState(): { status: string; camera: LookView; mode: 'air' | 'space' }
  pressKey(code: string, options?: { shift?: boolean }): boolean
  releaseKey(code: string): void
  toggleEngines(): void
}

/** The two families of controller, which name their buttons differently. */
export type PadKind = 'ps5' | 'xbox'

/**
 * Buttons in the browser's standard layout, which PS5 and Xbox controllers share, named as on
 * each. An Xbox controller has a Share button in place of the touchpad, on Series models only.
 */
export const BUTTON_NAMES: Record<PadKind, string[]> = {
  ps5: [
    '✕',
    '○',
    '□',
    '△',
    'L1',
    'R1',
    'L2',
    'R2',
    'Create',
    'Options',
    'L3',
    'R3',
    'D-pad ↑',
    'D-pad ↓',
    'D-pad ←',
    'D-pad →',
    'PS',
    'Touchpad'
  ],
  xbox: [
    'Ⓐ',
    'Ⓑ',
    'Ⓧ',
    'Ⓨ',
    'LB',
    'RB',
    'LT',
    'RT',
    'View',
    'Menu',
    'LS',
    'RS',
    'D-pad ↑',
    'D-pad ↓',
    'D-pad ←',
    'D-pad →',
    'Xbox',
    'Share'
  ]
}

/**
 * Sony controllers by name or maker number. A DualSense often calls itself just "Wireless
 * Controller", as an Xbox one does with "Xbox" in front. Every other is named like an Xbox one.
 */
export function padKind(id: string): PadKind {
  if (/xbox|045e/i.test(id)) return 'xbox'
  return /054c|dualsense|dualshock|playstation|wireless controller/i.test(id) ? 'ps5' : 'xbox'
}

const CROSS = 0
const CIRCLE = 1
const CREATE = 8
const OPTIONS = 9
export const TOUCHPAD = 17
// L3 starts the engines, switching on the battery and fuel pumps first
const ENGINES_BUTTON = 10
const DPAD: Record<Direction, number> = { up: 12, down: 13, left: 14, right: 15 }

/** The key each button stands in for. A tap of Create alone works the bombsight. */
export const BUTTON_KEYS: Record<number, string> = {
  [CROSS]: 'Enter', // Fire or drop a bomb
  [CIRCLE]: 'Space', // Wheel brakes, or flares in a fight
  2: 'KeyG', // Landing gear
  3: 'KeyC', // Chase or cockpit view
  4: 'KeyV', // Flaps up a notch
  5: 'KeyF', // Flaps down a notch
  6: 'KeyQ', // Trim nose down
  7: 'KeyE', // Trim nose up
  [CREATE]: 'Tab', // Bombsight
  [OPTIONS]: 'Escape', // Pause and resume
  11: 'KeyZ', // Autopilot
  [TOUCHPAD]: 'KeyM' // Map
}

/**
 * The key each button stands in for in orbit. The left stick slides Dragon sideways and up
 * and down, the right stick turns it, and the triggers move it forward and back.
 */
export const SPACE_BUTTON_KEYS: Record<number, string> = {
  [CROSS]: 'KeyT', // Rotation hold
  [CIRCLE]: 'ShiftLeft', // Fine control while held
  2: 'KeyB', // Dragon's burn along the nose
  3: 'KeyC', // Change camera
  4: 'KeyQ', // Roll left
  5: 'KeyE', // Roll right
  6: 'KeyS', // Back, or throttle down
  7: 'KeyW', // Forward, or throttle up
  [CREATE]: 'Space', // Next stage, trunk, or parachutes
  [OPTIONS]: 'Escape', // Pause and resume
  [ENGINES_BUTTON]: 'KeyG', // Landing legs
  11: 'Digit4', // Point at the station
  [DPAD.up]: 'Digit1', // Point along the planned burn
  [DPAD.down]: 'Digit3', // Point retrograde
  [DPAD.left]: 'Comma', // Slow time down
  [DPAD.right]: 'Period', // Speed time up
  [TOUCHPAD]: 'Digit2' // Point prograde
}

/** The key each button stands in for while Create (View on Xbox) is held. */
export const CREATE_KEYS: Record<number, string> = {
  [CROSS]: 'KeyR', // Reverse thrust
  [CIRCLE]: 'KeyP', // Parking brake
  2: 'KeyB', // Airbrake
  3: 'Slash', // Keep the view on the runway
  4: 'KeyL', // Landing lights
  5: 'KeyN', // Next approach
  6: 'Minus', // Dump fuel
  7: 'KeyT', // Autopilot flies the approach
  [ENGINES_BUTTON]: 'KeyX', // Autothrottle
  11: 'KeyJ', // Follow the flight plan
  [DPAD.left]: 'Digit1', // One engine, or its extinguisher once it is off and burning
  [DPAD.up]: 'Digit2',
  [DPAD.right]: 'Digit3',
  [DPAD.down]: 'Digit4',
  [OPTIONS]: 'KeyM', // Map, for an Xbox controller, which has no touchpad
  [TOUCHPAD]: 'KeyY' // Level change
}
// Stick travel ignored around the middle, where a resting stick drifts
const DEAD_ZONE = 0.1
// Radians per second the D-pad turns the view
const LOOK_RATE = 2.2
// Seconds between rumble updates, each played a little longer so they run together
const RUMBLE_STEP = 0.1
// Left stick travel that moves the menu highlight
const MENU_TRAVEL = 0.5
// Seconds a direction is held before the menu highlight repeats, and between repeats
const MENU_REPEAT_AFTER = 0.4
const MENU_REPEAT_EVERY = 0.14
// Pixels per second the right stick scrolls a menu
const MENU_SCROLL = 1100
// Seconds a button with a Create action waits for Create, so a combination still works when
// the other button goes down a moment first
const COMBO_WINDOW = 0.15

/** Stick travel past the dead zone, softened near the middle for small corrections. */
export function shape(value: number) {
  const travel = (Math.abs(value) - DEAD_ZONE) / (1 - DEAD_ZONE)
  if (travel <= 0) return 0
  return Math.sign(value) * (0.5 * travel + 0.5 * travel ** 3)
}

/**
 * Reads the first connected gamepad every frame, laid out like a drone controller. The left
 * stick works the throttle (or collective) and rudder, the right stick pitch and roll, and
 * the buttons press the keys in `BUTTON_KEYS`, or in `CREATE_KEYS` while Create is held. The
 * D-pad turns the view while held. In a menu they move the highlight and press it instead.
 */
export class Controller {
  private readonly down = new Set<number>()
  /** The key each held button pressed, so letting go releases that same key. */
  private readonly sent = new Map<number, string>()
  /** True while a controller is in use, so letting go of it can centre the controls. */
  private active = false
  /** True while Create is held and no other button has been pressed with it. */
  private createAlone = false
  /** Buttons just pressed, and seconds left for Create to join them. */
  private readonly waiting = new Map<number, number>()
  private lookHeld = false
  private menuHeld: Direction | null = null
  private menuClock = 0
  private wasOnGround = true
  private wasCrashed = false
  private lastSink = 0
  private rumbleClock = 0

  /** Reads the controller and moves the controls. Returns its kind while one is connected. */
  update(dt: number, host: ControllerHost): PadKind | null {
    const pad = navigator.getGamepads?.().find(candidate => candidate?.connected) ?? null
    const { analog } = host.pilot
    // Browsers that cannot lay a controller out the standard way report it unmapped
    if (pad?.mapping !== 'standard') {
      if (this.active) this.releaseAll(host)
      this.active = false
      return null
    }
    if (!this.active) {
      // The press that wakes the controller up does nothing else
      this.active = true
      pad.buttons.forEach((button, index) => {
        if (button.pressed) this.down.add(index)
      })
    }
    const [leftX = 0, leftY = 0, rightX = 0, rightY = 0] = pad.axes
    if (host.getState().mode === 'space') {
      Object.assign(analog, { pitch: 0, roll: 0, yaw: 0, lever: 0 })
      Object.assign(host.space.analog, {
        x: shape(leftX),
        y: -shape(leftY),
        pitch: shape(rightY),
        yaw: -shape(rightX)
      })
    } else {
      analog.lever = -shape(leftY)
      analog.yaw = shape(leftX)
      analog.roll = shape(rightX)
      analog.pitch = shape(rightY)
    }

    pad.buttons.forEach((button, index) => {
      if (button.pressed === this.down.has(index)) return
      if (button.pressed) {
        this.down.add(index)
        this.press(index, host)
      } else {
        this.down.delete(index)
        this.release(index, host)
      }
    })
    // Pressed alone after all: do the button's own action
    for (const [index, left] of this.waiting) {
      if (left > dt) this.waiting.set(index, left - dt)
      else {
        this.waiting.delete(index)
        this.act(index, false, host)
      }
    }
    if (host.menu) {
      this.moveInMenu(dt, leftX, leftY, host.menu)
      const scroll = shape(rightY)
      if (scroll !== 0) host.menu.scroll(scroll * MENU_SCROLL * dt)
    }
    this.lookAround(dt, host)
    this.rumble(dt, pad, host)
    return padKind(pad.id)
  }

  private press(index: number, host: ControllerHost) {
    if (host.menu && index !== OPTIONS) {
      if (index === CROSS) host.menu.press()
      else if (index === CIRCLE) host.menu.back()
      return
    }
    if (host.getState().mode === 'space') {
      const code = SPACE_BUTTON_KEYS[index]
      if (!code) return
      host.pressKey(code)
      this.sent.set(index, code)
      return
    }
    if (index === CREATE) {
      // Buttons pressed a moment before Create join it. With any other button held, letting
      // go of Create is not a tap on its own.
      this.createAlone = this.down.size === 1
      for (const waiting of this.waiting.keys()) this.act(waiting, true, host)
      this.waiting.clear()
      return
    }
    if (this.down.has(CREATE)) {
      this.createAlone = false
      this.act(index, true, host)
    } else if (index in CREATE_KEYS) this.waiting.set(index, COMBO_WINDOW)
    else this.act(index, false, host)
  }

  /** Does a button's own action, or with `combined` its action with Create. */
  private act(index: number, combined: boolean, host: ControllerHost) {
    if (!combined && index === ENGINES_BUTTON) {
      host.toggleEngines()
      return
    }
    const code = (combined ? CREATE_KEYS : BUTTON_KEYS)[index]
    if (!code) return
    if (code.startsWith('Digit')) {
      // A burning engine already switched off gets its extinguisher, which the keys do with Shift
      const engine = Number(code.slice(-1)) - 1
      const { sim, pilot } = host
      const shift = Boolean(sim.engines[engine]?.fire) && !pilot.controls.engineSwitches[engine]
      host.pressKey(code, { shift })
      host.releaseKey(code)
      if (shift) host.releaseKey('ShiftLeft')
      return
    }
    host.pressKey(code)
    // A quick tap let go while it waited for Create still gets its press, then lets go
    if (this.down.has(index)) this.sent.set(index, code)
    else host.releaseKey(code)
  }

  private release(index: number, host: ControllerHost) {
    if (this.waiting.delete(index)) this.act(index, false, host)
    if (index === CREATE && this.createAlone) {
      this.createAlone = false
      const code = BUTTON_KEYS[CREATE]
      if (!host.menu) host.pressKey(code)
      host.releaseKey(code)
    }
    const code = this.sent.get(index)
    if (!code) return
    this.sent.delete(index)
    host.releaseKey(code)
  }

  private releaseAll(host: ControllerHost) {
    for (const code of this.sent.values()) host.releaseKey(code)
    this.sent.clear()
    this.down.clear()
    this.waiting.clear()
    this.createAlone = false
    Object.assign(host.pilot.analog, { pitch: 0, roll: 0, yaw: 0, lever: 0 })
    Object.assign(host.space.analog, { x: 0, y: 0, pitch: 0, yaw: 0 })
  }

  /** Steps the menu highlight with the D-pad or left stick, repeating while held. */
  private moveInMenu(dt: number, x: number, y: number, menu: MenuPad) {
    let held: Direction | null = null
    for (const direction of Object.keys(DPAD) as Direction[]) {
      if (this.down.has(DPAD[direction])) held = direction
    }
    if (!held && Math.max(Math.abs(x), Math.abs(y)) > MENU_TRAVEL) {
      if (Math.abs(x) > Math.abs(y)) held = x > 0 ? 'right' : 'left'
      else held = y > 0 ? 'down' : 'up'
    }
    const fresh = held !== this.menuHeld
    this.menuHeld = held
    this.menuClock = fresh ? MENU_REPEAT_AFTER : this.menuClock - dt
    if (!held || (!fresh && this.menuClock > 0)) return
    if (!fresh) this.menuClock = MENU_REPEAT_EVERY
    menu.move(held)
  }

  /** Turns the view while the D-pad is held, and swings it back ahead once let go. */
  private lookAround(dt: number, host: ControllerHost) {
    // In a menu the D-pad moves the highlight, and with Create it works the engines
    // A D-pad button still waiting for Create may yet pick an engine
    const free = !host.menu && !this.down.has(CREATE)
    const held = (index: number) =>
      free && this.down.has(index) && !this.waiting.has(index) ? 1 : 0
    const yaw = held(DPAD.left) - held(DPAD.right)
    const pitch = held(DPAD.up) - held(DPAD.down)
    const view = host.getState().camera
    if (yaw !== 0 || pitch !== 0) host.look.turn(yaw * LOOK_RATE * dt, pitch * LOOK_RATE * dt, view)
    else if (this.lookHeld) host.look.lookAhead()
    this.lookHeld = yaw !== 0 || pitch !== 0
  }

  /**
   * Shakes the controller: a buzz near the stall, a hum with the afterburner lit, a bump on
   * touchdown that grows with the sink rate, and a hard jolt in a crash.
   */
  private rumble(dt: number, pad: Gamepad, host: ControllerHost) {
    const { sim } = host
    const actuator = pad.vibrationActuator
    const flying = host.getState().status === 'flying'
    const crashed = sim.crash !== null
    // Browsers without rumble have no actuator, or turn the effect down
    const play = (duration: number, strong: number, weak: number) =>
      actuator
        ?.playEffect('dual-rumble', {
          duration,
          strongMagnitude: Math.min(1, strong),
          weakMagnitude: Math.min(1, weak)
        })
        .catch(() => {})
    if (crashed && !this.wasCrashed) play(700, 1, 1)
    else if (flying && sim.onGround && !this.wasOnGround && this.lastSink > 0.5) {
      play(160, this.lastSink / 4, this.lastSink / 6)
    } else if (flying) {
      this.rumbleClock -= dt
      if (this.rumbleClock <= 0) {
        this.rumbleClock = RUMBLE_STEP
        if (sim.stallWarning) play(RUMBLE_STEP * 1300, 0.25, 0.6)
        else if (sim.afterburner) play(RUMBLE_STEP * 1300, 0, 0.2)
      }
    }
    this.wasCrashed = crashed
    this.wasOnGround = sim.onGround
    this.lastSink = -sim.verticalSpeed
  }
}
