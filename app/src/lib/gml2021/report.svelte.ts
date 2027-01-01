// Wyniki kontroli według schematu; zostają, gdy panel warstwy znika na czas ponownego otwarcia.
import { SvelteMap } from 'svelte/reactivity'
import { engine, type Conformity } from '../gml-engine'
import { openFull, type GmlLayer } from '../gml.svelte'
import { STANDARD } from './standard'

export const reports = new SvelteMap<string, { data?: Conformity; error?: string; busy?: boolean }>()

export async function conform(l: GmlLayer) {
  reports.set(l.id, { data: reports.get(l.id)?.data, busy: true })
  try {
    // Kontrolę zna moduł danych; warstwa wczytana przed włączeniem modułu otwiera się w nim ponownie.
    if (!engine.native && !l.full) await openFull(l)
    if (l.status !== 'ready') return void reports.delete(l.id)
    reports.set(l.id, { data: await engine.conform(l.doc, STANDARD) })
  } catch (e) {
    reports.set(l.id, { error: e instanceof Error ? e.message : String(e) })
  }
}
