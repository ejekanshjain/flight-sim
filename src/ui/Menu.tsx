import { type ReactNode, useRef, useState } from 'react'
import { game, suits, useGame, WIND_SPEEDS, type WindLevel } from '../game/game'
import { BUTTON_NAMES } from '../game/gamepad'
import { type AircraftSpec, HANGAR, isCommercial, KNOT, stallSpeed } from '../sim/aircraft'
import type { CrashReason } from '../sim/flight-sim'
import { AIRPORTS, type Airport } from '../world/island'
import { AirlinePicker } from './AirlinePicker'
import { CareerPanel } from './Career'
import { Key, KeyText, usePrompts } from './Keys'
import { MissionActions, MissionsPanel } from './Missions'
import { useMenuPad } from './menuPad'
import { SpaceActions, SpacePanel } from './SpaceMenu'
import { FullscreenButton, TOUCH_QUERY, useMedia } from './Touch'
import { FPM_PER_MS, KNOTS_PER_MS } from './telemetry'

const CRASH_REASONS: Record<CrashReason, string> = {
  terrain: 'The aircraft hit the ground.',
  water: 'The aircraft went into the sea.',
  'hard-landing': 'You touched down too hard. Keep the descent under 700 feet per minute.',
  'gear-up':
    'You touched down too hard with the gear up. Press [G] to lower it before landing. With the gear stuck, sink under 600 feet per minute with the wings level.',
  'gear-collapse': 'The landing gear collapsed on rough ground.',
  overspeed:
    'The aircraft stayed far past its never-exceed speed and broke up. Throttle back when OVERSPEED shows. Low down the air is thick: climb before going fast.',
  missile:
    'An enemy missile hit the aircraft. When MISSILE flashes, press [Space] for flares and turn hard across its path.',
  tree: 'The aircraft flew into a tree.',
  building: 'The aircraft flew into a building.',
  balloon: 'The aircraft flew into a hot-air balloon.',
  boat: 'The aircraft flew into a boat.',
  traffic: 'The aircraft collided with another aircraft.'
}

/**
 * Keys and what they do, a group at a time. Keys show as the controller buttons for them when those
 * controls are picked, except in a `keyboard` group.
 */
type ControlGroup = {
  title: string
  rows: [keys: string[], action: string][]
  keyboard?: boolean
}

const KEYBOARD_CONTROLS: ControlGroup[] = [
  {
    title: 'Flying',
    rows: [
      [['↑', '↓'], 'Push the nose down, pull it up. Tap for small moves'],
      [['←', '→'], 'Roll left, roll right'],
      [['A', 'D'], 'Rudder, and steering on the ground'],
      [['Shift'], 'Hold with the above for fine control'],
      [['Q', 'E'], 'Trim nose down, nose up']
    ]
  },
  {
    title: 'Helicopter',
    rows: [
      [['W', 'S'], 'Climb, descend. Let go and it holds the height'],
      [['↑', '↓'], 'Tilt forward to fly ahead, back to slow down'],
      [['←', '→'], 'Slide sideways in a hover, bank to turn at speed'],
      [['A', 'D'], 'Turn on the spot'],
      [['Q', 'E'], 'Speed held hands off: faster, slower, down to a hover']
    ]
  },
  {
    title: 'Autopilot',
    rows: [
      [['Z'], 'Autopilot on: holds heading and altitude'],
      [['X'], 'Autothrottle: holds the speed knob, [W] and [S] set it'],
      [['←', '→'], 'With the autopilot on: heading knob'],
      [['↑', '↓'], 'With the autopilot on: descend or climb, and turn the altitude knob'],
      [['H'], 'Heading mode: fly the heading knob'],
      [['J'], 'Nav mode: fly the flight plan'],
      [['Y'], 'Level change: climb or descend to the altitude knob'],
      [['K'], 'Vertical speed mode. The bracket keys set the rate']
    ]
  },
  {
    title: 'Approach and Landing',
    rows: [
      [['N'], 'Pick the next approach, nearest airport first'],
      [['Shift', 'N'], 'Clear the approach'],
      [
        ['T'],
        'Let the autopilot fly the approach, picking one if needed. Airliners land themselves'
      ]
    ]
  },
  {
    title: 'Engine and Systems',
    rows: [
      [['O'], 'Battery: electrical power on or off'],
      [['U'], 'Fuel pumps on or off'],
      [['I'], 'Start or stop all engines'],
      [['1–6'], 'Start or stop one engine, numbered from the left wing'],
      [['Shift'], "With 1–6: fire that engine's extinguisher, once it is shut down"],
      [['W', 'S'], 'Throttle up, throttle down'],
      [['F', 'V'], 'Flaps down a notch, up a notch'],
      [['G'], 'Raise or lower the landing gear'],
      [['B'], 'Open or close the airbrake'],
      [['R'], 'Reverse thrust, on the ground or in the air'],
      [['Space'], 'Wheel brakes while held. In the air in a fight, drop flares'],
      [[',', '.'], 'Left or right brake, to turn tightly on the ground'],
      [['P'], 'Parking brake. Set it by a fuel truck at any airport to refuel'],
      [['L'], 'Landing lights'],
      [['-'], 'Dump fuel to land lighter: 787, A350, 777-9, Concorde, and F-35A'],
      [['Tab'], 'B-2: open or close the bombsight'],
      [['Enter'], 'Fire a missile, or in the bombsight drop a bomb. Hold over a city for a string']
    ]
  },
  {
    title: 'View',
    rows: [
      [['C'], 'Switch between chase and cockpit view'],
      [
        ['Drag'],
        'Look around with the mouse: circle the aircraft, or turn your head in the cockpit. Double-click to look ahead again'
      ],
      [['Wheel'], 'Zoom the view in or out'],
      [['/'], 'Keep the view on the runway, for the turn onto final. Press again to look ahead'],
      [['M'], 'Enlarge, then hide the map'],
      [['`'], 'Photo mode: freeze the flight, hide the panels, and move a free camera'],
      [['Esc'], 'Pause']
    ]
  }
]

