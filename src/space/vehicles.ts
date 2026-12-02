import { Vector3 } from 'three'

/**
 * What is flying, from the full rocket down to the capsule alone. `booster` is a first stage
 * on its own, coming back to land.
 */
export type Stack = 'full' | 'upper' | 'dragon' | 'capsule' | 'booster'

/** A rocket stage: masses in kg, thrust in newtons in a vacuum, and specific impulse in seconds. */
export type Stage = {
  name: string
  dry: number
  propellant: number
  thrust: number
  ispSea: number
  ispVacuum: number
  /** Lowest throttle the engines run at once lit, as a share of full. */
  minThrottle: number
  engines: number
}

/**
 * Falcon 9 scaled for the smaller planet. Real dry masses and Dragon, but tanks loaded only
 * as far as the lower orbital speed needs, and engines throttled to match: liftoff at
 * about 1.5 times the rocket's weight.
 */
export const FIRST_STAGE: Stage = {
  name: 'First stage',
  dry: 25_600,
  propellant: 59_300,
  thrust: 1_830_000,
  ispSea: 283,
  ispVacuum: 312,
  minThrottle: 0.57,
  engines: 9
}

export const SECOND_STAGE: Stage = {
  name: 'Second stage',
  dry: 3900,
  propellant: 14_000,
  thrust: 200_000,
  ispSea: 200,
  ispVacuum: 348,
  minThrottle: 0.39,
  engines: 1
}

/**
 * The first stage coming home, as the real one: about 26 t empty with the last few tonnes of
 * propellant for the landing burn on its centre engine, which cannot throttle low enough to
 * hover.
 */
export const LANDING_BOOSTER: Stage = {
  name: 'Booster',
  dry: 25_600,
  propellant: 4500,
  thrust: 914_000,
  ispSea: 282,
  ispVacuum: 311,
  minThrottle: 0.4,
  engines: 1
}

/**
 * Crew Dragon in its own axes: x right, y up, and -z out through the nose, where the docking
 * ring is. The trunk behind it carries solar cells and drops away before re-entry.
 */
export const DRAGON = {
  mass: 12_500,
  trunk: 1400,
  /** Face of the docking ring, ahead of the middle of the capsule. */
  port: new Vector3(0, 0, -2.45),
  /** Spheres round the capsule and the trunk behind it, for bumping into the station. */
  hull: [
    { center: new Vector3(0, 0, -0.5), radius: 1.9 },
    { center: new Vector3(0, 0, 2.4), radius: 2.1 }
  ],
  /** m/s² of full translation on each axis, and of the Draco burn along the nose. */
  push: 0.12,
  burn: 0.45,
  /** rad/s² of full rotation. */
  turn: 0.035,
  /** Share of full push and turn with Shift held, for the last few metres. */
  fine: 0.25,
  /** Seconds of specific impulse, and the turning inertia and lever for propellant use. */
  isp: 290,
  inertia: 28_000,
  lever: 1.8
}

/** Drag area times drag coefficient, in m², for each stack and for the parachutes. */
export const DRAG_AREA: Record<Stack, number> = {
  full: 2.6,
  upper: 2.6,
  dragon: 10.8,
  capsule: 14,
  // Falling engines first with the grid fins out
  booster: 10.5
}
export const DROGUE_AREA = 52
export const MAIN_AREA = 3600

/**
 * When the parachutes open by themselves: below these heights and speeds. They open in
 * stages over these seconds, as the real ones are let out.
 */
export const CHUTES = {
  drogueHeight: 5500,
  drogueSpeed: 290,
  mainHeight: 2000,
  mainSpeed: 80,
  drogueOpening: 3,
  mainOpening: 10
}

/** Drag area of the parachutes `opened` seconds after the last set came out. */
export function chuteArea(chutes: 'stowed' | 'drogue' | 'main', opened: number) {
  if (chutes === 'drogue') return DROGUE_AREA * Math.min(1, opened / CHUTES.drogueOpening)
  if (chutes === 'main') {
    return DROGUE_AREA + (MAIN_AREA - DROGUE_AREA) * Math.min(1, (opened / CHUTES.mainOpening) ** 2)
  }
  return 0
}

/**
 * Where each piece sits along the rocket, in metres up from the first stage's engines, and
 * where each stack turns and is placed from: about its middle. Up the rocket is -z.
 */
export const LAYOUT = {
  firstStage: { bottom: 0, top: 47.7 },
  secondStage: { bottom: 42, top: 60 },
  trunk: { bottom: 60, top: 62.8 },
  /** Dragon's middle: its own axes start here. */
  dragon: 64.04,
  reference: { full: 28, upper: 56, dragon: 64.04, capsule: 64.04, booster: 20 } as Record<
    Stack,
    number
  >,
  /** Height of each stack's lowest point below its reference, for touching the ground. */
  base: { full: 28, upper: 14, dragon: 4.1, capsule: 1.3, booster: 22 } as Record<Stack, number>
}

/** Turn authority in rad/s²: with the engines lit, from gas jets alone, and the grid fins at 20 kPa. */
export const TURN: Record<Stack, { burning: number; coasting: number }> = {
  full: { burning: 0.05, coasting: 0.01 },
  upper: { burning: 0.08, coasting: 0.025 },
  dragon: { burning: DRAGON.turn, coasting: DRAGON.turn },
  capsule: { burning: DRAGON.turn, coasting: DRAGON.turn },
  booster: { burning: 0.12, coasting: 0.03 }
}
export const GRID_FINS = 0.12
