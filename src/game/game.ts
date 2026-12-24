import { useSyncExternalStore } from 'react'
import { Vector3 } from 'three'
import { type AircraftSpec, DEFAULT_AIRCRAFT, engineArms, HANGAR, KNOT } from '../sim/aircraft'
import { type Airline, type AirlineChoice, randomAirline } from '../sim/airlines'
import { type CrashReason, FlightSim } from '../sim/flight-sim'
import { type Debris, SpaceFlight, type SpaceResult, type SpaceScenario } from '../space/flight'
import { airDensity, planetToMap } from '../space/site'
import { LAYOUT, type Stack } from '../space/vehicles'
import { APPROACHES, onCentreline, pathAltitude } from '../world/approaches'
import { CHARGE_MARKS, TOWER_FOOT } from '../world/demolition'
import {
  AIRPORTS,
  type Airport,
  DEMOLITION_GROUNDS,
  FUEL_REACH,
  FUEL_STANDS,
  fromStrip,
  HELIPADS,
  heightAt,
  ISLAND_GROUND,
  outside
} from '../world/island'
import { Outside } from '../world/weather'
import { EARSHOT, type Passing, Sound } from './audio'
import { Bombs, type Impact } from './bombs'
import { CameraFeel } from './cameraFeel'
import {
  earned,
  type Grade,
  grade,
  loadLogbook,
  loadStars,
  RANKS,
  type Rank,
  recordStars,
  type Stars,
  saveLogbook
} from './career'
import { findCollision } from './collision'
import { AirCombat, type CombatEvent } from './combat'
import type { DemolitionEvent } from './demolition'
import { Effects } from './effects'
import { Controller, type MenuPad, type PadKind } from './gamepad'
import { Gpws } from './gpws'
import { Look } from './look'
import { combatSetup, type Mission, type MissionResult, MissionRunner } from './missions'
import { Navigator, planRoute } from './navigation'
import { Pilot } from './pilot'
import type { Prompts } from './prompts'
import {
  type ControlsChoice,
  type FrameCap,
  GRAPHICS_PRESETS,
  type Graphics,
  type GraphicsPreset,
  loadSettings,
  saveSettings
} from './settings'
import { Storm } from './storm'
import { Traffic } from './traffic'
import { Wreck } from './wreck'

/** `finished` means a mission ended with a pass or a fail, other than a crash. */
export type Status = 'menu' | 'flying' | 'paused' | 'crashed' | 'arrived' | 'finished'
export type CameraMode = 'chase' | 'cockpit'
export type WindLevel = 'calm' | 'light' | 'strong'
export type MapSize = 'small' | 'large' | 'hidden'
/**
 * Sky and visibility. Cloudy adds a low overcast deck, rain adds showers, fog cuts visibility,
 * and storm adds thunderstorm cells, lightning, downpours, and rough air.
 */
export type Weather = 'clear' | 'cloudy' | 'rain' | 'fog' | 'storm'
export type TimeOfDay = 'morning' | 'noon' | 'evening' | 'night'

/** Summary of a flight that ended parked at an airport. */
export type Arrival = {
  airport: Airport
  /** Seconds from the first liftoff to shutdown. */
  flightSeconds: number
  /** Descent rate at touchdown in m/s. */
  touchdownRate: number
}

export type GameState = {
  status: Status
  /** Flying an aircraft over the islands, or Crew Dragon in orbit. */
  mode: 'air' | 'space'
  /** The docking flight in orbit and how it ended, while the mode is space. */
  spaceScenario: SpaceScenario | null
  spaceResult: SpaceResult | null
  /** What the scene draws of the spaceflight: the map or the planet, and the stack and pieces. */
  spaceView: 'low' | 'space'
  spaceStack: Stack
  spaceLegs: boolean
  spaceDebris: Debris[]
  camera: CameraMode
  /** The camera leans, shakes, and falls back with the aircraft. */
  cameraMotion: boolean
  /** In free flight the sun moves and the weather changes as you fly. */
  passingTime: boolean
  passingWeather: boolean
  /** Looking down from the bomb bay with the aiming cross. Tab switches it on and off. */
  bombsight: boolean
  /** Photo mode: the flight holds still, the panels hide, and a free camera looks around. */
  photo: boolean
  /** The one line of photo mode help. H hides it for a clean picture. */
  photoHint: boolean
  wind: WindLevel
  muted: boolean
  /** Live landing advice on screen. */
  coach: boolean
  /** The map starts small. M enlarges it, then hides it. */
  map: MapSize
  graphics: Graphics
  /** How often the game draws: near 60 frames a second, at most 30, or every refresh. */
  frameCap: FrameCap
  /** The browser draws without the graphics card, which makes the game slow and hot. */
  softwareGraphics: boolean
  /** The weather and time of day a flight starts in. */
  weather: Weather
  time: TimeOfDay
  /** The weather outside now, and the one it is turning into. Both match while it holds. */
  skies: [now: Weather, next: Weather]
  crash: CrashReason | null
  /** True once the crash has played out and the menu may cover it. */
  crashShown: boolean
  arrival: Arrival | null
  /** The mission being flown, or null in free flight, and how it ended. */
  mission: Mission | null
  missionResult: MissionResult | null
  /** The mission was started from the career, so the next flight follows the career. */
  career: boolean
  /** Best stars per mission, and the stars and promotion the last passed mission earned. */
  stars: Stars
  grade: Grade | null
  promotion: Rank | null
  /** Aircraft and airport picked in the menu. They apply on the next start. */
  selected: AircraftSpec
  /** The airline picked for commercial airliners, and the one whose colours they wear now. */
  airlineChoice: AirlineChoice
  airline: Airline
  departure: Airport
  /** Airport the flight plan leads to, or null to fly without one. */
  destination: Airport | null
  /** Aircraft in the world right now. */
  flown: AircraftSpec
  /** The game controller connected, which hides the touch controls, or null. */
  gamepad: PadKind | null
  /** The full instrument panel, which phones hide behind a button. */
  instruments: boolean
  /** Whether help and steps name keys or controller buttons, or follow a connected controller. */
  controls: ControlsChoice
}

/** The controls that help and steps name right now. */
export const promptsFor = (state: GameState): Prompts => {
  if (state.controls !== 'auto') return state.controls
  return state.gamepad ?? 'keyboard'
}

/** Mean wind speed in m/s for each setting. */
export const WIND_SPEEDS: Record<WindLevel, number> = { calm: 0, light: 4, strong: 9 }
/** Direction the wind blows from on missions, in degrees clockwise from north. */
export const WIND_FROM = 60
// In free flight the wind blows from up to this many degrees either side of the runway you
// start on, so it is always more ahead than behind, and then wanders
const WIND_SPREAD = 65
const WIND_WANDER = 30

// A bomb's blast throws debris straight up and out, carried by nothing
// Holding Enter over a city drops a string of bombs: the first repeat after this many
// seconds, then one every gap
const RIPPLE_START = 0.6
// An explosion that carries no motion of its own
const STILL = new Vector3()
const RIPPLE_GAP = 0.7
// Burning ruins shown at once, newest first, so a flattened city stays within the smoke budget
const BURNING_RUINS = 20
// Seconds the bombsight stays on after the last bomb, to watch its blast
const SIGHT_LINGER = 2.5
const spot = new Vector3()
// Longest physics step in seconds. Longer frames are split into several steps.
const MAX_STEP = 1 / 120
// A fuel truck fills this share of a full tank each second
const REFUEL_RATE = 0.05
// Seconds between puffs of a rescue boat's distress smoke
const DISTRESS_GAP = 0.25
// Seconds the crash plays before the menu appears
const CRASH_REPLAY = 3
// Seconds a won bombing mission flies on, so the last explosion shows before the menu
const BLAST_REPLAY = 4
// Seconds the view circles the condemned tower as it comes down, before the menu
const COLLAPSE_REPLAY = 10
// A flight counts once the aircraft has climbed this high, in metres
const AIRBORNE_HEIGHT = 30

