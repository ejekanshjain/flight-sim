import { type ReactNode, useCallback, useRef, useState } from 'react'
import { bombAdvice, missileAdvice } from '../game/bombs'
import { bonusFor, flightById, nextFlight, RANKS } from '../game/career'
import { type Advice, landingAdvice } from '../game/coach'
import { combatAdvice } from '../game/combat'
import {
  fromTower,
  type HoverFault,
  hoverFault,
  SAFE_DISTANCE,
  SLING_HIGH,
  SLING_LOW
} from '../game/demolition'
import { game, useGame } from '../game/game'
import {
  HOIST_HIGH,
  HOIST_LOW,
  HOIST_REACH,
  MISSION_CATEGORIES,
  MISSIONS,
  type Mission,
  type MissionCategory,
  type Objective,
  type Rescue
} from '../game/missions'
import { HANGAR } from '../sim/aircraft'
import type { FlightSim } from '../sim/flight-sim'
import { CHARGE_MARKS } from '../world/demolition'
import { AIRPORTS } from '../world/island'
import { distanceText, goalDirection, goalDistance } from './Goal'
import { KeyText, usePrompts } from './Keys'
import { setText, useTelemetry } from './telemetry'

const FOCUS =
  'outline-none focus-visible:ring-2 focus-visible:ring-amber focus-visible:ring-offset-2 focus-visible:ring-offset-paper'

/** Missions whose aircraft exists in the hangar. */
const AVAILABLE = MISSIONS.filter(mission => HANGAR.some(spec => spec.id === mission.aircraft))

const CATEGORY_TITLES: Record<MissionCategory, string> = {
  Tutorial: 'Tutorials',
  'Speed Run': 'Speed Runs',
  Airline: 'Airline Flights',
  Challenge: 'Challenges',
  Bombing: 'Bombing Range',
  Strike: 'Air Strike',
  'Air Combat': 'Air Combat',
  Helicopter: 'Helicopter'
}

const CATEGORY_NOTES: Record<MissionCategory, string> = {
  Tutorial: 'Step-by-step lessons for new pilots.',
  'Speed Run': 'Fighters against the clock.',
  Airline: 'Passengers aboard, gate to gate.',
  Challenge: 'Harder flying when things go wrong.',
  Bombing: 'The B-2 on the Gull Point practice range.',
  Strike: 'Fighters with guided missiles on the same range.',
  'Air Combat': 'Heat-seekers and flares against enemy aircraft that fight back.',
  Helicopter: 'The Black Hawk: hovering, rooftop pads, rescues at sea, and a demolition.'
}

/** A step, worded for the controls in use. */
function ObjectiveText({ objective }: { objective: Objective }) {
  const pad = usePrompts() !== 'keyboard'
  return <KeyText text={(pad && objective.padText) || objective.text} />
}

const aircraftName = (mission: Mission) =>
  HANGAR.find(spec => spec.id === mission.aircraft)?.name ?? mission.aircraft

function Button(props: {
  onClick: () => void
  primary?: boolean
  disabled?: boolean
  children: ReactNode
}) {
  return (
    <button
      type="button"
      data-primary={props.primary}
      disabled={props.disabled}
      onClick={props.onClick}
      className={`${FOCUS} border-ink rounded-sm border-2 px-4 py-2 text-left text-lg font-bold disabled:cursor-not-allowed disabled:opacity-45 ${
        props.primary
          ? 'bg-ink text-paper enabled:hover:bg-ink/85'
          : 'text-ink enabled:hover:bg-ink/10'
      }`}
    >
      {props.children}
    </button>
  )
}

/** Filled and empty stars for a best of 0 to 3, read out as a count. */
export function StarRow({ count, className = '' }: { count: number; className?: string }) {
  return (
    <span className={`text-amber tracking-tight whitespace-nowrap ${className}`}>
      <span aria-hidden="true">
        {'★'.repeat(count)}
        <span className="opacity-30">{'★'.repeat(3 - count)}</span>
      </span>
      <span className="sr-only">{count} of 3 stars</span>
    </span>
  )
}

/** What earns a mission's three stars. */
function starTests(mission: Mission) {
  const bonus = bonusFor(mission)
  const clean = 'Fly clean, with no mission warning and no stall warning above 100 ft'
  return [
    'Complete every step: 1 star',
    ...(bonus ? [`${clean}: 1 star`, `${bonus.text}: 1 star`] : [`${clean}: 2 stars`])
  ]
}

