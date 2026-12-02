import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { Vector3 } from 'three'
import { game, useGame } from '../game/game'
import { BUTTON_NAMES, SPACE_BUTTON_KEYS } from '../game/gamepad'
import { CAPTURE, DOCKING_RANGE } from '../space/flight'
import { apsides, PLANET_RADIUS } from '../space/orbit'
import { ascentPitch } from '../space/planner'
import { BARGE, planetToMap } from '../space/site'
import { FIRST_STAGE, LANDING_BOOSTER, SECOND_STAGE, type Stack } from '../space/vehicles'
import { Key, KeyText, usePrompts } from './Keys'
import { type MarkerName, markers } from './spaceMarkers'
import { PHONE_QUERY, Stick, TOUCH_QUERY, TouchButton, TouchMenu, useMedia } from './Touch'
import { setText } from './telemetry'

/** Runs `update` after every frame, for figures that change too fast for React. */
function useEachFrame(update: () => void) {
  useEffect(() => game.onFrame(update), [update])
}

/** A figure with its sign, where one too small to show reads as plain zero. */
function signed(value: number, digits: number) {
  const shown = Math.abs(value).toFixed(digits)
  if (Number(shown) === 0) return ` ${shown}`
  return `${value > 0 ? '+' : '−'}${shown}`
}

/** Seconds as minutes and seconds, with hours in front once there are some. */
function clock(seconds: number) {
  const whole = Math.max(0, Math.round(seconds))
  const hours = Math.floor(whole / 3600)
  const minutes = String(Math.floor((whole % 3600) / 60)).padStart(hours ? 2 : 1, '0')
  return `${hours ? `${hours}:` : ''}${minutes}:${String(whole % 60).padStart(2, '0')}`
}

const km = (metres: number) =>
  Number.isFinite(metres) ? `${(metres / 1000).toFixed(1)} km` : 'Escape'
const percent = (share: number) => `${Math.round(share * 100)}%`
const up = new Vector3()
const scratch = new Vector3()
const map = new Vector3()

/** Height, speed, the orbit's low and high points, the mission clock, and time speed-up. */
function OrbitReadouts() {
  const refs = useRef<(HTMLSpanElement | null)[]>([])
  useEachFrame(
    useCallback(() => {
      const flight = game.space
      const { periapsis, apoapsis } = apsides(flight.position, flight.velocity)
      const values = [
        km(flight.altitude),
        `${Math.round(flight.velocity.length()).toLocaleString('en')} m/s`,
        periapsis < -PLANET_RADIUS * 0.5 ? '—' : km(periapsis),
        km(apoapsis),
        `T+${clock(flight.time)}`,
        `×${flight.warp}`
      ]
      values.forEach((value, index) => {
        setText(refs.current[index], value)
      })
      const warp = refs.current[5]
      if (warp) warp.dataset.on = String(flight.warp > 1)
    }, [])
  )
  const labels = ['Height', 'Speed', 'Orbit low', 'Orbit high', 'Clock', 'Time']
  return (
    <div className="bg-ink/75 text-marking flex gap-4 rounded-b-md px-5 py-1.5 text-sm backdrop-blur-sm">
      {labels.map((label, index) => (
        <div key={label} className="flex flex-col items-center leading-tight">
          <span className="text-xs opacity-70">{label}</span>
          <span
            ref={span => {
              refs.current[index] = span
            }}
            className="data-[on=true]:text-amber font-mono font-bold tabular-nums"
          />
        </div>
      ))}
    </div>
  )
}

type Row = { label: string; value: string; on?: boolean }

