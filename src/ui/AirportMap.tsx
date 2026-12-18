import { memo, useCallback, useMemo, useRef, useState } from 'react'
import { game } from '../game/game'
import type { FlightSim } from '../sim/flight-sim'
import {
  AIRPORTS,
  type Airport,
  fromStrip,
  HELIPADS,
  outside,
  type Point,
  runwayNumber,
  type Strip
} from '../world/island'
import { AMBER, GREEN, MAGENTA, SCREEN, WHITE } from './Glass'
import { DEGREES, KNOTS_PER_MS, setText, useTelemetry } from './telemetry'

// The map is drawn the way the airport display of an Airbus A380 draws it: grey pavement
// on black, blue-grey aprons, teal buildings, yellow taxiway names, and a magenta aircraft
// under a compass arc.
const RUNWAY = '#3b3e41'
const PAVED = '#84888b'
const APRON = '#586a82'
const TAXI_YELLOW = '#f0c81e'
const BUILT = '#1c7c84'
const BUILT_EDGE = '#45c4cc'
const CYAN = '#6fd8e8'
// Distance in metres from the aircraft to the compass arc: 0.2 NM while it taxis, and
// 0.5 NM on a takeoff or landing roll, with the ground speeds in m/s that switch between them
const RANGES = { near: 370.4, far: 926 }
const ZOOM_OUT_ABOVE = 30
const ZOOM_IN_BELOW = 22
// Where the aircraft sits on the screen while the map moves under it, the radius of the
// arc round it, and the screen's half height and half width
const OWN_Y = 46
const ARC = 126
const EDGE = 90
const SIDE = 112
// A runway ahead is called out below this ground speed in m/s, this many seconds before
// the aircraft reaches it, and never from less than this many metres away
const ADVISORY_SPEED = 20.6
const ADVISORY_SECONDS = 7
const ADVISORY_REACH = 70

const corners = (strip: Strip) => [
  fromStrip(strip, -strip.length / 2, -strip.width / 2),
  fromStrip(strip, -strip.length / 2, strip.width / 2),
  fromStrip(strip, strip.length / 2, strip.width / 2),
  fromStrip(strip, strip.length / 2, -strip.width / 2)
]
const points = (list: Point[]) =>
  list.map(({ x, z }) => `${x.toFixed(1)},${z.toFixed(1)}`).join(' ')
const outline = (strip: Strip) => points(corners(strip))

/** Places along a taxiway where its name shows: a few on a long one, the middle of a short one. */
function nameSpots(taxiway: Strip) {
  const shares = taxiway.length > 1200 ? [-0.38, -0.2, 0.2, 0.38] : [0]
  return shares.map(share => fromStrip(taxiway, taxiway.length * share, 0))
}

/**
 * Text that keeps its size and stays upright while the map turns and zooms under it. The
 * display sets `--turn` and `--zoom` once a frame, and every label follows.
 */
function Label(props: {
  at: Point
  children: string
  fill: string
  boxed?: boolean
  framed?: boolean
  size?: number
}) {
  const size = props.size ?? 8
  const width = props.children.length * size * 0.62 + 2.4
  return (
    <g transform={`translate(${props.at.x.toFixed(1)} ${props.at.z.toFixed(1)})`}>
      <g style={{ transform: 'rotate(var(--turn)) scale(var(--zoom))' }}>
        {props.boxed && (
          <rect
            x={-width / 2}
            y={-size * 0.62}
            width={width}
            height={size * 1.24}
            fill="#06080a"
            stroke={props.framed ? props.fill : 'none'}
            strokeWidth="0.7"
          />
        )}
        <text
          y={size * 0.36}
          textAnchor="middle"
          fontSize={size}
          fontWeight="bold"
          fill={props.fill}
        >
          {props.children}
        </text>
      </g>
    </g>
  )
}

/**
 * One airport drawn in metres, north up: its pavement, the lines to taxi along, hold
 * lines, buildings, stands, and names. The display moves and turns the whole drawing.
 */
