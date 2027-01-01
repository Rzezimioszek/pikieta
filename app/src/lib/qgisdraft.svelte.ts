// Otwierany projekt QGIS: sam stan okna. Odczyt i okno ładują się dopiero przy użyciu.
import type { NamedFile } from './gml-engine'

export interface QgisDraft {
  /** Nazwa pliku `.qgz` albo `.qgs` i jego treść. */
  name: string
  data: Uint8Array
  /** Ścieżka na dysku (komputer): od niej liczą się ścieżki względne. */
  path?: string
  /** Pliki danych upuszczone razem z projektem (przeglądarka). */
  files: NamedFile[]
}
export const qgis = new (class {
  // Bez opakowania: pliki idą wprost do silnika.
  draft = $state.raw<QgisDraft | null>(null)
})()
export const isQgis = (name: string) => /\.qg[sz]$/i.test(name)
export function openQgis(draft: QgisDraft) {
  qgis.draft = draft
}
