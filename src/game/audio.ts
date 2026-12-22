import type { FlightSim } from '../sim/flight-sim'

/** What the player should hear: the aircraft in flight, only the crash, or nothing. */
export type SoundMode = 'flying' | 'crashed' | 'silent'

/** Another aircraft close enough to hear. */
export type Passing = {
  /** Metres away, and m/s it closes in, negative once it has passed. */
  distance: number
  closing: number
  /** -1 on the left to 1 on the right. */
  side: number
}

/** What shapes the sound besides the aircraft itself. */
export type Surroundings = {
  /** Heard from the cockpit, where the hull muffles the engines and the wind. */
  cockpit: boolean
  /** 0 in the dry, 1 in rain, more in a downpour. */
  rain: number
  /** Rolling on grass rather than pavement. */
  rough: boolean
  passing: Passing | null
}

/** One steady sound: `level` is its volume and `filter` shapes its tone. */
type Layer = { level: GainNode; filter: BiquadFilterNode }

const SPEED_OF_SOUND = 343
// Other aircraft are silent beyond this many metres
export const EARSHOT = 3500
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

/**
 * Synthesised sound: engines, wind, the stall horn, tyres, landing gear, flaps, switches,
 * rain, other aircraft, and crashes.
 */
export class Sound {
  /** Everything outside the hull, which the cockpit muffles. */
  private hull: Layer | null = null
  private tyres: Layer | null = null
  private rain: Layer | null = null
  private flyby: (Layer & { pan: StereoPannerNode; whine: OscillatorNode }) | null = null
  private motor: (Layer & { hum: OscillatorNode }) | null = null
  // Where the flaps and gear were last frame, to hear them move
  private flaps = 0
  private gear = 1
  private gearMoving = false
  private last = 0
  private context: AudioContext | null = null
  private master: GainNode | null = null
  private noise: AudioBuffer | null = null
  private engine: OscillatorNode | null = null
  private engineSub: OscillatorNode | null = null
  private engineFilter: BiquadFilterNode | null = null
  private engineGain: GainNode | null = null
  private windGain: GainNode | null = null
  private hornGain: GainNode | null = null
  private rocketFilter: BiquadFilterNode | null = null
  private rocketGain: GainNode | null = null
  private hissGain: GainNode | null = null

  /** Lets the sound play once a click or key press allows it, after a start by controller. */
  wake() {
    if (this.context?.state === 'suspended') void this.context.resume()
  }

  /** Creates the audio graph. Browsers only allow this after a click or key press. */
  start() {
    if (this.context) {
      void this.context.resume()
      return
    }
    const context = new AudioContext()
    const master = context.createGain()
    master.gain.value = 0
    master.connect(context.destination)

    const hull = this.layer(context, 'lowpass', 20_000, master)
    hull.level.gain.value = 1

    const engineFilter = context.createBiquadFilter()
    engineFilter.type = 'lowpass'
    const engineGain = context.createGain()
    engineGain.gain.value = 0
    engineFilter.connect(engineGain).connect(hull.filter)
    const engine = context.createOscillator()
    engine.type = 'sawtooth'
    const engineSub = context.createOscillator()
    engineSub.type = 'square'
    engine.connect(engineFilter)
    engineSub.connect(engineFilter)
    engine.start()
    engineSub.start()

    // Two seconds of white noise: looped for wind, played once for chirps and blasts
    const noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate)
    const samples = noise.getChannelData(0)
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
    const wind = context.createBufferSource()
    wind.buffer = noise
    wind.loop = true
    const windFilter = context.createBiquadFilter()
    windFilter.type = 'bandpass'
    windFilter.frequency.value = 500
    windFilter.Q.value = 0.4
    const windGain = context.createGain()
    windGain.gain.value = 0
    wind.connect(windFilter).connect(windGain).connect(hull.filter)
    wind.start()

    const horn = context.createOscillator()
    horn.type = 'square'
    horn.frequency.value = 540
    const hornGain = context.createGain()
    hornGain.gain.value = 0
    horn.connect(hornGain).connect(master)
    horn.start()

