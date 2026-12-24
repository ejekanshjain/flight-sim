import { Color, Vector3 } from 'three'
import type { Conditions } from '../world/weather'
import {
  clearSkyUniform,
  cloudLight,
  cloudShadow,
  FOG_DENSITY,
  farGroundLight,
  fogUniform,
  horizon,
  lightLevel,
  nightUniform,
  SUN_DIRECTION,
  sunColor,
  sunGlow,
  zenith
} from './atmosphere'

/** Light and sky colours at one hour, in clear weather. */
type Palette = {
  /** Toward the sun. x east, y up, z south. */
  sun: Vector3
  sunColor: Color
  sunIntensity: number
  sky: Color
  ground: Color
  ambient: number
  horizon: Color
  zenith: Color
  glow: Color
  /** Brightness of unlit sprites and water. */
  light: number
  night: number
}

const palette = (p: {
  sun: [number, number, number]
  sunColor: string
  sunIntensity: number
  sky: string
  ground: string
  ambient: number
  horizon: string
  zenith: string
  glow: string
  light: number
  night: number
}): Palette => ({
  ...p,
  sun: new Vector3(...p.sun).normalize(),
  sunColor: new Color(p.sunColor),
  sky: new Color(p.sky),
  ground: new Color(p.ground),
  horizon: new Color(p.horizon),
  zenith: new Color(p.zenith),
  glow: new Color(p.glow)
})

// Toward the moon, which stands still through the night
const MOON = new Vector3(-0.35, 0.62, 0.55).normalize()

const NIGHT = palette({
  sun: [0, -1, 0],
  sunColor: '#a8bde6',
  sunIntensity: 0.85,
  sky: '#3a5080',
  ground: '#141822',
  ambient: 1.25,
  horizon: '#17243c',
  zenith: '#050a18',
  glow: '#000000',
  light: 0.16,
  night: 1
})
const MIDDAY = palette({
  sun: [0.45, 0.62, 0.43],
  sunColor: '#fff0d4',
  sunIntensity: 3.5,
  sky: '#b7d2f4',
  ground: '#6a6450',
  ambient: 1.05,
  horizon: '#b3d0e8',
  zenith: '#1c5ab4',
  glow: '#000000',
  light: 1,
  night: 0
})

/**
 * The sky through the day, by the hour it looks like that. Between two hours the light
 * blends. The sun rises in the east and sets in the west, and the moon takes over the
 * moment `night` passes one half, when neither gives any light.
 */
const DAY: [hour: number, palette: Palette][] = [
  [0, NIGHT],
  [4.8, NIGHT],
  [
    5.8,
    palette({
      sun: [0.97, -0.07, 0.24],
      sunColor: '#ff9a5c',
      sunIntensity: 0,
      sky: '#5a6a98',
      ground: '#2a2a33',
      ambient: 0.7,
      horizon: '#76799a',
      zenith: '#16275a',
      glow: '#c2602a',
      light: 0.36,
      night: 0.24
    })
  ],
  [
    6.6,
    palette({
      sun: [0.96, 0.13, 0.23],
      sunColor: '#ffbd86',
      sunIntensity: 2.7,
      sky: '#a3afd4',
      ground: '#55504a',
      ambient: 1.3,
      horizon: '#cdbfb8',
      zenith: '#2c5099',
      glow: '#b8652a',
      light: 0.74,
      night: 0
    })
  ],
  [
    8,
    palette({
      sun: [0.9, 0.38, 0.2],
      sunColor: '#ffdcae',
      sunIntensity: 3.3,
      sky: '#b3caee',
      ground: '#5f5a4c',
      ambient: 1.1,
      horizon: '#c6d5e2',
      zenith: '#2c66bb',
      glow: '#7a4d22',
      light: 0.92,
      night: 0
    })
  ],
  [12.5, MIDDAY],
  [15.5, { ...MIDDAY, sun: new Vector3(-0.5, 0.56, 0.24).normalize() }],
  [
    18,
    palette({
      sun: [-0.95, 0.15, -0.22],
      sunColor: '#ffae6c',
      sunIntensity: 3.5,
      sky: '#a2aed4',
      ground: '#57514a',
      ambient: 1.55,
      horizon: '#d2bda9',
      zenith: '#29498f',
      glow: '#cc6f22',
      light: 0.78,
      night: 0
    })
  ],
  [
    18.9,
    palette({
      sun: [-0.96, -0.06, -0.24],
      sunColor: '#ff8a50',
      sunIntensity: 0,
      sky: '#66699a',
      ground: '#2c2a33',
      ambient: 0.75,
      horizon: '#8a7590',
      zenith: '#1a2759',
      glow: '#d2602a',
      light: 0.4,
      night: 0.24
    })
  ],
  [20, NIGHT],
  [24, NIGHT]
]

