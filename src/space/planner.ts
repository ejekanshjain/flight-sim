import { Vector3 } from 'three'
import type { SpaceFlight } from './flight'
import { gravity, MU, PLANET_RADIUS, STATION_RADIUS } from './orbit'
import { airDensity, BARGE, PAD, planetToMap, RECOVERY } from './site'
import { PORT, PORT_AXIS } from './station'
import { CHUTES, chuteArea, DRAG_AREA, DRAGON, LANDING_BOOSTER, SECOND_STAGE } from './vehicles'

/** What to do next, worked out fresh each frame from where the vehicle is. */
export type Plan = {
  /** A few words for the step, and the instruction with keys in square brackets. */
  step: string
  text: string
  /** The burn to fly: its direction in fixed axes, m/s still to go, and seconds until it starts. */
  burn: { direction: Vector3; deltaV: number; inSeconds: number } | null
  /** Closing in: the change in speed relative to the station to make, in fixed axes. */
  cue: Vector3 | null
  /** Climbing to orbit: the angle above the horizon to hold the nose at, in degrees. */
  pitch: number | null
  /** Coming home: metres east and north of the recovery ship where Dragon will splash down. */
  splash: { east: number; north: number } | null
  /** The chase: the orbit radius it heads for, the station's or a phasing orbit's. */
  target?: number
}

const DEG = 180 / Math.PI
// Metres ahead of the station the chase aims to arrive, to close in on the forward port
const ARRIVE_AHEAD = 1000
// The close-in aims for this far out along the port's line, where docking takes over
export const APPROACH_POINT = 200
// Height the second stage climbs to and levels off at
const LEVEL_OFF = 125_000
// Height of the low point the deorbit burn aims for
const DEORBIT_LOW = 30_000
// Metres between the high and low points within which an orbit counts as round
const ROUND = 1500
// Metres below or above the station a phasing orbit sits, to catch up or fall back
const PHASE = 8000
// m/s left at which a burn counts as done
const DONE = 0.2
// Seconds of warning before a burn: it counts as now inside this
const NOW = 2.5