const Chart = memo(function Chart({ airport }: { airport: Airport }) {
  const pad = HELIPADS.find(candidate => candidate.airport === airport.code)
  const thin = { vectorEffect: 'non-scaling-stroke' } as const
  return (
    <>
      <polygon
        points={points(airport.boundary)}
        fill="#0b0f0e"
        stroke="#4a5257"
        strokeWidth="0.5"
        {...thin}
      />
      {airport.track.length > 0 && (
        <polyline points={points(airport.track)} fill="none" stroke="#2c3236" strokeWidth="5" />
      )}
      {[...airport.roads, ...airport.carParks].map(road => (
        <polygon key={outline(road)} points={outline(road)} fill="#24292c" />
      ))}
      {[...airport.aprons, ...airport.pads].map(apron => (
        <polygon key={outline(apron)} points={outline(apron)} fill={APRON} />
      ))}
      {airport.taxiways.map(taxiway => (
        <polygon key={outline(taxiway)} points={outline(taxiway)} fill={PAVED} />
      ))}
      {airport.fillets.map(fillet => (
        <polygon key={points(fillet.points)} points={points(fillet.points)} fill={PAVED} />
      ))}
      {airport.guides.map(guide => (
        <polyline
          key={points(guide)}
          points={points(guide)}
          fill="none"
          stroke={TAXI_YELLOW}
          strokeWidth="0.6"
          {...thin}
        />
      ))}
      {airport.runways.map(runway => {
        const along = (metres: number, across = 0) => fromStrip(runway, metres, across)
        const [from, to] = [along(-runway.length / 2 + 60), along(runway.length / 2 - 60)]
        return (
          <g key={outline(runway)} stroke={WHITE} {...thin}>
            <polygon points={outline(runway)} fill={RUNWAY} strokeWidth="0.9" {...thin} />
            <line
              x1={from.x}
              y1={from.z}
              x2={to.x}
              y2={to.z}
              strokeWidth="0.6"
              strokeDasharray="5 4"
              {...thin}
            />
            {/* The bar across each threshold */}
            {[-1, 1].map(end => {
              const bar = end * (runway.length / 2 - 25)
              const [left, right] = [along(bar, -runway.width / 2), along(bar, runway.width / 2)]
              return (
                <line
                  key={end}
                  x1={left.x}
                  y1={left.z}
                  x2={right.x}
                  y2={right.z}
                  strokeWidth="1.4"
                  {...thin}
                />
              )
            })}
          </g>
        )
      })}
      {airport.holds.map(hold => {
        const from = fromStrip(hold, 0, -hold.width / 2)
        const to = fromStrip(hold, 0, hold.width / 2)
        return (
          <line
            key={outline(hold)}
            x1={from.x}
            y1={from.z}
            x2={to.x}
            y2={to.z}
            stroke="#e5503f"
            strokeWidth="1.6"
            {...thin}
          />
        )
      })}
      {airport.buildings.map(building => (
        <polygon
          key={outline(building)}
          points={outline(building)}
          fill={BUILT}
          stroke={BUILT_EDGE}
          strokeWidth="0.5"
          {...thin}
        />
      ))}
      {pad && (
        <>
          <circle
            cx={pad.x}
            cy={pad.z}
            r={pad.radius}
            fill={APRON}
            stroke={WHITE}
            strokeWidth="0.6"
            {...thin}
          />
          <Label at={pad} fill={WHITE}>
            H
          </Label>
        </>
      )}
      {/* Names clutter the plan of the whole airport, so they show only on the moving map */}
      <g className="in-data-[plan=true]:hidden">
        {airport.taxiways.flatMap(taxiway =>
          nameSpots(taxiway).map(spot => (
            <Label key={`${taxiway.name} ${spot.x} ${spot.z}`} at={spot} fill={TAXI_YELLOW} boxed>
              {taxiway.name}
            </Label>
          ))
        )}
        {[...airport.gates, ...airport.ramps, ...airport.spots].map(stand => (
          <Label key={`${stand.x} ${stand.z}`} at={stand} fill={CYAN} size={7}>
            {stand.name}
          </Label>
        ))}
      </g>
      {airport.runways.flatMap(runway =>
        [-1, 1].map(end => (
          <Label
            key={`${runway.heading} ${end}`}
            at={fromStrip(runway, end * (runway.length / 2 + 45), 0)}
            fill={WHITE}
            size={9}
            boxed
            framed
          >
            {runwayNumber(runway.heading + (end > 0 ? 180 : 0))}
          </Label>
        ))
      )}
    </>
  )
})

/** The airport nearest a point on the map. */
function nearestAirport(x: number, z: number) {
  let nearest = AIRPORTS[0]
  let best = Number.POSITIVE_INFINITY
  for (const airport of AIRPORTS) {
    const distance = Math.hypot(airport.x - x, airport.z - z)
    if (distance < best) {
      best = distance
      nearest = airport
    }
  }
  return nearest
}

/** Scale and centre that fit a whole airport on the screen, north up. */
function planOf(airport: Airport) {
  const xs = airport.boundary.map(point => point.x)
  const zs = airport.boundary.map(point => point.z)
  const [wide, tall] = [Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)]
  return {
    x: (Math.max(...xs) + Math.min(...xs)) / 2,
    z: (Math.max(...zs) + Math.min(...zs)) / 2,
    scale: Math.min((SIDE * 2 - 16) / wide, (EDGE * 2 - 44) / tall)
  }
}

