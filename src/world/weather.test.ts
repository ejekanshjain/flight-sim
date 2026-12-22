import { expect, test } from 'bun:test'
import { seededRandom } from './noise'
import { HOURS, Outside, WEATHER } from './weather'

test('a full day passes in 48 minutes and comes back to the same hour', () => {
  const outside = new Outside()
  outside.setTime('evening')
  outside.passTime(24 * 60)
  expect(outside.hour).toBeCloseTo((HOURS.evening + 12) % 24)
  outside.passTime(24 * 60)
  expect(outside.hour).toBeCloseTo(HOURS.evening)
})

test('the weather holds for a while, then turns smoothly, and reaches every kind in time', () => {
  const outside = new Outside(seededRandom(4))
  outside.setWeather('clear')
  const seen = new Set<string>()
  let cover = outside.now.cover
  let rain = outside.now.rain
  for (let second = 0; second < 60 * 60 * 6; second++) {
    outside.passWeather(1)
    seen.add(outside.to)
    // No jump in the clouds or the rain from one second to the next
    expect(Math.abs(outside.now.cover - cover)).toBeLessThan(0.05)
    expect(Math.abs(outside.now.rain - rain)).toBeLessThan(0.05)
    cover = outside.now.cover
    rain = outside.now.rain
    if (outside.from === outside.to) expect(outside.now).toEqual(WEATHER[outside.to])
  }
  expect([...seen].sort()).toEqual(['clear', 'cloudy', 'fog', 'rain', 'storm'])
})

test('a storm only grows out of rain', () => {
  const outside = new Outside(seededRandom(9))
  outside.setWeather('clear')
  let before = outside.to
  for (let second = 0; second < 60 * 60 * 6; second++) {
    outside.passWeather(1)
    if (outside.to === 'storm' && before !== 'storm') expect(before).toBe('rain')
    before = outside.to
  }
})
