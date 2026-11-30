import { promptsFor, useGame } from '../game/game'
import { buttonsFor, promptParts } from '../game/prompts'

/** Which controls to name on screen: the keyboard's, or a PS5 or Xbox controller's. */
export const usePrompts = () => useGame(promptsFor)

// The four face buttons are round and carry the colours of their symbols, drawn on a 16 by 16
// grid. Xbox ones carry a letter instead.
const FACE: Record<string, { name: string; color: string; path?: string; letter?: string }> = {
  '✕': { name: 'Cross', color: 'text-[#2a5db0]', path: 'M 3 3 L 13 13 M 13 3 L 3 13' },
  '○': { name: 'Circle', color: 'text-[#b8342a]', path: 'M 8 2.5 a 5.5 5.5 0 1 1 -0.01 0 Z' },
  '□': { name: 'Square', color: 'text-[#a63f86]', path: 'M 3 3 H 13 V 13 H 3 Z' },
  '△': { name: 'Triangle', color: 'text-[#157a52]', path: 'M 8 2 L 14 12.5 H 2 Z' },
  'Ⓐ': { name: 'A', color: 'text-[#2f8a2f]', letter: 'A' },
  'Ⓑ': { name: 'B', color: 'text-[#c0392b]', letter: 'B' },
  'Ⓧ': { name: 'X', color: 'text-[#2a5db0]', letter: 'X' },
  'Ⓨ': { name: 'Y', color: 'text-[#b8860b]', letter: 'Y' }
}

function Button({ name }: { name: string }) {
  const face = FACE[name]
  if (face) {
    return (
      <kbd
        className={`border-ink/40 inline-block size-5.5 rounded-full border bg-white p-1 align-middle ${face.color}`}
      >
        <svg
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="size-full"
        >
          <title>{face.name}</title>
          {face.path ? (
            <path d={face.path} />
          ) : (
            <text
              x="8"
              y="14"
              textAnchor="middle"
              fill="currentColor"
              stroke="none"
              fontSize="17"
              fontWeight="bold"
            >
              {face.letter}
            </text>
          )}
        </svg>
      </kbd>
    )
  }
  return (
    <kbd className="border-ink/40 inline-block min-w-5 rounded-sm border bg-white/60 px-1 text-center font-sans text-xs leading-5 whitespace-nowrap">
      {name}
    </kbd>
  )
}

/** Buttons pressed together, such as Create and Circle. */
function Buttons({ names }: { names: string[] }) {
  return (
    <span className="whitespace-nowrap">
      {names.map((name, i) => (
        <span key={name}>
          {i > 0 && '+'}
          <Button name={name} />
        </span>
      ))}
    </span>
  )
}

/**
 * A key cap for a keyboard key, or the controller buttons that do the same. `keyboard` keeps the
 * key itself, for what the controller cannot do.
 */
export function Key({ children, keyboard }: { children: string; keyboard?: boolean }) {
  const prompts = usePrompts()
  return <Buttons names={buttonsFor(children, keyboard ? 'keyboard' : prompts)} />
}

/** Text with keys in square brackets drawn as key caps, or as the controller buttons for them. */
export function KeyText({ text }: { text: string }) {
  return (
    <>
      {promptParts(text, usePrompts()).map((part, i) =>
        'text' in part ? (
          part.text
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts of a sentence never reorder
          <Buttons key={i} names={part.buttons} />
        )
      )}
    </>
  )
}