/**
 * True when an airport's main runway is long enough for an aircraft at its full weight. This
 * is advice for the menu: the pilot may use any airport.
 */
export const suits = (spec: AircraftSpec, airport: Airport) =>
  airport.runways[0].length >= spec.runwayNeeded

const spotsBySpec = new WeakMap<AircraftSpec, Vector3[]>()

/** The back of each engine in body axes, numbered from the left wing, where a fire burns. */
function engineSpots(spec: AircraftSpec) {
  const known = spotsBySpec.get(spec)
  if (known) return known
  const { shape } = spec
  let spots = engineArms(spec).map(x => new Vector3(x, 0, 0))
  if (shape.type === 'airliner') {
    const right = [...shape.engines].sort((a, b) => a[0] - b[0])
    const back = (x: number, z: number) => new Vector3(x, shape.engineY, z + shape.engineLength)
    spots = [...right.map(([x, z]) => back(-x, z)).reverse(), ...right.map(([x, z]) => back(x, z))]
  } else if (shape.type === 'helicopter') {
    // The exhausts behind the two engines on the roof
    spots = [new Vector3(-1.17, 1.2, 1.75), new Vector3(1.17, 1.2, 1.75)]
  }
  spotsBySpec.set(spec, spots)
  return spots
}

const mapSpot = new Vector3()
const mapBack = new Vector3()
const mapEast = new Vector3()
const spaceBack = new Vector3()

/** Owns the simulation, the pilot's controls, and the menu state. */
class Game {
  readonly sim = new FlightSim(ISLAND_GROUND, DEFAULT_AIRCRAFT)
  readonly pilot = new Pilot()
  readonly nav = new Navigator()
  readonly missions = new MissionRunner()
  /** Crew Dragon and the station, for docking flights in orbit. */
  readonly space = new SpaceFlight()
  /** Ground proximity warnings, spoken unless the sound is off. */
  readonly gpws = new Gpws((phrase, urgent) => {
    if (!this.state.muted && this.state.status === 'flying') this.sound.say(phrase, urgent)
  })
  /** Current air mass velocity in m/s, including gusts. */
  readonly wind = new Vector3()
  /** The live hour and weather, which move on in free flight. */
  readonly outside = new Outside()
  /** How the aircraft's motion moves the camera. */
  readonly feel = new CameraFeel()
  /** Direction the wind blows from now, in degrees, and its mean speed in m/s. */
  windFrom = WIND_FROM
  windSpeed = 0
  /** Thunderstorm air, windshear alert, and lightning. */
  readonly storm = new Storm()
  /** Seconds the boats, balloons, birds, and other aircraft have been moving. It stops while paused. */
  sceneryTime = 0
  /** Rendered frames per second, smoothed. */
  frameRate = 60
  /** True while the tanks fill on a fuel stand. */
  refuelling = false
  readonly effects = new Effects()
  readonly wreck = new Wreck()
  readonly traffic = new Traffic()
  /** The B-2's bomb bay on bombing missions; empty otherwise. */
  readonly bombs = new Bombs()
  readonly combat = new AirCombat()
  /** Where the player has turned the view with the mouse. */
  readonly look = new Look()
  /** Time in the air and landings across every flight, saved when a flight stops. */
  readonly logbook = loadLogbook()
  /** The menu on screen, while there is one, for the controller to work. */
  menu: MenuPad | null = null
  // A won bombing mission waiting for its last explosion to play out
  private won: { result: MissionResult; left: number } | null = null
  private readonly lastBlast = new Vector3()
  // Seconds since a ditching, for the spray it throws up
  private sprayClock = 0
  // Enter held down in the bombsight, and seconds until the next bomb of the string
  private rippleHeld = false
  /** Seconds until the next puff of a rescue boat's distress smoke. */
  private distressTimer = 0
  private rippleClock = 0

  // Settings come back as the player left them
  private state: GameState = {
    status: 'menu',
    mode: 'air',
    spaceScenario: null,
    spaceResult: null,
    spaceView: 'space',
    spaceStack: 'dragon',
    spaceLegs: false,
    spaceDebris: [],
    bombsight: false,
    photo: false,
    photoHint: true,
    gamepad: null,
    instruments: false,
    softwareGraphics: false,
    ...savedState(),
    skies: ['clear', 'clear'],
    crash: null,
    crashShown: false,
    arrival: null,
    mission: null,
    missionResult: null,
    career: false,
    stars: loadStars(),
    grade: null,
    promotion: null
  }
  private time = 0
  /** Free flight settings, kept while a mission overrides them. */
  private freeFlight: Pick<
    GameState,
    'selected' | 'departure' | 'destination' | 'weather' | 'time' | 'wind'
  > | null = null
  private liftoffTime: number | null = null
  private sinkRate = 0
  private touchdownRate = 0
  // The wind a flight starts with, and when it started
  private windStart = WIND_FROM
  private windSince = 0
  // Cockpit switches last frame, to hear them click, and the nearest aircraft's distance
  private switches: string | null = null
  private nearest: { craft: object; distance: number } | null = null
  private readonly sound = new Sound()
  private readonly controller = new Controller()
  private readonly stateListeners = new Set<() => void>()
  private readonly frameListeners = new Set<() => void>()

  constructor() {
    this.outside.setTime(this.state.time)
    this.outside.setWeather(this.state.weather)
    this.state.skies = [this.state.weather, this.state.weather]
    this.placeAtStand()
  }

  getState = () => this.state

  /** True once the aircraft has left the ground on this flight. */
  get hasFlown() {
    return this.liftoffTime !== null
  }

  /** The point the camera and the sun's shadow follow: the aircraft, or its wreckage. */
  get focus() {
    return this.wreck.active ? this.wreck.pieces[0].position : this.sim.position
  }

  subscribe = (listener: () => void) => {
    this.stateListeners.add(listener)
    return () => this.stateListeners.delete(listener)
  }

  /** Runs `listener` after every simulation frame. Returns a function that removes it. */
  onFrame(listener: () => void) {
    this.frameListeners.add(listener)
    return () => {
      this.frameListeners.delete(listener)
    }
  }

  /** Picks the aircraft for the next flight. On the start screen it rolls out straight away. */
  selectAircraft = (id: string) => {
    const selected = HANGAR.find(spec => spec.id === id)
    if (!selected) return
    this.change({ selected, airline: this.drawAirline() })
    if (this.state.status === 'menu') this.placeAtStand()
  }

  /**
   * Picks the airline whose colours every commercial airliner wears, or `random` for a new
   * one on each flight. The aircraft is repainted straight away.
   */
  selectAirline = (airlineChoice: AirlineChoice) =>
    this.change({ airlineChoice, airline: this.drawAirline(airlineChoice) })

  /** The airline for the next flight: the picked one, or another at random. */
  private drawAirline(choice = this.state.airlineChoice) {
    return choice === 'random' ? randomAirline(this.state.airline) : choice
  }

  /**
   * Gives a flight that starts from anywhere but the main menu a new random airline. The menu
   * already shows the aircraft in the colours it will fly in.
   */
  private repaint() {
    if (this.state.status !== 'menu') this.setState({ airline: this.drawAirline() })
  }

  /** Picks the airport the next flight starts from. */
  selectDeparture = (name: string) => {
    const departure = AIRPORTS.find(airport => airport.name === name)
    if (!departure) return
    const destination = this.state.destination === departure ? null : this.state.destination
    this.change({ departure, destination })
    if (this.state.status === 'menu') this.placeAtStand()
  }

