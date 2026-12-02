import { expect, test } from 'bun:test'
import { SPACE_SCENARIOS } from '../space/flight'
import {
  currentTitle,
  earned,
  flightOpen,
  grade,
  loadStars,
  missionById,
  nextFlight,
  RANKS,
  type Stars
} from './career'
import { MISSIONS } from './missions'

const rank = (id: string) => RANKS.find(candidate => candidate.id === id) ?? RANKS[0]
const passAll = (ids: string[], stars: Stars = {}) =>
  Object.fromEntries([...Object.entries(stars), ...ids.map(id => [id, 1])]) as Stars

test('the career flies every mission and spaceflight once, and each rank follows one that exists', () => {
  const flights = RANKS.flatMap(candidate => candidate.flights).sort()
  const all = [...MISSIONS, ...SPACE_SCENARIOS].map(flight => flight.id).sort()
  expect(flights).toEqual(all)
  for (const candidate of RANKS) {
    if (candidate.after) expect(RANKS.map(other => other.id)).toContain(candidate.after)
  }
})

test('lessons open together, the checkride after them, and the checkride opens the next ranks', () => {
  const privatePilot = rank('private')
  const [first, second, third, checkride] = privatePilot.flights
  expect(currentTitle({})).toBe('Student Pilot')
  expect([first, second, third].every(id => flightOpen(privatePilot, id, {}))).toBe(true)
  expect(flightOpen(privatePilot, checkride, passAll([first, second]))).toBe(false)
  expect(flightOpen(rank('commercial'), 'mustang-takeoff', {})).toBe(false)

  const lessons = passAll([first, second, third])
  expect(flightOpen(privatePilot, checkride, lessons)).toBe(true)
  expect(nextFlight(third, lessons)).toBe(checkride)

  const licensed = passAll([checkride], lessons)
  expect(earned(privatePilot, licensed)).toBe(true)
  expect(currentTitle(licensed)).toBe('Private Pilot')
  expect(flightOpen(rank('commercial'), 'mustang-takeoff', licensed)).toBe(true)
  // The tracks after Commercial Pilot stay shut until it is earned
  expect(flightOpen(rank('fighter'), 'island-ring', licensed)).toBe(false)
})

test('stars: one for a pass, one for flying clean, one for the soft touchdown or time to spare', () => {
  // The landing lesson allows 600 ft/min, so under 300 earns the third star
  const landing = missionById('landing')
  expect(grade(landing, { clean: true, seconds: 90, touchdown: 180 }).stars).toBe(3)
  expect(grade(landing, { clean: true, seconds: 90, touchdown: 420 })).toMatchObject({
    stars: 2,
    bonus: { met: false, yours: '420 ft/min' }
  })
  expect(grade(landing, { clean: false, seconds: 90, touchdown: 420 }).stars).toBe(1)

  // Six minutes allowed: two thirds of it is 4 min
  const race = missionById('island-ring')
  expect(grade(race, { clean: true, seconds: 239 }).bonus).toMatchObject({
    text: 'Finish within 4 min',
    met: true
  })
  expect(grade(race, { clean: true, seconds: 241 }).stars).toBe(2)

  // With no landing or time limit to judge, a clean flight earns both other stars
  const basics = missionById('basics')
  expect(grade(basics, { clean: true, seconds: 400 }).stars).toBe(3)
  expect(grade(basics, { clean: false, seconds: 400 }).stars).toBe(1)
})

test('missions passed before the career count as one star, and saved stars are checked', () => {
  const saved = new Map<string, string>([
    ['island-flyer-missions-passed', JSON.stringify(['basics', 'landing', 7])],
    ['island-flyer-stars', JSON.stringify({ landing: 3, takeoff: 9, autorotation: 'lots' })]
  ])
  const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    value: { getItem: (key: string) => saved.get(key) ?? null },
    configurable: true
  })
  expect(loadStars()).toEqual({ basics: 1, landing: 3 })
  if (real) Object.defineProperty(globalThis, 'localStorage', real)
  else Reflect.deleteProperty(globalThis, 'localStorage')
})
