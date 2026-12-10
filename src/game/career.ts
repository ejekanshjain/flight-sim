import { SPACE_SCENARIOS, type SpaceScenario } from '../space/flight'
import { fpm, MISSIONS, type Mission } from './missions'

/** The licences every pilot earns first, then tracks that open side by side. */
export type Track =
  | 'Licences'
  | 'Airline'
  | 'Fighter'
  | 'Bomber'
  | 'Helicopter'
  | 'Test Pilot'
  | 'Astronaut'
export const TRACKS: Track[] = [
  'Licences',
  'Airline',
  'Fighter',
  'Bomber',
  'Helicopter',
  'Test Pilot',
  'Astronaut'
]

/** A rank: the flights that earn it, in order. The last is the checkride. */
export type Rank = {
  id: string
  /** What the pilot is called once the checkride is passed. */
  title: string
  track: Track
  /** The rank to hold before this one opens, or null for the first. */
  after: string | null
  flights: string[]
}

export const RANKS: Rank[] = [
  {
    id: 'private',
    title: 'Private Pilot',
    track: 'Licences',
    after: null,
    flights: ['basics', 'takeoff', 'landing', 'short-strip']
  },
  {
    id: 'commercial',
    title: 'Commercial Pilot',
    track: 'Licences',
    after: 'private',
    flights: [
      'mustang-takeoff',
      'mustang-race',
      'airliner-start',
      'autopilot-ils',
      'morning-shuttle'
    ]
  },
  {
    id: 'first-officer',
    title: 'First Officer',
    track: 'Airline',
    after: 'commercial',
    flights: ['island-hopper', 'night-fog', 'engine-out', 'storm-approach']
  },
  {
    id: 'captain',
    title: 'Airline Captain',
    track: 'Airline',
    after: 'first-officer',
    flights: ['hydraulics', 'gear-stuck', 'dual-fire', 'wing-delivery', 'fuel-leak']
  },
  {
    id: 'fighter',
    title: 'Fighter Pilot',
    track: 'Fighter',
    after: 'commercial',
    flights: ['island-ring', 'northern-dash', 'city-run', 'dogfight']
  },
  {
    id: 'strike',
    title: 'Strike Pilot',
    track: 'Fighter',
    after: 'fighter',
    flights: ['missile-run', 'tower-strike', 'under-the-radar']
  },
  {
    id: 'ace',
    title: 'Ace',
    track: 'Fighter',
    after: 'strike',
    flights: ['intercept', 'escort', 'night-storm-dogfight', 'ace-in-a-day']
  },
  {
    id: 'bomber',
    title: 'Bomber Pilot',
    track: 'Bomber',
    after: 'commercial',
    flights: ['first-drop', 'night-run', 'stealth-strike', 'demolition']
  },
  {
    id: 'rescue',
    title: 'Rescue Pilot',
    track: 'Helicopter',
    after: 'commercial',
    flights: ['rooftop-landing', 'sea-rescue', 'tower-takedown', 'autorotation']
  },
  {
    id: 'test',
    title: 'Test Pilot',
    track: 'Test Pilot',
    after: 'fighter',
    flights: ['supersonic', 'shuttle-landing']
  },
  {
    id: 'astronaut',
    title: 'Astronaut',
    track: 'Astronaut',
    after: 'test',
    flights: ['final-approach', 'station-approach', 'launch', 'return']
  },
  {
    id: 'commander',
    title: 'Spacecraft Commander',
    track: 'Astronaut',
    after: 'astronaut',
    flights: ['rendezvous', 'booster', 'mission']
  }
]

/** A career flight: a mission over the islands, or a spaceflight. */
export type Flight =
  | { id: string; title: string; mission: Mission; scenario?: undefined }
  | { id: string; title: string; scenario: SpaceScenario; mission?: undefined }

/** The mission or spaceflight with this id. */
export function flightById(id: string): Flight {
  const mission = MISSIONS.find(candidate => candidate.id === id)
  if (mission) return { id, title: mission.title, mission }
  const scenario = SPACE_SCENARIOS.find(candidate => candidate.id === id)
  if (scenario) return { id, title: scenario.title, scenario }
  throw new Error(
    `Career flight ${id} is neither a mission nor a spaceflight, so its rank cannot open`
  )
}

export const missionById = (id: string) => {
  const mission = MISSIONS.find(candidate => candidate.id === id)
  if (!mission) throw new Error(`Career flight ${id} is not a mission, so its rank cannot open`)
  return mission
}

/** Best stars per mission id, 1 to 3. A mission with none has not been passed. */
export type Stars = Record<string, number>

/** True once the rank's checkride is passed. */
export const earned = (rank: Rank, stars: Stars) => (stars[rank.flights.at(-1) ?? ''] ?? 0) > 0

export function rankOpen(rank: Rank, stars: Stars) {
  const before = RANKS.find(candidate => candidate.id === rank.after)
  return !before || earned(before, stars)
}

/**
 * Whether a career flight can be flown: its rank is open, and for the checkride every
 * other flight of the rank is passed. The others open together, in any order.
 */
