import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import { apsides, gravity, MU, PLANET_RADIUS, SUN_DIRECTION, stationAt } from './orbit'
import { type Plan, planFor } from './planner'
import {
  airDensity,
  BARGE,
  groundUnder,
  mapToPlanet,
  PAD,
  planetToMap,
  pressureShare,
  RECOVERY
} from './site'
import { PORT, PORT_AXIS, PORT_RADIUS, touchesStation } from './station'
import {
  CHUTES,
  chuteArea,
  DRAG_AREA,
  DRAGON,
  FIRST_STAGE,
  GRID_FINS,
  LANDING_BOOSTER,
  LAYOUT,
  SECOND_STAGE,
  type Stack,
  type Stage,
  TURN
} from './vehicles'

export { DRAGON }

/** Stick and touch input, used in place of the keys on an axis that has some. */
export type SpaceAnalog = {
  x: number
  y: number
  z: number
  pitch: number
  yaw: number
  roll: number
}

/**
 * Docking flights start near the station. The others start on the pad, in orbit, or high
 * above the landing barge.
 */
export type ScenarioKind = 'dock' | 'launch' | 'mission' | 'rendezvous' | 'return' | 'booster'

export type SpaceScenario = {
  id: string
  title: string
  summary: string
  briefing: string
  kind: ScenarioKind
  /** Docking: metres out from the port, then right and up of its line. */
  start?: { range: number; right: number; up: number }
  /** Docking: degrees Dragon starts turned off the port's line: nose up, nose left, and rolled left. */
  attitude?: { pitch: number; yaw: number; roll: number }
  /** Docking: m/s Dragon starts drifting toward the port, right, and up. */
  drift?: { closing: number; right: number; up: number }
  /** Kilograms of Dragon's thruster propellant. */
  propellant: number
}

export const SPACE_SCENARIOS: SpaceScenario[] = [
  {
    id: 'final-approach',
    title: 'Final Approach',
    kind: 'dock',
    summary: 'Dragon waits 25 m from the station. Line up and dock.',
    briefing:
      'Crew Dragon holds 25 m out from the forward port of the Harmony node. The cross on the port tells you how you line up. Switch to the docking camera with [C], centre the cross, slide in at under 0.1 m/s, and let the rings meet.',
    start: { range: 25, right: 0.8, up: -0.5 },
    attitude: { pitch: 1.5, yaw: -2, roll: 3 },
    drift: { closing: 0, right: 0, up: 0 },
    propellant: 60
  },
  {
    id: 'station-approach',
    title: 'Station Approach',
    kind: 'dock',
    summary: 'From 200 m out, slightly off line and turned, close in on the station and dock.',
    briefing:
      'Dragon arrives 200 m ahead of the station, a few metres off the port line and turned away from it. Turn to face the port, null the drift, and close in: about 0.5 m/s far out, slowing to under 0.1 m/s for the last 10 m. The orbit bends your path slowly, so keep correcting.',
    start: { range: 200, right: -4, up: 3 },
    attitude: { pitch: -4, yaw: 6, roll: -8 },
    drift: { closing: 0.05, right: 0.03, up: -0.02 },
    propellant: 120
  },
  {
    id: 'launch',
    title: 'Launch to Orbit',
    kind: 'launch',
    summary: 'Fly Falcon 9 by hand from the pad to a stable orbit.',
    briefing:
      'Falcon 9 stands on the pad at Launch Complex 1 with Crew Dragon on top. Press [Space] to light the nine engines. Lean east with [↑] as you climb, following the pitch guide. Throttle back with [S] through the thickest air, and drop the first stage with [Space] when it runs dry. Burn the second stage until the high point reaches 125 km, then coast up to it. Burn again there until the low point clears 100 km, and cut the engine with [X].',
    propellant: 450
  },
  {
    id: 'rendezvous',
    title: 'Chase the Station',
    kind: 'rendezvous',
    summary: 'In orbit after launch, catch the station with planned burns and dock.',
    briefing:
      'Dragon has just separated from the second stage, 25 km below the station and well behind it. The planner tells you each burn: point along it with [1], wait with time speed-up [.], and hold [B] to burn until the figure reaches zero. It brings you 1 km ahead of the station. Follow the close-in cue to 200 m, then dock.',
    propellant: 450
  },
  {
    id: 'mission',
    title: 'Full Mission',
    kind: 'mission',
    summary: 'Launch on Falcon 9, chase the station down, and dock. The whole flight.',
    briefing:
      'Everything in one flight: launch from the pad by hand, reach orbit, separate Dragon, follow the planner up to the station, and dock. The station passes overhead about 10 minutes after liftoff and pulls ahead, so the chase takes a while: use time speed-up between burns.',
    propellant: 900
  },
  {
    id: 'booster',
    title: 'Booster Landing',
    kind: 'booster',
    summary: 'Bring a falling first stage down on the barge with one engine.',
    briefing:
      'The first stage falls engines first at 220 m/s, 5 km above the sea and short of the landing barge. It cannot hover: even at its lowest throttle the engine pushes harder than the booster weighs. Steer over the barge with the arrows, put the legs down with [G], and light the engine with [W] late enough to stop just as the legs touch.',
    propellant: 0
  },
  {
    id: 'return',
    title: 'Return Home',
    kind: 'return',
    summary: 'Bring Dragon down from orbit to a splashdown by the recovery ship.',
    briefing:
      'Dragon has undocked and drifted clear of the station. Drop the trunk with [Space], turn heat shield first with [3], and burn [B] when the planner says, to splash down near the recovery ship east of the islands. The parachutes open by themselves, or with [Space] once slow enough.',
    propellant: 500
  }
]

/** The rings meet softly enough to latch: closing speed, distance off centre, and angle. */
export const CAPTURE = { speed: 0.3, offset: 0.3, angle: 5 }
/** Faster than this into the port or the station breaks something. */
const BREAK_SPEED = 0.6
// A third docking star needs a contact this gentle and this close to perfect
const PRECISE = { speed: 0.1, offset: 0.1, angle: 2 }
// Metres from the station past which a docking flight is lost
const LOST_RANGE = 3000
// Within this range Dragon's line-up with the port is worked out and shown
export const DOCKING_RANGE = 400
// How hard the turn controls work to reach the turn rate they want
const TURN_GAIN = 2
// How fast the pointing modes turn toward their aim, per radian off
const POINT_GAIN = 0.5
const FINE_STEP = 1 / 120
const COARSE_STEP = 0.05
const NOTICE_SECONDS = 6
/** Time speed-up steps, and the height below which the air allows none. */
export const WARPS = [1, 4, 16, 64, 256]
const AIR_TOP = 100_000
// Air pressure on the rocket that breaks it up, and the turning load it takes in thick air
const BREAKUP_PRESSURE = 45_000
const BREAKUP_TURN = 4500
/** Dynamic pressure the throttle should hold under, for a star. */
export const MAX_Q = 30_000
// Heating in W/cm² above which the trunk or a sideways capsule burns up
const BURN_UP_HEAT = 1.2
const SHIELD_ANGLE = 35
/** Splashdown and landing limits in m/s. */
const SPLASH_SPEED = 12
const LAND_SPEED = 6
const LAND_DRIFT = 3
const LAND_TILT = 10
// Seconds from first stage separation to the second stage lighting
const IGNITION_DELAY = 2.5
// Sideways push of the grid fins in newtons per pascal of air pressure, at full tilt
const GRID_FIN_LIFT = 12
const G0 = 9.81
const DEG = 180 / Math.PI

