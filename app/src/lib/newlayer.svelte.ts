// Nowa, pusta warstwa: nazwa, rodzaj geometrii, pola i format zapisu. Źródłem jest krótki opis (JSON), a obiekty
// trafiają do dziennika zmian, więc warstwa wraca po ponownym uruchomieniu i zapisuje się w projekcie.
import { epsgOf } from './crs'
import { startNew } from './geomedit.svelte'
import { addLayer, EXPORT_FORMATS, type DrawKind, type GmlLayer } from './gml.svelte'
import type { FieldKind } from './gml-engine'
import { project } from './project.svelte'

export const newLayer = $state({ open: false })

/** Formaty nowej warstwy: te, które zapisują pola albo wysokości i mieszczą każdy rodzaj geometrii. */
export const NEW_FORMATS = EXPORT_FORMATS.filter(([k]) => ['gpkg', 'geojson', 'shp', 'fgb', 'parquet', 'csv', 'kml', 'dxf3d', 'obj'].includes(k)).sort(
  (a, b) => Number(b[0] === 'gpkg') - Number(a[0] === 'gpkg'),
)
/** Formaty bez tabeli atrybutów. */
export const NO_FIELDS = ['dxf3d', 'obj']
export const FIELD_KINDS: FieldKind[] = ['text', 'int', 'real', 'bool', 'date']

export interface Draft {
  name: string
  geometry: DrawKind
  z: boolean
  format: string
  fields: { name: string; kind: FieldKind }[]
}

/** `draw`: od razu rozpoczyna rysowanie na mapie. */
export async function createLayer(d: Draft, draw = true): Promise<GmlLayer | null> {
  const fields = d.fields.filter((f) => f.name.trim()).map((f) => [f.name.trim(), f.kind])
  const schema = { format: 'pikieta-warstwa', version: 1, name: d.name.trim(), epsg: epsgOf(project.crs), fields }
  const src = { files: [{ name: 'nowa.pikw', file: new Blob([JSON.stringify(schema)]) }] }
  const layer = await addLayer(d.name.trim(), src, undefined, true, { geometry: d.geometry, z: d.z, format: d.format })
  if (layer) {
    layer.zoomOnLoad = false
    if (draw) startNew(layer, d.name.trim(), d.geometry)
  }
  return layer
}
