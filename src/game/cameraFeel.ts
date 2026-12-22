import { Vector3 } from 'three'
import type { FlightSim } from '../sim/flight-sim'

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)
const right = new Vector3()

// Airspeed, as a share of the aircraft's manoeuvring speed, where the view starts to widen,
// and where it is widest
const WIDEN_FROM = 0.7
const WIDEN_TO = 2.6
// Acceleration in m/s² that pushes the view all the way back
const FULL_PUSH = 11
// Descent rate in m/s at touchdown that gives the hardest thump
const HARDEST_LANDING = 4
// The thump is a spring: how stiff it is, and how fast it settles
const SPRING = 160
const DAMPING = 13

/**
 * How the aircraft's motion moves the camera: the push of the engines, the pull of a turn,
 * the shake near a stall or on a rough roll, and the thump of a landing. Every value is a
 * share of its largest effect, and the camera turns them into metres and radians.
 */
export class CameraFeel {
  /** 0 when slow, 1 at top speed: the view widens. */
  widen = 0
  /** -1 braking hard to 1 accelerating hard: the camera falls back. */
  push = 0
  /** Bank eased over time, -1 left to 1 right: the view leans into the turn. */
  lean = 0
  /** Load beyond 1 g, about -0.5 to 1: the camera sinks as the aircraft pulls up. */
  heavy = 0
  /** Bounce of the landing gear, up or down. */
  thump = 0
  /** Shake up and down, and side to side. */
  shakeX = 0
  shakeY = 0
  private thumpSpeed = 0
  private lastSpeed: number | null = null
  private wasOnGround = true
  private lastSink = 0
  private clock = 0

  reset() {
    this.widen = 0
    this.push = 0
    this.lean = 0
    this.heavy = 0
    this.thump = 0
    this.shakeX = 0
    this.shakeY = 0
    this.thumpSpeed = 0
    this.lastSpeed = null
    this.wasOnGround = true
    this.lastSink = 0
  }

  /** Follows the aircraft for `dt` seconds. */
  update(dt: number, sim: FlightSim) {
    if (dt <= 0) return
    this.clock += dt
    const speed = sim.trueAirspeed
    const last = this.lastSpeed ?? speed
    this.lastSpeed = speed
    const fast = sim.indicatedAirspeed / sim.spec.maneuverSpeed
    const wide = clamp((fast - WIDEN_FROM) / (WIDEN_TO - WIDEN_FROM), 0, 1)
    const ease = (rate: number) => 1 - Math.exp(-dt * rate)
    this.widen += (wide - this.widen) * ease(1.2)
    // A jump in speed is a new flight being set up, not the engines
    const change = (speed - last) / dt
    const pushed = Math.abs(change) > 60 ? 0 : clamp(change / FULL_PUSH, -1, 1)
    this.push += (pushed - this.push) * ease(1.8)
    right.set(1, 0, 0).applyQuaternion(sim.orientation)
    this.lean += (clamp(-right.y, -1, 1) - this.lean) * ease(2.5)
    this.heavy += (clamp((sim.gLoad - 1) / 5, -0.5, 1) - this.heavy) * ease(3)

    if (sim.onGround && !this.wasOnGround && this.lastSink > 0.3) {
      this.thumpSpeed -= 13 * clamp(this.lastSink / HARDEST_LANDING, 0.08, 1)
    }
    this.wasOnGround = sim.onGround
    this.lastSink = -sim.verticalSpeed
    // Small steps keep the spring steady at low frame rates
    const steps = Math.ceil(dt * 120)
    for (let i = 0; i < steps; i++) {
      const step = dt / steps
      this.thumpSpeed += (-SPRING * this.thump - DAMPING * this.thumpSpeed) * step
      this.thump += this.thumpSpeed * step
    }

    let shake = 0
    if (!sim.onGround) {
      if (sim.stallWarning) shake = 0.35
      shake = Math.max(shake, Math.min(1, sim.stall))
      if (sim.afterburner) shake = Math.max(shake, 0.12)
    } else shake = Math.min(0.3, sim.groundSpeed / 260)
    // Waves that never line up read as a tremble, where random jumps would flicker
    const t = this.clock
    this.shakeX = shake * (Math.sin(t * 53) * 0.6 + Math.sin(t * 83 + 1.3) * 0.4)
    this.shakeY = shake * (Math.sin(t * 61 + 0.7) * 0.6 + Math.sin(t * 97 + 2.1) * 0.4)
  }
}