export type SpaceResult =
  | {
      success: true
      stars: number
      headline: string
      details: string[]
      /** Figures the tests and the card read: docking speed, offset, and so on. */
      data: Record<string, number>
    }
  | { success: false; reason: string }

/** Dragon's line-up with the port, as the docking display shows it. */
export type Alignment = {
  /** Metres from ring to ring along the port's line, and closing speed in m/s. */
  range: number
  closing: number
  /** Metres right and up of the line, and how fast those change. */
  right: number
  up: number
  rightRate: number
  upRate: number
  /** Degrees off the line, and degrees per second turning: nose up, nose left, rolled left. */
  pitch: number
  yaw: number
  roll: number
  pitchRate: number
  yawRate: number
  rollRate: number
}

/** A dropped stage or trunk, falling on its own. */
export type Debris = {
  kind: 'first' | 'second' | 'trunk'
  position: Vector3
  velocity: Vector3
  quaternion: Quaternion
  spin: Vector3
  area: number
  mass: number
}

/** Something that happened this frame, for sounds and effects. */
export type SpaceEvent =
  | { kind: 'ignite' | 'stage' | 'latch' | 'bump' | 'chute' | 'legs' }
  | { kind: 'splash' | 'crash' | 'touchdown'; position: Vector3; power: number }

export type Assist = 'off' | 'burn' | 'prograde' | 'retrograde' | 'target'

const station = { position: new Vector3(), velocity: new Vector3(), quaternion: new Quaternion() }
const inverse = new Quaternion()
const facing = new Quaternion()
const error = new Quaternion()
const turnStep = new Quaternion()
const pull = new Vector3()
const before = new Vector3()
const after = new Vector3()
const force = new Vector3()
const nose = new Vector3()
const want = new Vector3()
const reference = new Vector3()
const turn = new Vector3()
const local = new Vector3()
const axis = new Vector3()
const sweep = new Vector3()
const scratch = new Vector3()
const flat = new Vector3()
const up = new Vector3()
// Dragon facing the port: turned half round from the station's own heading
const FACING_PORT = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI)
const NOSE = new Vector3(0, 0, -1)

/**
 * Falcon 9, Crew Dragon, and the station, from the pad to the docking port and home again.
 * Everything moves in fixed axes from the planet's centre, under the planet's gravity, the
 * air near it, and the engines and thrusters. The station follows its circular orbit.
 */
export class SpaceFlight {
  scenario: SpaceScenario = SPACE_SCENARIOS[0]
  /** Seconds since the start, and the station's own clock, which can start ahead or behind. */
  time = 0
  private epoch = 0
  /** Position and velocity from the planet's centre, in fixed axes. */
  readonly position = new Vector3()
  readonly velocity = new Vector3()
  /** Facing in fixed axes, and turn rate in rad/s about the vehicle's own axes. */
  readonly quaternion = new Quaternion()
  readonly spin = new Vector3()
  stack: Stack = 'dragon'
  /** The throttle lever from 0 to 1, and whether the engines have been lit. */
  lever = 0
  lit = false
  /** Held to the pad until the engines push harder than the rocket weighs. */
  clamped = false
  private ignitionAt: number | null = null
  private litAt = 0
  /** Main engine propellant left in kg, by stage. */
  readonly tanks = { first: 0, second: 0, booster: 0 }
  /** Dragon's thruster propellant in kg. */
  propellant = 0
  chutes: 'stowed' | 'drogue' | 'main' = 'stowed'
  private chutesAt = 0
  legs = false
  /** Rotation hold, and the pointing mode that turns the nose by itself. */
  hold = true
  assist: Assist = 'off'
  camera: 'chase' | 'docking' = 'chase'
  warp = 1
  /** The station's place now, from the planet's centre, and its solar arrays' turn. */
  readonly station = {
    position: new Vector3(),
    velocity: new Vector3(),
    quaternion: new Quaternion()
  }
  jointAngle = 0
  readonly analog: SpaceAnalog = { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0 }
  /** This frame's push, turn, and main engine thrust in newtons, for flames and puffs. */
  readonly firing = { push: new Vector3(), turn: new Vector3(), burn: false, thrust: 0 }
  alignment: Alignment = blankAlignment()
  plan: Plan | null = null
  notice: { text: string; left: number } | null = null
  readonly debris: Debris[] = []
  readonly events: SpaceEvent[] = []
  /** The air's push on the vehicle in pascals, the load in g, and heating in W/cm². */
  pressure = 0
  load = 0
  heat = 0
  /** Low over the islands, drawn on the map; or high, drawn round the planet. */
  view: 'low' | 'space' = 'space'
  done = false
  private peakPressure = 0
  private peakLoad = 0
  private bumps = 0
  private readonly held = new Set<string>()
  private last: Alignment | null = null

  /** Sets up a scenario from the start. */
  start(scenario: SpaceScenario) {
    this.scenario = scenario
    this.time = 0
    this.done = false
    this.bumps = 0
    this.notice = null
    this.hold = true
    this.assist = 'off'
    this.camera = 'chase'
    this.warp = 1
    this.lever = 0
    this.lit = false
    this.clamped = false
    this.ignitionAt = null
    this.chutes = 'stowed'
    this.legs = false
    this.propellant = scenario.propellant
    this.tanks.first = FIRST_STAGE.propellant
    this.tanks.second = SECOND_STAGE.propellant
    this.tanks.booster = LANDING_BOOSTER.propellant
    this.peakPressure = 0
    this.peakLoad = 0
    this.debris.length = 0
    this.events.length = 0
    this.held.clear()
    this.spin.set(0, 0, 0)
    Object.assign(this.analog, { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0 })
    if (scenario.kind === 'dock') this.startDocking(scenario)
    else if (scenario.kind === 'launch' || scenario.kind === 'mission') this.startOnPad(scenario)
    else if (scenario.kind === 'rendezvous') this.startInOrbit()
    else if (scenario.kind === 'return') this.startReturn()
    else this.startBooster()
    this.place()
    this.last = null
    this.alignment = this.align(0)
    this.view = this.altitude < 18_000 ? 'low' : 'space'
    this.plan = planFor(this)
  }

