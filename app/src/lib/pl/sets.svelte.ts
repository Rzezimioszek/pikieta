// Gotowe zestawy usług dla jednostki (powiat, gmina, obręb): grupa warstw z katalogu, podkład, przybliżenie
// do jednostki i strefa PL-2000. Zestaw to zwykłe warstwy: każdą można potem wyłączyć albo usunąć.
import { transform } from 'ol/proj'
import { gml } from '../gml.svelte'
import { T } from '../i18n'
import { addOverlay, serviceOf } from '../layers.svelte'
import { project, ui } from '../project.svelte'
import { cleanTree, POINTS } from '../tree.svelte'
import { zoomToTeryt, type Unit } from './gugik.svelte'

export interface DataSet {
  id: string
  name: string
  about: string
  basemap: string
  /** Usługi z katalogu, od wierzchniej. */
  services: string[]
}

export const SETS: DataSet[] = [
  {
    id: 'geodezja',
    name: T('Praca geodezyjna'),
    about: T('Działki, sieci uzbrojenia, BDOT500, osnowa i obręby na ortofotomapie'),
    basemap: 'orto-hd',
    services: ['osnowa-szcz', 'kiut', 'kibdot', 'kieg', 'kieg-obreby'],
  },
  {
    id: 'dzialki',
    name: T('Działki i użytki'),
    about: T('Działki, użytki, obręby, adresy i transakcje na ortofotomapie'),
    basemap: 'orto',
    services: ['adresy', 'rcn-wms', 'kieg', 'kieg-uzytki', 'kieg-obreby'],
  },
  {
    id: 'projekt',
    name: T('Projektowanie'),
    about: T('Plany miejscowe, ochrona przyrody, sieci i działki na mapie BDOT10k'),
    basemap: 'bdot10k',
    services: ['kiut', 'kieg', 'kimp', 'gdos'],
  },
  {
    id: 'teren',
    name: T('Teren'),
    about: T('Cieniowanie NMT z działkami i osnową wysokościową'),
    basemap: 'cien',
    services: ['osnowa-szcz', 'kieg-obreby', 'kieg'],
  },
]

/** Strefa PL-2000 dla długości geograficznej: południki 15, 18, 21 i 24°. */
export const zoneOf = (lon: number) => 2176 + Math.min(3, Math.max(0, Math.round((lon - 15) / 3)))

/** Włącza zestaw dla jednostki; zwraca jej opis z ULDK. */
export async function applySet(set: DataSet, teryt: string): Promise<{ unit: Unit; crs: string | null }> {
  const unit = await zoomToTeryt(teryt)
  const known = set.services.filter((id) => serviceOf(id))
  // `addOverlay` kładzie każdą następną usługę na wierzchu.
  for (const id of [...known].reverse()) addOverlay(id)
  if (serviceOf(set.basemap)) ui.basemap = set.basemap
  // Grupa pod punktami; usługi, które już były na liście, przechodzą do niej.
  const refs = new Set(known.map((id) => `s:${id}`))
  const blank = new Set(ui.tree.filter((n) => n.items && !n.items.length).map((n) => n.ref))
  // Grupa poprzedniego zestawu, z której wszystko przeszło do nowej, znika.
  const rest = cleanTree($state.snapshot(ui.tree), (ref) => (refs.has(ref) ? undefined : ref)).filter((n) => !n.items || n.items.length || blank.has(n.ref))
  const at = rest.findIndex((n) => n.ref === POINTS) + 1
  const group = { ref: `t:${Date.now().toString(36)}`, name: `${set.name}: ${unit.name}`, visible: true, open: true, items: known.map((id) => ({ ref: `s:${id}` })) }
  ui.tree = [...rest.slice(0, at), group, ...rest.slice(at)]
  // Pusty projekt dostaje od razu strefę jednostki; w zaczętym układ zostaje.
  let crs: string | null = null
  if (!project.points.length && !project.calcs.length && !gml.layers.length) {
    const [n0, e0, n1, e1] = unit.bbox
    const [lon] = transform([(e0 + e1) / 2, (n0 + n1) / 2], 'EPSG:2180', 'EPSG:4326')
    crs = `EPSG:${zoneOf(lon)}`
    if (crs !== project.crs) {
      project.crs = crs
      await zoomToTeryt(teryt)
    }
  }
  return { unit, crs }
}
