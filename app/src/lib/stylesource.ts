// Kafle wektorowe ze stylem przy sprawdzaniu adresu: `style.json` albo ArcGIS VectorTileServer. Ładowane przy użyciu.
import { T } from './i18n'
import { compileStyle, isStyle, resolveUrl, type StyleJson } from './mapstyle'
import { baseUrl, fromTileJson, getJson, ProbeError, type Probe } from './ogc'

/** Opis usługi ze stylu albo z ArcGIS; `null`, gdy dokument jest czymś innym. */
export async function fromStyled(j: Record<string, unknown>, at: string, typed: string): Promise<Probe | null> {
  if (isStyle(j)) return fromStyle(j, at)
  return Array.isArray(j.tiles) ? fromArcGis(j, typed) : null
}

/** Nazwa stylu; bez niej ostatni człon adresu (`…/styles/liberty`). */
const styleName = (s: StyleJson, url: string) => s.name || decodeURIComponent(new URL(url).pathname.replace(/\/(style|root)\.json$/, '').split('/').filter(Boolean).pop() ?? '') || new URL(url).hostname

/** Kafle opisane stylem `style.json`. */
async function fromStyle(style: StyleJson, url: string): Promise<Probe> {
  const { source, notes } = compileStyle(style)
  const src = style.sources[source]
  if (!src) throw new ProbeError(T('Ten styl nie korzysta z kafli wektorowych.'))
  if (/^mapbox:/.test(src.url ?? src.tiles?.[0] ?? '')) throw new ProbeError(T('Ten styl korzysta z kafli Mapbox, które wymagają konta i ich własnej biblioteki.'))
  const tileStyle = { url, notes }
  if (src.tiles?.length) return { ...fromTileJson({ ...src, name: styleName(style, url) }, url), kind: 'mvt', tileStyle }
  const at = resolveUrl(src.url!, url)
  const arc = /\/VectorTileServer\/?$/i.test(at)
  const d = await getJson(at)
  if (!d || !Array.isArray(d.data.tiles)) throw new ProbeError(T('Nie udało się odczytać opisu kafli, na który wskazuje styl: {0}.', at))
  return arc ? fromArcGis(d.data, at, tileStyle) : { ...fromTileJson(d.data, d.url), kind: 'mvt', title: styleName(style, url), tileStyle }
}

/** ArcGIS VectorTileServer: kafle i domyślny styl podane względem adresu usługi. */
async function fromArcGis(j: Record<string, unknown>, url: string, tileStyle?: Probe['tileStyle']): Promise<Probe> {
  const base = `${baseUrl(url).replace(/\/(resources\/.*)?$/, '')}/`
  const info = j.tileInfo as { spatialReference?: { wkid?: number; latestWkid?: number } } | undefined
  const sr = info?.spatialReference
  if (sr && ![3857, 102100, 102113].includes(sr.latestWkid ?? sr.wkid ?? 0)) throw new ProbeError(T('Kafle są w układzie EPSG:{0}. Program czyta kafle wektorowe tylko w układzie Web Mercator (EPSG:3857).', sr.latestWkid ?? sr.wkid ?? '?'))
  if (!tileStyle) {
    const at = `${base}${String(j.defaultStyles).replace(/\/$/, '')}/root.json`
    const d = await getJson(at)
    if (d && isStyle(d.data)) tileStyle = { url: at, notes: compileStyle(d.data).notes }
  }
  return { ...fromTileJson({ tiles: j.tiles, maxzoom: j.maxzoom, name: j.name }, base), kind: 'mvt', ...(tileStyle ? { tileStyle } : {}) }
}