  private startDocking(scenario: SpaceScenario) {
    this.stack = 'dragon'
    this.epoch = 0
    this.place()
    const start = scenario.start ?? { range: 200, right: 0, up: 0 }
    const attitude = scenario.attitude ?? { pitch: 0, yaw: 0, roll: 0 }
    const drift = scenario.drift ?? { closing: 0, right: 0, up: 0 }
    // Dragon's ring sits `range` out along the port's line; its middle is further back
    local
      .set(-start.right, start.up, 0)
      .addScaledVector(PORT_AXIS, start.range - DRAGON.port.z)
      .add(PORT)
      .applyQuaternion(this.station.quaternion)
    this.position.copy(this.station.position).add(local)
    this.quaternion
      .copy(this.station.quaternion)
      .multiply(FACING_PORT)
      .multiply(
        new Quaternion().setFromEuler(
          new Euler(attitude.pitch / DEG, attitude.yaw / DEG, attitude.roll / DEG)
        )
      )
    // Turning with the station, and drifting as the scenario says, seen from the port
    scratch.set(-drift.right, drift.up, drift.closing).applyQuaternion(this.station.quaternion)
    this.velocity.crossVectors(stationSpin(), local).add(this.station.velocity).add(scratch)
    this.spin.copy(stationSpin()).applyQuaternion(inverse.copy(this.quaternion).invert())
  }

  /** Falcon 9 standing on its mount, nose up, its top facing west so leaning east is nose down. */
  private startOnPad(scenario: SpaceScenario) {
    this.stack = 'full'
    this.clamped = true
    // The station passes overhead about 10 minutes in, and ends up well ahead after orbit
    this.epoch = scenario.kind === 'mission' ? -0.19 / stationRate() : -0.6 / stationRate()
    mapToPlanet(PAD.x, PAD.y + LAYOUT.base.full, PAD.z, this.position)
    this.velocity.set(0, 0, 0)
    uprightAt(this.position, this.quaternion)
  }

  /** Dragon just after separating from the second stage: 125 km by 132 km, the station 25° ahead. */
  private startInOrbit() {
    this.stack = 'dragon'
    const low = PLANET_RADIUS + 125_000
    const high = PLANET_RADIUS + 132_000
    const semi = (low + high) / 2
    this.position.set(low, 0, 0)
    this.velocity.set(0, 0, -Math.sqrt(MU * (2 / low - 1 / semi)))
    this.epoch = 25 / DEG / stationRate()
    pointAlong(this.velocity, this.position, this.quaternion)
  }

  /** Dragon in the station's orbit, well clear of it, a few minutes before its deorbit burn. */
  private startReturn() {
    this.stack = 'dragon'
    this.epoch = Math.PI / stationRate()
    const r = PLANET_RADIUS + 150_000
    // Far enough round the orbit that the burn comes after a few minutes' coast
    const angle = -1.35
    this.position.set(r * Math.cos(angle), 0, -r * Math.sin(angle))
    const speed = Math.sqrt(MU / r)
    this.velocity.set(-Math.sin(angle), 0, -Math.cos(angle)).multiplyScalar(speed)
    pointAlong(this.velocity, this.position, this.quaternion)
  }

  /** The first stage falling engines first toward the barge, 5 km up. */
  private startBooster() {
    this.stack = 'booster'
    this.epoch = 0
    this.tanks.booster = LANDING_BOOSTER.propellant
    mapToPlanet(BARGE.x - 900, 5000, BARGE.z + 120, this.position)
    up.copy(this.position).normalize()
    eastAt(this.position, scratch)
    this.velocity.copy(up).multiplyScalar(-220).addScaledVector(scratch, 26)
    uprightAt(this.position, this.quaternion)
  }

  /** Height above the sea in metres. */
  get altitude() {
    return this.position.length() - PLANET_RADIUS
  }

  /** Dragon's offset from the station's middle, in fixed axes. */
  offset(out: Vector3) {
    return out.copy(this.position).sub(this.station.position)
  }

  /** Mass of everything still attached, in kg. */
  get mass() {
    const { tanks } = this
    switch (this.stack) {
      case 'full':
        return FIRST_STAGE.dry + tanks.first + SECOND_STAGE.dry + tanks.second + DRAGON.mass
      case 'upper':
        return SECOND_STAGE.dry + tanks.second + DRAGON.mass
      case 'dragon':
        return DRAGON.mass
      case 'capsule':
        return DRAGON.mass - DRAGON.trunk
      default:
        return LANDING_BOOSTER.dry + tanks.booster
    }
  }

  /** The stage whose engines fly this stack, and its propellant left, or null for Dragon. */
  get engine(): { stage: Stage; left: number } | null {
    if (this.stack === 'full') return { stage: FIRST_STAGE, left: this.tanks.first }
    if (this.stack === 'upper') return { stage: SECOND_STAGE, left: this.tanks.second }
    if (this.stack === 'booster') return { stage: LANDING_BOOSTER, left: this.tanks.booster }
    return null
  }

  /** The throttle the engines actually run at: off, or between their lowest and full. */
  get throttle() {
    const engine = this.engine
    if (!engine || !this.lit || this.lever <= 0 || engine.left <= 0) return 0
    if (this.ignitionAt !== null) return 0
    return Math.max(engine.stage.minThrottle, this.lever)
  }

  press(code: string) {
    if (code === 'KeyC') {
      if (this.stack === 'dragon' || this.stack === 'capsule') {
        this.camera = this.camera === 'chase' ? 'docking' : 'chase'
      }
    } else if (code === 'KeyT') this.hold = !this.hold
    else if (code === 'Space') this.stage()
    else if (code === 'KeyX') this.lever = 0
    else if (code === 'KeyZ') this.lever = 1
    else if (code === 'KeyG') this.toggleLegs()
    else if (code === 'Digit1') this.toggleAssist('burn')
    else if (code === 'Digit2') this.toggleAssist('prograde')
    else if (code === 'Digit3') this.toggleAssist('retrograde')
    else if (code === 'Digit4') this.toggleAssist('target')
    else if (code === 'Period') this.setWarp(WARPS[WARPS.indexOf(this.warp) + 1] ?? this.warp)
    else if (code === 'Comma') this.setWarp(WARPS[WARPS.indexOf(this.warp) - 1] ?? 1)
    else this.held.add(code)
  }

  release(code: string) {
    this.held.delete(code)
  }