    // The rocket's roar, low and rumbling, and the hiss of Dragon's thrusters
    const rocket = context.createBufferSource()
    rocket.buffer = noise
    rocket.loop = true
    const rocketFilter = context.createBiquadFilter()
    rocketFilter.type = 'lowpass'
    rocketFilter.frequency.value = 400
    const rocketGain = context.createGain()
    rocketGain.gain.value = 0
    rocket.connect(rocketFilter).connect(rocketGain).connect(master)
    rocket.start()
    const hiss = context.createBufferSource()
    hiss.buffer = noise
    hiss.loop = true
    const hissFilter = context.createBiquadFilter()
    hissFilter.type = 'highpass'
    hissFilter.frequency.value = 2500
    const hissGain = context.createGain()
    hissGain.gain.value = 0
    hiss.connect(hissFilter).connect(hissGain).connect(master)
    hiss.start(0, 0.7)

    // Tyres rolling, rain on the windshield, and an aircraft going past, all cut from the noise
    const noisy = (offset: number, layer: Layer) => {
      const source = context.createBufferSource()
      source.buffer = noise
      source.loop = true
      source.connect(layer.filter)
      source.start(0, offset)
      return layer
    }
    this.hull = hull
    this.tyres = noisy(0.3, this.layer(context, 'lowpass', 120, master))
    this.rain = noisy(1.1, this.layer(context, 'highpass', 1700, master))
    const pan = context.createStereoPanner()
    pan.connect(hull.filter)
    const flyby = noisy(1.6, this.layer(context, 'lowpass', 600, pan))
    const whine = context.createOscillator()
    whine.type = 'triangle'
    const whineLevel = context.createGain()
    whineLevel.gain.value = 0.12
    whine.connect(whineLevel).connect(flyby.filter)
    whine.start()
    this.flyby = { ...flyby, pan, whine }
    // The electric and hydraulic motors behind the flaps and the landing gear
    const motor = this.layer(context, 'lowpass', 900, master)
    const hum = context.createOscillator()
    hum.type = 'sawtooth'
    hum.connect(motor.filter)
    hum.start()
    this.motor = { ...motor, hum }