const day: Palette = { ...NIGHT, sun: new Vector3() }
for (const name of ['sunColor', 'sky', 'ground', 'horizon', 'zenith', 'glow'] as const) {
  day[name] = new Color()
}

/** Blends the sky for an hour from 0 to 24 into `day`. */
function paletteAt(hour: number) {
  const after = Math.max(
    1,
    DAY.findIndex(([at]) => at >= hour)
  )
  const [from, a] = DAY[after - 1]
  const [to, b] = DAY[after]
  const share = (hour - from) / (to - from)
  const mix = (x: number, y: number) => x + (y - x) * share
  for (const name of ['sunColor', 'sky', 'ground', 'horizon', 'zenith', 'glow'] as const) {
    day[name].lerpColors(a[name], b[name], share)
  }
  for (const name of ['sunIntensity', 'ambient', 'light', 'night'] as const) {
    day[name] = mix(a[name], b[name])
  }
  if (day.night >= 0.5) {
    // Moonlight fades in from nothing as the moon takes the sun's place
    day.sun.copy(MOON)
    day.sunColor.copy(NIGHT.sunColor)
    day.sunIntensity = NIGHT.sunIntensity * (day.night * 2 - 1)
  } else {
    day.sun
      .copy(a === NIGHT ? b.sun : a.sun)
      .lerp(b === NIGHT ? a.sun : b.sun, share)
      .normalize()
    if (a === NIGHT || b === NIGHT) day.sunIntensity = 0
  }
  // The glow of the sun below the horizon is gone by the time the moon takes over
  day.glow.multiplyScalar(Math.max(0, 1 - day.night * 2))
}

/** Live lighting values the light components read every frame. */
export const environment = {
  sunIntensity: 3,
  sky: new Color('#c3d8f2'),
  ground: new Color('#6a6450'),
  ambient: 1.05,
  /** 0 in clear air, 1 under or inside an overcast deck. */
  overcast: 0,
  /** 1 inside the cloud deck. */
  inCloud: 0,
  rain: 0,
  /** Rain falls only below the cloud base. */
  raining: false
}

const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

/** Haze density that hides things at about `metres`, for exponential-squared fog. */
const densityFor = (metres: number) => 1.9 / metres

const grey = new Color()
const cloud = new Color()
// Sodium and halogen lamps on an airport's masts, and the pale concrete they light
const FLOODLIGHT = new Color('#ffe0b4')
const FLOODLIT_GROUND = new Color('#8d7a60')
const luminance = (color: Color) => color.r * 0.3 + color.g * 0.55 + color.b * 0.15
// Storm light has a grey-green cast
const STORM_TINT = new Color(0.86, 0.97, 0.9)
// The cold blue-white of a lightning flash
const FLASH = new Color(0.82, 0.86, 1)
const tint = new Color()
/** Gives a grey as much of the storm's green cast as there is of a storm. */
const tinted = (color: Color, storm: number) =>
  color.multiply(tint.setScalar(1).lerp(STORM_TINT, storm))
// Inside a storm cell the cloud is dark and dense
const CELL_GREY = new Color(0.11, 0.125, 0.12)

/**
 * Sets the shared sky, haze, and light values for the hour, the weather, and the camera
 * height: under an overcast deck the light goes dull, inside it the view whites out, and
 * above it the sun shines again. `cumulus` (0 to 1) is how deep the camera is inside a
 * fair-weather cloud. In a storm, `flash` (0 to about 1) is the lightning lighting the
 * scene, and `cell` (0 to 1) how deep the camera is inside a storm cell. `floodlit` (0 to 1)
 * is how near the aircraft stands to the floodlights of an apron, which shine at night.
 */