  releaseAll() {
    this.held.clear()
    Object.assign(this.analog, { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0 })
  }

  private toggleAssist(mode: Assist) {
    this.assist = this.assist === mode ? 'off' : mode
  }

  private toggleLegs() {
    if (this.stack !== 'booster') return
    this.legs = !this.legs
    this.events.push({ kind: 'legs' })
  }

  /** The fastest time speed-up allowed now: none in the air, while thrusting, or very near the station. */
  get maxWarp() {
    if (this.clamped || this.altitude < AIR_TOP || this.firingNow()) return 1
    if (this.stack === 'dragon' || this.stack === 'capsule') {
      const range = this.offset(scratch).length()
      if (range < 30) return 1
      if (range < 2000) return 4
    }
    return WARPS[WARPS.length - 1]
  }

  private setWarp(warp: number) {
    this.warp = Math.min(warp, this.maxWarp)
  }

  private firingNow() {
    return (
      this.throttle > 0 ||
      this.held.has('KeyB') ||
      this.firing.push.lengthSq() > 0 ||
      this.firing.turn.lengthSq() > 0
    )
  }

  /**
   * Space does the next thing in the flight: lights the engines on the pad, drops the first
   * stage, separates Dragon, drops the trunk, then opens the parachutes once slow enough.
   */
  private stage() {
    if (this.stack === 'full' && !this.lit) {
      this.lit = true
      this.litAt = this.time
      if (this.lever === 0) this.lever = 1
      this.events.push({ kind: 'ignite' })
      return
    }
    if (this.stack === 'full' && !this.clamped) {
      this.drop('first', LAYOUT.reference.booster, FIRST_STAGE.dry + this.tanks.first, 10.5, -0.6)
      this.shift(LAYOUT.reference.upper)
      this.stack = 'upper'
      this.ignitionAt = this.time + IGNITION_DELAY
      this.nudge(0.6)
      this.events.push({ kind: 'stage' })
      return
    }
    if (this.stack === 'upper') {
      const middle = (LAYOUT.secondStage.bottom + LAYOUT.secondStage.top) / 2
      this.drop('second', middle, SECOND_STAGE.dry + this.tanks.second, 4, -0.3)
      this.shift(LAYOUT.dragon)
      this.stack = 'dragon'
      this.lit = false
      this.lever = 0
      this.nudge(0.3)
      this.events.push({ kind: 'stage' })
      return
    }
    if (this.stack === 'dragon') {
      const middle = (LAYOUT.trunk.bottom + LAYOUT.trunk.top) / 2
      this.drop('trunk', middle, DRAGON.trunk, 8, -0.4)
      this.stack = 'capsule'
      this.events.push({ kind: 'stage' })
      return
    }
    if (this.stack === 'capsule') this.openChutes(true)
  }

  /** Leaves part of the stack behind as debris, `height` up the rocket, pushed `push` m/s along the nose. */
  private drop(kind: Debris['kind'], height: number, mass: number, area: number, push: number) {
    const reference = LAYOUT.reference[this.stack]
    const position = new Vector3(0, 0, reference - height)
      .applyQuaternion(this.quaternion)
      .add(this.position)
    nose.copy(NOSE).applyQuaternion(this.quaternion)
    this.debris.push({
      kind,
      position,
      velocity: this.velocity.clone().addScaledVector(nose, push),
      quaternion: this.quaternion.clone(),
      spin: this.spin.clone().add(new Vector3(0.02, 0.01, 0.03)),
      area,
      mass
    })
  }

  /** Moves the reference point to `height` up the rocket, as the stack below drops away. */
  private shift(height: number) {
    local.set(0, 0, LAYOUT.reference[this.stack] - height).applyQuaternion(this.quaternion)
    this.position.add(local)
  }

  private nudge(speed: number) {
    nose.copy(NOSE).applyQuaternion(this.quaternion)
    this.velocity.addScaledVector(nose, speed)
  }

  private openChutes(asked: boolean) {
    const speed = this.velocity.length()
    if (this.altitude > 20_000) return
    if (
      this.chutes === 'stowed' &&
      speed < CHUTES.drogueSpeed &&
      (asked || this.altitude < CHUTES.drogueHeight)
    ) {
      this.chutes = 'drogue'
      this.chutesAt = this.time
      this.events.push({ kind: 'chute' })
    } else if (
      this.chutes === 'drogue' &&
      speed < CHUTES.mainSpeed &&
      (asked || this.altitude < CHUTES.mainHeight)
    ) {
      this.chutes = 'main'
      this.chutesAt = this.time
      this.events.push({ kind: 'chute' })
    } else if (asked && this.chutes !== 'main') {
      this.notice = {
        text: `Too fast for the ${this.chutes === 'stowed' ? 'drogue' : 'main'} parachutes: wait until under ${this.chutes === 'stowed' ? CHUTES.drogueSpeed : CHUTES.mainSpeed} m/s.`,
        left: NOTICE_SECONDS
      }
    }
  }

  private axis(plus: string, minus: string, analog: number) {
    if (analog !== 0 && Number.isFinite(analog)) return Math.max(-1, Math.min(1, analog))
    return Number(this.held.has(plus)) - Number(this.held.has(minus))
  }

  /** Advances by `dt` seconds of real time, sped up by the time warp. Returns the result once the flight ends. */
  update(dt: number): SpaceResult | null {
    if (this.done) return null
    const dragon = this.stack === 'dragon' || this.stack === 'capsule'
    const fine = this.held.has('ShiftLeft') || this.held.has('ShiftRight') ? DRAGON.fine : 1
    const a = this.analog
    const { push, turn: turning } = this.firing
    turning.set(
      this.axis('ArrowDown', 'ArrowUp', a.pitch),
      this.axis('ArrowLeft', 'ArrowRight', a.yaw),
      // A rocket rolls on the left stick too, as it has nothing to slide
      this.axis('KeyQ', 'KeyE', a.roll || (dragon ? 0 : -a.x))
    )
    if (dragon) {
      push.set(
        this.axis('KeyD', 'KeyA', a.x),
        this.axis('KeyR', 'KeyF', a.y),
        this.axis('KeyS', 'KeyW', a.z)
      )
      this.firing.burn = this.held.has('KeyB')
      if (this.propellant <= 0) {
        push.set(0, 0, 0)
        turning.set(0, 0, 0)
        this.firing.burn = false
      }
      push.multiplyScalar(fine)
    } else {
      push.set(0, 0, 0)
      this.firing.burn = false
      // W and S move the throttle lever, and a stick moves it as far as it is pushed
      const lever = this.axis('KeyW', 'KeyS', a.y)
      this.lever = Math.min(1, Math.max(0, this.lever + lever * 0.6 * dt))
      if (this.stack === 'booster' && this.lever > 0 && !this.lit) {
        this.lit = true
        this.events.push({ kind: 'ignite' })
      }
    }
    turning.multiplyScalar(fine)
    if (this.firingNow()) this.warp = 1
    this.warp = Math.min(this.warp, this.maxWarp)
    const simulated = dt * this.warp
    const near = this.warp === 1 || this.altitude < AIR_TOP
    const size = near ? FINE_STEP : COARSE_STEP
    const steps = Math.max(1, Math.ceil(simulated / size))
    const h = simulated / steps
    for (let i = 0; i < steps; i++) {
      const result = this.step(h)
      if (result) {
        this.done = true
        return result
      }
    }
    if (this.notice) {
      this.notice.left -= dt
      if (this.notice.left <= 0) this.notice = null
    }
    // Low over the islands the map is drawn; higher up, the planet
    const altitude = this.altitude
    planetToMap(this.position, flat)
    const onMap = Math.abs(flat.x) < 90_000 && Math.abs(flat.z) < 90_000
    if (this.view === 'space' && altitude < 18_000 && onMap) this.view = 'low'
    else if (this.view === 'low' && (altitude > 20_000 || !onMap)) this.view = 'space'
    this.plan = planFor(this)
    return this.checkEnd()
  }