  /**
   * Picks another aircraft at random, and an airport with a long enough runway for it. No
   * runway is long enough for the Space Shuttle, which gets the longest.
   */
  shuffle = () => {
    const pick = <T>(list: T[]) => list[Math.floor(Math.random() * list.length)]
    const selected = pick(HANGAR.filter(spec => spec !== this.state.selected))
    const fits = AIRPORTS.filter(airport => suits(selected, airport))
    const others = fits.filter(airport => airport !== this.state.departure)
    const departure = pick(others.length > 0 ? others : [AIRPORTS[0]])
    const destination = this.state.destination === departure ? null : this.state.destination
    this.change({ selected, departure, destination, airline: this.drawAirline() })
    if (this.state.status === 'menu') this.placeAtStand()
  }

  /** Picks the airport the flight plan leads to, or none. It applies on the next start. */
  selectDestination = (name: string | null) => {
    const destination = AIRPORTS.find(airport => airport.name === name) ?? null
    this.change({ destination })
  }

  /** Starts cold at the terminal gate for an airliner, or in front of the hangars otherwise. */
  startAtStand = () => {
    this.leaveMission()
    this.repaint()
    this.beginAtStand()
  }

  /** Starts lined up at the end of the departure airport's main runway, engines off. */
  startOnRunway = () => {
    this.leaveMission()
    this.repaint()
    this.beginOnRunway()
  }

  /** Starts in level flight, about 100 seconds out on the approach to the main runway. */
  startInAir = () => {
    this.leaveMission()
    this.repaint()
    this.beginInAir()
  }

  /**
   * Starts a mission: its aircraft, weather, and starting point, keeping the free flight
   * settings to restore afterwards.
   */
  startMission = (mission: Mission, career = false) => {
    const spec = HANGAR.find(candidate => candidate.id === mission.aircraft)
    if (!spec) return
    if (!this.state.mission) {
      const { selected, departure, destination, weather, time, wind } = this.state
      this.freeFlight = { selected, departure, destination, weather, time, wind }
    }
    const { start } = mission
    const code = start.kind === 'stand' || start.kind === 'runway' ? start.airport : null
    // Flying the same mission again keeps its airline
    const airline = this.state.mission === mission ? this.state.airline : this.drawAirline()
    this.setState({
      airline,
      mission,
      missionResult: null,
      career,
      grade: null,
      promotion: null,
      selected: spec,
      departure: AIRPORTS.find(airport => airport.code === code) ?? this.state.departure,
      destination: AIRPORTS.find(airport => airport.code === mission.destination) ?? null,
      weather: mission.weather ?? 'clear',
      time: mission.time ?? 'noon',
      wind: mission.wind ?? 'calm'
    })
    if (start.kind === 'stand' || start.kind === 'runway') {
      if (start.kind === 'stand') this.beginAtStand()
      else this.beginOnRunway()
    } else if ('speed' in start) {
      this.changeAircraft()
      const knots = start.speed * KNOT
      const fixedGear = !spec.retractableGear
      if (start.kind === 'air') {
        const heading = (start.heading * Math.PI) / 180
        this.sim.placeInAir(start.x, start.altitude, start.z, heading, knots)
        this.pilot.resetForAir(spec, this.sim)
        this.settle(((start.glide ?? 0) * Math.PI) / 180, 0, fixedGear)
        this.pilot.controls.speedBrake = start.speedBrake ?? false
      } else {
        const approach = APPROACHES.find(candidate => candidate.id === start.approach)
        if (!approach) return
        const { x, z } = onCentreline(approach.end, start.distance)
        const altitude = pathAltitude(approach.end, approach.glide, start.distance)
        this.sim.placeInAir(x, altitude, z, (approach.end.heading * Math.PI) / 180, knots)
        this.pilot.resetForAir(spec, this.sim)
        const glide = start.level ? 0 : approach.glide
        this.settle(glide, start.flapNotch ?? 0, start.gearDown ?? fixedGear)
      }
      this.fly()
    }
    const approach = APPROACHES.find(candidate => candidate.id === mission.approach)
    if (approach) this.nav.select(approach, this.sim)
    this.missions.start(mission, this.sim)
    this.won = null
    // Missiles go to air combat when there are enemy aircraft, otherwise to ground targets
    const fight = combatSetup(mission)
    if (fight) this.combat.load(fight)
    else this.combat.clear()
    this.bombs.load(
      mission.bombs ?? 0,
      mission.targets ?? [],
      mission.guided,
      fight ? 0 : (mission.missiles ?? 0)
    )
  }

  /** Flies the current mission again from the start. */
  retryMission = () => {
    if (this.state.mission) this.startMission(this.state.mission, this.state.career)
  }

  /** Starts a docking flight in orbit, leaving the islands and any mission behind. */
  startSpace = (scenario: SpaceScenario) => {
    this.leaveMission()
    this.pilot.releaseAll()
    this.effects.clear()
    this.sound.start()
    this.space.start(scenario)
    this.look.reset()
    this.setState({
      spaceView: this.space.view,
      spaceStack: this.space.stack,
      spaceLegs: this.space.legs,
      spaceDebris: [],
      mode: 'space',
      spaceScenario: scenario,
      spaceResult: null,
      status: 'flying',
      photo: false,
      bombsight: false
    })
  }

  /** Flies the docking flight again from the start. */
  retrySpace = () => {
    const { spaceScenario } = this.state
    if (spaceScenario) this.startSpace(spaceScenario)
  }

  /** Comes back from orbit to the main menu over the islands. */
  leaveSpace = () => {
    if (this.state.mode !== 'space') return
    this.space.releaseAll()
    this.effects.clear()
    // The view circled round Dragon starts afresh behind the aircraft
    this.look.reset()
    this.setState({ mode: 'air', spaceScenario: null, spaceResult: null })
    this.openMenu()
  }

  /** Tells the scene when the view, the stack, the legs, or the dropped pieces change. */
  private syncSpace() {
    const { view, stack, legs, debris } = this.space
    const s = this.state
    if (
      view !== s.spaceView ||
      stack !== s.spaceStack ||
      legs !== s.spaceLegs ||
      debris.length !== s.spaceDebris.length
    ) {
      this.setState({
        spaceView: view,
        spaceStack: stack,
        spaceLegs: legs,
        spaceDebris: [...debris]
      })
    }
  }

  /** Exhaust over the islands, and the clunks, splashes, and blasts of the flight's events. */
  private spaceEffects(dt: number) {
    const { space } = this
    const low = space.view === 'low'
    if (low && space.firing.thrust > 0) {
      // The engines at the base of the stack, blowing out behind
      const nozzle = spot
        .set(0, 0, LAYOUT.base[space.stack])
        .applyQuaternion(space.quaternion)
        .add(space.position)
      const back = spaceBack.set(0, 0, 1).applyQuaternion(space.quaternion)
      planetToMap(nozzle, mapSpot)
      const up = nozzle.normalize()
      // Into the map's axes: x east, y up, z south
      const angle = Math.atan2(-space.position.z, space.position.x)
      const east = mapEast.set(-Math.sin(angle), 0, -Math.cos(angle))
      const out = mapBack.set(back.dot(east), back.dot(up), -back.y)
      const power = space.firing.thrust / 1_800_000
      this.effects.rocketExhaust(mapSpot, out, dt, Math.min(1, 0.4 + power), mapSpot.y)
    }
    for (const event of space.events) {
      if (event.kind === 'stage') this.sound.clunk(0.8)
      else if (event.kind === 'latch') this.sound.clunk(1)
      else if (event.kind === 'bump') this.sound.clunk(0.6)
      else if (event.kind === 'chute' || event.kind === 'legs') this.sound.clunk(0.4)
      else if (event.kind === 'ignite') this.sound.clunk(0.5)
      else if (event.kind === 'splash' || event.kind === 'crash' || event.kind === 'touchdown') {
        planetToMap(event.position, mapSpot)
        if (low && event.kind === 'splash') this.effects.splash(mapSpot, event.power * 3)
        if (low && event.kind === 'crash')
          this.effects.explode(mapSpot, mapBack.set(0, 0, 0), 2, true)
        if (event.kind !== 'touchdown') this.sound.crash(event.power, event.kind === 'splash')
        else this.sound.clunk(1)
      }
    }
    space.events.length = 0
  }