/** A panel of figures that update every frame. A row marked `on` turns amber. */
function Figures(props: { title: string; read: () => Row[]; note?: ReactNode }) {
  const list = useRef<HTMLDListElement>(null)
  const { read } = props
  const [count, setCount] = useState(() => read().length)
  useEachFrame(
    useCallback(() => {
      const rows = read()
      if (rows.length !== count) {
        setCount(rows.length)
        return
      }
      const items = list.current?.children
      if (!items) return
      rows.forEach((row, index) => {
        const item = items[index] as HTMLElement | undefined
        if (!item) return
        setText(item.firstElementChild, row.label)
        setText(item.lastElementChild, row.value)
        item.dataset.on = String(Boolean(row.on))
      })
    }, [read, count])
  )
  return (
    <div className="bg-ink/80 text-marking w-72 rounded-md px-4 py-3 text-sm shadow-lg backdrop-blur-sm">
      <h2 className="mb-1 font-bold">{props.title}</h2>
      {props.note}
      <dl ref={list}>
        {Array.from({ length: count }, (_, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the rows keep their places
          <div key={index} className="data-[on=true]:text-amber flex justify-between gap-3">
            <dt className="opacity-80" />
            <dd className="font-mono tabular-nums" />
          </div>
        ))}
      </dl>
    </div>
  )
}

/** The rocket on its way up: throttle, propellant, pitch against the guide, and the air. */
function rocketRows(): Row[] {
  const flight = game.space
  const left = flight.engine?.left ?? 0
  const stage = flight.stack === 'full' ? FIRST_STAGE : SECOND_STAGE
  up.copy(flight.position).normalize()
  scratch.set(0, 0, -1).applyQuaternion(flight.quaternion)
  const pitch = (Math.asin(Math.max(-1, Math.min(1, scratch.dot(up)))) * 180) / Math.PI
  const guide = ascentPitch(flight)
  const climb = flight.velocity.dot(up)
  const weight = flight.mass * 9.81
  return [
    { label: 'Stage', value: flight.stack === 'full' ? 'First' : 'Second' },
    { label: 'Throttle', value: percent(flight.throttle) },
    {
      label: 'Propellant',
      value: percent(left / stage.propellant),
      on: left < stage.propellant * 0.1
    },
    {
      label: 'Pitch',
      value: `${pitch.toFixed(1)}°`,
      on: Math.abs(pitch - guide) > 5 && !flight.clamped
    },
    { label: 'Pitch guide', value: `${guide.toFixed(1)}°` },
    { label: 'Climb', value: `${signed(climb, 0)} m/s` },
    {
      label: 'Air push',
      value: `${(flight.pressure / 1000).toFixed(1)} kPa`,
      on: flight.pressure > 25_000
    },
    { label: 'Load', value: `${flight.load.toFixed(1)} g` },
    { label: 'Thrust/weight', value: (flight.firing.thrust / weight).toFixed(2) }
  ]
}

/** The booster coming down: height over the deck, sinking, drift, and where the barge is. */
function boosterRows(): Row[] {
  const flight = game.space
  planetToMap(flight.position, map)
  up.copy(flight.position).normalize()
  const sinking = -flight.velocity.dot(up)
  const drift = scratch.copy(flight.velocity).addScaledVector(up, sinking).length()
  const east = BARGE.x - map.x
  const north = map.z - BARGE.z
  const height = map.y - BARGE.deck - 22
  const barge = `${Math.round(Math.abs(east))} m ${east >= 0 ? 'E' : 'W'}, ${Math.round(Math.abs(north))} m ${north >= 0 ? 'N' : 'S'}`
  return [
    { label: 'Height', value: `${Math.round(height)} m` },
    { label: 'Sinking', value: `${sinking.toFixed(1)} m/s`, on: height < 100 && sinking > 6 },
    { label: 'Drift', value: `${drift.toFixed(1)} m/s`, on: height < 100 && drift > 3 },
    { label: 'Barge', value: barge },
    { label: 'Throttle', value: percent(flight.throttle) },
    {
      label: 'Propellant',
      value: percent(flight.tanks.booster / LANDING_BOOSTER.propellant),
      on: flight.tanks.booster < 800
    },
    { label: 'Legs', value: flight.legs ? 'Down' : 'Up', on: !flight.legs && height < 1500 }
  ]
}

const POINTING: Record<string, string> = {
  off: 'Free',
  burn: 'Burn',
  prograde: 'Prograde',
  retrograde: 'Retrograde',
  target: 'Station'
}

const CHUTES: Record<string, string> = { stowed: 'Stowed', drogue: 'Drogues', main: 'Mains' }