  private step(h: number): SpaceResult | null {
    this.steer(h)
    if (this.ignitionAt !== null && this.time >= this.ignitionAt) {
      this.ignitionAt = null
      this.lit = true
      this.litAt = this.time
      this.events.push({ kind: 'ignite' })
    }
    const mass = this.mass
    const altitude = this.altitude
    // Everything but gravity, which changes over the step and is handled on its own
    force.set(0, 0, 0)
    nose.copy(NOSE).applyQuaternion(this.quaternion)
    const engine = this.engine
    const throttle = this.throttle
    let thrust = 0
    if (engine && throttle > 0) {
      const stage = engine.stage
      const share = pressureShare(altitude)
      const isp = stage.ispVacuum - (stage.ispVacuum - stage.ispSea) * share
      const flow = (stage.thrust / (stage.ispVacuum * G0)) * throttle
      thrust = flow * isp * G0
      force.addScaledVector(nose, thrust)
      const burnt = flow * h
      if (this.stack === 'full') this.tanks.first = Math.max(0, this.tanks.first - burnt)
      else if (this.stack === 'upper') this.tanks.second = Math.max(0, this.tanks.second - burnt)
      else this.tanks.booster = Math.max(0, this.tanks.booster - burnt)
    }
    this.firing.thrust = thrust
    let thrustersOut = 0
    if (this.stack === 'dragon' || this.stack === 'capsule') {
      const { push } = this.firing
      thrustersOut = push.length() * DRAGON.push + (this.firing.burn ? DRAGON.burn : 0)
      local.copy(push).multiplyScalar(DRAGON.push).applyQuaternion(this.quaternion)
      if (this.firing.burn) local.addScaledVector(nose, DRAGON.burn)
      force.addScaledVector(local, mass)
    }
    // The air: drag along the flow, plus the parachutes
    const density = airDensity(altitude)
    const speed = this.velocity.length()
    this.pressure = 0.5 * density * speed * speed
    let area = DRAG_AREA[this.stack]
    area += chuteArea(this.chutes, this.time - this.chutesAt)
    if (speed > 0) force.addScaledVector(this.velocity, (-this.pressure * area) / speed)
    // The grid fins and the body steer a falling booster: tilt the nose the way to go
    if (this.stack === 'booster' && speed > 1) {
      local.copy(this.velocity).divideScalar(-speed)
      scratch.copy(nose).addScaledVector(local, -nose.dot(local))
      force.addScaledVector(scratch, this.pressure * GRID_FIN_LIFT)
    }
    this.load = force.length() / mass / G0
    this.peakLoad = Math.max(this.peakLoad, this.load)
    this.peakPressure = Math.max(
      this.peakPressure,
      this.stack === 'full' || this.stack === 'upper' ? this.pressure : 0
    )
    // Sutton-Graves heating at the stagnation point, for a 2 m nose radius
    this.heat = (1.83e-4 * Math.sqrt(density / 2) * speed ** 3) / 10_000

    // Thruster propellant: rocket equation for the push, the lever for the turn
    if (this.stack === 'dragon' || this.stack === 'capsule') {
      // Tiny corrections come from the gyroscopes and cost nothing
      const turned = turn.length() > 0.002 ? turn.length() : 0
      const flow =
        (mass * thrustersOut + (DRAGON.inertia * turned) / DRAGON.lever) / (DRAGON.isp * G0)
      this.propellant = Math.max(0, this.propellant - flow * h)
    }

    if (this.clamped) {
      // Held down until the engines lift the rocket, then let go
      this.time += h
      this.place()
      if (this.lit && thrust > mass * G0 * 1.02 && this.time - this.litAt > 1.5)
        this.clamped = false
      return null
    }

    // Velocity Verlet: gravity at the start and end of the step, the rest held steady
    gravity(this.position, before).addScaledVector(force, 1 / mass)
    this.position.addScaledVector(this.velocity, h).addScaledVector(before, (h * h) / 2)
    this.time += h
    this.place()
    gravity(this.position, after).addScaledVector(force, 1 / mass)
    this.velocity.addScaledVector(before.add(after), h / 2)

    this.stepDebris(h)
    const ended = this.checkAir() ?? this.checkGround()
    if (ended) return ended
    if (this.stack === 'dragon' || this.stack === 'capsule') {
      const alignment = this.align(h)
      this.alignment = alignment
      return this.contact(alignment)
    }
    return null
  }