const TOUCH_CONTROLS: ControlGroup = {
  title: 'Touch Screen',
  keyboard: true,
  rows: [
    [['Left'], 'Left stick: throttle and rudder. In the helicopter, climb and turn on the spot'],
    [['Right'], 'Right stick: pitch and roll'],
    [['Start'], 'Battery, fuel pumps, and every engine on in one press'],
    [['Drag'], 'Drag anywhere else to look around. Double-tap to look ahead again'],
    [['Panel'], 'On a phone, show or hide the full instrument panel']
  ]
}

// Named by key, so each row always shows the button that key is really on
const PAD_CONTROLS: ControlGroup[] = [
  {
    title: 'Flying',
    rows: [
      [['R Stick'], 'Pitch and roll: pull back to raise the nose, push forward to lower it'],
      [['L Stick'], 'Throttle up and down, rudder left and right, and steering on the ground'],
      [['Q', 'E'], 'Trim nose down, nose up'],
      [['Space'], 'Wheel brakes while held. In the air in a fight, drop flares'],
      [['G'], 'Raise or lower the landing gear'],
      [['V', 'F'], 'Flaps up a notch, down a notch'],
      [['Enter'], 'Fire a missile, or in the bombsight drop a bomb. Hold over a city for a string']
    ]
  },
  {
    title: 'Helicopter',
    rows: [
      [['L Stick'], 'Climb, descend, and turn on the spot. Let go and it holds the height'],
      [['R Stick'], 'Tilt forward to fly ahead, back to slow down, or sideways to slide'],
      [['Q', 'E'], 'Speed held hands off: faster, slower, down to a hover']
    ]
  },
  {
    title: 'Engine and Systems',
    rows: [
      [['I'], 'Start every engine, with the battery and fuel pumps. Press again to stop them'],
      [['P'], 'Parking brake. Set it by a fuel truck at any airport to refuel'],
      [['R'], 'Reverse thrust, on the ground or in the air'],
      [['B'], 'Open or close the airbrake'],
      [['L'], 'Landing lights'],
      [['-'], 'Dump fuel to land lighter: 787, A350, 777-9, Concorde, and F-35A'],
      [['Tab'], 'B-2: open or close the bombsight'],
      [['1'], 'Start or stop engine 1. Once it is off and on fire, fire its extinguisher'],
      [['2'], 'The same for engine 2'],
      [['3'], 'The same for engine 3'],
      [['4'], 'The same for engine 4']
    ]
  },
  {
    title: 'Autopilot and Landing',
    rows: [
      [['Z'], 'Autopilot on: holds heading and altitude'],
      [['R Stick'], 'With the autopilot on: turn the heading and altitude knobs'],
      [['X'], 'Autothrottle: holds the speed knob, [W] and [S] set it'],
      [['J'], 'Fly the flight plan. Press again to hold the heading'],
      [['Y'], 'Level change: climb or descend to the altitude knob'],
      [['N'], 'Pick the next approach, nearest airport first'],
      [['T'], 'Let the autopilot fly the approach. Airliners land themselves']
    ]
  },
  {
    title: 'View',
    rows: [
      [['C'], 'Switch between chase and cockpit view'],
      [['D-pad'], 'Look around while held'],
      [['/'], 'Keep the view on the runway. Press again to look ahead'],
      [['M'], 'Enlarge, then hide the map'],
      [['Esc'], 'Pause and resume']
    ]
  },
  {
    title: 'Keyboard and Mouse Only',
    keyboard: true,
    rows: [
      [['`'], 'Photo mode'],
      [['H'], 'Heading mode'],
      [['K'], 'Vertical speed mode. The bracket keys set the rate'],
      [['Shift', 'N'], 'Clear the approach'],
      [[',', '.'], 'Left or right brake'],
      [['Wheel'], 'Zoom the view in or out']
    ]
  }
]

/** Straight-line distance between two airports in nautical miles. */
const distanceTo = (from: Airport, to: Airport) =>
  Math.round(Math.hypot(to.x - from.x, to.z - from.z) / 1852)