/** Dragon away from the station: the next burn or the close-in cue, and coming home. */
function dragonRows(): Row[] {
  const flight = game.space
  const plan = flight.plan
  const rows: Row[] = []
  if (plan?.burn) {
    const later = plan.burn.inSeconds > 0
    rows.push(
      { label: 'Burn', value: `${plan.burn.deltaV.toFixed(1)} m/s` },
      {
        label: later ? 'Starts in' : 'Start',
        value: later ? clock(plan.burn.inSeconds) : 'Now',
        on: !later
      }
    )
  }
  if (plan?.cue) {
    scratch.copy(plan.cue).applyQuaternion(flight.quaternion.clone().invert())
    rows.push(
      { label: 'Cue forward', value: `${signed(-scratch.z, 2)} m/s` },
      { label: 'Cue right', value: `${signed(scratch.x, 2)} m/s` },
      { label: 'Cue up', value: `${signed(scratch.y, 2)} m/s` }
    )
  }
  if (flight.scenario.kind === 'return') {
    rows.push(
      { label: 'Heat', value: `${flight.heat.toFixed(2)} W/cm²` },
      { label: 'Load', value: `${flight.load.toFixed(1)} g`, on: flight.load > 4.5 },
      { label: 'Parachutes', value: CHUTES[flight.chutes] }
    )
    if (plan?.splash) {
      const { east, north } = plan.splash
      const past = east >= 0 ? 'past the ship' : 'short of it'
      rows.push({ label: 'Splashdown', value: `${km(Math.hypot(east, north))} ${past}` })
    }
  } else {
    rows.push({ label: 'Station', value: km(flight.offset(scratch).length()) })
  }
  rows.push(
    { label: 'Pointing', value: POINTING[flight.assist] },
    { label: 'Rotation hold', value: flight.hold ? 'On' : 'Off', on: !flight.hold },
    {
      label: 'Thruster propellant',
      value: `${Math.round(flight.propellant)} kg`,
      on: flight.propellant < flight.scenario.propellant * 0.2
    }
  )
  return rows
}

/** Dragon near the port: distance, closing speed, how far off line, and the angles. */
function dockingRows(): Row[] {
  const flight = game.space
  const a = flight.alignment
  const near = a.range < 5
  return [
    { label: 'Range', value: `${a.range.toFixed(a.range < 10 ? 2 : 1)} m` },
    {
      label: 'Closing',
      value: `${signed(a.closing, 3)} m/s`,
      on: near && a.closing > CAPTURE.speed
    },
    {
      label: 'Right',
      value: `${signed(a.right, 2)} m  ${signed(a.rightRate, 3)}`,
      on: near && Math.abs(a.right) > CAPTURE.offset
    },
    {
      label: 'Up',
      value: `${signed(a.up, 2)} m  ${signed(a.upRate, 3)}`,
      on: near && Math.abs(a.up) > CAPTURE.offset
    },
    {
      label: 'Pitch',
      value: `${signed(a.pitch, 1)}°  ${signed(a.pitchRate, 2)}`,
      on: Math.abs(a.pitch) > CAPTURE.angle
    },
    {
      label: 'Yaw',
      value: `${signed(a.yaw, 1)}°  ${signed(a.yawRate, 2)}`,
      on: Math.abs(a.yaw) > CAPTURE.angle
    },
    {
      label: 'Roll',
      value: `${signed(a.roll, 1)}°  ${signed(a.rollRate, 2)}`,
      on: Math.abs(a.roll) > CAPTURE.angle
    },
    { label: 'Rotation hold', value: flight.hold ? 'On' : 'Off', on: !flight.hold },
    {
      label: 'Thruster propellant',
      value: `${Math.round(flight.propellant)} kg`,
      on: flight.propellant < flight.scenario.propellant * 0.2
    }
  ]
}