  /**
   * Turns the vehicle: the sticks on the axes they move, a pointing mode or rotation hold on
   * the rest. Hold keeps the turn rate of the local horizon, so a held attitude stays put
   * relative to the planet below, and to the station alongside.
   */
  private steer(h: number) {
    const burning = this.throttle > 0
    const limits = TURN[this.stack]
    let most = burning ? limits.burning : limits.coasting
    if (this.stack === 'booster') most += GRID_FINS * Math.min(1, this.pressure / 20_000)
    inverse.copy(this.quaternion).invert()
    // The horizon's turn rate, in the vehicle's axes
    reference.crossVectors(this.position, this.velocity).divideScalar(this.position.lengthSq())
    if (this.clamped) reference.set(0, 0, 0)
    reference.applyQuaternion(inverse)
    want.copy(reference)
    const aim = this.aim()
    const hanging = this.chutes !== 'stowed'
    if (aim || hanging) {
      // Under parachutes the capsule hangs heat shield down
      if (hanging) uprightAt(this.position, facing)
      if (aim === 'facing' || hanging) {
        error.copy(inverse).multiply(facing)
        if (error.w < 0) error.set(-error.x, -error.y, -error.z, -error.w)
        want.addScaledVector(local.set(error.x, error.y, error.z), 2 * POINT_GAIN)
      } else if (aim) {
        local.copy(aim).applyQuaternion(inverse).normalize()
        axis.crossVectors(NOSE, local)
        // Past a right angle off, turn at full rate rather than slowing
        if (NOSE.dot(local) < 0) axis.normalize()
        want.addScaledVector(axis, POINT_GAIN)
      }
    }
    const asked = this.firing.turn
    const free = !this.hold && !aim && !hanging
    turn.set(
      asked.x !== 0 || free ? asked.x * most : clamp((want.x - this.spin.x) * TURN_GAIN, most),
      asked.y !== 0 || free ? asked.y * most : clamp((want.y - this.spin.y) * TURN_GAIN, most),
      asked.z !== 0 || free ? asked.z * most : clamp((want.z - this.spin.z) * TURN_GAIN, most)
    )
    if (this.stack === 'full' && this.clamped) turn.set(0, 0, 0)
    this.spin.addScaledVector(turn, h)
    const rate = this.spin.length()
    if (rate > 0) {
      turnStep.setFromAxisAngle(axis.copy(this.spin).divideScalar(rate), rate * h)
      this.quaternion.multiply(turnStep).normalize()
    }
  }

  /**
   * Where the pointing mode aims the nose, in fixed axes: along the planned burn, along or
   * against the motion, or at the station. Near the port, target lines Dragon up squarely,
   * written into `facing` and returned as 'facing'.
   */
  private aim(): Vector3 | 'facing' | null {
    switch (this.assist) {
      case 'off':
        return null
      case 'burn': {
        const burn = this.plan?.burn
        if (!burn) return null
        // A burn along the path follows the path as it turns, between plans
        const along = this.velocity.dot(burn.direction) / this.velocity.length()
        if (Math.abs(along) > 0.98)
          return scratch.copy(this.velocity).multiplyScalar(Math.sign(along))
        return scratch.copy(burn.direction)
      }
      case 'prograde':
        return this.travel(scratch)
      case 'retrograde': {
        // A booster barely falling, or rising, stands upright rather than flipping over
        if (this.stack === 'booster') {
          up.copy(this.position).normalize()
          if (this.velocity.dot(up) > -5) return scratch.copy(up)
        }
        return this.travel(scratch).negate()
      }
      case 'target': {
        const range = this.offset(scratch).length()
        if (range < DOCKING_RANGE && (this.stack === 'dragon' || this.stack === 'capsule')) {
          facing.copy(this.station.quaternion).multiply(FACING_PORT)
          return 'facing'
        }
        return scratch.negate()
      }
    }
  }

  /** Direction of travel: relative to the station when near it, otherwise round the planet. */
  travel(out: Vector3) {
    if (this.offset(out).length() < 2000) {
      sweep.crossVectors(stationSpin(), out)
      return out.copy(this.velocity).sub(this.station.velocity).sub(sweep)
    }
    return out.copy(this.velocity)
  }

  /** Breaking up in thick air, or burning up on the way down. */
  private checkAir(): SpaceResult | null {
    const speed = this.velocity.length()
    if (speed < 1) return null
    const rocket = this.stack === 'full' || this.stack === 'upper'
    if (rocket) {
      const off = Math.acos(
        clampUnit(
          nose
            .copy(NOSE)
            .applyQuaternion(this.quaternion)
            .dot(local.copy(this.velocity).divideScalar(speed))
        )
      )
      if (this.pressure > BREAKUP_PRESSURE) {
        return this.fail(
          `Falcon 9 broke up: the air pushed on it at ${kilo(this.pressure)} kPa. Throttle back through the thickest air.`
        )
      }
      if (this.pressure * Math.sin(off) > BREAKUP_TURN && speed > 50) {
        return this.fail(
          `Falcon 9 broke up, turned ${Math.round(off * DEG)}° across the airflow at ${kilo(this.pressure)} kPa. Lean over gently, and early.`
        )
      }
    }
    if (this.heat > BURN_UP_HEAT) {
      if (this.stack === 'dragon') {
        return this.fail(
          'Dragon re-entered with its trunk still on, and broke up. Drop the trunk with Space first.'
        )
      }
      if (this.stack === 'capsule') {
        // The heat shield on the back must face the oncoming air
        local.set(0, 0, 1).applyQuaternion(this.quaternion)
        const off = Math.acos(clampUnit(local.dot(scratch.copy(this.velocity).divideScalar(speed))))
        if (off * DEG > SHIELD_ANGLE) {
          return this.fail(
            `Dragon burned up, turned ${Math.round(off * DEG)}° from heat shield first. Hold retrograde with [3].`
          )
        }
      }
    }
    if (this.stack === 'capsule' && this.chutes !== 'main') this.openChutes(false)
    return null
  }

  /** Touching the ground, the sea, the barge, or the pad. */
  private checkGround(): SpaceResult | null {
    planetToMap(this.position, flat)
    let ground = groundUnder(this.position)
    const onBarge =
      Math.abs(flat.x - BARGE.x) < BARGE.length / 2 && Math.abs(flat.z - BARGE.z) < BARGE.width / 2
    if (onBarge) ground = BARGE.deck
    const onMount = Math.hypot(flat.x - PAD.x, flat.z - PAD.z) < 9
    if (onMount) ground = Math.max(ground, PAD.y)
    // The lowest point: the engines or heat shield, whichever way the vehicle leans
    local.set(0, 0, LAYOUT.base[this.stack]).applyQuaternion(this.quaternion).add(this.position)
    const bottom = Math.min(local.length(), this.position.length() - 1.5) - PLANET_RADIUS
    if (bottom > ground) return null
    up.copy(this.position).normalize()
    const sinking = -this.velocity.dot(up)
    const drift = scratch.copy(this.velocity).addScaledVector(up, sinking).length()
    nose.copy(NOSE).applyQuaternion(this.quaternion)
    const tilt = Math.acos(clampUnit(nose.dot(up))) * DEG
    const sea = ground <= 0.5 && !onBarge
    const where = this.position.clone()
    if (this.stack === 'capsule') {
      if (sea && sinking < SPLASH_SPEED) {
        this.events.push({ kind: 'splash', position: where, power: 0.4 })
        return this.splashdown(sinking)
      }
      this.events.push({ kind: sea ? 'splash' : 'crash', position: where, power: 1 })
      return this.fail(
        sea
          ? `Dragon hit the sea at ${Math.round(sinking)} m/s. The parachutes slow it to about 7 m/s.`
          : 'Dragon came down on land. It is built to splash down at sea.'
      )
    }
    if (this.stack === 'booster') {
      const landed =
        onBarge && this.legs && sinking < LAND_SPEED && drift < LAND_DRIFT && tilt < LAND_TILT
      if (landed) {
        this.events.push({ kind: 'touchdown', position: where, power: 0.6 })
        return this.landing(sinking, Math.hypot(flat.x - BARGE.x, flat.z - BARGE.z))
      }
      this.events.push({ kind: sea ? 'splash' : 'crash', position: where, power: 1 })
      const reasons = [
        !onBarge && 'off the barge',
        !this.legs && 'with the legs up',
        sinking >= LAND_SPEED && `sinking at ${sinking.toFixed(1)} m/s`,
        drift >= LAND_DRIFT && `sliding at ${drift.toFixed(1)} m/s`,
        tilt >= LAND_TILT && `leaning ${Math.round(tilt)}°`
      ].filter(Boolean)
      return this.fail(`The booster came down ${reasons.join(', ')}, and was lost.`)
    }
    this.events.push({ kind: sea ? 'splash' : 'crash', position: where, power: 1 })
    return this.fail(
      this.stack === 'full'
        ? 'Falcon 9 fell back to the ground.'
        : 'The rocket came down short of orbit.'
    )
  }

