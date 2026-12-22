import type { TimeOfDay, Weather } from '../game/game'

/** The air and sky at one moment. The scene, the bumps, and the sound all read the same one. */
export type Conditions = {
  /** Bottom and top of the overcast layer in metres above sea level. */
  base: number
  top: number
  /** Share of the sky the overcast layer covers, 0 to 1. */
  cover: number
  /** How far you can see under the overcast, in metres. */
  visibility: number
  /** 1 in rain, more in a storm's downpour. */
  rain: number
  /** Scales the bumps, which are strongest inside cloud. */
  turbulence: number
  /** Brightness of the grey sky, as a share of a clear one. */
  gloom: number
  /** Share of a full thunderstorm and of thick fog, 0 to 1. */
  storm: number
  fog: number
}

const CLEAR: Conditions = {
  base: 700,
  top: 1300,
  cover: 0,
  visibility: 40_000,
  rain: 0,
  turbulence: 0,
  gloom: 0.8,
  storm: 0,
  fog: 0
}

/** What each weather setting means for the flight and the scene. */
export const WEATHER: Record<Weather, Conditions> = {
  clear: CLEAR,
  cloudy: { ...CLEAR, cover: 1, visibility: 22_000, turbulence: 0.5 },
  rain: {
    ...CLEAR,
    base: 450,
    top: 1700,
    cover: 1,
    visibility: 6000,
    rain: 1,
    turbulence: 0.9,
    gloom: 0.62
  },
  fog: { ...CLEAR, visibility: 900, turbulence: 0.1, gloom: 0.95, fog: 1 },
  // Thunderstorms: a dark, heavy deck, downpours, and storm cells towering through it
  storm: {
    ...CLEAR,
    base: 420,
    top: 1900,
    cover: 1,
    visibility: 12_000,
    rain: 1.7,
    turbulence: 1,
    gloom: 0.42,
    storm: 1
  }
}

/** The hour, from 0 to 24, that each time of day in the menu starts at. */
export const HOURS: Record<TimeOfDay, number> = { night: 0, morning: 8, noon: 12.5, evening: 18 }

// A full day passes in 48 minutes
const HOURS_PER_SECOND = 1 / 120
// Seconds one kind of weather lasts, and seconds it takes to turn into the next
const SPELL = { min: 150, max: 330 }
const TURN = 80
/** What each weather can turn into, with the chance of each. Only neighbours follow each other. */
const NEXT: Record<Weather, readonly (readonly [Weather, number])[]> = {
  clear: [
    ['cloudy', 0.85],
    ['fog', 0.15]
  ],
  cloudy: [
    ['clear', 0.5],
    ['rain', 0.5]
  ],
  rain: [
    ['cloudy', 0.65],
    ['storm', 0.35]
  ],
  storm: [['rain', 1]],
  fog: [['clear', 1]]
}

const mix = (a: number, b: number, share: number) => a + (b - a) * share

/** Blends two kinds of weather into `out`. */
function blend(from: Conditions, to: Conditions, share: number, out: Conditions) {
  // A layer that forms or clears keeps its own height; only two real layers meet halfway
  const height = from.cover === 0 ? 1 : to.cover === 0 ? 0 : share
  out.base = mix(from.base, to.base, height)
  out.top = mix(from.top, to.top, height)
  out.cover = mix(from.cover, to.cover, share)
  // Haze adds up as one over the distance you can see
  out.visibility = 1 / mix(1 / from.visibility, 1 / to.visibility, share)
  out.rain = mix(from.rain, to.rain, share)
  out.turbulence = mix(from.turbulence, to.turbulence, share)
  out.gloom = mix(from.gloom, to.gloom, share)
  out.storm = mix(from.storm, to.storm, share)
  out.fog = mix(from.fog, to.fog, share)
}

/**
 * The live hour and weather around the islands. `set` holds them still. `pass` moves the
 * sun along and lets one kind of weather turn into the next.
 */
export class Outside {
  hour = HOURS.noon
  readonly now: Conditions = { ...CLEAR }
  /** The weather turning into `to`. Both are the same while it holds. */
  from: Weather = 'clear'
  to: Weather = 'clear'
  /** Seconds until the next change starts, or since the current one did. */
  private wait = SPELL.min
  private turning = 0

  constructor(private readonly random: () => number = Math.random) {}

  setTime(time: TimeOfDay) {
    this.hour = HOURS[time]
  }

  setWeather(weather: Weather) {
    this.from = weather
    this.to = weather
    this.turning = 0
    this.wait = mix(SPELL.min, SPELL.max, this.random())
    Object.assign(this.now, WEATHER[weather])
  }

  passTime(dt: number) {
    this.hour = (this.hour + dt * HOURS_PER_SECOND) % 24
  }

  /** Advances the weather. Returns true when a change starts or ends. */
  passWeather(dt: number) {
    if (this.from === this.to) {
      this.wait -= dt
      if (this.wait > 0) return false
      let draw = this.random()
      const choices = NEXT[this.from]
      const chosen = choices.find(([, chance]) => {
        draw -= chance
        return draw < 0
      })
      this.to = (chosen ?? choices[0])[0]
      this.turning = 0
      return true
    }
    this.turning += dt
    if (this.turning >= TURN) {
      this.setWeather(this.to)
      return true
    }
    const share = this.turning / TURN
    blend(WEATHER[this.from], WEATHER[this.to], share * share * (3 - 2 * share), this.now)
    return false
  }
}