/** The figures for whatever is flying, switching to docking once near the port. */
function FlightPanel({ stack }: { stack: Stack }) {
  const [docking, setDocking] = useState(false)
  useEachFrame(
    useCallback(() => {
      const flight = game.space
      const near =
        (flight.stack === 'dragon' || flight.stack === 'capsule') &&
        flight.scenario.kind !== 'return' &&
        flight.offset(scratch).length() < DOCKING_RANGE
      setDocking(near)
    }, [])
  )
  if (stack === 'full' || stack === 'upper') return <Figures title="Falcon 9" read={rocketRows} />
  if (stack === 'booster') return <Figures title="Booster" read={boosterRows} />
  if (docking) {
    return (
      <Figures
        title="Docking"
        read={dockingRows}
        note={
          <p className="mb-2 text-xs opacity-70">
            Capture: under {CAPTURE.speed} m/s, {CAPTURE.offset} m off centre, {CAPTURE.angle}° out
          </p>
        }
      />
    )
  }
  return <Figures title="Crew Dragon" read={dragonRows} />
}

/** The planner's next step and instruction, under the figures. */
function PlanCard() {
  const [plan, setPlan] = useState({ step: '', text: '' })
  useEachFrame(
    useCallback(() => {
      const next = game.space.plan
      const step = next?.step ?? ''
      const text = next?.text ?? ''
      setPlan(last => (last.step === step && last.text === text ? last : { step, text }))
    }, [])
  )
  if (!plan.text) return null
  return (
    <p className="bg-paper/95 text-ink w-72 rounded-md px-4 py-2 text-sm leading-snug shadow-lg">
      <span className="font-bold">{plan.step}.</span> <KeyText text={plan.text} />
    </p>
  )
}

/** Cross hairs for the docking camera: centre the port's target in them to be on its line. */
function Crosshair() {
  const cross = useRef<SVGSVGElement>(null)
  useEachFrame(
    useCallback(() => {
      const flight = game.space
      const on = flight.camera === 'docking' && flight.view === 'space'
      if (cross.current) cross.current.style.display = on ? '' : 'none'
    }, [])
  )
  return (
    <svg
      ref={cross}
      viewBox="-100 -100 200 200"
      className="absolute top-1/2 left-1/2 size-56 -translate-x-1/2 -translate-y-1/2 text-[#7cf0a4]"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      <circle r="60" opacity="0.6" />
      <circle r="12" />
      <path d="M -100 0 H -20 M 20 0 H 100 M 0 -100 V -20 M 0 20 V 100" />
      <path d="M -60 -6 V 6 M 60 -6 V 6 M -6 -60 H 6 M -6 60 H 6" opacity="0.6" />
    </svg>
  )
}