/** Conditions a mission sets, such as fog at night, in a few words. */
function conditions(mission: Mission) {
  const parts = [
    mission.weather &&
      mission.weather !== 'clear' &&
      { cloudy: 'low cloud', rain: 'rain', fog: 'fog', storm: 'thunderstorms' }[mission.weather],
    mission.time &&
      mission.time !== 'noon' &&
      { morning: 'morning', evening: 'sunset', night: 'night' }[mission.time],
    mission.wind && mission.wind !== 'calm' && `${mission.wind} wind`,
    mission.timeLimit && `${Math.round(mission.timeLimit / 60)} min limit`
  ]
  return parts.filter(Boolean).join(', ')
}

/** The mission list by category, with the chosen mission's briefing beside it. */
export function MissionsPanel() {
  const [chosen, setChosen] = useState<Mission>(AVAILABLE[0])
  const stars = useGame(state => state.stars)
  const done = AVAILABLE.filter(mission => stars[mission.id] > 0).length
  const total = AVAILABLE.reduce((sum, mission) => sum + (stars[mission.id] ?? 0), 0)
  return (
    <div className="mt-5 grid gap-8 md:grid-cols-[5fr_6fr]">
      <div className="flex flex-col gap-3">
        <p className="text-sm opacity-75">
          {done} of {AVAILABLE.length} missions passed, with {total} of {AVAILABLE.length * 3}{' '}
          stars.
        </p>
        {MISSION_CATEGORIES.map(category => (
          <div key={category}>
            <h3 className="font-bold">
              {CATEGORY_TITLES[category]}{' '}
              <span className="text-sm font-normal opacity-65">{CATEGORY_NOTES[category]}</span>
            </h3>
            <ul className="mt-1 flex flex-col gap-1">
              {AVAILABLE.filter(mission => mission.category === category).map(mission => (
                <li key={mission.id}>
                  <button
                    type="button"
                    aria-pressed={chosen.id === mission.id}
                    onClick={() => setChosen(mission)}
                    className={`${FOCUS} border-ink/30 hover:bg-ink/10 aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-paper flex w-full items-baseline gap-2 rounded-sm border px-3 py-1.5 text-left`}
                  >
                    <span className="font-bold">{mission.title}</span>
                    <span className="ml-auto text-sm opacity-70">{aircraftName(mission)}</span>
                    <StarRow count={stars[mission.id] ?? 0} className="text-sm" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <Briefing mission={chosen} />
    </div>
  )
}

/**
 * Title, aircraft, story, steps, star tests, and the start button for one mission. In the
 * career, `locked` says what opens it instead of the button.
 */
export function Briefing(props: { mission: Mission; career?: boolean; locked?: string }) {
  const { mission } = props
  const best = useGame(state => state.stars[mission.id] ?? 0)
  const extra = conditions(mission)
  return (
    <div className="flex flex-col gap-3">
      <div>
        <p className="flex items-baseline gap-2 text-sm font-bold tracking-wider uppercase">
          <span className="opacity-65">
            {mission.category} · {aircraftName(mission)}
          </span>
          {best > 0 && <StarRow count={best} className="ml-auto text-base" />}
        </p>
        <h2 className="text-2xl leading-tight font-bold">{mission.title}</h2>
        <p className="mt-1 leading-snug">
          <KeyText text={mission.briefing} />
        </p>
        {extra && <p className="mt-1 text-sm font-bold">Conditions: {extra}.</p>}
      </div>
      <ol className="border-ink/25 list-decimal space-y-0.5 border-y py-2 pl-6 text-sm leading-snug">
        {mission.objectives.map(objective => (
          <li key={objective.text}>
            <ObjectiveText objective={objective} />
          </li>
        ))}
      </ol>
      <div className="text-sm">
        <p className="font-bold">Stars</p>
        <ul className="mt-0.5 list-disc space-y-0.5 pl-5">
          {starTests(mission).map(test => (
            <li key={test}>{test}</li>
          ))}
        </ul>
      </div>
      {props.locked ? (
        <p className="border-ink/40 rounded-sm border-2 border-dashed px-4 py-2 font-bold">
          {props.locked}
        </p>
      ) : (
        <Button primary onClick={() => game.startMission(mission, props.career)}>
          {props.career ? 'Start Flight' : 'Start Mission'}
        </Button>
      )}
    </div>
  )
}

/** Buttons while a mission is paused or over: resume or retry, the next one, or leave. */
export function MissionActions({ mission }: { mission: Mission }) {
  const status = useGame(state => state.status)
  const result = useGame(state => state.missionResult)
  const career = useGame(state => state.career)
  const stars = useGame(state => state.stars)
  const earnt = useGame(state => state.grade)
  const promotion = useGame(state => state.promotion)
  const passed = status === 'finished' && result?.passed
  const nextId = career
    ? nextFlight(mission.id, stars)
    : (AVAILABLE[AVAILABLE.indexOf(mission) + 1]?.id ?? null)
  const next = nextId ? flightById(nextId) : null
  const opened = promotion && RANKS.filter(rank => rank.after === promotion.id)
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-bold tracking-wider uppercase opacity-65">
        {mission.category} · {aircraftName(mission)}
      </p>
      <h2 className="text-2xl leading-tight font-bold">{mission.title}</h2>
      {promotion && (
        <div className="bg-amber/20 border-amber rounded-sm border-2 px-4 py-2">
          <p className="text-lg font-bold">Promoted to {promotion.title}</p>
          {opened && opened.length > 0 && (
            <p className="text-sm leading-snug">
              Now open in the career: {opened.map(rank => rank.title).join(', ')}.
            </p>
          )}
        </div>
      )}
      {passed && earnt && (
        <div className="text-sm">
          <p className="flex items-baseline gap-2 font-bold">
            <StarRow count={earnt.stars} className="text-xl" />
            {earnt.stars === 3
              ? 'A perfect flight.'
              : `Best so far: ${stars[mission.id]} of 3 stars.`}
          </p>
          <ul className="mt-1 space-y-0.5">
            <li>✓ Every step done</li>
            <li>
              {earnt.clean ? '✓ Clean flight' : '✗ A warning sounded, so the flight was not clean'}
            </li>
            {earnt.bonus && (
              <li>
                {earnt.bonus.met ? '✓' : '✗'} {earnt.bonus.text} (yours: {earnt.bonus.yours})
              </li>
            )}
          </ul>
        </div>
      )}
      {status === 'paused' && (
        <Button primary onClick={game.resume}>
          Resume Mission
        </Button>
      )}
      {passed && next && (
        <Button
          primary
          onClick={() =>
            next.mission ? game.startMission(next.mission, career) : game.startSpace(next.scenario)
          }
        >
          Next: {next.title}
        </Button>
      )}
      <Button primary={!passed && status !== 'paused'} onClick={game.retryMission}>
        {status === 'paused' ? 'Restart Mission' : 'Try Again'}
      </Button>
      <Button onClick={game.leaveMission}>Back to the Menu</Button>
    </div>
  )
}

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

/** The mission's steps while flying: the one just done, the current one, and the next two. */
export function MissionCard({ mission }: { mission: Mission }) {
  const items = useRef<(HTMLLIElement | null)[]>([])
  const timer = useRef<HTMLSpanElement>(null)
  const heading = useRef<HTMLParagraphElement>(null)
  const [alert, setAlert] = useState<{ text: string; left: number } | null>(null)
  const shown = useRef('')
  useTelemetry(
    useCallback(
      (sim: FlightSim) => {
        const { step, time, gates, goal } = game.missions
        setText(
          heading.current,
          goal
            ? `${goal.name}: ${distanceText(goalDistance(sim, goal))}, ${goalDirection(sim, goal)}`
            : ''
        )
        items.current.forEach((item, index) => {
          if (!item) return
          item.dataset.done = String(index < step)
          item.dataset.next = String(index === step)
          item.hidden = index < step - 1 || index > step + 2
        })
        const limit = mission.timeLimit
        const parts = [
          limit ? `${clock(Math.max(0, limit - time))} left` : clock(time),
          mission.gates &&
            `gate ${Math.min(gates + 1, mission.gates.length)} of ${mission.gates.length}`
        ]
        setText(timer.current, parts.filter(Boolean).join(' · '))
        if (timer.current) timer.current.dataset.on = String(Boolean(limit && limit - time < 30))
        // Only redraw the warning when its words or whole seconds change
        const { warning } = game.missions
        const next = warning ? `${warning.text} ${Math.ceil(warning.left)} s` : ''
        if (next !== shown.current) {
          shown.current = next
          setAlert(warning && { text: warning.text, left: Math.ceil(warning.left) })
        }
      },
      [mission]
    )
  )
  return (
    <div className="bg-paper/95 text-ink w-80 rounded-md px-4 py-3 text-sm shadow-lg">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-base font-bold">{mission.title}</h2>
        <span ref={timer} className="data-[on=true]:text-warn font-bold tabular-nums" />
      </div>
      <ol className="mt-1 list-decimal space-y-0.5 pl-5">
        {mission.objectives.map((objective, index) => (
          <li
            key={objective.text}
            ref={item => {
              items.current[index] = item
            }}
            className="data-[done=true]:line-through data-[done=true]:opacity-45 data-[next=true]:font-bold"
          >
            <ObjectiveText objective={objective} />
          </li>
        ))}
      </ol>
      <p
        ref={heading}
        className="border-ink/25 before:text-go mt-2 border-t pt-2 font-bold before:mr-1.5 before:content-['◆'] empty:hidden"
      />
      {mission.enemies || mission.waves ? (
        <CombatPanel
          total={mission.missiles ?? 0}
          enemies={(mission.enemies?.length ?? 0) + (mission.waves?.flat().length ?? 0)}
          base={AIRPORTS.find(airport => airport.code === mission.base)?.name}
          escort={mission.escort !== undefined}
        />
      ) : (
        mission.missiles !== undefined && <MissilePanel total={mission.missiles} />
      )}
      {mission.bombs !== undefined && (
        <BombPanel total={mission.bombs} demolish={mission.demolish} />
      )}
      {mission.rescue && <RescuePanel rescue={mission.rescue} />}
      {mission.demolition && <DemolitionPanel />}
      {alert && (
        <p
          role="alert"
          className="border-warn bg-warn/10 mt-2 rounded-sm border-l-4 px-2 py-1 leading-snug font-bold"
        >
          <KeyText text={alert.text} />{' '}
          <span className="text-warn tabular-nums">Mission fails in {alert.left} s</span>
        </p>
      )}
    </div>
  )
}

const FEET_PER_METRE = 3.281

/**
 * Survivors aboard, the winch's progress on the next one, and what keeps the winch from
 * running: too far from the boat, too high or low, or drifting.
 */
function RescuePanel({ rescue }: { rescue: Rescue }) {
  const count = useRef<HTMLSpanElement>(null)
  const hint = useRef<HTMLSpanElement>(null)
  useTelemetry(
    useCallback(
      (sim: FlightSim) => {
        const { aboard, hoist } = game.missions
        const winching = hoist > 0 ? ` · Winching ${Math.round(hoist * 100)}%` : ''
        setText(count.current, `Aboard ${aboard} of ${rescue.survivors}${winching}`)
        const away = Math.hypot(sim.position.x - rescue.x, sim.position.z - rescue.z)
        const wheels = sim.position.y - sim.spec.restHeight
        let text = ''
        if (aboard >= rescue.survivors || away > 400) text = ''
        else if (away > HOIST_REACH) text = 'Out of reach of the winch: hover right over the boat.'
        else if (wheels > HOIST_HIGH) {
          text = `Too high for the winch: come down below ${Math.round(HOIST_HIGH * FEET_PER_METRE)} ft.`
        } else if (wheels < HOIST_LOW) {
          text = `Too low: climb above ${Math.round(HOIST_LOW * FEET_PER_METRE)} ft.`
        } else if (sim.groundSpeed > 3)
          text = 'Drifting: let go of the controls to steady the hover.'
        setText(hint.current, text)
      },
      [rescue]
    )
  )
  return (
    <div className="border-ink/25 mt-2 border-t pt-2">
      <span ref={count} className="font-bold tabular-nums" />
      <span ref={hint} className="mt-1 block leading-snug empty:hidden" />
    </div>
  )
}

// What to fix when the hover cannot work the sling, by what is wrong with it
const SLING_HINTS: Record<HoverFault, string> = {
  far: 'Out of reach of the sling: hover right over the green mark.',
  high: `Too high for the sling: come down below ${Math.round(SLING_HIGH * FEET_PER_METRE)} ft.`,
  low: `Too low: climb above ${Math.round(SLING_LOW * FEET_PER_METRE)} ft.`,
  drifting: 'Drifting: let go of the controls to steady the hover.',
  landed: 'The sling works only from a hover: lift off.'
}

/**
 * Charges set, the progress of the one being hooked on or lowered, and what keeps the sling
 * from working. Once the fuse is lit: the seconds left and how far the tower is.
 */
function DemolitionPanel() {
  const count = useRef<HTMLSpanElement>(null)
  const hint = useRef<HTMLSpanElement>(null)
  useTelemetry(
    useCallback((sim: FlightSim) => {
      const job = game.missions.demolition
      if (!job) return
      const away = Math.round(fromTower(sim))
      if (job.fuse !== null || job.blown) {
        const left = Math.max(0, Math.ceil(job.fuse ?? 0))
        setText(count.current, `Fuse ${left} s · ${away} m from the tower`)
        setText(
          hint.current,
          away < SAFE_DISTANCE
            ? `Too close: get ${SAFE_DISTANCE - away} m further away.`
            : 'Far enough. Watch the tower.'
        )
        return
      }
      const work = job.carrying ? 'Lowering' : 'Hooking on'
      const share = job.progress > 0 ? ` · ${work} ${Math.round(job.progress * 100)}%` : ''
      setText(count.current, `Charges set ${job.planted} of ${CHARGE_MARKS.length}${share}`)
      const { target } = job
      const fault = target && hoverFault(sim, target)
      const near = target && Math.hypot(sim.position.x - target.x, sim.position.z - target.z) < 150
      setText(hint.current, fault && near ? SLING_HINTS[fault] : '')
    }, [])
  )
  return (
    <div className="border-ink/25 mt-2 border-t pt-2">
      <span ref={count} className="font-bold tabular-nums" />
      <span ref={hint} className="mt-1 block leading-snug empty:hidden" />
    </div>
  )
}

/**
 * Missiles and flares left, enemies down, the escort's state, and advice: the missile
 * warning, the lock, which way to turn, or where to rearm. `base` names the airport where
 * the ground crew rearms you.
 */
function CombatPanel(props: { total: number; enemies: number; base?: string; escort: boolean }) {
  const { total, enemies, base, escort } = props
  const count = useRef<HTMLSpanElement>(null)
  const [advice, setAdvice] = useState('')
  const [warning, setWarning] = useState(false)
  const shown = useRef({ text: '', at: 0 })
  useTelemetry(
    useCallback(
      (sim: FlightSim) => {
        const { combat } = game
        const friend = combat.escort
        const status = !escort
          ? ''
          : friend?.alive === false
            ? ' · B-2 down'
            : friend?.hits
              ? ' · B-2 hit once'
              : ' · B-2 unharmed'
        setText(
          count.current,
          `Missiles ${combat.ammo} of ${total} · Flares ${combat.flaresLeft} · Down ${combat.downed} of ${enemies}${status}`
        )
        // The missile warning shows at once; other advice holds half a second to be read
        const next = combatAdvice(combat, sim, base) ?? ''
        const now = performance.now()
        if (next === shown.current.text) return
        if (!combat.warning && now - shown.current.at < 500) return
        shown.current = { text: next, at: now }
        setAdvice(next)
        setWarning(combat.warning)
      },
      [total, enemies, base, escort]
    )
  )
  return (
    <div className="border-ink/25 mt-2 border-t pt-2">
      <span ref={count} className="font-bold tabular-nums" />
      {advice && (
        <p
          className="data-[warning=true]:bg-warn mt-1 rounded-sm leading-snug data-[warning=true]:px-1.5 data-[warning=true]:py-0.5 data-[warning=true]:font-bold data-[warning=true]:text-white"
          data-warning={warning}
        >
          <KeyText text={advice} />
        </p>
      )}
    </div>
  )
}

/** Missiles left, targets hit, and advice on pointing the nose and firing. */
function MissilePanel({ total }: { total: number }) {
  const count = useRef<HTMLSpanElement>(null)
  const [advice, setAdvice] = useState('')
  const shown = useRef({ text: '', at: 0 })
  useTelemetry(
    useCallback(
      (sim: FlightSim) => {
        const { bombs } = game
        setText(
          count.current,
          `Missiles ${bombs.missiles} of ${total} · Targets hit ${bombs.hits} of ${bombs.targets.length}`
        )
        // Advice holds half a second, so it can be read while it changes
        const now = performance.now()
        if (now - shown.current.at < 500) return
        const next = missileAdvice(bombs, sim) ?? ''
        if (next === shown.current.text) return
        shown.current = { text: next, at: now }
        setAdvice(next)
      },
      [total]
    )
  )
  return (
    <div className="border-ink/25 mt-2 border-t pt-2">
      <span ref={count} className="font-bold tabular-nums" />
      {advice && (
        <p className="mt-1 leading-snug">
          <KeyText text={advice} />
        </p>
      )}
    </div>
  )
}

/**
 * Bombs left, what they destroyed, and aiming advice. Outside the bombsight it only says
 * how to open it.
 */
export function BombPanel({
  total,
  demolish
}: {
  total: number
  /** On a demolition mission, the city whose buildings count toward the goal. */
  demolish?: Mission['demolish']
}) {
  const count = useRef<HTMLSpanElement>(null)
  const [advice, setAdvice] = useState('')
  const shown = useRef({ text: '', at: 0 })
  const bombsight = useGame(state => state.bombsight)
  useTelemetry(
    useCallback(
      (sim: FlightSim) => {
        const { bombs } = game
        const hits = bombs.targets.length
          ? ` · Targets hit ${bombs.hits} of ${bombs.targets.length}`
          : ''
        const fallen = bombs.ruins.fallen.length
        // A demolition counts only the city's own buildings, so show those against the goal
        const down = demolish
          ? ` · ${demolish.city} down ${bombs.ruins.fallenInCity(demolish.city)} of ${demolish.goal}`
          : fallen > 0
            ? ` · Buildings down ${fallen}`
            : ''
        setText(count.current, `Bombs ${bombs.loaded} of ${total}${hits}${down}`)
        // Advice holds half a second, so it can be read while it changes
        const now = performance.now()
        if (now - shown.current.at < 500) return
        const closed = bombs.loaded > 0 ? 'Press [Tab] to open the bombsight.' : ''
        const next = bombsight ? (bombAdvice(bombs, sim) ?? '') : closed
        if (next === shown.current.text) return
        shown.current = { text: next, at: now }
        setAdvice(next)
      },
      [total, bombsight, demolish]
    )
  )
  return (
    <div className="border-ink/25 mt-2 border-t pt-2">
      {bombsight && (
        <p className="text-go mb-1 text-xs font-bold tracking-wide uppercase">
          Bombsight · <KeyText text="[Tab] closes it" />
        </p>
      )}
      <span ref={count} className="font-bold tabular-nums" />
      {advice && (
        <p className="mt-1 leading-snug">
          <KeyText text={advice} />
        </p>
      )}
    </div>
  )
}

// Milliseconds a piece of advice stays up before the next one replaces it, so it can be read
// without flickering
const COACH_HOLD = 1000

const COACH_TONES: Record<Exclude<Advice['tone'], 'status'>, string> = {
  good: 'border-go',
  fix: 'border-amber',
  warn: 'border-warn'
}

/**
 * Live landing advice under the steps or checklist, in free flight and missions alike: which
 * control to use, and how, from the final approach to the stop. It shows only when there is
 * something to do, and Settings can turn it off.
 */
export function CoachCard() {
  const on = useGame(state => state.coach)
  return on ? <CoachLine /> : null
}

function CoachLine() {
  const [advice, setAdvice] = useState<Advice | null>(null)
  const shown = useRef({ text: '', at: 0 })
  useTelemetry(
    useCallback((sim: FlightSim) => {
      const now = performance.now()
      if (now - shown.current.at < COACH_HOLD) return
      const found = landingAdvice(sim, game.nav, game.pilot)
      const next = found?.tone === 'status' ? null : found
      const text = next?.text ?? ''
      if (text === shown.current.text) return
      shown.current = { text, at: now }
      setAdvice(next)
    }, [])
  )
  if (!advice || advice.tone === 'status') return null
  return (
    <p
      aria-live="polite"
      className={`bg-paper/90 text-ink w-80 rounded-md border-l-4 px-3 py-1 text-sm leading-snug shadow-md ${COACH_TONES[advice.tone]}`}
    >
      <KeyText text={advice.text} />
    </p>
  )
}
