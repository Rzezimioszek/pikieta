// Zapis GML z historią wersji i wykaz zmian. Numer operatu i powody usunięć zostają między uruchomieniami.
import { engine, type HistoryItem } from '../gml-engine'
import { GML, type GmlLayer } from '../gml.svelte'
import { saveBytes } from '../files.svelte'
import { T } from '../i18n'
import { notify } from '../project.svelte'
import { stamp } from './build'

const KEY = 'pikieta.gml2021.work'
const REASONS = 'pikieta.gml2021.reasons'
function read<V extends object>(key: string, empty: V): V {
  try {
    return { ...empty, ...JSON.parse(localStorage.getItem(key) ?? '{}') }
  } catch {
    return empty
  }
}
export const work = $state(read(KEY, { survey: '', archive: true }))
export const history = $state({ reasons: read<Record<string, string>>(REASONS, {}) })
export function setReason(id: string, text: string) {
  if (text.trim()) history.reasons[id] = text.trim()
  else delete history.reasons[id]
  localStorage.setItem(REASONS, JSON.stringify(history.reasons))
}

const baseName = (l: GmlLayer) => l.name.replace(/\.(gml|xml)$/i, '')

export async function saveHistory(layer: GmlLayer, only: boolean) {
  localStorage.setItem(KEY, JSON.stringify(work))
  try {
    const bytes = new Uint8Array(await engine.versions(layer.doc, { at: stamp(), survey: work.survey.trim(), archive: work.archive, only }))
    const name = await saveBytes(`${baseName(layer)}${only ? '_zmiany' : '_historia'}.gml`, bytes, GML)
    if (name) notify(T('Zapisano {0}.', name))
  } catch (e) {
    notify(T('Nie udało się zapisać: {0}', e instanceof Error ? e.message : String(e)), 'error')
  }
}

export async function saveList(layer: GmlLayer, list: HistoryItem[]) {
  const KIND = { a: T('dodany'), c: T('zmieniony'), d: T('usunięty') }
  // Arkusz potraktowałby tekst zaczynający się od tych znaków jak formułę.
  const cell = (s: string) => `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`
  const rows = [[T('Zmiana'), T('Klasa'), 'gml:id', T('Etykieta'), T('Zmienione pola'), T('Powód')], ...list.map((h) => [KIND[h.k], h.c, h.id, h.l, h.f.join(', '), h.k === 'd' ? (history.reasons[h.id] ?? '') : ''])]
  const text = '\uFEFF' + rows.map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n'
  const name = await saveBytes(`${baseName(layer)}_wykaz.csv`, new TextEncoder().encode(text), { name: 'CSV', extensions: ['csv'], mime: 'text/csv' })
  if (name) notify(T('Zapisano {0}.', name))
}
