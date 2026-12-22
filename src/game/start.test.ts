import { expect, test } from 'bun:test'
import { HANGAR } from '../sim/aircraft'
import { AIRPORTS } from '../world/island'
import { Sound } from './audio'

// Bun has no Web Audio, so the flights start without opening the sound
Sound.prototype.start = () => {}
const { game, suits } = await import('./game')

test('any aircraft can start at any airport, even one too short for it', () => {
  for (const spec of HANGAR) {
    for (const airport of AIRPORTS) {
      game.selectAircraft(spec.id)
      game.selectDeparture(airport.name)
      expect(game.getState().selected).toBe(spec)
      expect(game.getState().departure).toBe(airport)
      for (const start of [game.startAtStand, game.startOnRunway]) {
        start()
        for (let i = 0; i < 6; i++) game.frame(1 / 30)
        expect(`${spec.id} ${airport.code} ${game.getState().crash}`).toBe(
          `${spec.id} ${airport.code} null`
        )
      }
    }
  }
})

test('the random choice picks a new aircraft and an airport with room for it', () => {
  for (let i = 0; i < 60; i++) {
    const before = game.getState().selected
    game.shuffle()
    const { selected, departure } = game.getState()
    expect(selected).not.toBe(before)
    const roomy = AIRPORTS.filter(airport => suits(selected, airport))
    // Only the Space Shuttle outgrows every runway, and it gets the longest
    expect(roomy.length > 0 ? roomy : [AIRPORTS[0]]).toContain(departure)
  }
})

test('free flight starts with more headwind than tailwind on the runway', () => {
  for (let i = 0; i < 40; i++) {
    game.shuffle()
    game.startOnRunway()
    const runway = game.getState().departure.runways[0]
    const off = ((game.windFrom - runway.heading) * Math.PI) / 180
    expect(Math.cos(off)).toBeGreaterThan(0)
  }
})
