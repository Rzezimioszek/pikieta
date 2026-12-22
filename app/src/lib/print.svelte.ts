// Druk widoku mapy (także do PDF przez okno drukowania): mapa w stałym rozmiarze arkusza A4 poziomo
// z nagłówkiem (tytuł, data, układ, skala, warstwy) i podziałką.
import { LOCALE, T } from './i18n'
import { crsLabel } from './crs'
import { projectFile } from './files.svelte'
import { overlayOn, serviceOf } from './layers.svelte'
import type { MapHandle } from './mapapi'
import { project, ui } from './project.svelte'
import { gml } from './gml.svelte'

export const printing = $state({ active: false, title: '', date: '', crs: '', scale: '', layers: '' })

/** 1 piksel CSS to 1/96 cala. */
const PX_M = 0.0254 / 96

let mapRef: MapHandle | null = null
export const setPrintMap = (h: MapHandle | null) => (mapRef = h)

export async function printView() {
  const handle = mapRef
  if (!handle) return
  const crs = crsLabel(project.crs)
  const names = [
    serviceOf(ui.basemap)?.label,
    ...ui.layers.filter(overlayOn).map((l) => serviceOf(l.id)?.label),
    ...gml.layers.filter((l) => l.on && !l.released).map((l) => l.name),
  ].filter(Boolean)
  Object.assign(printing, {
    active: true,
    title: projectFile.name.replace(/\.pikieta$/, '') || T('Widok mapy'),
    date: new Date().toLocaleString(LOCALE, { dateStyle: 'long', timeStyle: 'short' }),
    crs,
    layers: names.join(' · '),
  })
  document.body.classList.add('printing')
  // Przywrócenie po zamknięciu okna drukowania: `afterprint` albo pierwsza czynność użytkownika
  // (w części przeglądarek `print()` nie blokuje, a `afterprint` przychodzi różnie).
  let done = false
  const restore = () => {
    if (done) return
    done = true
    removeEventListener('afterprint', restore)
    removeEventListener('pointerdown', restore, true)
    removeEventListener('keydown', restore, true)
    document.body.classList.remove('printing')
    printing.active = false
    handle.refreshSize(500)
  }
  addEventListener('afterprint', restore)
  try {
    await handle.refreshSize()
    const n = handle.viewState().resolution / PX_M
    // Skala zaokrąglona do 2 cyfr znaczących (dokładna tylko przy druku w 100 %).
    const p = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1)
    printing.scale = `1:${(Math.round(n / p) * p).toLocaleString(LOCALE)}`
    window.print()
  } finally {
    addEventListener('pointerdown', restore, true)
    addEventListener('keydown', restore, true)
  }
}