  /** The rocket's roar, the thrusters' hiss, and the rush of air, as loud as the air allows. */
  private spaceSound(audible: boolean) {
    const { space } = this
    const air = Math.min(1, airDensity(space.altitude) / 1.225)
    const thrusters =
      space.firing.push.length() + space.firing.turn.length() + (space.firing.burn ? 1 : 0)
    this.sound.updateSpace(
      {
        roar: Math.min(1, space.firing.thrust / 1_000_000),
        air,
        hiss: thrusters,
        rush: Math.min(1, space.pressure / 30_000)
      },
      audible
    )
  }

  /** Ends the docking flight, and keeps the best stars for a docking. */
  private finishSpace(result: SpaceResult) {
    this.space.releaseAll()
    const scenario = this.state.spaceScenario
    const stars =
      result.success && scenario
        ? recordStars(this.state.stars, scenario.id, result.stars)
        : this.state.stars
    this.setState({ status: 'finished', spaceResult: result, stars })
  }

  /** Ends any mission and puts the free flight settings back. */
  leaveMission = () => {
    if (!this.state.mission) return
    this.missions.stop()
    this.setState({ mission: null, missionResult: null, ...this.freeFlight })
    this.freeFlight = null
    if (this.state.status !== 'flying') this.openMenu()
  }

  private beginAtStand() {
    this.placeAtStand()
    this.fly()
    this.loadPlan()
  }

  private beginOnRunway() {
    this.changeAircraft()
    this.placeOnRunway()
    this.pilot.resetForGround(this.sim, false)
    this.fly()
    this.loadPlan()
  }

  private placeOnRunway() {
    const runway = this.state.departure.runways[0]
    const start = fromStrip(runway, -runway.length / 2 + 150, 0)
    this.sim.placeOnGround(start.x, start.z, (runway.heading * Math.PI) / 180)
  }

  private beginInAir() {
    const spec = this.changeAircraft()
    const airport = this.state.departure
    const runway = airport.runways[0]
    const distance = spec.airStartSpeed * KNOT * 100
    const start = fromStrip(runway, -runway.length / 2 - distance, 0)
    // On the glide path when the runway has an approach, its course already tuned in.
    // Otherwise 300 m above the highest ground between the start and the runway.
    const approach = APPROACHES.find(
      candidate => candidate.end.runway === runway && candidate.end.sense === 1
    )
    let altitude = 0
    if (approach) altitude = pathAltitude(approach.end, approach.glide, distance)
    else {
      let ridge = 0
      for (let along = 0; along <= distance; along += 100) {
        const spot = fromStrip(runway, -runway.length / 2 - along, 0)
        ridge = Math.max(ridge, heightAt(spot.x, spot.z))
      }
      altitude = Math.max(airport.elevation + spec.airStartSpeed * KNOT * 9, ridge + 300)
    }
    this.sim.placeInAir(
      start.x,
      altitude,
      start.z,
      (runway.heading * Math.PI) / 180,
      spec.airStartSpeed * KNOT
    )
    this.pilot.resetForAir(spec, this.sim)
    this.settle(0, 0, !spec.retractableGear)
    this.fly()
    this.nav.select(approach ?? null, this.sim)
    const { destination } = this.state
    if (destination && destination !== airport) {
      const here = this.sim.position
      this.nav.load(
        planRoute(
          { x: here.x, z: here.z, heading: this.sim.heading },
          destination,
          spec,
          this.windFrom
        ),
        this.sim
      )
    }
  }

  /** Plans the route from the departure's main runway to the destination, if one is picked. */
  private loadPlan() {
    const { departure, destination, selected } = this.state
    if (!destination || destination === departure) return
    const runway = departure.runways[0]
    const liftOff = fromStrip(runway, runway.length / 2, 0)
    const heading = (runway.heading * Math.PI) / 180
    this.nav.load(
      planRoute({ ...liftOff, heading }, destination, selected, this.windFrom),
      this.sim
    )
  }

  pause = () => {
    // Photo mode already holds the flight still, so leaving the window keeps the shot
    if (this.state.status !== 'flying' || this.state.photo) return
    this.pilot.releaseAll()
    this.space.releaseAll()
    this.setState({ status: 'paused' })
  }

  /** Opens photo mode while flying, or closes it. The flight holds still while it is open. */
  togglePhoto = () => {
    if (this.state.photo) {
      this.setState({ photo: false })
      return
    }
    if (this.state.status !== 'flying') return
    this.pilot.releaseAll()
    this.rippleHeld = false
    this.setState({ photo: true, photoHint: true })
  }

  resume = () => {
    if (this.state.status === 'paused') this.setState({ status: 'flying' })
  }

  /** Ends a paused free flight and opens the main menu, to pick another aircraft or a mission. */
  backToMenu = () => {
    if (this.state.status === 'paused' && !this.state.mission) this.openMenu()
  }

  /** Parks the picked aircraft cold at its stand behind the main menu, with no route or targets. */
  private openMenu() {
    this.placeAtStand()
    this.liftoffTime = null
    this.nav.load(null, this.sim)
    this.combat.clear()
    this.bombs.load(0, [])
    this.setState({ status: 'menu', bombsight: false, airline: this.drawAirline() })
  }

  setWind = (wind: WindLevel) => this.change({ wind })
  setWeather = (weather: Weather) => this.change({ weather })
  setTime = (time: TimeOfDay) => this.change({ time })
  toggleMuted = () => this.change({ muted: !this.state.muted })
  setCameraMotion = (on: boolean) => this.change({ cameraMotion: on })
  setPassingTime = (on: boolean) => this.change({ passingTime: on })
  setPassingWeather = (on: boolean) => this.change({ passingWeather: on })
  setCoach = (on: boolean) => this.change({ coach: on })
  setControls = (controls: ControlsChoice) => this.change({ controls })
  setFrameCap = (frameCap: FrameCap) => this.change({ frameCap })
  /** Records whether the browser draws without the graphics card, for the menu to warn. */
  setSoftwareGraphics = (software: boolean) => this.setState({ softwareGraphics: software })
  /** Enters or leaves the bombsight. It only opens with bombs aboard. */
  toggleBombsight = () => {
    const { bombs } = this
    const open = this.state.bombsight
    if (!open && bombs.loaded === 0 && bombs.falling.length === 0) return
    this.rippleHeld = false
    this.setState({ bombsight: !open })
  }

  /** Switches between the chase and cockpit views, each starting out looking ahead. */
  toggleCamera = () => {
    this.look.reset()
    this.change({ camera: this.state.camera === 'chase' ? 'cockpit' : 'chase' })
  }
  toggleMap = () => {
    const next = { small: 'large', large: 'hidden', hidden: 'small' } as const
    this.change({ map: next[this.state.map] })
  }
  /** Shows or hides the full instrument panel on a phone. */
  toggleInstruments = () => this.setState({ instruments: !this.state.instruments })

