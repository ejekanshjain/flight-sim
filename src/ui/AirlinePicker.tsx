import { useEffect, useRef } from 'react'
import { game, useGame } from '../game/game'
import { paintFin } from '../scene/liveries'
import { AIRLINE_IDS, AIRLINES, type Airline } from '../sim/airlines'

// The swatch in pixels, twice as big as it shows, and the outline of a tail inside it: the
// leading edge from root to tip, then the trailing edge back down
const WIDE = 104
const TALL = 96
const TAIL = [
  [0.02, 0.98],
  [0.62, 0.02],
  [0.97, 0.02],
  [0.88, 0.98]
] as const
const outline = TAIL.map(([x, y]) => `${x * WIDE},${y * TALL}`).join(' ')

/** An airline's tail, painted with the same art as the one on the aircraft. */
function Tail({ airline }: { airline: Airline }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    const path = new Path2D(`M${outline}Z`)
    ctx.save()
    ctx.clip(path)
    paintFin(airline, ctx, WIDE, TALL)
    ctx.restore()
    ctx.strokeStyle = '#1c252966'
    ctx.lineWidth = 2
    ctx.stroke(path)
  }, [airline])
  return <canvas ref={canvas} width={WIDE} height={TALL} className="mx-auto h-12 w-13" />
}

const TILE =
  'border-ink hover:bg-ink/10 aria-pressed:bg-ink aria-pressed:text-paper focus-visible:ring-amber focus-visible:ring-offset-paper rounded-sm border px-1 pt-2 pb-1.5 text-center text-sm leading-tight font-bold outline-none focus-visible:ring-2 focus-visible:ring-offset-2'

/** Picks the airline a commercial airliner flies for, or a new one at random every flight. */
export function AirlinePicker() {
  const choice = useGame(state => state.airlineChoice)
  const airline = useGame(state => state.airline)
  // After a flight, the next one draws its airline only once it starts
  const drawn = useGame(state => state.status === 'menu' || state.status === 'paused')
  return (
    <fieldset className="mt-5">
      <legend className="text-xl leading-tight font-bold">Airline</legend>
      <p className="mt-1 text-sm">
        {choice === 'random'
          ? `Each flight gets an airline at random.${drawn ? ` This one flies for ${AIRLINES[airline]}.` : ''}`
          : 'Every commercial airliner you fly wears these colours.'}
      </p>
      <div className="mt-2 grid grid-cols-3 gap-1.5 sm:grid-cols-5 lg:grid-cols-8">
        <button
          type="button"
          aria-pressed={choice === 'random'}
          onClick={() => game.selectAirline('random')}
          className={TILE}
        >
          <svg
            viewBox={`0 0 ${WIDE} ${TALL}`}
            className="mx-auto h-12 w-13"
            fill="none"
            stroke="currentColor"
            strokeWidth="4"
            strokeDasharray="9 6"
            aria-hidden="true"
          >
            <polygon points={outline} />
            <text
              x={WIDE * 0.66}
              y={TALL * 0.74}
              textAnchor="middle"
              fontSize="52"
              fill="currentColor"
              stroke="none"
            >
              ?
            </text>
          </svg>
          <span className="mt-1 block">Random</span>
        </button>
        {AIRLINE_IDS.map(id => (
          <button
            key={id}
            type="button"
            aria-pressed={choice === id}
            onClick={() => game.selectAirline(id)}
            className={TILE}
          >
            <Tail airline={id} />
            <span className="mt-1 block">{AIRLINES[id]}</span>
          </button>
        ))}
      </div>
    </fieldset>
  )
}
