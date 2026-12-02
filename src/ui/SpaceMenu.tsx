import { type ReactNode, useState } from 'react'
import { game, useGame } from '../game/game'
import {
  CAPTURE,
  MAX_Q,
  type ScenarioKind,
  SPACE_SCENARIOS,
  type SpaceScenario
} from '../space/flight'
import { KeyText } from './Keys'
import { StarRow } from './Missions'

const FOCUS =
  'outline-none focus-visible:ring-2 focus-visible:ring-amber focus-visible:ring-offset-2 focus-visible:ring-offset-paper'

function Button(props: { onClick: () => void; primary?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className={`${FOCUS} border-ink rounded-sm border-2 px-4 py-2 text-left text-lg font-bold ${
        props.primary ? 'bg-ink text-paper hover:bg-ink/85' : 'text-ink hover:bg-ink/10'
      }`}
    >
      {props.children}
    </button>
  )
}

const DOCKING_STARS = [
  'Dock: 1 star',
  'No missed captures on the way in: 1 star',
  'A gentle, precise contact, under 0.1 m/s, 0.1 m off centre, and 2° out: 1 star'
]

/** What earns each kind of flight's three stars. */
const STARS: Record<ScenarioKind, string[]> = {
  dock: DOCKING_STARS,
  rendezvous: DOCKING_STARS,
  mission: DOCKING_STARS,
  launch: [
    'Reach orbit, the low point above 100 km: 1 star',
    `Keep the air’s push on the rocket under ${MAX_Q / 1000} kPa: 1 star`,
    'A round orbit, its high and low points within 10 km: 1 star'
  ],
  return: [
    'Splash down: 1 star',
    'A peak load of 4.5 g or less: 1 star',
    'Within 5 km of the recovery ship: 1 star'
  ],
  booster: [
    'Land on the barge: 1 star',
    'Touch down at 3 m/s or less: 1 star',
    'Within 5 m of the middle of the deck: 1 star'
  ]
}

/** The flights by stage of a mission, from the pad to splashdown. */
const GROUPS: { title: string; note: string; ids: string[] }[] = [
  {
    title: 'Launch',
    note: 'Falcon 9 from Launch Complex 1, flown by hand.',
    ids: ['launch', 'mission']
  },
  {
    title: 'In Orbit',
    note: 'Crew Dragon and the space station.',
    ids: ['rendezvous', 'station-approach', 'final-approach']
  },
  {
    title: 'Coming Home',
    note: 'The capsule and the booster, back to the sea.',
    ids: ['return', 'booster']
  }
]

const byId = (id: string) =>
  SPACE_SCENARIOS.find(scenario => scenario.id === id) ?? SPACE_SCENARIOS[0]

const vehicleName = (scenario: SpaceScenario) =>
  scenario.kind === 'launch' || scenario.kind === 'mission'
    ? 'Falcon 9 and Crew Dragon'
    : scenario.kind === 'booster'
      ? 'Falcon 9 first stage'
      : 'Crew Dragon'

/** One flight's story, star tests, and start button, or in the career what opens it. */
export function SpaceBriefing(props: { scenario: SpaceScenario; locked?: string }) {
  const { scenario } = props
  const best = useGame(state => state.stars[scenario.id] ?? 0)
  return (
    <div className="flex flex-col gap-3">
      <div>
        <p className="flex items-baseline gap-2 text-sm font-bold tracking-wider uppercase">
          <span className="opacity-65">Space · {vehicleName(scenario)}</span>
          {best > 0 && <StarRow count={best} className="ml-auto text-base" />}
        </p>
        <h2 className="text-2xl leading-tight font-bold">{scenario.title}</h2>
        <p className="mt-1 leading-snug">
          <KeyText text={scenario.briefing} />
        </p>
        {(scenario.kind === 'dock' ||
          scenario.kind === 'rendezvous' ||
          scenario.kind === 'mission') && (
          <p className="mt-1 text-sm font-bold">
            The port captures Dragon at under {CAPTURE.speed} m/s, within {CAPTURE.offset} m of
            centre, and {CAPTURE.angle}° of straight.
          </p>
        )}
      </div>
      <div className="text-sm">
        <p className="font-bold">Stars</p>
        <ul className="mt-0.5 list-disc space-y-0.5 pl-5">
          {STARS[scenario.kind].map(test => (
            <li key={test}>{test}</li>
          ))}
        </ul>
      </div>
      {props.locked ? (
        <p className="border-ink/40 rounded-sm border-2 border-dashed px-4 py-2 font-bold">
          {props.locked}
        </p>
      ) : (
        <Button primary onClick={() => game.startSpace(scenario)}>
          Start Flight
        </Button>
      )}
    </div>
  )
}

/** The spaceflights by stage, with the chosen one's briefing beside them. */
export function SpacePanel() {
  const [chosen, setChosen] = useState<SpaceScenario>(byId('launch'))
  const stars = useGame(state => state.stars)
  return (
    <div className="mt-5 grid gap-8 md:grid-cols-[5fr_6fr]">
      <div className="flex flex-col gap-3">
        <p className="leading-snug">
          From the launch pad to the space station and home again. The planet is scaled down for
          play: the station circles 150 km up at about 2.6 km/s, once every 39 minutes.
        </p>
        {GROUPS.map(group => (
          <div key={group.title}>
            <h3 className="font-bold">
              {group.title} <span className="text-sm font-normal opacity-65">{group.note}</span>
            </h3>
            <ul className="mt-1 flex flex-col gap-1">
              {group.ids.map(id => {
                const scenario = byId(id)
                return (
                  <li key={id}>
                    <button
                      type="button"
                      aria-pressed={chosen.id === id}
                      onClick={() => setChosen(scenario)}
                      className={`${FOCUS} border-ink/30 hover:bg-ink/10 aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-paper flex w-full items-baseline gap-2 rounded-sm border px-3 py-1.5 text-left`}
                    >
                      <span className="font-bold">{scenario.title}</span>
                      <StarRow count={stars[id] ?? 0} className="ml-auto text-sm" />
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
      <SpaceBriefing scenario={chosen} />
    </div>
  )
}

/** Buttons while a spaceflight is paused or over, with how it went. */
export function SpaceActions() {
  const status = useGame(state => state.status)
  const scenario = useGame(state => state.spaceScenario)
  const result = useGame(state => state.spaceResult)
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-bold tracking-wider uppercase opacity-65">
        Space · {scenario ? vehicleName(scenario) : ''}
      </p>
      <h2 className="text-2xl leading-tight font-bold">{scenario?.title}</h2>
      {result?.success && (
        <div className="text-sm">
          <p className="flex items-baseline gap-2 font-bold">
            <StarRow count={result.stars} className="text-xl" />
            {result.headline}
          </p>
          <ul className="mt-1 space-y-0.5">
            {result.details.map(line => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      )}
      {status === 'paused' && (
        <Button primary onClick={game.resume}>
          Resume
        </Button>
      )}
      <Button primary={status === 'finished' && !result?.success} onClick={game.retrySpace}>
        {status === 'paused' ? 'Restart' : 'Try Again'}
      </Button>
      <Button onClick={game.leaveSpace}>Back to the Menu</Button>
    </div>
  )
}
