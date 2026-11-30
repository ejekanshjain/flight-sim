import { BUTTON_KEYS, BUTTON_NAMES, CREATE_KEYS, type PadKind, TOUCHPAD } from './gamepad'

/** The controls that help and steps name. */
export type Prompts = 'keyboard' | PadKind

const KEY_LABELS: Record<string, string> = { Slash: '/', Minus: '-', Escape: 'Esc' }
/** The label printed on a key, from its code. */
const keyLabel = (code: string) => KEY_LABELS[code] ?? code.replace(/^(Key|Digit)/, '')

/** Buttons to press together on a controller for each key. */
function padButtons(kind: PadKind) {
  const names = BUTTON_NAMES[kind]
  const labels = (keys: Record<number, string>, before: string[]) =>
    Object.entries(keys).map(([index, code]): [string, string[]] => [
      keyLabel(code),
      [...before, names[Number(index)]]
    ])
  // An Xbox controller has no touchpad, so its map is the Create combination instead
  const singles = Object.fromEntries(
    Object.entries(BUTTON_KEYS).filter(([index]) => kind === 'ps5' || Number(index) !== TOUCHPAD)
  )
  return new Map<string, string[]>([
    // A single button wins where a key has both
    ...labels(CREATE_KEYS, [names[8]]),
    ...labels(singles, []),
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
    ['O', [names[10]]],
    ['U', [names[10]]],
    ['I', [names[10]]]
  ])
}

const PAD_BUTTONS: Record<PadKind, Map<string, string[]>> = {
  ps5: padButtons('ps5'),
  xbox: padButtons('xbox')
}

/**
 * What to press for a key: the key itself, or the buttons to press together on a controller.
 * Names already on the controller, such as `L3`, stay as they are.
 */
export function buttonsFor(key: string, prompts: Prompts) {
  return (prompts !== 'keyboard' && PAD_BUTTONS[prompts].get(key)) || [key]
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
    prompts === 'keyboard' ? text : text.replace(EXTINGUISH, '').replace(FINE, '$1$2 partway')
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