export function flightOpen(rank: Rank, id: string, stars: Stars) {
  if (!rankOpen(rank, stars)) return false
  if (id !== rank.flights.at(-1)) return true
  return rank.flights.slice(0, -1).every(flight => (stars[flight] ?? 0) > 0)
}

/** The highest rank held: the last one earned, in the order the ranks are listed. */
export function currentTitle(stars: Stars) {
  return RANKS.filter(rank => earned(rank, stars)).at(-1)?.title ?? 'Student Pilot'
}

/** The id of the next open career flight after `id`, or null when nothing more is open. */
export function nextFlight(id: string, stars: Stars): string | null {
  const order = RANKS.flatMap(rank => rank.flights.map(flight => ({ rank, flight })))
  const index = order.findIndex(entry => entry.flight === id)
  const after = [...order.slice(index + 1), ...order.slice(0, index)]
  const next = after.find(
    entry => !(stars[entry.flight] > 0) && flightOpen(entry.rank, entry.flight, stars)
  )
  return next?.flight ?? null
}

// A third star for finishing with this share of the time limit to spare
const QUICK_SHARE = 1 / 3

/** What earns the third star, beyond passing and flying clean, or null when clean earns it. */
export function bonusFor(mission: Mission) {
  const limits = (mission.failures ?? []).flatMap(failure => failure.touchdownLimit ?? [])
  if (limits.length > 0) {
    const soft = fpm(Math.min(...limits) / 2)
    return { kind: 'touchdown' as const, soft, text: `Touch down under ${soft} ft/min` }
  }
  if (mission.timeLimit) {
    // Whole minutes, so the test says exactly what it checks
    const minutes = Math.round((mission.timeLimit * (1 - QUICK_SHARE)) / 60)
    return {
      kind: 'time' as const,
      within: minutes * 60,
      text: `Finish within ${minutes} min`
    }
  }
  return null
}

export type Grade = {
  stars: number
  clean: boolean
  /** The third star's test, whether this flight met it, and this flight's figure. */
  bonus: { text: string; met: boolean; yours: string } | null
}

/**
 * Stars for a passed mission. One for passing, one for a clean flight, and one for the
 * mission's own test: a soft touchdown, or time to spare. With no such test, a clean flight
 * earns that star too.
 */
export function grade(
  mission: Mission,
  flight: { clean: boolean; seconds: number; touchdown?: number }
): Grade {
  const bonus = bonusFor(mission)
  if (!bonus) return { stars: flight.clean ? 3 : 1, clean: flight.clean, bonus: null }
  const { touchdown, seconds } = flight
  const met =
    bonus.kind === 'touchdown'
      ? touchdown !== undefined && touchdown < bonus.soft
      : seconds <= bonus.within
  const minutes = Math.floor(seconds / 60)
  const yours =
    bonus.kind === 'touchdown'
      ? `${touchdown ?? 0} ft/min`
      : `${minutes}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
  return {
    stars: 1 + Number(flight.clean) + Number(met),
    clean: flight.clean,
    bonus: { text: bonus.text, met, yours }
  }
}

const STARS_KEY = 'island-flyer-stars'
// Passes were saved without stars before the career
const OLD_PASSED_KEY = 'island-flyer-missions-passed'

/** Best stars per mission saved in this browser. Storage can be blocked, so a failure reads as none. */
export function loadStars(): Stars {
  try {
    const stars: Stars = {}
    const old = JSON.parse(localStorage.getItem(OLD_PASSED_KEY) ?? '[]')
    if (Array.isArray(old)) for (const id of old) if (typeof id === 'string') stars[id] = 1
    const stored = JSON.parse(localStorage.getItem(STARS_KEY) ?? '{}')
    for (const [id, count] of Object.entries(stored ?? {})) {
      if (typeof count === 'number' && count >= 1 && count <= 3) stars[id] = Math.floor(count)
    }
    return stars
  } catch {
    return {}
  }
}

/** The stars with this flight's count kept if it beats the best so far, saved for next time. */
export function recordStars(stars: Stars, id: string, count: number): Stars {
  const next = { ...stars, [id]: Math.max(stars[id] ?? 0, count) }
  try {
    localStorage.setItem(STARS_KEY, JSON.stringify(next))
  } catch {
    // Without storage the stars last until the page closes
  }
  return next
}

/** Hours in the air and landings, across every flight. */
export type Logbook = { seconds: number; landings: number }

const LOGBOOK_KEY = 'island-flyer-logbook'

export function loadLogbook(): Logbook {
  try {
    const stored = JSON.parse(localStorage.getItem(LOGBOOK_KEY) ?? '{}')
    const number = (value: unknown) =>
      typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
    return { seconds: number(stored?.seconds), landings: Math.floor(number(stored?.landings)) }
  } catch {
    return { seconds: 0, landings: 0 }
  }
}

export function saveLogbook(logbook: Logbook) {
  try {
    localStorage.setItem(LOGBOOK_KEY, JSON.stringify(logbook))
  } catch {
    // Without storage the logbook lasts until the page closes
  }
}