/** The runway an aircraft taxiing at this speed and heading is about to enter, or null. */
function runwayAhead(airport: Airport, sim: FlightSim) {
  if (sim.groundSpeed > ADVISORY_SPEED) return null
  const reach = Math.max(ADVISORY_REACH, sim.groundSpeed * ADVISORY_SECONDS)
  const { x, z } = sim.position
  for (const runway of airport.runways) {
    if (outside(runway, x, z) === 0) continue
    for (const share of [0.34, 0.67, 1]) {
      const ahead = reach * share
      if (
        outside(runway, x + Math.sin(sim.heading) * ahead, z - Math.cos(sim.heading) * ahead) === 0
      )
        return runway
    }
  }
  return null
}

const ROSE_TICKS = Array.from({ length: 72 }, (_, i) => i * 5)

/**
 * Airport map, after the one in an Airbus A380. On the ground at an airport it is a moving
 * map that turns with the aircraft under a compass arc: runways, named taxiways, the
 * yellow lines to follow, red hold lines, stands, and buildings. It shows 0.2 NM ahead at
 * taxi speed and 0.5 NM on a takeoff or landing roll, and calls out a runway the aircraft
 * is about to enter. Anywhere else it shows a north-up plan of the airport the tuned
 * approach leads to, or of the nearest one.
 */