  /** Ends the flight at the end the scenario wants, or with a failure. */
  private checkEnd(): SpaceResult | null {
    const { kind } = this.scenario
    const dragon = this.stack === 'dragon' || this.stack === 'capsule'
    if (kind === 'dock' && this.offset(scratch).length() > LOST_RANGE) {
      return this.end(this.fail('Dragon drifted more than 3 km from the station.'))
    }
    if (
      dragon &&
      this.propellant <= 0 &&
      (kind === 'dock' || kind === 'rendezvous' || kind === 'mission')
    ) {
      return this.end(this.fail('The thrusters ran out of propellant before docking.'))
    }
    if (
      kind === 'return' &&
      this.propellant <= 0 &&
      apsides(this.position, this.velocity).periapsis > 90_000
    ) {
      return this.end(this.fail('The thrusters ran out of propellant with Dragon still in orbit.'))
    }
    if (
      kind === 'launch' &&
      (this.stack === 'upper' || this.stack === 'dragon') &&
      this.throttle === 0
    ) {
      const { periapsis, apoapsis } = apsides(this.position, this.velocity)
      if (periapsis > 100_000) return this.end(this.inOrbit(periapsis, apoapsis))
    }
    return null
  }

  private end(result: SpaceResult) {
    this.done = true
    return result
  }

  private fail(reason: string): SpaceResult {
    return { success: false, reason }
  }

  private inOrbit(periapsis: number, apoapsis: number): SpaceResult {
    const calm = this.peakPressure <= MAX_Q
    const round = apoapsis - periapsis <= 10_000
    return {
      success: true,
      stars: 1 + Number(calm) + Number(round),
      headline: 'In Orbit',
      details: [
        `Orbit ${km(periapsis)} by ${km(apoapsis)} km`,
        `${calm ? '✓' : '✗'} Peak air pressure ${kilo(this.peakPressure)} kPa, star under ${MAX_Q / 1000}`,
        `${round ? '✓' : '✗'} Highest and lowest points within 10 km of each other`
      ],
      data: { periapsis, apoapsis, pressure: this.peakPressure }
    }
  }

  private splashdown(sinking: number): SpaceResult {
    planetToMap(this.position, flat)
    const miss = Math.hypot(flat.x - RECOVERY.x, flat.z - RECOVERY.z)
    const gentle = this.peakLoad <= 4.5
    const close = miss <= 5000
    return {
      success: true,
      stars: 1 + Number(gentle) + Number(close),
      headline: 'Splashdown',
      details: [
        `Into the sea at ${sinking.toFixed(1)} m/s`,
        `${gentle ? '✓' : '✗'} Peak load ${this.peakLoad.toFixed(1)} g, star at 4.5 g or less`,
        `${close ? '✓' : '✗'} ${km(miss)} km from the recovery ship, star within 5 km`
      ],
      data: { speed: sinking, miss, load: this.peakLoad }
    }
  }

  private landing(sinking: number, miss: number): SpaceResult {
    const soft = sinking <= 3
    const centred = miss <= 5
    return {
      success: true,
      stars: 1 + Number(soft) + Number(centred),
      headline: 'Booster Landed',
      details: [
        `${soft ? '✓' : '✗'} Touchdown at ${sinking.toFixed(1)} m/s, star at 3 m/s or less`,
        `${centred ? '✓' : '✗'} ${miss.toFixed(1)} m from the middle of the deck, star within 5 m`,
        `Propellant left: ${Math.round(this.tanks.booster)} kg`
      ],
      data: { speed: sinking, miss, propellant: this.tanks.booster }
    }
  }