    Object.assign(this, {
      rocketFilter,
      rocketGain,
      hissGain,
      context,
      master,
      noise,
      engine,
      engineSub,
      engineFilter,
      engineGain,
      windGain,
      hornGain
    })
  }

  /** A filter and a volume, silent until it is turned up, playing into `output`. */
  private layer(
    context: AudioContext,
    type: BiquadFilterType,
    hz: number,
    output: AudioNode
  ): Layer {
    const filter = context.createBiquadFilter()
    filter.type = type
    filter.frequency.value = hz
    const level = context.createGain()
    level.gain.value = 0
    filter.connect(level).connect(output)
    return { level, filter }
  }

  /** Forgets where the flaps and gear were, so a new flight starts without their motors. */
  settle(sim: FlightSim) {
    this.flaps = sim.flapPosition
    this.gear = sim.gearPosition
    this.gearMoving = false
  }

  /** Matches the continuous sounds to the aircraft and what surrounds it. */
  update(sim: FlightSim, mode: SoundMode, around: Surroundings) {
    const { context, master, engine, engineSub, engineFilter, engineGain, windGain, hornGain } =
      this
    if (!context || !master || !engine || !engineSub || !engineFilter) return
    const now = context.currentTime
    const flying = mode === 'flying'
    master.gain.setTargetAtTime(mode === 'silent' ? 0 : 1, now, 0.08)
    const jet = sim.spec.engine.type === 'jet'
    // The fastest engine sets the pitch, so one running engine is heard among stopped ones
    let rpm = 0
    for (const state of sim.engines) rpm = Math.max(rpm, state.rpm)
    const { rotor } = sim.spec
    const turboprop = sim.spec.engine.type === 'turboprop'
    const turning =
      flying &&
      (rotor
        ? sim.rotorSpeed > 0.05
        : turboprop
          ? sim.enginesRunning > 0
          : jet
            ? rpm > 15
            : rpm > 50)
    if (rotor) {
      // Each blade slaps the air once a turn, about 17 times a second at full rotor speed
      const slap = Math.max(1, (sim.rotorSpeed * rotor.speed * rotor.blades) / (Math.PI * 2))
      engine.type = 'sawtooth'
      engine.frequency.setTargetAtTime(slap, now, 0.05)
      engineSub.frequency.setTargetAtTime(slap / 2, now, 0.05)
      engineFilter.frequency.setTargetAtTime(200 + 250 * sim.rotorSpeed, now, 0.05)
      const thump = Math.min(1, sim.rotorSpeed) * (0.05 + 0.08 * sim.enginePower)
      engineGain?.gain.setTargetAtTime(turning ? thump : 0, now, 0.1)
    } else if (jet) {
      // A turbine whines far above the low rumble of its exhaust
      engine.type = 'sine'
      engine.frequency.setTargetAtTime(700 + rpm * 24, now, 0.1)
      engineSub.frequency.setTargetAtTime(45 + rpm * 0.5, now, 0.1)
      engineFilter.frequency.setTargetAtTime(4000, now, 0.05)
      engineGain?.gain.setTargetAtTime(turning ? 0.012 + 0.02 * sim.enginePower : 0, now, 0.1)
    } else if (turboprop) {
      // Six blades at about 1,000 rpm buzz near 100 Hz, over the whine of the turbine
      const buzz = 70 + 40 * sim.enginePower
      engine.type = 'sawtooth'
      engine.frequency.setTargetAtTime(buzz, now, 0.1)
      engineSub.frequency.setTargetAtTime(buzz / 2, now, 0.1)
      engineFilter.frequency.setTargetAtTime(500 + 900 * sim.enginePower, now, 0.05)
      engineGain?.gain.setTargetAtTime(turning ? 0.03 + 0.06 * sim.enginePower : 0, now, 0.1)
    } else {
      // A four-cylinder engine fires twice per revolution
      const firing = Math.max(rpm / 30, 1)
      engine.type = 'sawtooth'
      engine.frequency.setTargetAtTime(firing, now, 0.05)
      engineSub.frequency.setTargetAtTime(firing / 2, now, 0.05)
      engineFilter.frequency.setTargetAtTime(180 + rpm * 0.3, now, 0.05)
      engineGain?.gain.setTargetAtTime(turning ? 0.04 + 0.1 * sim.enginePower : 0, now, 0.1)
    }
    // Rushing air, louder around lowered gear and flaps, plus the roar of the exhaust on a jet
    const gearOut = sim.spec.retractableGear ? sim.gearPosition * 0.45 : 0
    const drag = 1 + gearOut + sim.flapPosition * 0.3
    const air = Math.min(0.25, (sim.indicatedAirspeed / 70) ** 2 * 0.15) * drag
    const roar = jet && turning ? 0.04 + 0.22 * sim.enginePower + (sim.afterburner ? 0.25 : 0) : 0
    windGain?.gain.setTargetAtTime(flying ? air + roar : 0, now, 0.2)
    hornGain?.gain.setTargetAtTime(flying && sim.stallWarning ? 0.09 : 0, now, 0.03)
    this.rocketGain?.gain.setTargetAtTime(0, now, 0.1)
    this.hissGain?.gain.setTargetAtTime(0, now, 0.05)
    this.updateSurroundings(sim, flying, around, now)
  }

  /** The hull, the tyres, the rain, the motors, and any aircraft going past. */
  private updateSurroundings(sim: FlightSim, flying: boolean, around: Surroundings, now: number) {
    const { hull, tyres, rain, flyby, motor } = this
    if (!hull || !tyres || !rain || !flyby || !motor) return
    const { cockpit } = around
    const speed = sim.groundSpeed
    hull.filter.frequency.setTargetAtTime(cockpit ? 900 : 20_000, now, 0.06)
    // The muffled engines keep their weight in the cockpit
    hull.level.gain.setTargetAtTime(cockpit ? 0.85 : 1, now, 0.06)

    const rolling = flying && sim.onGround && speed > 0.5
    const rumble = Math.min(0.5, speed / 110) * (around.rough ? 1.5 : 1) * (cockpit ? 1.2 : 0.8)
    tyres.level.gain.setTargetAtTime(rolling ? rumble : 0, now, 0.08)
    tyres.filter.frequency.setTargetAtTime((around.rough ? 70 : 100) + speed * 1.6, now, 0.1)

    // Speed drives the drops harder against the windshield
    const drops = around.rain * (cockpit ? 0.05 + Math.min(0.07, speed / 1500) : 0.03)
    rain.level.gain.setTargetAtTime(flying ? drops : 0, now, 0.4)

    const { passing } = around
    if (passing && flying) {
      const near = clamp(1 - passing.distance / EARSHOT, 0, 1)
      // An approaching engine sounds higher, and drops as it goes by
      const pitch = SPEED_OF_SOUND / (SPEED_OF_SOUND - clamp(passing.closing, -250, 250))
      flyby.level.gain.setTargetAtTime(near ** 3 * 0.35, now, 0.1)
      flyby.filter.frequency.setTargetAtTime((250 + 900 * near) * pitch, now, 0.1)
      flyby.whine.frequency.setTargetAtTime(420 * pitch, now, 0.1)
      flyby.pan.pan.setTargetAtTime(clamp(passing.side, -1, 1) * 0.8, now, 0.1)
    } else flyby.level.gain.setTargetAtTime(0, now, 0.2)

    // The motors run while the flaps or gear move, and the gear locks with a clunk
    const elapsed = now - this.last
    this.last = now
    if (elapsed <= 0) return
    const flapsMoving = Math.abs(sim.flapPosition - this.flaps) / elapsed > 0.002
    const gearMoving = Math.abs(sim.gearPosition - this.gear) / elapsed > 0.002
    this.flaps = sim.flapPosition
    this.gear = sim.gearPosition
    if (flying && this.gearMoving && !gearMoving) this.clunk(0.55)
    this.gearMoving = gearMoving
    motor.hum.frequency.setTargetAtTime(gearMoving ? 92 : 148, now, 0.08)
    const loud = (cockpit ? 1 : 0.5) * (gearMoving ? 0.07 : 0.035)
    motor.level.gain.setTargetAtTime(flying && (gearMoving || flapsMoving) ? loud : 0, now, 0.07)
  }

  /**
   * Matches the sounds to a spaceflight: `roar` is the main engines' share of full thrust,
   * `air` how thick the air outside is from 0 to 1, `hiss` the thrusters firing, and `rush`
   * the air tearing past on the way up or down. In a vacuum the roar comes only through the
   * structure, low and dull.
   */
  updateSpace(sound: { roar: number; air: number; hiss: number; rush: number }, audible: boolean) {
    const { context, master, engineGain, windGain, hornGain, rocketFilter, rocketGain, hissGain } =
      this
    if (!context || !master || !rocketFilter) return
    const now = context.currentTime
    master.gain.setTargetAtTime(audible ? 1 : 0, now, 0.08)
    engineGain?.gain.setTargetAtTime(0, now, 0.1)
    hornGain?.gain.setTargetAtTime(0, now, 0.03)
    windGain?.gain.setTargetAtTime(Math.min(0.3, sound.rush * 0.3), now, 0.2)
    this.hull?.filter.frequency.setTargetAtTime(20_000, now, 0.06)
    this.hull?.level.gain.setTargetAtTime(1, now, 0.06)
    for (const layer of [this.tyres, this.rain, this.flyby, this.motor]) {
      layer?.level.gain.setTargetAtTime(0, now, 0.1)
    }
    rocketFilter.frequency.setTargetAtTime(140 + 700 * sound.air, now, 0.2)
    rocketGain?.gain.setTargetAtTime(sound.roar * (0.18 + 0.5 * sound.air), now, 0.1)
    hissGain?.gain.setTargetAtTime(Math.min(1, sound.hiss) * 0.06, now, 0.04)
  }

  /** A clunk through the structure: a stage separating or the docking hooks closing. */
  clunk(power: number) {
    this.burst('lowpass', 900, 60, 0.5 * power, 0.5)
  }

  /**
   * Speaks a cockpit voice phrase with the browser's speech voice. An urgent phrase cuts off
   * whatever is being said; others wait their turn.
   */
  say(phrase: string, urgent: boolean) {
    if (typeof speechSynthesis === 'undefined') return
    if (urgent) speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(phrase)
    utterance.rate = 1.15
    utterance.pitch = 0.85
    speechSynthesis.speak(utterance)
  }

  /** The snap of a cockpit switch or lever. */
  click() {
    this.burst('bandpass', 3200, 1500, 0.35, 0.035)
  }

  /** A short chirp that confirms something was hooked up, set down, or loaded. */
  chirp() {
    this.burst('highpass', 2400, 2400, 0.6, 0.18)
  }

  /**
   * Tyres meeting the runway at `sink` m/s: a light squeal for a smooth landing, and a louder
   * one with a thud through the airframe for a hard one.
   */
  touchdown(sink: number) {
    const hard = clamp(sink / 4, 0, 1)
    this.burst(
      'highpass',
      2700 - 900 * hard,
      2300 - 900 * hard,
      0.22 + 0.4 * hard,
      0.12 + 0.2 * hard
    )
    if (hard > 0.15) this.burst('lowpass', 260, 45, 0.9 * hard, 0.3 + 0.3 * hard)
  }

  /** Deep blast for a crash on land, or a wash of spray for a crash at sea. */
  crash(power: number, inSea: boolean) {
    if (inSea) {
      this.burst('bandpass', 1400, 500, 1.1 * power, 1.8)
      return
    }
    this.burst('lowpass', 1800, 70, 1.1 * power, 2.4)
    const { context, master } = this
    if (!context || !master) return
    // A falling sine adds the thump you feel in the chest
    const now = context.currentTime
    const thump = context.createOscillator()
    thump.frequency.setValueAtTime(75, now)
    thump.frequency.exponentialRampToValueAtTime(28, now + 0.7)
    const gain = context.createGain()
    gain.gain.setValueAtTime(0.9 * power, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.9)
    thump.connect(gain).connect(master)
    thump.start(now)
    thump.stop(now + 1)
  }

  /**
   * Thunder from a lightning flash `distance` metres away. It starts once the sound has
   * travelled that far at 343 m/s. A close strike cracks, then rumbles; a far one only rolls,
   * softer and lower.
   */
  thunder(distance: number) {
    const { context, master, noise } = this
    if (!context || !master || !noise) return
    const start = context.currentTime + distance / 343
    const near = Math.max(0, 1 - distance / 12_000)
    const volume = 0.12 + 0.6 * near * near
    if (near > 0.6) this.roll(start, 'bandpass', 2600, volume * 0.8, 0.01, 0.35)
    // Overlapping rolls make the rumble swell and fade unevenly, longer the farther away
    let at = start
    for (let i = 0; i < 4; i++) {
      const pitch = (90 + 260 * near) * (0.75 + Math.random() * 0.5)
      const loud = volume * (i === 0 ? 1 : 0.5 + Math.random() * 0.5)
      this.roll(at, 'lowpass', pitch, loud, 0.15 + Math.random() * 0.3, 2 + Math.random() * 3)
      at += (0.3 + Math.random() * 0.8) * (1.6 - near)
    }
  }

  /** Plays filtered noise from `at` seconds that swells for `attack` seconds, then fades. */
  private roll(
    at: number,
    type: BiquadFilterType,
    hz: number,
    volume: number,
    attack: number,
    seconds: number
  ) {
    const { context, master, noise } = this
    if (!context || !master || !noise) return
    const source = context.createBufferSource()
    source.buffer = noise
    source.loop = true
    const filter = context.createBiquadFilter()
    filter.type = type
    filter.frequency.value = hz
    const gain = context.createGain()
    gain.gain.setValueAtTime(0.0001, at)
    gain.gain.exponentialRampToValueAtTime(volume, at + attack)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds)
    source.connect(filter).connect(gain).connect(master)
    source.start(at, Math.random())
    source.stop(at + seconds)
  }

  /** Plays filtered noise that fades out, sweeping the filter from one frequency to another. */
  private burst(
    type: BiquadFilterType,
    fromHz: number,
    toHz: number,
    volume: number,
    seconds: number
  ) {
    const { context, master, noise } = this
    if (!context || !master || !noise) return
    const now = context.currentTime
    const source = context.createBufferSource()
    source.buffer = noise
    source.loop = true
    const filter = context.createBiquadFilter()
    filter.type = type
    filter.frequency.setValueAtTime(fromHz, now)
    filter.frequency.exponentialRampToValueAtTime(toHz, now + seconds)
    const gain = context.createGain()
    gain.gain.setValueAtTime(volume, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + seconds)
    source.connect(filter).connect(gain).connect(master)
    source.start(now, Math.random())
    source.stop(now + seconds)
  }
}