const WIND_LEVELS: WindLevel[] = ['calm', 'light', 'strong']
const windLabel = (level: WindLevel) =>
  level === 'calm' ? 'Calm' : `${Math.round(WIND_SPEEDS[level] * KNOTS_PER_MS)} knots`

const ON_OFF = [
  ['on', 'On'],
  ['off', 'Off']
] as const

const FOCUS =
  'outline-none focus-visible:ring-2 focus-visible:ring-amber focus-visible:ring-offset-2 focus-visible:ring-offset-paper'

function Action(props: { onClick: () => void; primary?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      data-primary={props.primary}
      onClick={props.onClick}
      className={`${FOCUS} border-ink rounded-sm border-2 px-4 py-2 text-left text-lg font-bold ${
        props.primary ? 'bg-ink text-paper hover:bg-ink/85' : 'text-ink hover:bg-ink/10'
      }`}
    >
      {props.children}
    </button>
  )
}

/** Row of joined buttons where exactly one is pressed. */
function Choice<T extends string>(props: {
  label: string
  value: T
  options: readonly (readonly [T, string])[]
  onChange: (value: T) => void
}) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-32 font-bold">{props.label}</span>
      <div className="flex">
        {props.options.map(([option, text]) => (
          <button
            key={option}
            type="button"
            aria-pressed={props.value === option}
            onClick={() => props.onChange(option)}
            className={`${FOCUS} border-ink hover:bg-ink/10 aria-pressed:bg-ink aria-pressed:text-paper -ml-px border px-3 py-1 first:ml-0 first:rounded-l-sm last:rounded-r-sm`}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  )
}

const points = (list: [number, number][]) => list.map(([x, z]) => `${x},${z}`).join(' ')
/** The same outline on both sides of the centreline. */
const pair = (half: [number, number][]) => [half, half.map(([x, z]): [number, number] => [-x, z])]

/** Plan view of an aircraft drawn from its real proportions, nose up. */
function Silhouette({ spec }: { spec: AircraftSpec }) {
  const { shape } = spec
  const half = spec.wingSpan / 2
  let nose = -7.5
  let tail = 7.5
  const parts: [number, number][][] = []
  if (shape.type === 'airliner' && shape.variant === 'concorde') {
    nose = shape.noseZ
    tail = shape.tailZ
    // Needle nose and slim body, then the ogival delta wing and two nacelles
    parts.push(
      [
        [0, nose],
        [0.9, nose + 7],
        [1.45, nose + 12],
        [1.45, tail - 9],
        [0.3, tail],
        [-0.3, tail],
        [-1.45, tail - 9],
        [-1.45, nose + 12],
        [-0.9, nose + 7]
      ],
      ...pair([
        [1.2, -14],
        [2, -8],
        [3, -2.5],
        [4.3, 3],
        [6, 8.5],
        [8, 13],
        [10, 17],
        [11.6, 20.2],
        [12.8, 22.4],
        [12.8, 25.6],
        [1.2, 26.4]
      ]),
      ...pair([
        [1.8, 7],
        [4.9, 7],
        [4.9, 27.5],
        [1.8, 27.5]
      ])
    )
  } else if (shape.type === 'airliner') {
    nose = shape.noseZ
    tail = shape.tailZ
    const { radius, wing } = shape
    const root = radius * 0.85
    const tailChord = shape.tailSpan * 0.36
    const tailZ = tail - tailChord - radius * 0.9
    parts.push(
      [
        [0, nose],
        [radius * 0.8, nose + radius * 1.3],
        [radius, nose + radius * 3],
        [radius, tail - radius * 6],
        [radius * 0.2, tail],
        [-radius * 0.2, tail],
        [-radius, tail - radius * 6],
        [-radius, nose + radius * 3],
        [-radius * 0.8, nose + radius * 1.3]
      ],
      ...pair([
        [root, wing.rootZ],
        [half, wing.tipZ],
        [half, wing.tipZ + wing.tipChord],
        [root + (half - root) * 0.32, wing.rootZ + wing.rootChord * 0.78],
        [root, wing.rootZ + wing.rootChord]
      ]),
      ...pair([
        [radius * 0.25, tailZ],
        [shape.tailSpan / 2, tailZ + shape.tailSpan * 0.3],
        [shape.tailSpan / 2, tailZ + shape.tailSpan * 0.3 + tailChord * 0.4],
        [radius * 0.25, tailZ + tailChord]
      ]),
      ...shape.engines.flatMap(([x, z]) =>
        pair([
          [x - shape.engineRadius, z],
          [x + shape.engineRadius, z],
          [x + shape.engineRadius * 0.8, z + shape.engineLength],
          [x - shape.engineRadius * 0.8, z + shape.engineLength]
        ])
      )
    )
  } else if (shape.type === 'bomber' || shape.type === 'shuttle') {
    // One flying wing: the right half's outline, then the left half's mirrored back to the nose
    nose = shape.outline[0][1]
    tail = Math.max(...shape.outline.map(([, z]) => z))
    parts.push([
      ...shape.outline,
      ...shape.outline
        .slice(1, -1)
        .map(([x, z]): [number, number] => [-x, z])
        .reverse()
    ])
  } else if (shape.type === 'fighter' && shape.variant === 'f22') {
    nose = -9.2
    tail = 9.3
    // Long body, diamond wing, and the tailplane tucked in behind it
    parts.push(
      [
        [0, nose],
        [0.8, -5.6],
        [1.8, -1],
        [1.8, 7],
        [1.1, tail],
        [-1.1, tail],
        [-1.8, 7],
        [-1.8, -1],
        [-0.8, -5.6]
      ],
      ...pair([
        [1.6, -1.5],
        [half, 3.16],
        [half, 4],
        [1.6, 6.4]
      ]),
      ...pair([
        [1.3, 6.4],
        [4.42, 8.2],
        [4.42, 9],
        [1.3, 9.1]
      ])
    )
  } else if (shape.type === 'fighter') {
    const wide = 1.6
    parts.push(
      [
        [0, -7.5],
        [0.6, -4.6],
        [wide, -1],
        [wide, 5.5],
        [0.6, 7.5],
        [-0.6, 7.5],
        [-wide, 5.5],
        [-wide, -1],
        [-0.6, -4.6]
      ],
      ...pair([
        [wide * 0.8, -1],
        [half, 2.4],
        [half, 3.4],
        [wide * 0.8, 3.6]
      ]),
      ...pair([
        [0.7, 5.3],
        [half * 0.62, 6.6],
        [half * 0.62, 7.3],
        [0.7, 7.1]
      ])
    )
  } else if (shape.type === 'helicopter') {
    const { rotor } = spec
    nose = -7.6
    tail = rotor ? rotor.tailHub.z + rotor.tailRadius : 10
    // Cabin and tail boom, the stabilator, then the four main blades crossed over the cabin
    parts.push(
      [
        [0, nose],
        [0.8, -7.1],
        [1.15, -6.2],
        [1.18, 1.8],
        [0.6, 4.5],
        [0.3, 10],
        [-0.3, 10],
        [-0.6, 4.5],
        [-1.18, 1.8],
        [-1.15, -6.2],
        [-0.8, -7.1]
      ],
      [
        [-2.19, 9.1],
        [2.19, 9.1],
        [2.19, 9.9],
        [-2.19, 9.9]
      ]
    )
    if (rotor) {
      const { x, z } = rotor.tailHub
      parts.push([
        [x, z - rotor.tailRadius],
        [x + 0.25, z - rotor.tailRadius],
        [x + 0.25, z + rotor.tailRadius],
        [x, z + rotor.tailRadius]
      ])
      for (let i = 0; i < rotor.blades; i++) {
        const angle = Math.PI / 4 + (i * Math.PI * 2) / rotor.blades
        const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
        // `r` metres out along the blade, `w` metres across it
        const at = (r: number, w: number): [number, number] => [
          rotor.hub.x + cos * r - sin * w,
          rotor.hub.z + sin * r + cos * w
        ]
        parts.push([at(0, -0.35), at(rotor.radius, -0.35), at(rotor.radius, 0.35), at(0, 0.35)])
      }
    }
  } else {
    nose = shape.noseZ
    tail = shape.tailZ
    const radius = shape.cabinRadius
    parts.push(
      [
        [-radius * 0.7, nose],
        [radius * 0.7, nose],
        [radius, nose + 1],
        [radius, 0.6],
        [0.14, tail],
        [-0.14, tail],
        [-radius, 0.6],
        [-radius, nose + 1]
      ],
      [
        [-half, -0.6],
        [half, -0.6],
        [half, spec.chord - 0.6],
        [-half, spec.chord - 0.6]
      ],
      [
        [-shape.tailSpan / 2, tail - 1],
        [shape.tailSpan / 2, tail - 1],
        [shape.tailSpan / 2, tail - 0.1],
        [-shape.tailSpan / 2, tail - 0.1]
      ],
      [
        [-shape.propRadius, nose - 0.25],
        [shape.propRadius, nose - 0.25],
        [shape.propRadius, nose - 0.1],
        [-shape.propRadius, nose - 0.1]
      ]
    )
  }
  const size = Math.max(spec.wingSpan, tail - nose) * 1.06
  return (
    <svg
      viewBox={`${-size / 2} ${(nose + tail) / 2 - size / 2} ${size} ${size}`}
      className="mx-auto size-16"
      fill="currentColor"
      aria-hidden="true"
    >
      {parts.map(part => (
        <polygon key={points(part)} points={points(part)} />
      ))}
    </svg>
  )
}

/** One card per aircraft in the hangar, each with its plan view. */
function AircraftPicker({ selected }: { selected: AircraftSpec }) {
  return (
    <fieldset className="mt-5">
      <legend className="sr-only">Aircraft</legend>
      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
        {HANGAR.map(spec => (
          <button
            key={spec.id}
            type="button"
            aria-pressed={selected === spec}
            onClick={() => game.selectAircraft(spec.id)}
            className={`${FOCUS} border-ink hover:bg-ink/10 aria-pressed:bg-ink aria-pressed:text-paper rounded-sm border px-1 pt-2 pb-1.5 text-center leading-tight font-bold`}
          >
            <Silhouette spec={spec} />
            <span className="mt-1 block">{spec.label}</span>
          </button>
        ))}
      </div>
    </fieldset>
  )
}

/** Circle (B on Xbox): resumes a paused flight, or leaves a mission that is over. */
/** A line under the heading after a spaceflight ends well, by its headline. */
const SPACE_SUMMARY: Record<string, string> = {
  Docked: 'The hooks close and Dragon is fast to the station. Welcome aboard.',
  'In Orbit': 'Falcon 9 has put Dragon in orbit. The station waits above.',
  Splashdown: 'Dragon bobs on the sea under its parachutes, and the recovery ship turns toward it.',
  'Booster Landed': 'The first stage stands on the barge, ready to fly again.'
}

function goBack() {
  const { status, mission, mode } = game.getState()
  if (status === 'paused') game.resume()
  else if (mode === 'space') game.leaveSpace()
  else if (mission) game.leaveMission()
}

/** How the controller works the menus, in a line under the heading. */
function MenuPadHelp({ lists, back }: { lists: boolean; back: string | null }) {
  const prompts = usePrompts()
  const [select, cancel] = BUTTON_NAMES[prompts === 'keyboard' ? 'ps5' : prompts]
  return (
    <p className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-sm">
      {[
        '[D-pad] Move',
        `[${select}] Select`,
        lists && '[D-pad ←] [D-pad →] Change a list',
        '[R Stick] Scroll',
        back && `[${cancel}] ${back}`
      ].map(
        line =>
          line && (
            <span key={line}>
              <KeyText text={line} />
            </span>
          )
      )}
    </p>
  )
}

/** Warns when a picked runway is shorter than the aircraft needs. The pilot may still use it. */
function RunwayAdvice(props: {
  spec: AircraftSpec
  departure: Airport
  destination: Airport | null
}) {
  const { spec, departure, destination } = props
  const short = [departure, destination].filter(
    airport => airport !== null && !suits(spec, airport)
  )
  if (short.length === 0) return null
  return (
    <p
      role="status"
      className="border-amber bg-amber/15 mt-3 rounded-sm border-2 px-3 py-2 text-sm"
    >
      <strong>Not recommended:</strong> the {spec.label} needs about{' '}
      {spec.runwayNeeded.toLocaleString('en')} m of runway at full weight.{' '}
      {short.map(airport => airport?.name).join(' and ')} {short.length > 1 ? 'have' : 'has'} less.
      You can still fly it.
    </p>
  )
}

/** Start, pause, crash, and arrival screens, styled as a pilot's kneeboard card. */
export function Menu() {
  const status = useGame(state => state.status)
  const crash = useGame(state => state.crash)
  const crashShown = useGame(state => state.crashShown)
  const selected = useGame(state => state.selected)
  const flown = useGame(state => state.flown)
  const departure = useGame(state => state.departure)
  const destination = useGame(state => state.destination)
  const arrival = useGame(state => state.arrival)
  const mission = useGame(state => state.mission)
  const result = useGame(state => state.missionResult)
  const softwareGraphics = useGame(state => state.softwareGraphics)
  const [mode, setMode] = useState<'free' | 'career' | 'missions' | 'space'>('free')
  const space = useGame(state => state.mode === 'space')
  const spaceResult = useGame(state => state.spaceResult)
  const touch = useMedia(TOUCH_QUERY)
  const pad = usePrompts() !== 'keyboard'
  const root = useRef<HTMLDivElement>(null)
  // The crash plays out in full view before the card covers it
  const shown = status !== 'flying' && (status !== 'crashed' || crashShown)
  useMenuPad(root, shown, goBack)
  if (!shown) return null

  const heading = {
    menu: 'Flight Simulator',
    paused: 'Paused',
    crashed: mission ? 'Mission Failed' : 'Flight Ended',
    arrived: 'Flight Complete',
    finished: result?.passed ? 'Mission Complete' : 'Mission Failed',
    flying: ''
  }[status]
  let summary = CRASH_REASONS[crash ?? 'terrain']
  if (status === 'menu') {
    summary =
      'Sixteen real aircraft, from a Cessna to the Space Shuttle and a Black Hawk helicopter, nine islands, and twelve airports. Fly free, build a career, take on a mission, or dock with the space station.'
  } else if (status === 'paused') {
    summary = 'The aircraft holds its position until you resume.'
  } else if (status === 'finished' && result) {
    if (!result.passed) summary = result.reason
    else if (result.touchdown === undefined) summary = 'Every step done. Well flown.'
    else summary = `Every step done, with a touchdown at ${result.touchdown} ft/min. Well flown.`
  } else if (status === 'arrived' && arrival) {
    const minutes = Math.max(1, Math.round(arrival.flightSeconds / 60))
    const rate = Math.round((arrival.touchdownRate * FPM_PER_MS) / 10) * 10
    // A touchdown under 200 ft/min is a smooth one, over 500 a hard one
    const landing = rate < 200 ? 'a smooth' : rate < 500 ? 'a firm' : 'a hard'
    summary = `Parked at ${arrival.airport.name} after ${minutes} min in the air, with ${landing} touchdown at ${rate} ft/min.`
  }
  if (space) {
    summary = 'The flight holds still until you resume.'
    if (status === 'finished' && spaceResult) {
      summary = spaceResult.success
        ? (SPACE_SUMMARY[spaceResult.headline] ?? '')
        : spaceResult.reason
    }
  }
  const choosing = status !== 'paused'

  return (
    <div
      ref={root}
      className="bg-ink/45 absolute inset-0 grid place-items-center overflow-y-auto p-4"
      onPointerDown={event => {
        delete event.currentTarget.dataset.pad
      }}
    >
      <section className="bg-paper text-ink shadow-ink/60 relative w-full max-w-5xl rounded-md px-8 pt-9 pb-7 shadow-2xl">
        {/* Kneeboard clip */}
        <div className="bg-panel ring-panel-edge absolute -top-3 left-1/2 h-8 w-40 -translate-x-1/2 rounded-sm shadow-md ring-1" />
        <header className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
          <h1 className="text-4xl leading-none font-bold tracking-tight">
            {space && status === 'finished'
              ? spaceResult?.success
                ? spaceResult.headline
                : 'Flight Failed'
              : heading}
          </h1>
          <p className="max-w-prose flex-1 text-lg leading-snug">
            <KeyText text={summary} />
          </p>
          {touch && (
            <FullscreenButton
              className={`${FOCUS} border-ink hover:bg-ink/10 rounded-sm border-2 px-3 py-1 font-bold`}
            />
          )}
        </header>
        {softwareGraphics && (
          <p role="alert" className="border-amber bg-amber/15 mt-4 rounded-sm border-2 px-3 py-2">
            <strong>Your browser is drawing the game without your graphics card.</strong> This makes
            it slow and hot. Turn on hardware acceleration in your browser settings, then restart
            the browser.
          </p>
        )}
        {pad && (
          <MenuPadHelp
            lists={mode === 'free' && choosing && !mission}
            back={status === 'paused' ? 'Resume' : mission || space ? 'Back to the Menu' : null}
          />
        )}
        {space ? (
          <div className="mt-5 max-w-md">
            <SpaceActions />
          </div>
        ) : mission ? (
          <div className="mt-5 grid gap-8 md:grid-cols-[5fr_6fr]">
            <MissionActions mission={mission} />
            <ReferenceTabs />
          </div>
        ) : (
          <>
            {status !== 'paused' && (
              <div role="tablist" className="mt-5 flex gap-2">
                {(
                  [
                    ['free', 'Free Flight'],
                    ['career', 'Career'],
                    ['missions', 'Missions'],
                    ['space', 'Space']
                  ] as const
                ).map(([name, label]) => (
                  <button
                    key={name}
                    type="button"
                    role="tab"
                    aria-selected={mode === name}
                    onClick={() => setMode(name)}
                    className={`${FOCUS} border-ink hover:bg-ink/10 aria-selected:bg-ink aria-selected:text-paper rounded-sm border-2 px-5 py-1.5 text-xl font-bold`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            {mode === 'space' && status !== 'paused' ? (
              <SpacePanel />
            ) : mode === 'career' && status !== 'paused' ? (
              <CareerPanel />
            ) : mode === 'missions' && status !== 'paused' ? (
              <MissionsPanel />
            ) : (
              <>
                {choosing && <AircraftPicker selected={selected} />}
                {isCommercial(choosing ? selected : flown) && <AirlinePicker />}
                <div className="mt-5 grid gap-8 md:grid-cols-[5fr_6fr]">
                  <div className="flex flex-col gap-4">
                    {choosing && (
                      <div>
                        <h2 className="text-xl leading-tight font-bold">{selected.name}</h2>
                        <p className="mt-1 leading-snug">
                          {selected.role}. {selected.description}
                        </p>
                        <dl className="border-ink/25 mt-3 grid grid-cols-4 gap-2 border-y py-2 text-sm">
                          {(
                            [
                              ['Power', selected.stats.power],
                              ['Top speed', `${selected.stats.topSpeed} kt`],
                              selected.rotor
                                ? ['Climb', `${selected.stats.climb.toLocaleString('en')} ft/min`]
                                : [
                                    'Stall',
                                    `${Math.round(stallSpeed(selected, selected.mass, 1) / KNOT)} kt`
                                  ],
                              selected.rotor
                                ? ['Rotor', `${Math.round(selected.rotor.radius * 2)} m`]
                                : ['Wingspan', `${Math.round(selected.wingSpan)} m`]
                            ] as const
                          ).map(([label, value]) => (
                            <div key={label}>
                              <dt className="opacity-65">{label}</dt>
                              <dd className="font-bold tabular-nums">{value}</dd>
                            </div>
                          ))}
                        </dl>
                        <label className="mt-3 flex items-center gap-3">
                          <span className="w-10 font-bold">From</span>
                          <select
                            value={departure.name}
                            onChange={event => game.selectDeparture(event.target.value)}
                            className={`${FOCUS} border-ink bg-paper min-w-0 flex-1 rounded-sm border px-2 py-1.5`}
                          >
                            {AIRPORTS.map(airport => (
                              <option key={airport.name} value={airport.name}>
                                {airport.name}, {airport.runways[0].length.toLocaleString('en')} m
                                runway
                                {suits(selected, airport) ? '' : ' (short)'}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="mt-2 flex items-center gap-3">
                          <span className="w-10 font-bold">To</span>
                          <select
                            value={destination?.name ?? ''}
                            onChange={event => game.selectDestination(event.target.value || null)}
                            className={`${FOCUS} border-ink bg-paper min-w-0 flex-1 rounded-sm border px-2 py-1.5`}
                          >
                            <option value="">No flight plan</option>
                            {AIRPORTS.filter(airport => airport !== departure).map(airport => (
                              <option key={airport.name} value={airport.name}>
                                {airport.name}, {distanceTo(departure, airport)} NM
                                {suits(selected, airport) ? '' : ' (short)'}
                              </option>
                            ))}
                          </select>
                        </label>
                        <RunwayAdvice
                          spec={selected}
                          departure={departure}
                          destination={destination}
                        />
                      </div>
                    )}
                    <div className="flex flex-col gap-2">
                      {choosing && (
                        <Action onClick={game.shuffle}>Random Aircraft and Airport</Action>
                      )}
                      {status === 'paused' && (
                        <Action primary onClick={game.resume}>
                          Resume Flight
                        </Action>
                      )}
                      <Action primary={choosing} onClick={game.startAtStand}>
                        {selected.shape.type === 'airliner'
                          ? 'Start at the Gate'
                          : selected.rotor
                            ? 'Start at the Helipad'
                            : 'Start at the Hangar'}
                      </Action>
                      <div className="grid grid-cols-2 gap-2">
                        <Action onClick={game.startOnRunway}>On the Runway</Action>
                        <Action onClick={game.startInAir}>In the Air</Action>
                      </div>
                      {status === 'paused' && (
                        <Action onClick={game.backToMenu}>Back to the Menu</Action>
                      )}
                    </div>
                  </div>

                  <ReferenceTabs />
                </div>
              </>
            )}
          </>
        )}
      </section>
    </div>
  )
}

/** Controls and settings, side by side with the flight choices. */
function ReferenceTabs() {
  const wind = useGame(state => state.wind)
  const muted = useGame(state => state.muted)
  const coach = useGame(state => state.coach)
  const graphics = useGame(state => state.graphics)
  const frameCap = useGame(state => state.frameCap)
  const weather = useGame(state => state.weather)
  const time = useGame(state => state.time)
  const passingTime = useGame(state => state.passingTime)
  const passingWeather = useGame(state => state.passingWeather)
  const cameraMotion = useGame(state => state.cameraMotion)
  const controls = useGame(state => state.controls)
  const pad = usePrompts() !== 'keyboard'
  const groups = pad ? PAD_CONTROLS : [...KEYBOARD_CONTROLS, TOUCH_CONTROLS]
  const [tab, setTab] = useState<'controls' | 'settings'>('controls')
  return (
    <div>
      <div role="tablist" className="border-ink flex gap-1 border-b-2">
        {(['controls', 'settings'] as const).map(name => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={tab === name}
            onClick={() => setTab(name)}
            className={`${FOCUS} hover:bg-ink/10 aria-selected:bg-ink aria-selected:text-paper rounded-t-sm px-4 py-1 text-lg font-bold capitalize`}
          >
            {name}
          </button>
        ))}
      </div>
      {tab === 'controls' ? (
        <div role="tabpanel" className="mt-3 columns-2 gap-6 text-sm">
          {groups.map(group => (
            <div key={group.title} className="mb-3 break-inside-avoid">
              <h3 className="font-bold">{group.title}</h3>
              <dl
                data-wide={pad && !group.keyboard}
                className="mt-1 grid grid-cols-[3.4rem_1fr] gap-x-2 gap-y-0.5 data-[wide=true]:grid-cols-[auto_1fr]"
              >
                {group.rows.map(([keys, action]) => (
                  <div key={action} className="col-span-2 grid grid-cols-subgrid items-baseline">
                    <dt className="flex gap-0.5">
                      {keys.map(key => (
                        <Key key={key} keyboard={group.keyboard}>
                          {key}
                        </Key>
                      ))}
                    </dt>
                    <dd className="leading-snug">
                      <KeyText text={action} />
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      ) : (
        <div role="tabpanel" className="mt-4 flex flex-col gap-3">
          <Choice
            label="Controls"
            value={controls}
            options={[
              ['auto', 'Auto'],
              ['keyboard', 'Keyboard'],
              ['ps5', 'PS5 Controller'],
              ['xbox', 'Xbox Controller']
            ]}
            onChange={game.setControls}
          />
          <p className="text-sm leading-snug opacity-75">
            Every step, hint, and help page names these controls. Auto shows the buttons of
            whichever controller is connected.
          </p>
          <Choice
            label="Wind"
            value={wind}
            options={WIND_LEVELS.map(level => [level, windLabel(level)] as const)}
            onChange={game.setWind}
          />
          <Choice
            label="Weather"
            value={weather}
            options={[
              ['clear', 'Clear'],
              ['cloudy', 'Low Cloud'],
              ['rain', 'Rain'],
              ['fog', 'Fog'],
              ['storm', 'Storm']
            ]}
            onChange={game.setWeather}
          />
          <Choice
            label="Time"
            value={time}
            options={[
              ['morning', 'Morning'],
              ['noon', 'Midday'],
              ['evening', 'Sunset'],
              ['night', 'Night']
            ]}
            onChange={game.setTime}
          />
          <Choice
            label="Day Cycle"
            value={passingTime ? 'on' : 'off'}
            options={ON_OFF}
            onChange={value => game.setPassingTime(value === 'on')}
          />
          <Choice
            label="Weather Cycle"
            value={passingWeather ? 'on' : 'off'}
            options={ON_OFF}
            onChange={value => game.setPassingWeather(value === 'on')}
          />
          <p className="text-sm leading-snug opacity-75">
            In free flight, a full day passes in 48 minutes and the weather changes every few
            minutes. Each flight starts with the time and weather picked above. Missions keep their
            own.
          </p>
          <Choice
            label="Camera Motion"
            value={cameraMotion ? 'on' : 'off'}
            options={ON_OFF}
            onChange={value => game.setCameraMotion(value === 'on')}
          />
          <p className="text-sm leading-snug opacity-75">
            The view leans into turns, widens with speed, and shakes near a stall. Turn it off if it
            makes you queasy.
          </p>
          <Choice
            label="Sound"
            value={muted ? 'off' : 'on'}
            options={[
              ['on', 'On'],
              ['off', 'Off']
            ]}
            onChange={value => {
              if ((value === 'off') !== muted) game.toggleMuted()
            }}
          />
          <Choice
            label="Landing Coach"
            value={coach ? 'on' : 'off'}
            options={[
              ['on', 'On'],
              ['off', 'Off']
            ]}
            onChange={value => game.setCoach(value === 'on')}
          />
          <p className="text-sm leading-snug opacity-75">
            The landing coach suggests what to press on the final approach. Every setting is kept
            for your next visit.
          </p>
          <h3 className="border-ink/25 mt-1 border-t pt-3 font-bold">Graphics</h3>
          <Choice
            label="Preset"
            value={graphics.preset}
            options={[
              ['low', 'Low'],
              ['medium', 'Medium'],
              ['high', 'High'],
              ['ultra', 'Ultra'],
              ...(graphics.preset === 'custom' ? [['custom', 'Custom'] as const] : [])
            ]}
            onChange={preset => {
              if (preset !== 'custom') game.setGraphicsPreset(preset)
            }}
          />
          <Choice
            label="Shadows"
            value={graphics.shadows}
            options={[
              ['off', 'Off'],
              ['on', 'On'],
              ['sharp', 'Sharp']
            ]}
            onChange={shadows => game.setGraphics({ shadows })}
          />
          <Choice
            label="Trees"
            value={graphics.trees}
            options={[
              ['fewer', 'Fewer'],
              ['normal', 'Normal'],
              ['more', 'Dense']
            ]}
            onChange={trees => game.setGraphics({ trees })}
          />
          <Choice
            label="Ground"
            value={graphics.ground ? 'detailed' : 'plain'}
            options={[
              ['plain', 'Plain'],
              ['detailed', 'Detailed']
            ]}
            onChange={ground => game.setGraphics({ ground: ground === 'detailed' })}
          />
          <Choice
            label="Clouds"
            value={graphics.clouds}
            options={[
              ['simple', 'Simple'],
              ['full', 'Full']
            ]}
            onChange={clouds => game.setGraphics({ clouds })}
          />
          <Choice
            label="Glow"
            value={graphics.glow ? 'on' : 'off'}
            options={[
              ['off', 'Off'],
              ['on', 'On']
            ]}
            onChange={glow => game.setGraphics({ glow: glow === 'on' })}
          />
          <Choice
            label="Resolution"
            value={graphics.sharp ? 'full' : 'standard'}
            options={[
              ['standard', 'Standard'],
              ['full', 'Full']
            ]}
            onChange={sharp => game.setGraphics({ sharp: sharp === 'full' })}
          />
          <Choice
            label="Frame Rate"
            value={frameCap}
            options={[
              ['capped', 'Capped'],
              ['thirty', 'Up to 30'],
              ['unlimited', 'Unlimited']
            ]}
            onChange={game.setFrameCap}
          />
          <p className="text-sm leading-snug opacity-75">
            Lower settings run faster on older computers. Capped draws every refresh of a screen up
            to 100 Hz, and every second to fourth refresh of a faster one, which keeps it cooler and
            quieter. Up to 30 draws at most 30 frames a second, in step with the screen: 30 on a 60
            Hz screen and 25 on a 75 Hz one. The frame rate shows in the top bar while you fly.
          </p>
        </div>
      )}
    </div>
  )
}
