// Wczytanie całej usługi WFS albo OGC API Features na mapę: liczba obiektów z serwera i sprawdzenie, czy się zmieszczą.
import { engine } from './gml-engine'
import { keepLimit } from './gpu.svelte'
import { LOCALE, T } from './i18n'
import { serviceExtent } from './layers.svelte'
import { notify, project, type OverlayEntry } from './project.svelte'
import { requestCrs, type WmsService } from './services'

const num = (n: number) => n.toLocaleString(LOCALE)

/** Liczba obiektów usługi; `null`, gdy serwer jej nie podaje. */
export async function countObjects(s: WmsService): Promise<number | null> {
  try {
    const v = await import('./vectorlayers')
    const q = s.kind === 'oapif' ? v.oapifQuery(s, project.crs) : v.wfsQuery(s, requestCrs(s, project.crs) ?? project.crs, project.crs)
    return (await q.total?.(null, new AbortController().signal)) ?? null
  } catch (e) {
    notify(`${s.label}: ${e instanceof Error ? e.message : String(e)}`, 'error')
    return null
  }
}

/** Włącza wczytywanie całości; gdy obiektów jest za dużo, warstwa zostaje przy widoku mapy. */
export async function loadWhole(entry: OverlayEntry, s: WmsService, total: number | null) {
  const most = keepLimit()
  if (total !== null && total > most) {
    return notify(
      engine.native
        ? T('Usługa ma {0} obiektów, a na mapie zmieści się {1}. Pobierz ją do pliku w ustawieniach warstwy.', num(total), num(most))
        : T('Usługa ma {0} obiektów, a w przeglądarce zmieści się {1}. Wczytuj widok albo użyj wersji na komputer.', num(total), num(most)),
      'error',
    )
  }
  const bbox = await serviceExtent(s).catch(() => undefined)
  entry.whole = { ...(total === null ? {} : { total }), ...(bbox ? { bbox: [...bbox] } : {}) }
}