export function updateEnvironment(
  hour: number,
  conditions: Conditions,
  eyeHeight: number,
  cumulus = 0,
  flash = 0,
  cell = 0,
  floodlit = 0
) {
  paletteAt(hour)
  const { base, top, cover, storm, fog, gloom } = conditions
  // How far into or under the deck the camera is, with soft edges so nothing pops
  const under = cover * (1 - smoothstep(top - 40, top + 40, eyeHeight))
  const inside =
    cover *
    smoothstep(base - 40, base + 40, eyeHeight) *
    (1 - smoothstep(top - 40, top + 40, eyeHeight))
  const dull = Math.min(1, Math.max(under + fog, cell))
  const mix = (a: number, b: number) => a + (b - a) * storm

  SUN_DIRECTION.copy(day.sun)
  sunColor.copy(day.sunColor)
  sunGlow.copy(day.glow).multiplyScalar(1 - dull)
  nightUniform.value = day.night
  clearSkyUniform.value = 1 - dull
  // A low sun reaches in under the clouds, and moonlight is too weak for shadows to show
  cloudShadow.value =
    0.62 * (1 - dull) * smoothstep(0.08, 0.35, day.sun.y) * Math.max(0, 1 - day.night * 2)

  // Overcast skies turn grey at the brightness of the clear sky, darker in rain and storms
  tinted(grey.setScalar(luminance(day.horizon) * gloom), storm)
  horizon.copy(day.horizon).lerp(grey, dull)
  tinted(grey.setScalar(luminance(day.zenith) * gloom * 1.1), storm)
  zenith.copy(day.zenith).lerp(grey, dull)
  // Inside the cloud everything fades to the cloud's own colour, darker in a storm
  cloud.setScalar(Math.min(0.92, luminance(day.horizon) * mix(1.05, 0.55)))
  horizon.lerp(tinted(cloud, storm), Math.max(inside, cumulus * 0.85))
  horizon.lerp(cloud.copy(CELL_GREY).multiplyScalar(day.light + 0.1), cell)
  // Cloud and fog hide the whole sky, so no darker band may show between it and the horizon,
  // nor pale hills against it
  zenith.lerp(horizon, Math.max(inside, cumulus * 0.85, Math.min(1, fog)))

  // Clear air thins with height, so the view opens up as you climb
  const clear = FOG_DENSITY * (1 - 0.35 * smoothstep(200, 4500, eyeHeight))
  let density = clear + (densityFor(conditions.visibility) - clear) * Math.min(1, under + fog)
  density += (densityFor(110) - density) * inside
  density += (densityFor(160) - density) * cumulus * 0.8
  // Rain and cloud inside a storm cell close in to a few hundred metres
  density += (densityFor(450) - density) * cell
  fogUniform.value = density

  // A storm keeps less of the daylight than an ordinary overcast
  const shade = 1 - mix(0.85, 0.93) * dull
  environment.sunIntensity = day.sunIntensity * shade
  environment.sky.copy(day.sky).lerp(tinted(grey.setScalar(luminance(day.sky)), storm), dull)
  environment.ground.copy(day.ground)
  environment.ambient = day.ambient * (1 + mix(0.5, -0.2) * dull)
  const lamps = floodlit * day.night
  const moonlit = luminance(environment.sky) * environment.ambient
  environment.sky.lerp(FLOODLIGHT, lamps * 0.75)
  environment.ground.lerp(FLOODLIT_GROUND, lamps * 0.75)
  environment.ambient += lamps * 0.2
  farGroundLight.value = moonlit / (luminance(environment.sky) * environment.ambient)
  environment.overcast = dull
  environment.inCloud = Math.max(inside, cell, cumulus)
  environment.rain = conditions.rain
  environment.raining = conditions.rain > 0.02 && eyeHeight < top

  lightLevel.value = day.light * (1 - mix(0.3, 0.55) * dull)
  cloudLight.value.copy(day.sunColor).lerp(grey.setScalar(1), 0.55 + 0.35 * dull)
  // Moonlight leaves clouds only a little paler than the night sky
  const dimmed = 1 - 0.55 * day.night
  cloudLight.value.multiplyScalar(day.light * dimmed * (1 - mix(0.25, 0.5) * dull))

  if (flash <= 0.001) return
  // Lightning lights the sky, the cloud, and everything under it for a moment
  const burst = Math.min(flash, 1.2)
  horizon.lerp(FLASH, Math.min(1, burst * 0.7))
  zenith.lerp(FLASH, Math.min(1, burst * 0.55))
  environment.sky.lerp(FLASH, Math.min(1, burst))
  environment.ambient += burst * 2.6
  lightLevel.value += burst * 0.7
  cloudLight.value.lerp(FLASH, Math.min(1, burst * 0.8))
}