  /**
   * One-press start for touch screens and controllers: the battery and fuel pumps come on if
   * needed, then every engine starts. Once all are running, it stops them.
   */
  toggleEngines = () => {
    if (this.state.status !== 'flying' || this.state.photo) return
    const c = this.pilot.controls
    const running = c.engineSwitches.slice(0, this.sim.engines.length).every(Boolean)
    if (!running) {
      c.battery = true
      c.fuelPumps = true
    }
    this.pressKey('KeyI')
    this.releaseKey('KeyI')
  }

  /** Picks a graphics preset, which sets every graphics choice at once. */
  setGraphicsPreset = (preset: Exclude<GraphicsPreset, 'custom'>) =>
    this.change({ graphics: GRAPHICS_PRESETS[preset] })

  /** Changes one graphics choice by hand, which leaves the presets for Custom. */
  setGraphics = (choice: Partial<Omit<Graphics, 'preset'>>) =>
    this.change({ graphics: { ...this.state.graphics, ...choice, preset: 'custom' } })

  /** Applies a change the player made, and remembers it for the next visit. */
  private change(patch: Partial<GameState>) {
    this.setState(patch)
    // During a mission, the free flight choices it set aside are the ones to keep
    const free = { ...this.state, ...this.freeFlight }
    saveSettings({
      wind: free.wind,
      weather: free.weather,
      time: free.time,
      muted: this.state.muted,
      coach: this.state.coach,
      map: this.state.map,
      camera: this.state.camera,
      cameraMotion: this.state.cameraMotion,
      passingTime: this.state.passingTime,
      passingWeather: this.state.passingWeather,
      graphics: this.state.graphics,
      frameCap: this.state.frameCap,
      controls: this.state.controls,
      aircraft: free.selected.id,
      airline: this.state.airlineChoice,
      departure: free.departure.code,
      destination: free.destination?.code ?? null
    })
  }

  /** Advances the game by one rendered frame of `delta` seconds. */
  frame(delta: number) {
    const dt = Math.min(delta, 0.1)
    const gamepad = this.controller.update(dt, this)
    if (gamepad !== this.state.gamepad) this.setState({ gamepad })
    // Photo mode holds the whole world still, as a pause does
    const status = this.state.photo ? 'paused' : this.state.status
    if (delta > 0) this.frameRate += (1 / delta - this.frameRate) * 0.05
    if (status !== 'paused') {
      this.sceneryTime += dt
      this.traffic.update(this.sceneryTime)
    }
    const inSpace = this.state.mode === 'space'
    if (status === 'flying' && inSpace) {
      const result = this.space.update(dt)
      this.spaceEffects(dt)
      this.syncSpace()
      if (result) this.finishSpace(result)
    } else if (status === 'flying') {
      if (!this.state.mission) this.passOutside(dt)
      this.nav.update(this.sim)
      this.pilot.update(dt, this.sim, this.nav)
      const steps = Math.ceil(dt / MAX_STEP)
      const step = dt / steps
      for (let i = 0; i < steps; i++) {
        this.time += step
        this.updateWind(step)
        this.sim.step(step, this.pilot.controls, this.wind)
        // Trees, buildings, balloons, boats, and other aircraft are solid
        this.sim.crash ??= findCollision(
          this.sim,
          this.sceneryTime,
          this.traffic,
          this.bombs.ruins,
          this.missions.demolition?.blown
        )
        if (this.sim.crash) break
      }
      if (this.sim.crash) this.breakUp(this.sim.crash)
      else {
        this.gpws.windshear = this.storm.detectShear(dt, this.sim)
        if (this.storm.rough) {
          this.effects.shake = Math.max(this.effects.shake, this.storm.jolt(dt, this.sim))
        }
        this.gpws.update(dt, this.sim, this.pilot.controls, this.nav)
        // The sink rate is still the last one in the air, as the flight is tracked below
        if (this.effects.emitFlight(dt, this.sim, ISLAND_GROUND)) {
          this.sound.touchdown(this.sinkRate)
        }
        this.contrails(dt)
        this.hearSwitches()
        this.burnEngines(dt)
        this.refuel(dt)
        this.trackFlight(dt)
        this.dropString(dt)
        for (const impact of this.bombs.update(dt, this.sim, ISLAND_GROUND)) this.blast(impact)
        for (const event of this.combat.update(dt, this.sim, ISLAND_GROUND, this.effects)) {
          this.onCombat(event)
        }
        this.burnTargets(dt)
        this.checkMission(dt)
        this.signalDistress(dt)
      }
    } else if (status === 'crashed') {
      this.wreck.step(dt, ISLAND_GROUND, this.effects)
      if (!this.state.crashShown && this.wreck.time > CRASH_REPLAY) {
        this.setState({ crashShown: true })
      }
    }
    if (status === 'flying' || status === 'crashed') this.effects.update(dt, this.wind)
    const audible = !this.state.muted && !inSpace && (status === 'flying' || status === 'crashed')
    if (status !== 'paused') {
      const strike = this.storm.lightning.update(dt, this.outside.now.storm > 0.5, this.focus)
      if (strike !== null && audible) this.sound.thunder(strike)
    }
    if (inSpace) this.spaceSound(!this.state.muted && status === 'flying')
    else this.sound.update(this.sim, audible ? status : 'silent', this.surroundings(dt))
    for (const listener of this.frameListeners) listener()
  }

  /**
   * Works a key, or a touch or controller button standing in for one. `widget` is true when
   * a focused button or list already reacts to Enter. Returns true when the game used the
   * key, so the browser should not.
   */
  pressKey(code: string, options: { repeat?: boolean; shift?: boolean; widget?: boolean } = {}) {
    const { repeat = false, shift = false, widget = false } = options
    const { status } = this.state
    // Photo mode takes the keyboard: the free camera reads its own keys, the pilot gets none
    if (this.state.photo) {
      if (repeat) return code === 'Tab' || code === 'Space'
      if (code === 'Backquote' || code === 'Escape') this.togglePhoto()
      else if (code === 'KeyH') this.setState({ photoHint: !this.state.photoHint })
      return code === 'Tab' || code === 'Space'
    }
    if (this.state.mode === 'space') return this.pressSpaceKey(code, repeat, widget)
    if (code === 'Backquote' && status === 'flying' && !repeat) {
      this.togglePhoto()
      return false
    }
    if (code === 'Escape') {
      if (status === 'flying') this.pause()
      else this.resume()
      return false
    }
    // Tab opens and closes the bombsight, so the browser must not move the focus
    if (code === 'Tab' && status === 'flying') {
      if (!repeat) this.toggleBombsight()
      return true
    }
    // Enter releases a bomb in the bombsight, and starts or resumes from the menus
    if (code === 'Enter' && status === 'flying') {
      if (repeat) return true
      if (this.combat.active) this.combat.fire(this.sim)
      // Missiles fire straight from the normal view, with no sight to open
      else if (this.bombs.missiles > 0) this.bombs.fire(this.sim)
      else if (this.state.bombsight) {
        this.bombs.release(this.sim)
        this.rippleHeld = true
        this.rippleClock = RIPPLE_START
      }
      return true
    }
    if (code === 'Enter' && !widget) {
      if (status === 'paused') this.resume()
      else if (this.state.mission && status !== 'flying') this.retryMission()
      else if (status !== 'flying') this.startAtStand()
      return false
    }
    if (status !== 'flying') return false
    // In the air in a fight, Space drops flares; on the ground it still works the brakes
    const fighting = this.combat.active && !this.sim.onGround
    if (code === 'Space' && fighting && !repeat) this.combat.dropFlares(this.sim)
    if (code === 'KeyC' && !repeat) this.toggleCamera()
    else if (code === 'KeyM' && !repeat) this.toggleMap()
    else if (code === 'Slash') {
      // Firefox opens its quick find on this key unless the page takes it
      if (!repeat) this.look.toggleRunway()
      return true
    } else if (code === 'KeyN' && !repeat) {
      if (shift) this.nav.select(null, this.sim)
      else this.nav.cycle(this.sim, this.windFrom)
      this.pilot.flyApproach(false, this.sim, this.nav)
    } else if (code === 'KeyT' && !repeat) {
      // With nothing picked yet, take the best approach at the nearest airport
      if (!this.nav.approach) this.nav.cycle(this.sim, this.windFrom)
      this.pilot.flyApproach(!this.pilot.flyingApproach, this.sim, this.nav)
    } else return this.pilot.press(code, repeat, this.sim, this.nav, shift)
    return false
  }

