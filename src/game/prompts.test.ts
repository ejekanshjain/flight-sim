import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { buttonsFor, promptText } from './prompts'

test('keys are named by the PS5 buttons that work them', () => {
  expect(promptText('Hold [W] for power, then press [P].', 'ps5')).toBe(
    'Hold L Stick ↑ for power, then press Create + ○.'
  )
  expect(promptText('Hold [W] for power, then press [P].', 'keyboard')).toBe(
    'Hold W for power, then press P.'
  )
})

test('Shift is worded for a controller, which has none', () => {
  expect(promptText('Hold [Shift] and [↓] to flare.', 'ps5')).toBe(
    'Hold R Stick ↓ partway to flare.'
  )
  expect(promptText('hold [S] with [Shift] to settle.', 'ps5')).toBe(
    'hold L Stick ↓ partway to settle.'
  )
  expect(promptText('[Shift] with [1], then [Shift] and [2].', 'ps5')).toBe(
    'Create + D-pad ←, then Create + D-pad ↑.'
  )
})

test('an Xbox controller is named by its own buttons, with the map on View and Menu', () => {
  expect(promptText('Press [P], then [G]. [M] shows the map.', 'xbox')).toBe(
    'Press View + Ⓑ, then Ⓧ. View + Menu shows the map.'
  )
  expect(promptText('[M] shows the map.', 'ps5')).toBe('Touchpad shows the map.')
})

test('every key the steps and advice ask for has a controller button', () => {
  const files = ['missions', 'coach', 'combat', 'bombs']
  const text = files.map(name => readFileSync(`${import.meta.dir}/${name}.ts`, 'utf8')).join('\n')
  const asked = new Set(
    [...text.matchAll(/\[([A-Z1-4↑↓←→]|Arrows|Enter|Space|Tab)\]/g)].map(m => m[1])
  )
  expect(asked.size).toBeGreaterThan(20)
  for (const kind of ['ps5', 'xbox'] as const) {
    const missing = [...asked].filter(key => buttonsFor(key, kind)[0] === key)
    expect(missing).toEqual([])
  }
})
