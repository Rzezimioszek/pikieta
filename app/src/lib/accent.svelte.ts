// Kolor przewodni systemu Windows jako kolor programu. Jasność jest poprawiana, żeby napisy na przyciskach
// i kolorowy tekst były czytelne w jasnym i ciemnym motywie.
import { invoke, isTauri } from '@tauri-apps/api/core'
import { ui } from './project.svelte'

export const accent = $state<{ system: string | null }>({ system: null })

type Rgb = [number, number, number]
const parse = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb
const text = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`
const light = (c: Rgb) => {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
/** Kontrast WCAG. */
export const contrast = (a: string, b: string) => {
  const [x, y] = [light(parse(a)), light(parse(b))].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
/** Kolor przyciemniany albo rozjaśniany, aż ma kontrast co najmniej 4,5:1 do wszystkich teł. */
export function readable(hex: string, backs: string[], toward: '#000000' | '#ffffff'): string {
  const [from, to] = [parse(hex), parse(toward)]
  for (let k = 0; k <= 1; k += 0.04) {
    const c = text(from.map((v, i) => v + (to[i] - v) * k) as Rgb)
    if (backs.every((b) => contrast(c, b) >= 4.5)) return c
  }
  return toward
}

/** Style z kolorem systemu; pusty tekst przywraca kolory Pikiety. */
export const accentCss = (hex: string | null) =>
  hex
    ? `:root{--accent:${readable(hex, ['#ffffff', '#f3f5f8'], '#000000')}}@media (prefers-color-scheme:dark){:root{--accent:${readable(hex, ['#111827', '#212a3a'], '#ffffff')}}}`
    : ''

/** Odczytuje kolor teraz i po każdym powrocie do okna, bo mógł się zmienić w ustawieniach. */
export function watchAccent(): () => void {
  if (!isTauri() || !/Windows/.test(navigator.userAgent)) return () => {}
  const read = () =>
    invoke<string | null>('system_accent').then(
      (c) => void (accent.system = c && /^#[0-9a-f]{6}$/i.test(c) ? c : null),
      () => {},
    )
  void read()
  window.addEventListener('focus', read)
  return () => window.removeEventListener('focus', read)
}

export function applyAccent() {
  let el = document.getElementById('accent') as HTMLStyleElement | null
  const css = ui.accent === 'system' ? accentCss(accent.system) : ''
  if (!el && !css) return
  if (!el) {
    el = document.createElement('style')
    el.id = 'accent'
    document.head.append(el)
  }
  el.textContent = css
}