  /** Keys in orbit: pause, retry from the menus, and Dragon's thrusters and views. */
  private pressSpaceKey(code: string, repeat: boolean, widget: boolean) {
    const { status } = this.state
    if (code === 'Escape') {
      if (status === 'flying') this.pause()
      else if (status === 'paused') this.resume()
      return false
    }
    if (code === 'Enter' && !widget && status !== 'flying') {
      if (status === 'paused') this.resume()
      else this.retrySpace()
      return false
    }
    if (status !== 'flying' || repeat) return status === 'flying'
    this.space.press(code)
    // Arrows and Space would scroll the page, and Shift with them selects text
    return code.startsWith('Arrow') || code === 'Space'
  }

  /** Lets go of a key, or of a touch or controller button standing in for one. */
  releaseKey(code: string) {
    this.space.release(code)
    if (code === 'Enter') this.rippleHeld = false
    this.pilot.release(code)
  }

  /** Starts listening to the keyboard. Returns a function that stops listening. */
  attach() {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const widget =
        event.target instanceof HTMLButtonElement || event.target instanceof HTMLSelectElement
      const { repeat, shiftKey: shift } = event
      if (this.pressKey(event.code, { repeat, shift, widget })) event.preventDefault()
    }
    const onKeyUp = (event: KeyboardEvent) => this.releaseKey(event.code)
    const onBlur = () => this.pause()
    const wake = () => this.sound.wake()
    // Closing the page mid-flight keeps the time flown so far
    const onPageHide = () => saveLogbook(this.logbook)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    window.addEventListener('keydown', wake)
    window.addEventListener('pointerdown', wake)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('keydown', wake)
      window.removeEventListener('pointerdown', wake)
      window.removeEventListener('pagehide', onPageHide)
    }
  }

  /** Orange smoke rises from a rescue mission's boat until its last survivor is aboard. */
  private signalDistress(dt: number) {
    const rescue = this.state.mission?.rescue
    if (!rescue || this.missions.aboard >= rescue.survivors) return
    this.distressTimer -= dt
    if (this.distressTimer > 0) return
    this.distressTimer = DISTRESS_GAP
    this.effects.distressSmoke(spot.set(rescue.x, 1.5, rescue.z))
  }

  /** Moves the sun and the weather along in free flight, where the settings let them. */
  private passOutside(dt: number) {
    const { outside } = this
    if (this.state.passingTime) outside.passTime(dt)
    if (this.state.passingWeather && outside.passWeather(dt)) {
      this.setState({ skies: [outside.from, outside.to] })
    }
  }

  /** What the player hears around the aircraft: rain, the ground, and the nearest traffic. */
  private surroundings(dt: number) {
    const { sim } = this
    const { rain, top } = this.outside.now
    return {
      cockpit: this.state.camera === 'cockpit' && !this.wreck.active,
      rain: sim.position.y < top ? rain : 0,
      rough: ISLAND_GROUND.surfaceAt(sim.position.x, sim.position.z) === 'grass',
      passing: this.passing(dt)
    }
  }

  /** The nearest aircraft in earshot: how far, how fast it closes in, and on which side. */
  private passing(dt: number): Passing | null {
    const { sim } = this
    let craft: { position: Vector3 } | null = null
    let distance = EARSHOT
    const listen = (other: { position: Vector3 }) => {
      const away = other.position.distanceTo(sim.position)
      if (away >= distance) return
      craft = other
      distance = away
    }
    for (const other of this.traffic.flying) if (other.visible) listen(other)
    for (const enemy of this.combat.enemies) if (enemy.alive) listen(enemy)
    const before = this.nearest
    const found = craft as { position: Vector3 } | null
    this.nearest = found && { craft: found, distance }
    if (!found) return null
    const closing = before?.craft === found && dt > 0 ? (before.distance - distance) / dt : 0
    spot.copy(found.position).sub(sim.position)
    const side = spot.dot(mapSpot.set(1, 0, 0).applyQuaternion(sim.orientation))
    return { distance, closing, side: side / Math.max(distance, 1) }
  }

  /** Clicks when a switch or lever in the cockpit moves. */
  private hearSwitches() {
    const c = this.pilot.controls
    const { autopilot, autothrottle, landingLights } = this.pilot
    const now = [
      c.battery,
      c.fuelPumps,
      c.parkingBrake,
      c.flapNotch,
      c.gearDown,
      c.speedBrake,
      c.fuelDump,
      ...c.engineSwitches,
      autopilot.on,
      autothrottle.on,
      landingLights
    ].join()
    if (this.switches !== null && this.switches !== now) this.sound.click()
    this.switches = now
  }

  /** Jets flying high leave white trails behind their engines. */
  private contrails(dt: number) {
    const { sim } = this
    if (sim.spec.engine.type !== 'jet' || sim.enginesRunning === 0) return
    this.effects.contrail(dt, sim, engineSpots(sim.spec))
  }

  /** Advances the mission's objectives, and ends the flight once it passes or fails. */
  private checkMission(dt: number) {
    if (this.won) {
      this.won.left -= dt
      if (this.won.left <= 0) this.finishMission(this.won.result)
      return
    }
    const result = this.missions.update(dt, {
      sim: this.sim,
      controls: this.pilot.controls,
      pilot: this.pilot,
      nav: this.nav,
      parkedAt: this.parkedAirport(),
      bombs: this.bombs,
      bombsight: this.state.bombsight,
      combat: this.combat
    })
    this.onDemolition(this.missions.demolitionEvent)
    if (!result) return
    // A fight won in the air circles the last blast; one that ends with a landing does not.
    // A demolition always circles the falling tower.
    const demolished = this.missions.demolition?.blown ?? false
    const fought = this.bombs.targets.length > 0 || this.combat.active
    if (result.passed && demolished) {
      this.won = { result, left: COLLAPSE_REPLAY }
      return
    }
    if (result.passed && fought && !this.sim.onGround) {
      this.won = { result, left: BLAST_REPLAY }
      return
    }
    this.finishMission(result)
  }

  /** A chirp as a charge is hooked on or set down, and every charge going off at once. */
  private onDemolition(event: DemolitionEvent | null) {
    if (event === 'hooked' || event === 'planted') {
      if (!this.state.muted) this.sound.chirp()
      return
    }
    if (event !== 'blast') return
    for (const mark of CHARGE_MARKS) {
      this.effects.explode(spot.set(mark.x, mark.y + 1, mark.z), STILL, 1.8, true)
    }
    const foot = new Vector3(DEMOLITION_GROUNDS.x, TOWER_FOOT, DEMOLITION_GROUNDS.z)
    this.blast({ at: foot, water: false, hit: null, miss: 0, fell: 0 })
    // The view circles the middle of the tower, not its foot
    this.lastBlast.y += 30
  }

  private finishMission(result: MissionResult) {
    this.won = null
    const { mission } = this.state
    this.pilot.releaseAll()
    this.gpws.alert = null
    if (!result.passed || !mission) {
      this.setState({ status: 'finished', missionResult: result })
      return
    }
    const { clean, time } = this.missions
    const earnt = grade(mission, { clean, seconds: time, touchdown: result.touchdown })
    const before = this.state.stars
    const stars = recordStars(before, mission.id, earnt.stars)
    // A checkride passed for the first time promotes the pilot
    const promotion = RANKS.find(rank => !earned(rank, before) && earned(rank, stars)) ?? null
    this.setState({ status: 'finished', missionResult: result, stars, grade: earnt, promotion })
  }

  /** Where the winning bomb landed, while the view circles its blast before the results. */
  get blastReplay() {
    return this.won ? this.lastBlast : null
  }

  /**
   * Air combat outcomes: an enemy or the escort blown apart in the air, a wreck striking the
   * ground, the escort's bombs going off, a missile hitting the player, which ends the
   * flight, or the ground crew finishing a rearm.
   */
  private onCombat(event: CombatEvent) {
    if (event.kind === 'hit') {
      this.sim.crash ??= 'missile'
      return
    }
    if (event.kind === 'launch') return
    if (event.kind === 'rearmed') {
      if (!this.state.muted) this.sound.chirp()
      return
    }
    if (event.kind === 'escort-bombs') {
      // A string of bombs across the target, along the escort's track
      const track = this.combat.escort?.velocity ?? STILL
      const along = Math.atan2(track.x, -track.z)
      for (let i = -3; i <= 3; i++) {
        const x = event.at.x + Math.sin(along) * i * 90
        const z = event.at.z - Math.cos(along) * i * 90
        const y = Math.max(ISLAND_GROUND.heightAt(x, z), 0)
        this.blast({ at: new Vector3(x, y, z), water: y <= 0, hit: null, miss: 0, fell: 0 })
      }
      this.lastBlast.copy(event.at)
      return
    }
    const distance = event.at.distanceTo(this.sim.position)
    const water = event.kind === 'wreck' && ISLAND_GROUND.heightAt(event.at.x, event.at.z) < 0
    if (water) this.effects.splash(event.at, 2)
    else {
      const power = event.kind === 'escort-hit' ? 1 : event.kind === 'wreck' ? 1.2 : 1.8
      this.effects.explode(event.at, STILL, power, event.kind === 'wreck')
    }
    if (event.kind === 'kill' || event.kind === 'escort-down') this.lastBlast.copy(event.at)
    if (!this.state.muted)
      this.sound.crash(Math.max(0.15, Math.min(1, 1.1 - distance / 5000)), water)
  }

  /**
   * A bomb going off: a fireball and debris on land, spray at sea. The sound and the shake
   * fade with distance, so a blast far below rumbles rather than rattles.
   */
  private blast(impact: Impact) {
    this.lastBlast.copy(impact.at)
    const distance = impact.at.distanceTo(this.sim.position)
    const shake = this.effects.shake
    if (impact.water) this.effects.splash(impact.at, 3)
    else this.effects.bombBlast(impact.at)
    this.effects.shake = Math.max(shake, 0.9 * Math.max(0, 1 - distance / 3000))
    if (!this.state.muted)
      this.sound.crash(Math.max(0.15, Math.min(1, 1.2 - distance / 6000)), impact.water)
  }

  /**
   * Holding Enter in the bombsight over a city drops a string of bombs. Missions with
   * targets keep one bomb per press, so a held key never spoils an armed release.
   */
  private dropString(dt: number) {
    const { bombs } = this
    if (this.state.bombsight && bombs.loaded === 0 && bombs.falling.length === 0) {
      if (bombs.sinceImpact > SIGHT_LINGER) this.setState({ bombsight: false })
    }
    if (!this.rippleHeld || !this.state.bombsight || bombs.targets.length > 0) return
    this.rippleClock -= dt
    if (this.rippleClock > 0) return
    bombs.drop(this.sim)
    this.rippleClock = RIPPLE_GAP
  }

  /**
   * Flames and smoke from each burning engine, sparks under a belly landing, and spray while
   * a ditched aircraft slides to a stop on the sea.
   */
  /** Stopped on a fuel stand with the parking brake set, the tanks fill up. */
  private refuel(dt: number) {
    const { sim } = this
    const { fuelCapacity } = sim.spec
    const parked = sim.onGround && sim.groundSpeed < 0.5 && this.pilot.controls.parkingBrake
    const near = (stand: (typeof FUEL_STANDS)[number]) =>
      Math.hypot(stand.x - sim.position.x, stand.z - sim.position.z) < FUEL_REACH
    this.refuelling = parked && sim.fuel < fuelCapacity && FUEL_STANDS.some(near)
    if (this.refuelling)
      sim.fuel = Math.min(fuelCapacity, sim.fuel + fuelCapacity * REFUEL_RATE * dt)
  }

  private burnEngines(dt: number) {
    const { sim } = this
    const spots = engineSpots(sim.spec)
    for (const missile of this.bombs.flying) this.effects.missileTrail(missile.position, dt)
    sim.engines.forEach((engine, i) => {
      if (!engine.fire) return
      spot
        .copy(spots[i] ?? spots[0])
        .applyQuaternion(sim.orientation)
        .add(sim.position)
      this.effects.engineFire(spot, dt)
    })
    // Sparks and dust from a belly sliding along the ground
    if (sim.bellied && sim.groundSpeed > 1) {
      const { x, z } = sim.position
      spot.set(x, ISLAND_GROUND.heightAt(x, z), z)
      this.effects.scrape(spot, sim.velocity, dt)
      this.effects.shake = Math.max(this.effects.shake, Math.min(0.25, sim.groundSpeed / 250))
    }
    if (!sim.ditched) {
      this.sprayClock = 0
      return
    }
    // The first touch throws up a big sheet of spray, then less as the aircraft slows
    if (this.sprayClock === 0) this.effects.splash(sim.position, 2.5)
    this.sprayClock += dt
    if (sim.groundSpeed > 4 && this.sprayClock % 0.2 < dt) {
      this.effects.splash(sim.position, Math.min(0.6, sim.groundSpeed / 80))
    }
  }

  /** Destroyed targets and the newest ruins burn, then smoulder, for the rest of the flight. */
  private burnTargets(dt: number) {
    const { bombs } = this
    bombs.targets.forEach((target, i) => {
      if (!bombs.destroyed[i]) return
      spot.set(target.x, ISLAND_GROUND.heightAt(target.x, target.z), target.z)
      this.effects.burn(spot, 1, dt)
    })
    const { craters } = bombs.ruins
    for (let i = craters.length - 1, shown = 0; i >= 0 && shown < BURNING_RUINS; i--) {
      const crater = craters[i]
      if (crater.fell === 0) continue
      shown++
      spot.set(crater.x, ISLAND_GROUND.heightAt(crater.x, crater.z), crater.z)
      this.effects.burn(spot, 1.4, dt)
    }
  }

  /** The airport whose apron the aircraft is parked on, brake set and engines off. */
  private parkedAirport() {
    const { sim } = this
    if (!sim.onGround || sim.groundSpeed > 0.3) return null
    if (!this.pilot.controls.parkingBrake || sim.enginesRunning > 0) return null
    const { x, z } = sim.position
    return (
      AIRPORTS.find(candidate => candidate.aprons.some(apron => outside(apron, x, z) === 0)) ?? null
    )
  }

  /**
   * Notes the liftoff and the touchdown, and ends the flight once the aircraft is
   * parked on an apron with the parking brake set and the engines stopped.
   */
  private trackFlight(dt: number) {
    const { sim } = this
    if (!sim.onGround) {
      this.logbook.seconds += dt
      this.sinkRate = -sim.verticalSpeed
      if (this.liftoffTime === null && sim.altitudeAgl > AIRBORNE_HEIGHT)
        this.liftoffTime = this.time
      return
    }
    if (this.sinkRate > 0) {
      this.touchdownRate = this.sinkRate
      this.sinkRate = 0
      this.logbook.landings++
    }
    // Missions decide for themselves when parking ends the flight
    if (this.liftoffTime === null || this.state.mission) return
    const airport = this.parkedAirport()
    if (!airport) return
    this.setState({
      status: 'arrived',
      arrival: {
        airport,
        flightSeconds: this.time - this.liftoffTime,
        touchdownRate: this.touchdownRate
      }
    })
  }

  /** Swaps the world's aircraft for the selected one and clears any wreckage. */
  private changeAircraft() {
    const spec = this.state.selected
    this.turnWind()
    this.wreck.reset()
    this.effects.clear()
    this.sim.setAircraft(spec)
    if (this.state.flown !== spec) this.setState({ flown: spec })
    return spec
  }

  /** Sets the wind a flight starts with. Missions keep theirs, so they stay the same each time. */
  private turnWind() {
    const runway = this.state.departure.runways[0]
    this.windStart = this.state.mission
      ? WIND_FROM
      : runway.heading + (Math.random() * 2 - 1) * WIND_SPREAD
    this.windSince = this.time
    // The flight plan picks its runway by this wind before the first frame
    this.windFrom = (this.windStart + 360) % 360
  }

  private placeAtStand() {
    const spec = this.changeAircraft()
    const airport = this.state.departure
    // Airliners park at the terminal, helicopters on the helipad, and everything else in
    // front of the hangars
    const stands = spec.shape.type === 'airliner' ? airport.gates : airport.ramps
    const pad = HELIPADS.find(candidate => candidate.airport === airport.code)
    const stand =
      spec.rotor && pad
        ? { x: pad.x, z: pad.z, heading: (pad.heading * Math.PI) / 180 }
        : stands[Math.floor(stands.length / 2)]
    this.sim.placeOnGround(stand.x, stand.z, stand.heading)
    // The largest aircraft do not fit an airstrip's stand, so they wait on its runway
    if (findCollision(this.sim, this.sceneryTime, this.traffic)) this.placeOnRunway()
    // At the stand everything starts cold and dark
    this.pilot.resetForGround(this.sim, true)
  }

  private fly() {
    // Bombers carry a load in free flight too. A mission loads its own after this.
    this.bombs.load(this.sim.spec.bombBay ?? 0, [])
    this.combat.clear()
    this.rippleHeld = false
    this.pilot.releaseAll()
    this.look.reset()
    this.gpws.reset(this.sim)
    this.storm.reset()
    // Every flight starts at the hour and in the weather picked for it
    this.outside.setTime(this.state.time)
    this.outside.setWeather(this.state.weather)
    this.feel.reset()
    this.switches = null
    this.nav.load(null, this.sim)
    this.sound.start()
    this.sound.settle(this.sim)
    this.liftoffTime = null
    this.sinkRate = 0
    this.touchdownRate = 0
    this.setState({
      status: 'flying',
      skies: [this.state.weather, this.state.weather],
      bombsight: false,
      crash: null,
      crashShown: false,
      arrival: null
    })
  }

  /** Ends the flight: the aircraft breaks apart with a blast on land or a splash at sea. */
  private breakUp(reason: CrashReason) {
    this.pilot.releaseAll()
    this.gpws.alert = null
    this.wreck.start(this.sim, reason, ISLAND_GROUND, this.effects)
    this.sound.crash(Math.min(1, Math.max(0.5, this.effects.shake)), reason === 'water')
    this.setState({ status: 'crashed', crash: reason, crashShown: false })
  }

  /**
   * Trims an aircraft just placed in the air for a steady descent `glide` radians down, or
   * level flight at 0, so it flies on by itself until the pilot takes over.
   */
  private settle(glide: number, flapNotch: number, gearDown: boolean) {
    this.updateWind()
    const hold = this.sim.settleOnPath(glide, flapNotch, gearDown, this.wind)
    Object.assign(this.pilot.controls, { flapNotch, gearDown, ...hold })
  }

  /**
   * Steady wind with gusts and small, slow direction swings. Cloud, rain, storms, and a
   * mission's microburst add rough air, with random gusts advanced by `dt` seconds.
   */
  private updateWind(dt = 0) {
    const t = this.time
    const { mission } = this.state
    // In free flight the wind slowly wanders and freshens over several minutes
    const since = mission ? 0 : t - this.windSince
    this.windFrom = (this.windStart + WIND_WANDER * Math.sin(since * 0.008) + 360) % 360
    this.windSpeed = WIND_SPEEDS[this.state.wind] * (1 + 0.25 * Math.sin(since * 0.013))
    const speed = this.windSpeed
    // Gusts come every few seconds, well away from the slow 15 to 35 second swing in speed
    // and height that a disturbed aircraft settles with, so they never build it up
    const gust = 1 + 0.2 * Math.sin(t * 0.83) + 0.12 * Math.sin(t * 1.9 + 1.7)
    const toward =
      ((this.windFrom + 180) * Math.PI) / 180 +
      0.15 * Math.sin(t * 0.23 + 0.5) +
      0.08 * Math.sin(t * 0.9)
    this.wind.set(
      Math.sin(toward) * speed * gust,
      speed * 0.06 * Math.sin(t * 1.9 + 0.3),
      -Math.cos(toward) * speed * gust
    )
    this.storm.addWind(dt, this.sim, this.outside.now, mission?.microburst ?? null, this.wind)
  }

  private setState(patch: Partial<GameState>) {
    // The logbook is saved whenever a flight stops, rather than every frame
    if (patch.status && patch.status !== 'flying' && this.state.status === 'flying') {
      saveLogbook(this.logbook)
    }
    this.state = { ...this.state, ...patch }
    // A time or weather that was picked applies at once, and the cycle carries on from it
    if (patch.time) this.outside.setTime(patch.time)
    if (patch.weather) {
      this.outside.setWeather(patch.weather)
      this.state.skies = [patch.weather, patch.weather]
    }
    for (const listener of this.stateListeners) listener()
  }
}

