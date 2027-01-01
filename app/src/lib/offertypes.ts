// Opis usługi i jej warstw po odczycie (same typy, bez modułu sieci).
import type { OfferField } from './offerfields'
import type { ServiceKind } from './services'

export interface Offer {
  /** Identyfikator warstwy w usłudze (WMS: Name, WMTS: Identifier, WFS: typeName, OGC API: id kolekcji). */
  name: string
  title: string
  /** Obsługiwane układy z listy znanych. */
  crs: string[]
  /** Zasięg w WGS 84 `[zachód, południe, wschód, północ]`, gdy usługa go podaje. */
  bbox?: number[]
  /** WMS: daty, dla których są obrazy, i data domyślna. */
  time?: string
  timeDefault?: string
  abstract?: string
  keywords?: string[]
  /** Mianowniki skali, w których serwer rysuje warstwę: `[najmniejszy, największy]`; bez granicy 0 albo Infinity. */
  scale?: [number, number]
  /** WMS: nazwane style warstwy. */
  styles?: { name: string; title: string }[]
  /** WMS: warstwa nie odpowiada na pytania o obiekty. */
  mute?: boolean
  /** Adres obrazu legendy. */
  legend?: string
  /** OGC API: dokumenty z listą pól (`/schema`, `/queryables`). */
  schemas?: string[]
  /** Pola znane już z opisu usługi (TileJSON). */
  fields?: OfferField[]
}

export interface Probe {
  kind: ServiceKind
  url: string
  title: string
  offers: Offer[]
  /** Serwer zezwala na odczyt z przeglądarki (CORS); bez tego opisu nie da się pobrać. */
  cors: boolean
  format?: 'image/png' | 'image/jpeg'
  version?: string
  outputFormat?: string
  /** WFS: wersje z opisu usługi od najnowszej, limit obiektów w odpowiedzi i czy serwer stronicuje. */
  versions?: string[]
  most?: number
  paging?: boolean
  infoFormats?: string[]
  /** WMS: serwer przyjmuje własny styl (SLD) w zapytaniu o obraz. */
  sld?: boolean
  /** Kafle wektorowe z własnym stylem. */
  tileStyle?: { url: string; notes: string[] }
  /** Kafle: najwyższy poziom powiększenia. */
  maxZoom?: number
}
