import { expect, test } from 'bun:test'
import { HANGAR, inColours, isCommercial } from './aircraft'
import { AIRLINE_IDS, airlineDealer, randomAirline } from './airlines'

test('only passenger airliners take an airline', () => {
  const commercial = HANGAR.filter(isCommercial).map(spec => spec.id)
  expect(commercial.sort()).toEqual(['a321', 'a350', 'atr72', 'b737', 'b777', 'b787', 'concorde'])
})

test('a freighter keeps its own paint whichever airline is picked', () => {
  const beluga = HANGAR.find(spec => spec.id === 'beluga')
  if (beluga?.shape.type !== 'airliner') throw new Error('The BelugaXL is missing')
  expect(inColours(beluga.shape, 'delta').livery).toBe('whale')
})

test('a random airline is never the one just worn', () => {
  for (const airline of AIRLINE_IDS) {
    for (let i = 0; i < 40; i++) expect(randomAirline(airline)).not.toBe(airline)
  }
})

test('a fleet uses every airline once before any repeats', () => {
  const deal = airlineDealer()
  expect(new Set(AIRLINE_IDS.map(deal)).size).toBe(AIRLINE_IDS.length)
})
