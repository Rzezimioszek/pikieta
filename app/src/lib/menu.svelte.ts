// Menu podręczne: prawy przycisk myszy albo przytrzymanie palca. Pola tekstowe i odnośniki zachowują menu przeglądarki.
import type { IconName } from './icons'

export interface MenuItem {
  icon?: IconName
  label: string
  run: () => unknown
  danger?: boolean
  disabled?: boolean
  /** Otwiera następne menu w tym samym miejscu. */
  more?: boolean
}
/** `null`: kreska między grupami. */
export type MenuList = (MenuItem | null)[]

class Menu {
  now = $state.raw<{ x: number; y: number; title: string; items: MenuList } | null>(null)
}
export const contextMenu = new Menu()

/** Czy w tym miejscu ma zostać menu przeglądarki (kopiowanie, wklejanie, otwieranie odnośnika). */
export const nativeMenu = (e: Event) => !!(e.target as HTMLElement).closest('input:not([type="checkbox"], [type="radio"], [type="range"]), textarea, select, a[href], [contenteditable]')

export function openMenu(x: number, y: number, items: MenuList, title = '') {
  // Kreski na brzegach i podwójne nie mają czego rozdzielać.
  const list = items.filter((it, i) => it || (items[i - 1] && items.slice(i + 1).some(Boolean)))
  contextMenu.now = list.some(Boolean) ? { x, y, title, items: list } : null
}
/** Otwiera menu dla zdarzenia `contextmenu`, o ile miejsce nie ma własnego. */
export function menuFor(e: MouseEvent, items: () => MenuList, title = '') {
  if (nativeMenu(e)) return
  e.preventDefault()
  e.stopPropagation()
  openMenu(e.clientX, e.clientY, items(), title)
}