/** One mark over the view, drawn round its point. */
function Marker(props: { name: MarkerName; color: string; title: string; children: ReactNode }) {
  return (
    <div
      ref={element => {
        markers[props.name] = element
      }}
      className="absolute top-0 left-0"
      style={{ display: 'none' }}
    >
      <svg
        viewBox="-20 -20 40 40"
        className={`absolute size-9 -translate-x-1/2 -translate-y-1/2 ${props.color}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
      >
        <title>{props.title}</title>
        {props.children}
      </svg>
    </div>
  )
}

/** The marks over the view: nose, pitch guide, prograde, retrograde, burn, and station. */
function Markers() {
  return (
    <div className="absolute inset-0 overflow-hidden" aria-hidden="true">
      <Marker name="nose" color="text-white" title="Nose">
        <path d="M -12 0 H -4 M 4 0 H 12 M 0 -4 V -10" />
      </Marker>
      <Marker name="guide" color="text-amber" title="Pitch guide">
        <path d="M -16 -6 V 6 H -10 M 16 -6 V 6 H 10" />
      </Marker>
      <Marker name="prograde" color="text-[#7cf0a4]" title="Prograde">
        <circle r="8" />
        <path d="M 0 -8 V -15 M -8 0 H -15 M 8 0 H 15" />
      </Marker>
      <Marker name="retrograde" color="text-[#7cf0a4]" title="Retrograde">
        <circle r="8" />
        <path d="M -5 -5 L 5 5 M 5 -5 L -5 5 M 0 8 V 15 M -8 0 H -15 M 8 0 H 15" />
      </Marker>
      <Marker name="burn" color="text-[#6fb6ff]" title="Planned burn">
        <path d="M 0 -12 L 12 0 L 0 12 L -12 0 Z" />
      </Marker>
      <Marker name="station" color="text-[#ff9ad1]" title="Station">
        <rect x="-9" y="-9" width="18" height="18" />
      </Marker>
    </div>
  )
}

/** Advice after a missed capture or parachutes asked for too soon, in the middle. */
function Notice() {
  const box = useRef<HTMLParagraphElement>(null)
  useEachFrame(
    useCallback(() => {
      const text = game.space.notice?.text ?? ''
      setText(box.current, text)
      if (box.current) box.current.hidden = text === ''
    }, [])
  )
  return (
    <p
      ref={box}
      hidden
      className="bg-ink/85 text-amber max-w-md rounded-md px-4 py-2 text-center font-bold"
    />
  )
}

type Line = [keys: string[], does: string]

/** Keys and what they do, worded for the keyboard, for what is flying. */
function keyboardHelp(stack: Stack): Line[] {
  const turning: Line[] = [
    [['↑', '↓'], 'Nose down, nose up'],
    [['←', '→'], 'Nose left, nose right'],
    [['Q', 'E'], 'Roll left, roll right'],
    [['T'], 'Rotation hold on or off']
  ]
  const time: Line = [[',', '.'], 'Slow down, speed up time']
  if (stack === 'full' || stack === 'upper') {
    return [
      [['W', 'S'], 'Throttle up, down'],
      [['Z', 'X'], 'Full throttle, cut the engine'],
      ...turning,
      [['2'], 'Hold prograde'],
      [['Space'], 'Next stage'],
      [['C'], 'Chase or ground camera'],
      time
    ]
  }
  if (stack === 'booster') {
    return [
      [['W', 'S'], 'Throttle up, down'],
      [['X'], 'Cut the engine'],
      ...turning,
      [['3'], 'Hold retrograde, upright when slow'],
      [['G'], 'Legs down or up']
    ]
  }
  return [
    [['W', 'S'], 'Forward, back'],
    [['A', 'D'], 'Slide left, right'],
    [['R', 'F'], 'Slide up, down'],
    [['B'], 'Burn along the nose'],
    ...turning,
    [['1', '2', '3', '4'], 'Point: burn, prograde, retrograde, station'],
    [['Shift'], 'Hold for fine control'],
    [['Space'], stack === 'dragon' ? 'Drop the trunk' : 'Open the parachutes'],
    [['C'], 'Chase or docking camera'],
    time
  ]
}

/** The same for a controller, by button position in the standard layout. */
function padHelp(stack: Stack, names: string[]): Line[] {
  const button = (code: string) =>
    names[
      Number(Object.keys(SPACE_BUTTON_KEYS).find(key => SPACE_BUTTON_KEYS[Number(key)] === code))
    ]
  const turning: Line[] = [
    [['Right stick'], 'Turn the nose'],
    [[button('KeyQ'), button('KeyE')], 'Roll left, roll right'],
    [[button('KeyT')], 'Rotation hold on or off']
  ]
  const time: Line = [[button('Comma'), button('Period')], 'Slow down, speed up time']
  if (stack === 'full' || stack === 'upper' || stack === 'booster') {
    return [
      [[button('KeyW'), button('KeyS')], 'Throttle up, down'],
      ...turning,
      [[button('Space')], 'Next stage'],
      [[button('KeyG')], 'Legs down or up'],
      [[button('KeyC')], 'Change camera'],
      time
    ]
  }
  return [
    [['Left stick'], 'Slide left, right, up, down'],
    [[button('KeyW'), button('KeyS')], 'Forward, back'],
    [[button('KeyB')], 'Burn along the nose'],
    ...turning,
    [[button('Digit1'), button('Digit3')], 'Point at the burn, retrograde'],
    [[button('Space')], stack === 'dragon' ? 'Drop the trunk' : 'Open the parachutes'],
    [[button('KeyC')], 'Chase or docking camera'],
    time
  ]
}

/** What each key or button does now. */
function SpaceHelp({ stack }: { stack: Stack }) {
  const prompts = usePrompts()
  const lines = prompts === 'keyboard' ? keyboardHelp(stack) : padHelp(stack, BUTTON_NAMES[prompts])
  const [open, setOpen] = useState(true)
  return (
    <div className="bg-paper/95 text-ink pointer-events-auto w-80 rounded-md px-4 py-3 text-sm shadow-lg">
      <button
        type="button"
        className="flex w-full items-baseline justify-between font-bold"
        onClick={() => setOpen(!open)}
      >
        Controls <span className="text-xs font-normal opacity-70">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open && (
        <ul className="mt-1 space-y-0.5">
          {lines.map(([keys, text]) => (
            <li key={text} className="flex items-center gap-2">
              <span className="flex w-28 shrink-0 flex-wrap gap-0.5">
                {keys.map(key => (
                  <Key key={key} keyboard>
                    {key}
                  </Key>
                ))}
              </span>
              {text}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Sticks and buttons for flying on a touch screen, laid out for what is flying. */
function SpaceTouchControls({ stack }: { stack: Stack }) {
  const rocket = stack === 'full' || stack === 'upper' || stack === 'booster'
  const left = useCallback(
    (x: number, y: number) => {
      // A rocket's left stick is the throttle and roll; Dragon's slides it about
      if (rocket) Object.assign(game.space.analog, { y: -y, roll: -x })
      else Object.assign(game.space.analog, { x, y: -y })
    },
    [rocket]
  )
  const turn = useCallback((x: number, y: number) => {
    Object.assign(game.space.analog, { yaw: -x, pitch: y })
  }, [])
  const button = (label: string, code: string) => (
    <TouchButton key={code} code={code}>
      {label}
    </TouchButton>
  )
  const leftButtons = rocket
    ? [
        button('Stage', 'Space'),
        button('Cut', 'KeyX'),
        ...(stack === 'booster' ? [button('Legs', 'KeyG')] : [])
      ]
    : [
        button('Forward', 'KeyW'),
        button('Back', 'KeyS'),
        button('Burn', 'KeyB'),
        button('Fine', 'ShiftLeft')
      ]
  const rightButtons = rocket
    ? [
        button('Hold', 'KeyT'),
        stack === 'booster' ? button('Retro', 'Digit3') : button('Prograde', 'Digit2'),
        button('Camera', 'KeyC'),
        button('Time +', 'Period'),
        button('Time −', 'Comma')
      ]
    : [
        button('Point Burn', 'Digit1'),
        button('Retro', 'Digit3'),
        button('Station', 'Digit4'),
        button('Hold', 'KeyT'),
        button(stack === 'dragon' ? 'Trunk' : 'Chutes', 'Space'),
        button('Camera', 'KeyC'),
        button('Time +', 'Period'),
        button('Time −', 'Comma')
      ]
  return (
    <div className="absolute inset-x-0 bottom-0 flex items-end justify-between px-6 pb-4">
      <div className="flex items-end gap-3">
        <Stick label={rocket ? 'Throttle · Roll' : 'Slide'} onMove={left} />
        <div className="grid grid-cols-2 gap-2">{leftButtons}</div>
      </div>
      <div className="flex items-end gap-3">
        <div className="grid grid-cols-2 gap-2">{rightButtons}</div>
        <Stick label="Turn" onMove={turn} />
      </div>
    </div>
  )
}

/** Everything on screen in a spaceflight. */
export function SpaceHud() {
  const status = useGame(state => state.status)
  const stack = useGame(state => state.spaceStack)
  const touch = useMedia(TOUCH_QUERY)
  const phone = useMedia(PHONE_QUERY)
  const gamepad = useGame(state => state.gamepad)
  const sticks = touch && !gamepad && status === 'flying'
  return (
    <div
      className="pointer-events-none absolute inset-0 transition-opacity data-[dim=true]:opacity-40"
      data-dim={status !== 'flying'}
    >
      <Markers />
      <Crosshair />
      <div className="absolute top-0 left-1/2 flex -translate-x-1/2 flex-col items-center gap-2">
        <OrbitReadouts />
        {sticks && <TouchMenu />}
        <Notice />
      </div>
      <div
        className={`absolute top-4 left-4 flex origin-top-left flex-col gap-2 ${phone ? 'scale-60' : ''}`}
      >
        <FlightPanel stack={stack} />
        <PlanCard />
      </div>
      {!sticks && (
        <div className="absolute right-4 bottom-4">
          <SpaceHelp stack={stack} />
        </div>
      )}
      {sticks && <SpaceTouchControls stack={stack} />}
    </div>
  )
}
