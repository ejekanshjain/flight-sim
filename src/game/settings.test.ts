import { expect, test } from 'bun:test'
import { refreshesPerFrame } from './settings'

test('the default cap draws every refresh up to 100 Hz and stays near 60 beyond', () => {
  expect([60, 75, 100, 120, 144, 240].map(rate => refreshesPerFrame('capped', rate))).toEqual([
    1, 1, 1, 2, 2, 4
  ])
})

test('the 30 cap never draws more than 30 frames a second', () => {
  for (const rate of [30, 60, 75, 90, 120, 144, 165, 240]) {
    expect(rate / refreshesPerFrame('thirty', rate)).toBeLessThanOrEqual(30.5)
  }
  expect([60, 75, 120].map(rate => refreshesPerFrame('thirty', rate))).toEqual([2, 3, 4])
})

test('without a cap every refresh is drawn', () => {
  expect(refreshesPerFrame('unlimited', 240)).toBe(1)
})