  private stepDebris(h: number) {
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const piece = this.debris[i]
      const altitude = piece.position.length() - PLANET_RADIUS
      const speed = piece.velocity.length()
      const drag = (0.5 * airDensity(altitude) * speed * piece.area) / piece.mass
      piece.velocity.addScaledVector(gravity(piece.position, pull), h).divideScalar(1 + drag * h)
      piece.position.addScaledVector(piece.velocity, h)
      const rate = piece.spin.length()
      if (rate > 0) {
        turnStep.setFromAxisAngle(axis.copy(piece.spin).divideScalar(rate), rate * h)
        piece.quaternion.multiply(turnStep)
      }
      const gone = altitude < groundUnder(piece.position)
      if (gone) this.events.push({ kind: 'splash', position: piece.position.clone(), power: 1 })
      if (gone || piece.position.distanceTo(this.position) > 300_000) this.debris.splice(i, 1)
    }
  }

  /** Moves the station to its time, with its solar arrays turned to face the sun. */
  private place() {
    stationAt(this.time + this.epoch, station)
    this.station.position.copy(station.position)
    this.station.velocity.copy(station.velocity)
    this.station.quaternion.copy(station.quaternion)
    local.copy(SUN_DIRECTION).applyQuaternion(inverse.copy(station.quaternion).invert())
    this.jointAngle = Math.atan2(-local.y, local.z)
  }

  /** Dragon's line-up with the port, worked out in the station's axes. */
  private align(h: number): Alignment {
    inverse.copy(this.station.quaternion).invert()
    local
      .copy(DRAGON.port)
      .applyQuaternion(this.quaternion)
      .add(this.position)
      .sub(this.station.position)
    local.applyQuaternion(inverse).sub(PORT)
    const range = local.dot(PORT_AXIS)
    const right = -local.x
    const up = local.y
    // Facing error: Dragon's turn from squarely facing the port, in its own axes
    facing.copy(inverse).multiply(this.quaternion)
    error.copy(FACING_PORT).invert().multiply(facing)
    if (error.w < 0) error.set(-error.x, -error.y, -error.z, -error.w)
    const pitch = 2 * error.x * DEG
    const yaw = 2 * error.y * DEG
    const roll = 2 * error.z * DEG
    const last = this.last
    const rate = (now: number, then: number | undefined) =>
      h > 0 && then !== undefined ? (now - then) / h : 0
    const alignment = {
      range,
      closing: -rate(range, last?.range),
      right,
      up,
      rightRate: rate(right, last?.right),
      upRate: rate(up, last?.up),
      pitch,
      yaw,
      roll,
      pitchRate: rate(pitch, last?.pitch),
      yawRate: rate(yaw, last?.yaw),
      rollRate: rate(roll, last?.roll)
    }
    this.last = alignment
    return alignment
  }

  /** Latches, bounces off, or breaks on touching the port or the station. */
  private contact(a: Alignment): SpaceResult | null {
    if (a.range > DOCKING_RANGE * 2) return null
    const off = Math.hypot(a.right, a.up)
    const angle = Math.max(Math.abs(a.pitch), Math.abs(a.yaw), Math.abs(a.roll))
    // Rings meet: the port takes it if it is gentle and lined up
    if (a.range <= 0 && off < PORT_RADIUS + 0.4) {
      if (a.closing > BREAK_SPEED) {
        return this.fail(`Dragon hit the port at ${a.closing.toFixed(2)} m/s.`)
      }
      if (a.closing <= CAPTURE.speed && off <= CAPTURE.offset && angle <= CAPTURE.angle) {
        return this.latch(a, off, angle)
      }
      this.bounce(a, off, angle)
      return null
    }
    // Anywhere else on the station is a collision
    inverse.copy(this.station.quaternion).invert()
    for (const sphere of DRAGON.hull) {
      local
        .copy(sphere.center)
        .applyQuaternion(this.quaternion)
        .add(this.position)
        .sub(this.station.position)
      local.applyQuaternion(inverse)
      if (touchesStation(local, sphere.radius, this.jointAngle)) {
        return this.fail('Dragon struck the station outside the port.')
      }
    }
    return null
  }

  private latch(a: Alignment, offset: number, angle: number): SpaceResult {
    this.events.push({ kind: 'latch' })
    const precise = a.closing <= PRECISE.speed && offset <= PRECISE.offset && angle <= PRECISE.angle
    const used = this.scenario.propellant - this.propellant
    const minutes = Math.floor(this.time / 60)
    return {
      success: true,
      stars: 1 + Number(this.bumps === 0) + Number(precise),
      headline: 'Docked',
      details: [
        `Contact at ${a.closing.toFixed(3)} m/s, ${offset.toFixed(2)} m off centre, ${angle.toFixed(1)}° out`,
        this.bumps === 0
          ? '✓ No missed captures'
          : `✗ ${this.bumps} missed ${this.bumps === 1 ? 'capture' : 'captures'}`,
        `${precise ? '✓' : '✗'} Under 0.1 m/s, 0.1 m off centre, and 2° out`,
        `Flight time ${minutes} min ${Math.round(this.time % 60)} s, thruster propellant used ${used.toFixed(1)} kg`
      ],
      data: {
        speed: a.closing,
        offset,
        angle,
        propellantUsed: used,
        bumps: this.bumps,
        seconds: this.time
      }
    }
  }

  /** The rings knock apart: Dragon springs back off the port, and the notice says why. */
  private bounce(a: Alignment, offset: number, angle: number) {
    this.bumps++
    this.events.push({ kind: 'bump' })
    nose.copy(PORT_AXIS).applyQuaternion(this.station.quaternion)
    // Speed along the port's line as seen from the turning station
    this.offset(local)
    const along =
      this.velocity.dot(nose) -
      this.station.velocity.dot(nose) -
      sweep.crossVectors(stationSpin(), local).dot(nose)
    if (along < 0) this.velocity.addScaledVector(nose, -1.5 * along)
    this.position.addScaledVector(nose, 0.02 - a.range)
    const reasons = [
      a.closing > CAPTURE.speed && `closing at ${a.closing.toFixed(2)} m/s`,
      offset > CAPTURE.offset && `${offset.toFixed(2)} m off centre`,
      angle > CAPTURE.angle && `${angle.toFixed(1)}° out of line`
    ].filter(Boolean)
    this.notice = {
      text: `No capture: ${reasons.join(', ')}. Back off, line up, and try again.`,
      left: NOTICE_SECONDS
    }
    this.last = null
  }
}

/** The station's turn rate, once per orbit about the planet's axis. */
function stationSpin() {
  return new Vector3(0, stationRate(), 0)
}

function stationRate() {
  return Math.sqrt(MU / (PLANET_RADIUS + 150_000) ** 3)
}

/** Facing that stands a vehicle upright at a point, nose to the sky, its top toward the west. */
export function uprightAt(position: Vector3, out: Quaternion) {
  const skyward = new Vector3().copy(position).normalize()
  const west = eastAt(position, new Vector3()).negate()
  // Nose (-z) up, top (+y) west, so x points south
  const back = skyward.clone().negate()
  const right = new Vector3().crossVectors(west, back)
  return out.setFromRotationMatrix(new Matrix4().makeBasis(right, west, back))
}

/** The way east along the ground at a point. */
export function eastAt(position: Vector3, out: Vector3) {
  const angle = Math.atan2(-position.z, position.x)
  return out.set(-Math.sin(angle), 0, -Math.cos(angle))
}

/** Facing with the nose along `direction` and the top away from the planet. */
export function pointAlong(direction: Vector3, position: Vector3, out: Quaternion) {
  const back = direction.clone().normalize().negate()
  const skyward = position.clone().normalize()
  const right = new Vector3().crossVectors(skyward, back).normalize()
  const top = new Vector3().crossVectors(back, right)
  return out.setFromRotationMatrix(new Matrix4().makeBasis(right, top, back))
}

const clamp = (value: number, most: number) => Math.max(-most, Math.min(most, value))
const clampUnit = (value: number) => Math.max(-1, Math.min(1, value))
const kilo = (pascals: number) => (pascals / 1000).toFixed(1)
const km = (metres: number) => (metres / 1000).toFixed(1)

function blankAlignment(): Alignment {
  return {
    range: 0,
    closing: 0,
    right: 0,
    up: 0,
    rightRate: 0,
    upRate: 0,
    pitch: 0,
    yaw: 0,
    roll: 0,
    pitchRate: 0,
    yawRate: 0,
    rollRate: 0
  }
}
