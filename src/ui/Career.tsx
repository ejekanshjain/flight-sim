import { useState } from 'react'
import {
  currentTitle,
  earned,
  flightById,
  flightOpen,
  nextFlight,
  RANKS,
  type Rank,
  rankOpen,
  type Stars,
  TRACKS
} from '../game/career'
import { game, useGame } from '../game/game'
import { HANGAR } from '../sim/aircraft'
import { Briefing, StarRow } from './Missions'
import { SpaceBriefing } from './SpaceMenu'

const FOCUS =
  'outline-none focus-visible:ring-2 focus-visible:ring-amber focus-visible:ring-offset-2 focus-visible:ring-offset-paper'

const TOTAL_STARS = RANKS.reduce((sum, rank) => sum + rank.flights.length * 3, 0)

/** What a flight is flown in, by short name. */
function craftOf(id: string) {
  const flight = flightById(id)
  if (flight.mission) {
    const aircraft = flight.mission.aircraft
    return HANGAR.find(spec => spec.id === aircraft)?.label ?? aircraft
  }
  const kind = flight.scenario.kind
  return kind === 'launch' || kind === 'mission' || kind === 'booster' ? 'Falcon 9' : 'Crew Dragon'
}

/** The aircraft and spacecraft a rank's flights use, in the order they first appear. */
const aircraftOf = (rank: Rank) => [...new Set(rank.flights.map(craftOf))].join(', ')

/** Why a career flight cannot be flown yet, or undefined when it can. */
function lockReason(rank: Rank, id: string, stars: Stars) {
  if (flightOpen(rank, id, stars)) return undefined
  const before = RANKS.find(candidate => candidate.id === rank.after)
  if (before && !rankOpen(rank, stars)) return `Earn ${before.title} to open this flight.`
  return `Pass the other ${rank.title} flights to open this checkride.`
}

/** The pilot's title and logbook, the ranks by track, and the chosen flight's briefing. */
export function CareerPanel() {
  const stars = useGame(state => state.stars)
  const [chosen, setChosen] = useState<{ rank: Rank; id: string }>(() => {
    const first = RANKS[0]
    const id = nextFlight(first.flights.at(-1) ?? '', stars) ?? first.flights[0]
    const rank = RANKS.find(candidate => candidate.flights.includes(id)) ?? first
    return { rank, id }
  })
  const flight = flightById(chosen.id)
  const locked = lockReason(chosen.rank, chosen.id, stars)
  // Only the career's own flights: docking stars are kept alongside but not counted
  const total = RANKS.flatMap(rank => rank.flights).reduce((sum, id) => sum + (stars[id] ?? 0), 0)
  const ranks = RANKS.filter(rank => earned(rank, stars)).length
  const { seconds, landings } = game.logbook
  return (
    <div className="mt-5 grid gap-8 md:grid-cols-[5fr_6fr]">
      <div className="flex flex-col gap-4">
        <div className="border-ink/25 border-b pb-3">
          <p className="text-sm font-bold tracking-wider uppercase opacity-65">Your Rank</p>
          <h2 className="text-2xl leading-tight font-bold">{currentTitle(stars)}</h2>
          <dl className="mt-2 grid grid-cols-4 gap-2 text-sm">
            {(
              [
                ['Ranks', `${ranks} of ${RANKS.length}`],
                ['Stars', `${total} of ${TOTAL_STARS}`],
                ['Flight time', `${(seconds / 3600).toFixed(1)} h`],
                ['Landings', landings.toLocaleString('en')]
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <dt className="opacity-65">{label}</dt>
                <dd className="font-bold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
        {TRACKS.map(track => (
          <div key={track} className="flex flex-col gap-3">
            <h3 className="font-bold">{track}</h3>
            {RANKS.filter(rank => rank.track === track).map(rank => (
              <RankCard
                key={rank.id}
                rank={rank}
                stars={stars}
                chosen={chosen.id}
                onChoose={id => setChosen({ rank, id })}
              />
            ))}
          </div>
        ))}
      </div>
      <div>
        <div className="md:sticky md:top-0">
          {flight.mission ? (
            <Briefing mission={flight.mission} career locked={locked} />
          ) : (
            <SpaceBriefing scenario={flight.scenario} locked={locked} />
          )}
        </div>
      </div>
    </div>
  )
}

/** One rank: whether it is earned, open, or locked, and its flights to pick from. */
function RankCard(props: {
  rank: Rank
  stars: Stars
  chosen: string
  onChoose: (id: string) => void
}) {
  const { rank, stars } = props
  const open = rankOpen(rank, stars)
  const done = earned(rank, stars)
  const before = RANKS.find(candidate => candidate.id === rank.after)
  let state = 'Open'
  if (done) state = 'Earned'
  else if (!open && before) state = `After ${before.title}`
  return (
    <div
      data-open={open}
      className="border-ink/30 data-[open=false]:border-ink/15 rounded-sm border px-3 py-2"
    >
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h4 className="font-bold">{rank.title}</h4>
        <span className="text-sm opacity-70">{aircraftOf(rank)}</span>
        <span
          data-done={done}
          className="data-[done=true]:bg-ink data-[done=true]:text-paper ml-auto rounded-sm px-1.5 text-xs font-bold tracking-wider uppercase"
        >
          {state}
        </span>
      </div>
      <ul className="mt-1.5 flex flex-col gap-1">
        {rank.flights.map((id, index) => {
          const flight = flightById(id)
          const checkride = index === rank.flights.length - 1
          const flyable = flightOpen(rank, id, stars)
          return (
            <li key={id}>
              <button
                type="button"
                aria-pressed={props.chosen === id}
                onClick={() => props.onChoose(id)}
                className={`${FOCUS} border-ink/30 hover:bg-ink/10 aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-paper flex w-full items-baseline gap-2 rounded-sm border px-3 py-1 text-left`}
              >
                <span className={`font-bold ${flyable ? '' : 'opacity-50'}`}>{flight.title}</span>
                {checkride && (
                  <span className="text-xs font-bold tracking-wider uppercase opacity-65">
                    Checkride
                  </span>
                )}
                {!flyable && <span className="sr-only">(locked)</span>}
                <StarRow count={stars[id] ?? 0} className="ml-auto text-sm" />
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
