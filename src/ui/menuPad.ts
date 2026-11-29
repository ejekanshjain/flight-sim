import { type RefObject, useEffect } from 'react'
import { game, useGame } from '../game/game'
import type { Direction } from '../game/gamepad'

// How much further a control to the side counts than one straight along the direction moved
const SIDEWAYS = 3

/** The controls in a menu that can be highlighted. */
const controls = (menu: HTMLElement) =>
  [...menu.querySelectorAll<HTMLElement>('button:enabled, select:enabled')].filter(
    control => control.getClientRects().length > 0
  )

/** The highlighted control, or null when none is. */
const highlighted = (menu: HTMLElement) =>
  document.activeElement instanceof HTMLElement && menu.contains(document.activeElement)
    ? document.activeElement
    : null

function highlight(menu: HTMLElement, control: HTMLElement | null | undefined) {
  if (!control) return
  // Draws the outline around it, which browsers leave off after a mouse click
  menu.dataset.pad = 'true'
  control.focus({ preventScroll: true })
  control.scrollIntoView({ block: 'nearest' })
}

/** Highlights the menu's main button, such as Resume Flight. */
const highlightMain = (menu: HTMLElement) =>
  highlight(menu, menu.querySelector<HTMLElement>('[data-primary=true]') ?? controls(menu)[0])

/** The gap between two spans, or 0 when they overlap. */
const gap = (from: number, to: number, start: number, end: number) =>
  Math.max(0, start - to, from - end)

/** The nearest control that way: straight along it first, then off to the side. */
function neighbour(menu: HTMLElement, from: HTMLElement, direction: Direction) {
  const here = from.getBoundingClientRect()
  let best: HTMLElement | null = null
  let least = Number.POSITIVE_INFINITY
  for (const control of controls(menu)) {
    if (control === from) continue
    const box = control.getBoundingClientRect()
    const along = {
      up: here.top - box.bottom,
      down: box.top - here.bottom,
      left: here.left - box.right,
      right: box.left - here.right
    }[direction]
    // Joined buttons overlap by the pixel of their shared border
    if (along < -2) continue
    const side =
      direction === 'up' || direction === 'down'
        ? gap(here.left, here.right, box.left, box.right)
        : gap(here.top, here.bottom, box.top, box.bottom)
    const distance = along + side * SIDEWAYS
    if (distance >= least) continue
    best = control
    least = distance
  }
  return best
}

/** Picks the next or previous option in a list. Pages cannot open a list for a controller. */
function changeOption(list: HTMLSelectElement, step: 1 | -1) {
  const { options } = list
  let index = list.selectedIndex
  do index = (index + step + options.length) % options.length
  while (options[index].disabled && index !== list.selectedIndex)
  list.selectedIndex = index
  list.dispatchEvent(new Event('change', { bubbles: true }))
}

/** Lets the controller work a menu while it is shown. `menu` is the part that scrolls. */
export function useMenuPad(menu: RefObject<HTMLElement | null>, shown: boolean, back: () => void) {
  const gamepad = useGame(state => state.gamepad)
  const status = useGame(state => state.status)

  useEffect(() => {
    if (!shown) return
    game.menu = {
      move(direction) {
        if (!menu.current) return
        const from = highlighted(menu.current)
        if (!from) highlightMain(menu.current)
        else if (from instanceof HTMLSelectElement && direction === 'right') changeOption(from, 1)
        else if (from instanceof HTMLSelectElement && direction === 'left') changeOption(from, -1)
        else highlight(menu.current, neighbour(menu.current, from, direction))
      },
      press() {
        if (!menu.current) return
        const on = highlighted(menu.current)
        if (!on) highlightMain(menu.current)
        else if (on instanceof HTMLSelectElement) changeOption(on, 1)
        else on.click()
      },
      back,
      scroll(pixels) {
        menu.current?.scrollBy(0, pixels)
      }
    }
    return () => {
      game.menu = null
    }
  }, [menu, shown, back])

  // Each screen opens with its main button highlighted
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of status is a new screen
  useEffect(() => {
    if (shown && gamepad && menu.current) highlightMain(menu.current)
  }, [menu, shown, gamepad, status])
}
