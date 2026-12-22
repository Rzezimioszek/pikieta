// Kontrola jakości działek warstwy GML: wynik z rdzenia (Rust), znaczniki zgłoszeń na mapie
// i zaznaczanie sąsiadów.
import { T } from './i18n'
import { epsgOf } from './core'
import { engine, type QualityReport } from './gml-engine'
import { featureKey, gmlSelection, type GmlLayer } from './gml.svelte'
import { notify, project } from './project.svelte'

/** Znacznik na mapie: punkt zgłoszenia albo obrys luki (wschód, północ w układzie `crs`). */
export interface Mark {
  at: [number, number]
  ring: [number, number][] | null
  error: boolean
}

export const quality = $state<{
  layer: string | null
  report: QualityReport | null
  crs: string
  running: boolean
  /** Znaczniki widoczne na mapie. */
  shown: boolean
}>({ layer: null, report: null, crs: 'EPSG:2180', running: false, shown: true })

export const RULES: { kind: string; label: string }[] = [
  { kind: 'nakladanie', label: T('Nakładanie') },
  { kind: 'luka', label: T('Luki') },
  { kind: 'duplikat', label: T('Duplikaty geometrii') },
  { kind: 'id-powtorzony', label: T('Powtórzone identyfikatory') },
  { kind: 'id', label: T('Identyfikatory') },
  { kind: 'geometria', label: T('Poprawność geometrii') },
]

export async function runQuality(layer: GmlLayer, tolerance: number) {
  if (layer.released || layer.status !== 'ready') return notify(T('Warstwa nie jest wczytana do pamięci.'), 'error')
  quality.running = true
  try {
    const crs = project.crs
    const report = await engine.quality(layer.doc, epsgOf(crs), layer.hidden, tolerance)
    Object.assign(quality, { layer: layer.id, report, crs, shown: true })
    if (!report.checked) notify(T('Warstwa nie ma wieloboków do sprawdzenia.'), 'error')
  } catch (e) {
    notify(T('Kontrola nie powiodła się: {0}', e instanceof Error ? e.message : String(e)), 'error')
  } finally {
    quality.running = false
  }
}

export function clearQuality() {
  Object.assign(quality, { layer: null, report: null })
}

/** Znaczniki do mapy (puste, gdy ukryte). */
export function qualityMarks(): Mark[] {
  if (!quality.shown || !quality.report) return []
  return quality.report.issues.map((i) => ({ at: i.at, ring: i.ring, error: i.severity === 'blad' }))
}

/** Dodaje do zaznaczenia obiekty tej samej klasy stykające się z zaznaczonymi obiektami warstwy. */
export async function selectNeighbours(layer: GmlLayer, tolerance: number) {
  const sel = [...gmlSelection].filter((k) => k.startsWith(`${layer.id}:`)).map((k) => Number(k.split(':')[1]))
  if (!sel.length) return notify(T('Zaznacz najpierw obiekty warstwy (kliknięciem, w tabeli albo obszarem).'), 'error')
  try {
    // Sąsiedzi tej samej klasy (działka obok działki, nie budynek na niej).
    const classes = new Set(sel.map((i) => layer.classOf(i)))
    const found = (await engine.neighbours(layer.doc, epsgOf(project.crs), sel, tolerance)).filter((i) => classes.has(layer.classOf(i)))
    for (const i of found) gmlSelection.add(featureKey(layer.id, i))
    notify(found.length ? T('Dodano do zaznaczenia {0} sąsiednich obiektów.', found.length) : T('Zaznaczone obiekty nie mają sąsiadów w tej warstwie.'))
  } catch (e) {
    notify(T('Nie udało się znaleźć sąsiadów: {0}', e instanceof Error ? e.message : String(e)), 'error')
  }
}