/** The settings saved on the last visit, with the aircraft and airports looked up. */
function savedState() {
  const saved = loadSettings()
  const selected = HANGAR.find(spec => spec.id === saved.aircraft) ?? DEFAULT_AIRCRAFT
  const byCode = (code: string | null) => AIRPORTS.find(airport => airport.code === code)
  const departure =
    byCode(saved.departure) ?? AIRPORTS.find(airport => suits(selected, airport)) ?? AIRPORTS[0]
  const target = byCode(saved.destination)
  const destination = target && target !== departure ? target : null
  return {
    camera: saved.camera,
    cameraMotion: saved.cameraMotion,
    passingTime: saved.passingTime,
    passingWeather: saved.passingWeather,
    wind: saved.wind,
    muted: saved.muted,
    coach: saved.coach,
    map: saved.map,
    graphics: saved.graphics,
    frameCap: saved.frameCap,
    controls: saved.controls,
    weather: saved.weather,
    time: saved.time,
    selected,
    airlineChoice: saved.airline,
    airline: saved.airline === 'random' ? randomAirline() : saved.airline,
    departure,
    destination,
    flown: selected
  }
}

export const game = new Game()

/** Subscribes a component to one piece of menu state. */
export function useGame<T>(select: (state: GameState) => T) {
  return useSyncExternalStore(game.subscribe, () => select(game.getState()))
}