const wrap = (angle: number) => ((angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
const signedAngle = (angle: number) => wrap(angle + Math.PI) - Math.PI
const angleOf = (position: Vector3) => Math.atan2(-position.z, position.x)

/** The shape of an orbit and where on it the vehicle is. Radii from the planet's centre. */
function orbitOf(position: Vector3, velocity: Vector3) {
  const r = position.length()
  const speed = velocity.length()
  const h = new Vector3().crossVectors(position, velocity)
  const energy = (speed * speed) / 2 - MU / r
  const a = -MU / (2 * energy)
  const eVector = position
    .clone()
    .multiplyScalar(speed * speed - MU / r)
    .addScaledVector(velocity, -position.dot(velocity))
    .divideScalar(MU)
  const e = eVector.length()
  const n = a > 0 ? Math.sqrt(MU / a ** 3) : 0
  // Where on the orbit: the eccentric anomaly from the radius and the climb rate, which stays
  // well behaved on long thin orbits, then the angle past the low point and the times
  const cosE = e > 1e-9 ? (1 - r / a) / e : 1
  const sinE = e > 1e-9 && a > 0 ? position.dot(velocity) / (e * Math.sqrt(MU * a)) : 0
  const E = Math.atan2(sinE, cosE)
  const anomaly = wrap(
    2 *
      Math.atan2(
        Math.sqrt(1 + e) * Math.sin(E / 2),
        Math.sqrt(Math.max(0, 1 - e)) * Math.cos(E / 2)
      )
  )
  const mean = wrap(E - e * Math.sin(E))
  const toHigh = n > 0 ? wrap(Math.PI - mean) / n : Number.POSITIVE_INFINITY
  const toLow = n > 0 ? wrap(-mean) / n : Number.POSITIVE_INFINITY
  return {
    r,
    speed,
    h,
    a,
    e,
    n,
    anomaly,
    high: a * (1 + e),
    low: a * (1 - e),
    toHigh,
    toLow,
    period: n > 0 ? (2 * Math.PI) / n : Number.POSITIVE_INFINITY
  }
}

/** Speed for an orbit of semi-major axis `a` at radius `r`. */
const speedFor = (r: number, a: number) => Math.sqrt(MU * (2 / r - 1 / a))

/** The change of velocity that makes the orbit circular right here, in fixed axes. */
function circularize(position: Vector3, velocity: Vector3) {
  const r = position.length()
  const h = new Vector3().crossVectors(position, velocity)
  const along = new Vector3().crossVectors(h, position).normalize()
  return along.multiplyScalar(Math.sqrt(MU / r)).sub(velocity)
}

const blank = (step: string, text: string): Plan => ({
  step,
  text,
  burn: null,
  cue: null,
  pitch: null,
  splash: null
})

const burnPlan = (
  step: string,
  text: string,
  direction: Vector3,
  deltaV: number,
  inSeconds: number
): Plan => ({
  ...blank(step, text),
  burn: { direction: direction.clone().normalize(), deltaV: Math.abs(deltaV), inSeconds }
})

/** What the flight should do next. */
export function planFor(flight: SpaceFlight): Plan | null {
  const { stack, scenario } = flight
  if (stack === 'booster') return boosterPlan(flight)
  if (stack === 'full' || stack === 'upper') return ascentPlan(flight)
  if (scenario.kind === 'return') return returnPlan(flight)
  if (scenario.kind === 'dock') return dockingPlan(flight)
  if (scenario.kind === 'launch') return blank('Orbit', 'In orbit.')
  return chasePlan(flight)
}

/**
 * The angle above the horizon to fly the climb at. Straight up off the pad, then leaning over
 * steadily through the thick air. The second stage flies a little above its path until the
 * high point reaches 125 km, coasts up to it, then burns there along the horizon to round the orbit out,
 * nose lower if the high point creeps up.
 */
export function ascentPitch(flight: SpaceFlight) {
  const altitude = flight.altitude
  const up = flight.position.clone().normalize()
  const speed = flight.velocity.length()
  const climb = flight.velocity.dot(up)
  if (flight.stack === 'full') {
    if (speed < 60) return 90
    const share = Math.min(1, Math.max(0, (altitude - 600) / 45_000))
    return 88 - 70 * Math.sqrt(share)
  }
  const path = Math.asin(Math.max(-1, Math.min(1, climb / speed))) * DEG
  const o = orbitOf(flight.position, flight.velocity)
  // Above the path while the high point is short of 125 km, more so the shorter it is
  const short = (PLANET_RADIUS + LEVEL_OFF - o.high) / 1000
  if (short > 0) return Math.max(5, Math.min(35, path + short * 0.4))
  const over = (o.high - PLANET_RADIUS - LEVEL_OFF) / 1000
  return Math.max(-30, Math.min(20, -over * 1.5 - climb / 60))
}

function ascentPlan(flight: SpaceFlight): Plan {
  const pitch = ascentPitch(flight)
  const plan = (step: string, text: string): Plan => ({ ...blank(step, text), pitch })
  if (flight.clamped) {
    return flight.lit
      ? plan('Ignition', 'The engines build up thrust, and the clamps let go.')
      : plan('Ready', 'Press [Space] to light the nine first-stage engines.')
  }
  if (flight.stack === 'full') {
    if (flight.tanks.first <= 0) {
      return plan('Staging', 'The first stage is empty: press [Space] to drop it.')
    }
    if (flight.pressure > 25_000 && flight.lever > 0.75) {
      return plan('Max Q', 'The air is pressing hard: ease the throttle back with [S].')
    }
    return plan('First stage', 'Follow the pitch guide: lean east with [↑] as you climb.')
  }
  const o = orbitOf(flight.position, flight.velocity)
  const burning = flight.throttle > 0
  if (o.low > PLANET_RADIUS + 100_000) {
    if (!burning) return plan('Orbit', 'In orbit. Separate Dragon with [Space].')
    return o.high - o.low > 8000
      ? plan('Orbit', 'In orbit. Burn on to round it out, or cut the engine with [X].')
      : plan('Orbit', 'The orbit is round: cut the engine with [X].')
  }
  if (flight.tanks.second <= 0) {
    return plan('Out of propellant', 'The second stage is empty, short of orbit.')
  }
  if (o.high < PLANET_RADIUS + LEVEL_OFF) {
    return burning
      ? plan(
          'Second stage',
          'Burn along your path, following the pitch guide, until the high point reaches 125 km.'
        )
      : plan('Second stage', 'Light the engine with [W] and follow the pitch guide.')
  }
  // The burn at the high point, centred on it: starts half its length before
  const need = Math.sqrt(MU / o.high) - speedFor(o.high, o.a)
  const seconds = need / (SECOND_STAGE.thrust / flight.mass)
  const past = o.toHigh > o.period - 60
  // Once lit it carries on while its middle is still near, so it does not stutter
  if (burning && (o.toHigh < seconds / 2 + 20 || past)) {
    return plan(
      'Round the orbit',
      'Keep burning, following the pitch guide, until the low point clears 100 km.'
    )
  }
  if (burning)
    return plan('Coast', 'The high point is 125 km: cut the engine with [X] and coast up to it.')
  if (o.toHigh > seconds / 2 + 3 && !past) {
    return plan(
      'Coast',
      `Coast up to the high point. Light the engine with [W] in ${Math.round(o.toHigh - seconds / 2)} s.`
    )
  }
  return plan(
    'Round the orbit',
    'Light the engine with [W] and follow the pitch guide to round the orbit out.'
  )
}

/** Docking flights start close: the docking display says the rest. */
function dockingPlan(flight: SpaceFlight): Plan {
  return flight.alignment.range < 10
    ? blank('Dock', 'Slow under 0.1 m/s and keep the cross centred.')
    : blank('Dock', 'Line up on the port with the docking camera [C], then close in.')
}

/** The burns that bring Dragon from its first orbit up to the station, then the close-in. */
function chasePlan(flight: SpaceFlight): Plan {
  const { position, velocity } = flight
  if (flight.stack === 'capsule') return blank('Chase', 'Dragon dropped its trunk and cannot dock.')
  const o = orbitOf(position, velocity)
  const prograde = velocity.clone().normalize()
  const offset = flight.offset(new Vector3())
  const range = offset.length()

  // 1. Out of the air for good: raise the low point at the high point
  if (o.low < PLANET_RADIUS + 95_000) {
    if (o.toHigh < NOW || o.toHigh > o.period - NOW) {
      const change = circularize(position, velocity)
      return burnPlan(
        'Raise the low point',
        'Burn now along the planned burn: [1] points Dragon, hold [B].',
        change,
        change.length(),
        0
      )
    }
    const atHigh = Math.sqrt(MU / o.high) - speedFor(o.high, o.a)
    return burnPlan(
      'Raise the low point',
      'Wait for the high point, then burn prograde. Speed up time with [.].',
      prograde,
      atHigh,
      o.toHigh
    )
  }

  // 2. Into the station's plane, at a crossing of the equator
  const tilt = Math.acos(Math.min(1, Math.abs(o.h.y) / o.h.length()))
  if (tilt > 0.05 / DEG) {
    const node = new Vector3(0, 1, 0).cross(o.h).normalize()
    const along = position.clone().normalize()
    let u = Math.acos(Math.max(-1, Math.min(1, node.dot(along))))
    if (new Vector3().crossVectors(node, along).dot(o.h) < 0) u = 2 * Math.PI - u
    const toNode = ((u < Math.PI ? Math.PI : 2 * Math.PI) - u) / o.n
    const change = new Vector3(0, -velocity.y, 0)
    if (toNode < NOW || Math.abs(position.y) < 200) {
      return burnPlan(
        'Match the plane',
        'Burn now to level into the station’s plane: [1] and hold [B].',
        change,
        change.length(),
        0
      )
    }
    return burnPlan(
      'Match the plane',
      'Wait to cross the equator, then burn across the orbit.',
      change,
      o.speed * Math.sin(tilt),
      toNode
    )
  }

  const rs = STATION_RADIUS
  const burning = flight.firing.burn
  // A burn under way finishes the job, so it does not stop at the margin
  const eccentric = o.high - o.low > (burning ? 500 : ROUND)
  // 3. Close in once settled in the station's orbit, or once very near it in a similar one
  // Once closing in, a looser fit keeps it so, rather than flicking back to the burns
  const nearing = flight.plan?.step === 'Close in' || flight.plan?.step === 'Dock'
  const settled = Math.abs(o.a - rs) < 3000 && !eccentric
  const near = range < 3000 && Math.abs(o.a - rs) < (nearing ? 8000 : 3000)
  if ((range < 20_000 && settled) || near) return closeIn(flight, offset)

  const thetaD = angleOf(position)
  const thetaS = angleOf(flight.station.position)
  const nS = Math.sqrt(MU / rs ** 3)
  const ahead = signedAngle(thetaS - thetaD) > 0
  // The height to head for: the station's, or while far along its orbit a phasing orbit
  // below it to catch up or above it to fall back. A phasing height holds until reached.
  const previous = flight.plan?.target
  let target = rs
  if (previous !== undefined && previous !== rs && (eccentric || Math.abs(o.a - previous) > 1500)) {
    target = previous
  } else if (!eccentric && Math.abs(o.a - rs) < 4000) {
    target = rs + (ahead ? -PHASE : PHASE)
  }
  const phasing = target !== rs
  const aimed = (plan: Plan): Plan => ({ ...plan, target })
  const nearLow = o.anomaly < 0.4 || o.anomaly > 2 * Math.PI - 0.4
  const nearHigh = Math.abs(o.anomaly - Math.PI) < 0.4
  const along = (need: number) => (need > 0 ? prograde : prograde.clone().negate())
  // A burn with almost nothing left is done: chasing the last few cm/s only swings Dragon about
  // Burns at the ends of the orbit point straight along or against the motion, steady to
  // hold; the small sideways part left over is put right on the next pass
  const now = (step: string, text: string, change: Vector3) =>
    change.length() < DONE
      ? aimed(blank(step, 'Burn complete: release [B].'))
      : aimed(burnPlan(step, text, along(change.dot(prograde)), change.length(), 0))

  // 4. A transfer burn under way carries on while the far end of the orbit is short of the
  // target: only the burn the planner asked for a moment ago
  const was = flight.plan?.step
  if (burning && (was === 'Transfer burn' || was === 'Phasing')) {
    const need = speedFor(o.r, (o.r + target) / 2) - o.speed
    if (Math.abs(need) > 0.05) {
      return aimed(
        burnPlan(
          was,
          `Keep burning ${need > 0 ? 'prograde' : 'retrograde'} with [B].`,
          along(need),
          need,
          0
        )
      )
    }
  }

  // 5. On a stretched orbit: finish at the target height, or round it out at its nearer end
  if (eccentric) {
    const reaching = Math.abs(o.high - target) < 1500 && o.low < target - 500
    const dropping = Math.abs(o.low - target) < 1500 && o.high > target + 500
    if (reaching || dropping) {
      const wait = reaching ? o.toHigh : o.toLow
      const there = reaching ? nearHigh : nearLow
      const finish = Math.sqrt(MU / target) - speedFor(target, o.a)
      // Centred on the high or low point: start half the burn early
      const early = Math.abs(finish) / DRAGON.burn / 2
      const step = phasing ? 'Phasing' : 'Arrival burn'
      if ((burning && there) || wait < NOW + early || wait > o.period - NOW - early) {
        return now(
          step,
          'Burn now to make the orbit round: [1] and hold [B].',
          circularize(position, velocity)
        )
      }
      let text = `Coast to the ${reaching ? 'high' : 'low'} point, then make the orbit round.`
      if (!phasing) {
        const arriveAt = thetaD + (reaching ? Math.PI - o.anomaly : 2 * Math.PI - o.anomaly)
        const gap = signedAngle(arriveAt - (thetaS + nS * wait)) * rs
        text = `Coast to the station\u2019s height, arriving ${(Math.abs(gap) / 1000).toFixed(1)} km ${gap > 0 ? 'ahead of' : 'behind'} it.`
      }
      return aimed(burnPlan(step, text, along(finish), finish, wait - early))
    }
    // Reshape at the next end of the orbit. Across the target height, bring the other end to
    // it; otherwise round the orbit out at the end nearer it, but never down in the air. A
    // burn under way keeps the end it started at.
    const across = o.low < target && o.high > target
    const lowInAir = o.low < PLANET_RADIUS + 115_000
    const atHigh = burning
      ? nearHigh
      : across
        ? o.toHigh < o.toLow
        : lowInAir || Math.abs(o.high - target) <= Math.abs(o.low - target)
    const wait = atHigh ? o.toHigh : o.toLow
    const there = atHigh ? nearHigh : nearLow
    const r = atHigh ? o.high : o.low
    const other = across ? target : r
    const shape = speedFor(r, (r + other) / 2) - speedFor(r, o.a)
    const early = Math.abs(shape) / DRAGON.burn / 2
    const step = across ? 'Shape the orbit' : 'Round the orbit'
    if ((burning && there) || wait < NOW + early || wait > o.period - NOW - early) {
      const need = speedFor(o.r, (o.r + other) / 2) - o.speed
      if (Math.abs(need) < DONE) return aimed(blank(step, 'Burn complete: release [B].'))
      return aimed(
        burnPlan(
          step,
          `Burn now ${need > 0 ? 'prograde' : 'retrograde'}: [1] and hold [B].`,
          along(need),
          need,
          0
        )
      )
    }
    const goal = across
      ? `bring the ${atHigh ? 'low' : 'high'} point to the station\u2019s height`
      : 'make the orbit round'
    return aimed(
      burnPlan(
        step,
        `Coast to the ${atHigh ? 'high' : 'low'} point, then ${goal}.`,
        along(shape),
        shape,
        wait - early
      )
    )
  }

  // 6. Round, away from the target: drop or climb to the phasing orbit now, or transfer up
  // or down to the station on its window, arriving just ahead of it
  const transfer = (o.a + target) / 2
  const need = speedFor(o.r, transfer) - o.speed
  if (phasing) {
    return aimed(
      burnPlan(
        'Phasing',
        ahead
          ? 'The station is far ahead: burn retrograde now to drop lower and catch up.'
          : 'The station is far behind: burn prograde now to climb and let it catch up.',
        along(need),
        need,
        0
      )
    )
  }
  const flight1 = Math.PI * Math.sqrt(transfer ** 3 / MU)
  const lead = Math.PI - nS * flight1 - ARRIVE_AHEAD / rs
  const phase = wrap(thetaS - thetaD)
  const closing = o.n - nS
  const window = closing > 0 ? wrap(phase - lead) / closing : wrap(lead - phase) / -closing
  const synodic = (2 * Math.PI) / Math.abs(closing)
  const early = Math.abs(need) / DRAGON.burn / 2
  if (window < NOW + early || window > synodic - NOW) {
    return aimed(
      burnPlan(
        'Transfer burn',
        `Burn now ${need > 0 ? 'prograde' : 'retrograde'} toward the station\u2019s height: [1] and hold [B].`,
        along(need),
        need,
        0
      )
    )
  }
  return aimed(
    burnPlan(
      'Transfer burn',
      'Wait for the window, then burn. Speed up time with [.].',
      along(need),
      need,
      window - early
    )
  )
}

/**
 * The last few kilometres: aim for a point 200 m out along the port's line, at a speed
 * that falls as Dragon nears it. The cue is the change to make with the thrusters.
 */
function closeIn(flight: SpaceFlight, offset: Vector3): Plan {
  const { station } = flight
  const point = PORT.clone()
    .addScaledVector(PORT_AXIS, APPROACH_POINT)
    .applyQuaternion(station.quaternion)
  const toward = point.sub(offset)
  const distance = toward.length()
  const spin = new Vector3(0, Math.sqrt(MU / STATION_RADIUS ** 3), 0)
  const relative = flight.velocity
    .clone()
    .sub(station.velocity)
    .sub(new Vector3().crossVectors(spin, offset))
  if (distance < 30 && relative.length() < 0.4) {
    return dockingPlan(flight)
  }
  const speed = Math.min(10, Math.max(0.2, distance / 100))
  const cue = toward.normalize().multiplyScalar(speed).sub(relative)
  return {
    ...blank(
      'Close in',
      `Match the cue with the thrusters, ${(distance / 1000).toFixed(2)} km to go. [4] points at the station.`
    ),
    cue
  }
}

/**
 * Where a capsule coasting from here comes down, stepping its fall as the flight does, with
 * the air and the parachutes opening in stages. Null if it does not come down in one pass.
 */
export function predictSplash(position: Vector3, velocity: Vector3) {
  const p = position.clone()
  const v = velocity.clone()
  const before = new Vector3()
  const after = new Vector3()
  const mass = DRAGON.mass - DRAGON.trunk
  let chutes: 'stowed' | 'drogue' | 'main' = 'stowed'
  let openedAt = 0
  let time = 0
  // One pass round the planet at most: an orbit that only grazes the air has no answer yet
  while (time < 3000) {
    const altitude = p.length() - PLANET_RADIUS
    if (altitude <= 0) return p
    const speed = v.length()
    if (chutes === 'stowed' && altitude < CHUTES.drogueHeight && speed < CHUTES.drogueSpeed) {
      chutes = 'drogue'
      openedAt = time
    }
    if (chutes === 'drogue' && altitude < CHUTES.mainHeight && speed < CHUTES.mainSpeed) {
      chutes = 'main'
      openedAt = time
    }
    const h = altitude < 100_000 ? 0.25 : 2
    const area = DRAG_AREA.capsule + chuteArea(chutes, time - openedAt)
    // Drag taken as a share of speed lost per step, so big parachutes cannot overshoot
    const drag = (0.5 * airDensity(altitude) * speed * area) / mass
    gravity(p, before)
    p.addScaledVector(v, h).addScaledVector(before, (h * h) / 2)
    gravity(p, after)
    v.addScaledVector(before.add(after), h / 2).divideScalar(1 + drag * h)
    time += h
  }
  return null
}

let travel: number | null = null

/**
 * How far round the planet Dragon travels from a deorbit burn at the station's height to
 * splashdown. The planet does not turn, so it is the same from anywhere.
 */
function travelAngle() {
  if (travel !== null) return travel
  const r = STATION_RADIUS
  const start = new Vector3(r, 0, 0)
  const speed = speedFor(r, (r + PLANET_RADIUS + DEORBIT_LOW) / 2)
  const splash = predictSplash(start, new Vector3(0, 0, -speed))
  travel = splash ? wrap(angleOf(splash)) : Math.PI
  return travel
}

/** Dragon's way home: drop the trunk, burn retrograde at the right place, and ride it down. */
function returnPlan(flight: SpaceFlight): Plan {
  const { position, velocity } = flight
  const o = orbitOf(position, velocity)
  const altitude = flight.altitude
  // Only a low point deep in the air brings Dragon down on this pass, where a prediction holds
  const landing = o.low < PLANET_RADIUS + 70_000 ? predictSplash(position, velocity) : null
  let splash: Plan['splash'] = null
  if (landing) {
    const map = planetToMap(landing, new Vector3())
    splash = { east: map.x - RECOVERY.x, north: RECOVERY.z - map.z }
  }
  const withSplash = (plan: Plan): Plan => ({ ...plan, splash })
  if (flight.chutes !== 'stowed') {
    return withSplash(
      blank(
        'Parachutes',
        flight.chutes === 'main'
          ? 'Under the main parachutes, down to splashdown at about 7 m/s.'
          : 'The drogues steady Dragon. The mains open at 2 km.'
      )
    )
  }
  if (altitude < 100_000) {
    return withSplash(
      blank(
        'Re-entry',
        'Keep the heat shield forward: retrograde [3]. The parachutes open by themselves.'
      )
    )
  }
  if (flight.stack === 'dragon') {
    return withSplash(
      blank('Trunk', 'Drop the trunk with [Space]: it would burn up and tear Dragon apart.')
    )
  }
  const retrograde = velocity.clone().normalize().negate()
  const need = Math.max(0, o.speed - speedFor(o.r, (o.r + PLANET_RADIUS + DEORBIT_LOW) / 2))
  const beyond = splash ? splash.east : null
  // Burning: carry on until the splashdown point comes back to the recovery ship
  if (flight.firing.burn && (beyond === null || beyond > 0)) {
    const left =
      beyond === null
        ? 'Dragon still stays in orbit'
        : `splashdown ${(beyond / 1000).toFixed(0)} km past the ship`
    return withSplash(
      burnPlan('Deorbit burn', `Keep burning retrograde: ${left}.`, retrograde, need, 0)
    )
  }
  if (beyond !== null) {
    return withSplash(
      blank(
        'Coast',
        flight.firing.burn
          ? 'Stop the burn: release [B]. Dragon comes down by the recovery ship.'
          : 'Coast down. Hold retrograde with [3] so the heat shield leads into the air.'
      )
    )
  }
  // Start early enough that the burn's whole arc ends short of the ship
  const burnSeconds = need / DRAGON.burn
  const recovery = (RECOVERY.x - PAD.x) / PLANET_RADIUS
  const burnAt = recovery - travelAngle() - o.n * burnSeconds
  const wait = wrap(burnAt - angleOf(position)) / o.n
  if (wait < NOW || wait > o.period - 20) {
    return withSplash(
      burnPlan(
        'Deorbit burn',
        'Burn now, retrograde: [3] and hold [B] until the splashdown point reaches the ship.',
        retrograde,
        need,
        0
      )
    )
  }
  return withSplash(
    burnPlan(
      'Deorbit burn',
      'Turn retrograde with [3] and wait for the burn. Speed up time with [.].',
      retrograde,
      need,
      wait
    )
  )
}

/**
 * Metres the booster falls while stopping at full throttle from `sinking` m/s, with the air
 * helping: stepped a tenth of a second at a time.
 */
function stoppingHeight(flight: SpaceFlight, sinking: number) {
  let mass = LANDING_BOOSTER.dry + flight.tanks.booster
  const flow = LANDING_BOOSTER.thrust / (LANDING_BOOSTER.ispVacuum * 9.81)
  const thrust = flow * LANDING_BOOSTER.ispSea * 9.81
  let speed = sinking
  let fallen = 0
  const altitude = flight.altitude
  for (let step = 0; step < 600 && speed > 0; step++) {
    const drag = (0.5 * airDensity(altitude - fallen) * speed * speed * DRAG_AREA.booster) / mass
    speed -= (thrust / mass + drag - 9.81) * 0.1
    fallen += speed * 0.1
    mass -= flow * 0.1
  }
  return fallen
}

/** Over the barge: how far off it is, and when to light the engine for the landing burn. */
function boosterPlan(flight: SpaceFlight): Plan {
  const map = planetToMap(flight.position, new Vector3())
  const altitude = map.y - BARGE.deck
  const up = flight.position.clone().normalize()
  const sinking = -flight.velocity.dot(up)
  const east = BARGE.x - map.x
  const north = map.z - BARGE.z
  const where = `The barge is ${Math.round(Math.abs(east))} m ${east >= 0 ? 'east' : 'west'}, ${Math.round(Math.abs(north))} m ${north >= 0 ? 'north' : 'south'}.`
  if (flight.throttle > 0) {
    const legs = flight.legs ? '' : ' Legs down with [G]!'
    return blank('Landing burn', `Ease the throttle to touch down under 6 m/s.${legs}`)
  }
  // Light up a little before the full-throttle stopping height, so the throttle has room
  const light = stoppingHeight(flight, sinking) + sinking * 1.6
  if (sinking > 5 && altitude < light) {
    return blank('Light the engine', 'Light the engine now: hold [W]!')
  }
  return blank(
    'Steer',
    `${where} Tilt the nose toward it with the arrows. Light the engine at about ${Math.round(light)} m.`
  )
}
