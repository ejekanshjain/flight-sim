/** Every airline whose colours an airliner can wear, by the name shown in the menu. */
export const AIRLINES = {
  airfrance: 'Air France',
  airindia: 'Air India',
  american: 'American',
  british: 'British Airways',
  delta: 'Delta',
  emirates: 'Emirates',
  indigo: 'IndiGo',
  klm: 'KLM',
  lufthansa: 'Lufthansa',
  qantas: 'Qantas',
  qatar: 'Qatar Airways',
  singapore: 'Singapore Airlines',
  swiss: 'Swiss',
  united: 'United'
} as const

export type Airline = keyof typeof AIRLINES
/** The airline the player picked, or `random` for a new one on every flight. */
export type AirlineChoice = Airline | 'random'

export const AIRLINE_IDS = Object.keys(AIRLINES) as Airline[]

/** An airline at random, never the one in `except`. */
export function randomAirline(except?: Airline): Airline {
  const others = AIRLINE_IDS.filter(airline => airline !== except)
  return others[Math.floor(Math.random() * others.length)]
}

/**
 * Deals airlines at random for a whole fleet. Every airline comes up once before any comes
 * up again, so aircraft parked side by side differ.
 */
export function airlineDealer(): () => Airline {
  let deck: Airline[] = []
  return () => {
    if (deck.length === 0) {
      deck = [...AIRLINE_IDS]
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[deck[i], deck[j]] = [deck[j], deck[i]]
      }
    }
    return deck.pop() ?? AIRLINE_IDS[0]
  }
}
