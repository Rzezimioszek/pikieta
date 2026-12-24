// Wspólne zasady ruchu: te same czasy i krzywa co w `app.css` (`--motion-*`, `--ease-*`). Styl spokojny i
// szybki, bez odbić. Przy systemowym „ogranicz ruch” przejścia trwają 0 ms (elementy pojawiają się od razu).
import type { TransitionConfig } from 'svelte/transition'
import { cubicOut } from 'svelte/easing'

/** Czasy w ms: drobne elementy (menu, podpowiedzi), panele i okna, duże zmiany widoku. */
export const MOTION = { fast: 120, base: 180, slow: 240 } as const

const query = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null
/** Użytkownik prosi system o ograniczenie ruchu albo wyłączył animacje w programie (`html[data-motion=off]`). */
export const reducedMotion = () => !!query?.matches || (typeof document !== 'undefined' && document.documentElement.dataset.motion === 'off')

/** Czas przejścia z uwzględnieniem ograniczenia ruchu. */
export const dur = (ms: number) => (reducedMotion() ? 0 : ms)

/** Krzywa „wyjście”: szybki start, łagodny koniec (jak `--ease-out`). */
export const easeOut = cubicOut

interface Opts {
  duration?: number
  delay?: number
}

/** Pojawienie się z przezroczystości. */
export function fadeIn(_node: Element, { duration = MOTION.base, delay = 0 }: Opts = {}): TransitionConfig {
  return { duration: dur(duration), delay, easing: easeOut, css: (t) => `opacity: ${t}` }
}

/** Okno i dialog: przezroczystość i lekkie powiększenie (od 97%), z dołu o kilka pikseli. */
export function pop(_node: Element, { duration = MOTION.base, delay = 0 }: Opts & { from?: number } = {}): TransitionConfig {
  return {
    duration: dur(duration),
    delay,
    easing: easeOut,
    css: (t, u) => `opacity: ${t}; transform: translateY(${u * 6}px) scale(${0.97 + 0.03 * t})`,
  }
}

/** Menu i lista podpowiedzi: przezroczystość i przesunięcie od krawędzi, przy której się otwiera. */
export function drop(_node: Element, { duration = MOTION.fast, delay = 0, up = false }: Opts & { up?: boolean } = {}): TransitionConfig {
  const s = up ? 1 : -1
  return { duration: dur(duration), delay, easing: easeOut, css: (t, u) => `opacity: ${t}; transform: translateY(${s * u * 6}px)` }
}

/** Panel wysuwany z boku (`side` to krawędź, przy której stoi). */
export function slideFrom(node: Element, { duration = MOTION.base, delay = 0, side = 'left' }: Opts & { side?: 'left' | 'right' | 'top' | 'bottom' } = {}): TransitionConfig {
  const box = node.getBoundingClientRect()
  const horizontal = side === 'left' || side === 'right'
  const size = Math.min(horizontal ? box.width : box.height, 120)
  const s = side === 'left' || side === 'top' ? -1 : 1
  return {
    duration: dur(duration),
    delay,
    easing: easeOut,
    css: (t, u) => `opacity: ${0.4 + 0.6 * t}; transform: translate${horizontal ? 'X' : 'Y'}(${s * u * size}px)`,
  }
}

/** Rozwinięcie w pionie (sekcja, gałąź drzewa): wysokość od zera, bez przewijania w trakcie. */
export function grow(node: Element, { duration = MOTION.base, delay = 0 }: Opts = {}): TransitionConfig {
  const style = getComputedStyle(node)
  const h = (node as HTMLElement).offsetHeight
  const [pt, pb, mt, mb] = [style.paddingTop, style.paddingBottom, style.marginTop, style.marginBottom].map(parseFloat)
  return {
    duration: dur(duration),
    delay,
    easing: easeOut,
    css: (t) =>
      `overflow: hidden; opacity: ${Math.min(1, t * 1.5)}; height: ${t * h}px; padding-top: ${t * pt}px; padding-bottom: ${t * pb}px; margin-top: ${t * mt}px; margin-bottom: ${t * mb}px`,
  }
}

/** Komunikat: wjeżdża z prawej, znika w miejscu. */
export function toastIn(_node: Element, { duration = MOTION.base, delay = 0 }: Opts = {}): TransitionConfig {
  return { duration: dur(duration), delay, easing: easeOut, css: (t, u) => `opacity: ${t}; transform: translateX(${u * 24}px)` }
}

/** Parametry `animate:flip` (przesuwanie elementów listy po zmianie kolejności). */
export const flipOpts = () => ({ duration: dur(MOTION.base), easing: easeOut })

/**
 * Przełącznik kart z tłem, które przesuwa się pod wybraną kartę (element `.on`). Akcja tylko ustawia
 * zmienne `--thumb-*` kontenera; tło rysuje `.segmented::before` w `app.css`. Pierwsze ustawienie bez ruchu.
 */
export function segmented(node: HTMLElement) {
  let first = true
  const place = () => {
    const on = node.querySelector<HTMLElement>(':scope > .on')
    node.style.setProperty('--thumb-o', on ? '1' : '0')
    if (!on) return
    node.style.setProperty('--thumb-x', `${on.offsetLeft}px`)
    node.style.setProperty('--thumb-y', `${on.offsetTop}px`)
    node.style.setProperty('--thumb-w', `${on.offsetWidth}px`)
    node.style.setProperty('--thumb-h', `${on.offsetHeight}px`)
    if (first) {
      first = false
      requestAnimationFrame(() => node.setAttribute('data-moving', ''))
    }
  }
  const watch = new MutationObserver(place)
  watch.observe(node, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true })
  const size = new ResizeObserver(() => {
    // Zmiana rozmiaru (okno, zwinięcie) bez animacji tła.
    node.removeAttribute('data-moving')
    place()
    requestAnimationFrame(() => node.setAttribute('data-moving', ''))
  })
  size.observe(node)
  place()
  return {
    destroy() {
      watch.disconnect()
      size.disconnect()
    },
  }
}
