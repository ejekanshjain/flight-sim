import { BUTTON_KEYS, BUTTON_NAMES, CREATE_KEYS } from './gamepad'

/** The controls that help and steps name. */
export type Prompts = 'keyboard' | 'ps5'

const KEY_LABELS: Record<string, string> = { Slash: '/', Minus: '-', Escape: 'Esc' }
/** The label printed on a key, from its code. */
const keyLabel = (code: string) => KEY_LABELS[code] ?? code.replace(/^(Key|Digit)/, '')

const labels = (keys: Record<number, string>, before: string[]) =>
  Object.entries(keys).map(([index, code]): [string, string[]] => [
    keyLabel(code),
    [...before, BUTTON_NAMES[Number(index)]]
  ])

/** Buttons to press together on a PS5 controller for each key. */
const PS5_BUTTONS = new Map<string, string[]>([
  ...labels(BUTTON_KEYS, []),
  ...labels(CREATE_KEYS, ['Create']),
  ['W', ['L Stick ↑']],
  ['S', ['L Stick ↓']],
  ['A', ['L Stick ←']],
  ['D', ['L Stick →']],
  ['↑', ['R Stick ↑']],
  ['↓', ['R Stick ↓']],
  ['←', ['R Stick ←']],
  ['→', ['R Stick →']],
  ['Arrows', ['R Stick']],
  // One button switches on the battery, the fuel pumps, and the engines
  ['O', ['L3']],
  ['U', ['L3']],
  ['I', ['L3']]
])

/**
 * What to press for a key: the key itself, or the buttons to press together on a PS5
 * controller. Names already on the controller, such as `L3`, stay as they are.
 */
export function buttonsFor(key: string, prompts: Prompts) {
  return (prompts === 'ps5' && PS5_BUTTONS.get(key)) || [key]
}

// The controller picks the extinguisher by itself, so the engine's button needs no Shift
const EXTINGUISH = /\[Shift\] (?:with|and) (?=\[\d\])/g
// Shift makes a key's movement small. A stick does that by moving partway.
const FINE = /\[Shift\] and (\[[^\]]+\])|(\[[^\]]+\]) with \[Shift\]/g

/** A part of a sentence: plain words, or the buttons or key to press. */
export type PromptPart = { text: string } | { buttons: string[] }

/** Splits a sentence with keys in square brackets, such as `Hold [W]`, for the controls named. */
export function promptParts(text: string, prompts: Prompts): PromptPart[] {
  const worded =
    prompts === 'ps5' ? text.replace(EXTINGUISH, '').replace(FINE, '$1$2 partway') : text
  return worded
    .split(/(\[[^\]]+\])/)
    .filter(part => part !== '')
    .map(part =>
      /^\[[^\]]+\]$/.test(part)
        ? { buttons: buttonsFor(part.slice(1, -1), prompts) }
        : { text: part }
    )
}

/** The same sentence as plain text, for the places that show no key caps. */
export function promptText(text: string, prompts: Prompts) {
  return promptParts(text, prompts)
    .map(part => ('text' in part ? part.text : part.buttons.join(' + ')))
    .join('')
}