export function AirportDisplay() {
  const [airport, setAirport] = useState(() =>
    nearestAirport(game.sim.position.x, game.sim.position.z)
  )
  const plan = useMemo(() => planOf(airport), [airport])
  const screen = useRef<SVGSVGElement>(null)
  const world = useRef<SVGGElement>(null)
  const own = useRef<SVGGElement>(null)
  const rose = useRef<SVGGElement>(null)
  const goal = useRef<SVGCircleElement>(null)
  const speed = useRef<SVGTSpanElement>(null)
  const note = useRef<SVGTextElement>(null)
  const range = useRef<SVGTextElement>(null)
  const advisory = useRef<SVGTextElement>(null)
  const view = useRef({ scale: 0, range: RANGES.near, shown: '' })
  useTelemetry(
    useCallback(
      (sim: FlightSim) => {
        const { x, z } = sim.position
        const tuned = game.nav.approach?.end.airport
        const here = nearestAirport(x, z)
        const taxiing = sim.onGround && Math.hypot(here.x - x, here.z - z) < here.reach
        const wanted = taxiing ? here : (tuned ?? here)
        if (wanted !== airport) {
          setAirport(wanted)
          return
        }
        const state = view.current
        const heading = taxiing ? sim.heading * DEGREES : 0
        let scale = plan.scale
        if (taxiing) {
          if (sim.groundSpeed > ZOOM_OUT_ABOVE) state.range = RANGES.far
          else if (sim.groundSpeed < ZOOM_IN_BELOW) state.range = RANGES.near
          const target = ARC / state.range
          // The zoom eases, so the map never jumps as the range changes
          scale = state.scale > 0 ? state.scale + (target - state.scale) * 0.05 : target
        }
        state.scale = taxiing ? scale : 0
        const [centreX, centreZ, originY] = taxiing ? [x, z, OWN_Y] : [plan.x, plan.z, -4]
        // Written only when the picture changes, so a parked aircraft costs nothing
        const shown = `translate(0 ${originY}) rotate(${(-heading).toFixed(1)}) scale(${scale.toFixed(4)}) translate(${(-centreX).toFixed(1)} ${(-centreZ).toFixed(1)})`
        if (shown !== state.shown) {
          state.shown = shown
          world.current?.setAttribute('transform', shown)
          rose.current?.setAttribute('transform', `rotate(${(-heading).toFixed(1)})`)
          screen.current?.style.setProperty('--turn', `${heading.toFixed(1)}deg`)
          screen.current?.style.setProperty('--zoom', (1 / scale).toFixed(3))
          if (screen.current) screen.current.dataset.plan = String(!taxiing)
        }
        // On the plan the aircraft shows where it is, pointing the way it flies
        const shipX = taxiing ? 0 : (x - plan.x) * plan.scale
        const shipY = taxiing ? OWN_Y : (z - plan.z) * plan.scale - 4
        const inView = Math.abs(shipX) < SIDE - 6 && Math.abs(shipY) < EDGE - 6
        own.current?.setAttribute('visibility', inView ? 'visible' : 'hidden')
        own.current?.setAttribute(
          'transform',
          `translate(${shipX.toFixed(1)} ${shipY.toFixed(1)}) rotate(${(taxiing ? 0 : sim.heading * DEGREES).toFixed(1)})`
        )
        const target = game.missions.goal
        goal.current?.setAttribute('visibility', target ? 'visible' : 'hidden')
        if (target) {
          goal.current?.setAttribute('cx', target.x.toFixed(1))
          goal.current?.setAttribute('cy', target.z.toFixed(1))
          goal.current?.setAttribute('r', (7 / scale).toFixed(1))
        }
        setText(speed.current, String(Math.round(sim.groundSpeed * KNOTS_PER_MS)))
        setText(
          note.current,
          taxiing ? '' : `${(Math.hypot(airport.x - x, airport.z - z) / 1852).toFixed(1)} NM`
        )
        setText(range.current, (state.range / 1852).toFixed(1))
        const ahead = taxiing ? runwayAhead(airport, sim) : null
        setText(
          advisory.current,
          ahead ? `${runwayNumber(ahead.heading)}-${runwayNumber(ahead.heading + 180)} AHEAD` : ''
        )
      },
      [airport, plan]
    )
  )
  return (
    <svg
      ref={screen}
      viewBox={`${-SIDE} ${-EDGE} ${SIDE * 2} ${EDGE * 2}`}
      className={SCREEN}
      role="img"
      fontSize="7"
      fill={WHITE}
    >
      <title>Airport map</title>
      <g ref={world}>
        <Chart airport={airport} />
        <circle
          ref={goal}
          fill="none"
          stroke={GREEN}
          strokeWidth="1.6"
          vectorEffect="non-scaling-stroke"
          visibility="hidden"
        />
      </g>
      {/* The compass arc the map turns under, with the range it stands at */}
      <g className="in-data-[plan=true]:hidden" transform={`translate(0 ${OWN_Y})`}>
        <circle r={ARC} fill="none" stroke="#06080a" strokeWidth="3" opacity="0.7" />
        <circle r={ARC} fill="none" stroke={WHITE} strokeWidth="0.8" />
        <circle
          r={ARC / 2}
          fill="none"
          stroke={WHITE}
          strokeWidth="0.4"
          strokeDasharray="2 4"
          opacity="0.6"
        />
        <g ref={rose} paintOrder="stroke" stroke="#06080a" strokeWidth="2">
          {ROSE_TICKS.map(angle => (
            <g key={angle} transform={`rotate(${angle})`}>
              <line y1={-ARC} y2={-ARC + (angle % 10 ? 3 : 6)} stroke={WHITE} strokeWidth="0.7" />
              {angle % 30 === 0 && (
                <text y={-ARC + 14} textAnchor="middle" fontSize="8">
                  {angle / 10}
                </text>
              )}
            </g>
          ))}
        </g>
        <path d={`M 0 ${-ARC - 7} V ${-ARC + 9}`} stroke={AMBER} strokeWidth="1.6" />
        <text
          ref={range}
          x={-ARC * Math.sin(0.72) + 9}
          y={-ARC * Math.cos(0.72) + 9}
          fontSize="7"
          fill={CYAN}
          paintOrder="stroke"
          stroke="#06080a"
          strokeWidth="2"
        />
      </g>
      <g ref={own}>
        <path
          d="M 0 -8 L 1.6 -3 L 7 1.5 L 7 3 L 1.6 1.6 L 1.2 5.5 L 3.2 7 L 3.2 8 L 0 7.2 L -3.2 8 L -3.2 7 L -1.2 5.5 L -1.6 1.6 L -7 3 L -7 1.5 L -1.6 -3 Z"
          fill={MAGENTA}
          stroke="#06080a"
          strokeWidth="0.6"
        />
      </g>
      <g paintOrder="stroke" stroke="#06080a" strokeWidth="2.4">
        <text x={-SIDE + 4} y={-EDGE + 10}>
          GS <tspan ref={speed} fill={GREEN} fontSize="9" />
        </text>
        <text ref={note} x={SIDE - 4} y={-EDGE + 10} textAnchor="end" fill={GREEN} />
        <text
          ref={advisory}
          y={-EDGE + 44}
          textAnchor="middle"
          fontSize="11"
          fontWeight="bold"
          fill="#ffe14a"
          className="animate-pulse"
        />
        {/* North, on the plan */}
        <g
          className="hidden in-data-[plan=true]:block"
          transform={`translate(${SIDE - 12} ${EDGE - 34})`}
        >
          <path d="M 0 -7 L 3.5 4 L 0 1.5 L -3.5 4 Z" fill={WHITE} strokeWidth="0.8" />
          <text y="13" textAnchor="middle" fontSize="7">
            N
          </text>
        </g>
      </g>
      <rect x={-SIDE} y={EDGE - 13} width={SIDE * 2} height="13" fill="#06080a" opacity="0.85" />
      <text x="0" y={EDGE - 3.5} textAnchor="middle" fontSize="7">
        <tspan fontWeight="bold">{airport.code}</tspan> {airport.name.toUpperCase()}
      </text>
    </svg>
  )
}
