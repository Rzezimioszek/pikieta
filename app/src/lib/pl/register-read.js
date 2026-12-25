// Odczyt wykazu usług Geoportalu; wspólny dla programu i `scripts/gugik.mjs`.

/** Katalogi wykazu i rodzaj usługi w programie. OpenLS (wyznaczanie tras) nie daje warstw, więc go tu nie ma. */
export const CATALOGS = /** @type {const} */ ([
  ['WMS', 'wms'],
  ['WMTS', 'wmts'],
  ['WFS', 'wfs'],
  ['WCS', 'wcs'],
  ['OGCFeatures', 'oapif'],
  ['ATOM', 'atom'],
])
export const LIST_URL = (/** @type {string} */ name) => `https://mapy.geoportal.gov.pl/gpsr-web/gpsr/katalog${name}?f=json`

/** Nazwa grupy: bez ogólnych poziomów („Usługi krajowe”, „Dane innych instytucji”). */
function group(/** @type {string[]} */ path, /** @type {string} */ kind) {
  const own = path.filter((p) => p && !/^usługi krajowe( wfs)?$/i.test(p) && !/^dane innych instytucji$/i.test(p))
  if (own.length && !/^usługi inspire/i.test(own[0])) return own.join(' / ')
  if (own.length) return 'INSPIRE'
  return { atom: 'Pobieranie danych (ATOM)', wcs: 'Rastry i wysokości (WCS)', oapif: 'Obiekty z atrybutami (OGC API Features)' }[kind] ?? 'Inne'
}

/**
 * Bez powtórzeń tej samej usługi w kilku katalogach.
 * @param {[string, string, string, string][]} list
 */
export const unique = (list) => [...new Map(list.map((e) => [`${e[0]} ${e[3]}`, e])).values()]

/**
 * Usługi z drzewa folderów: `[rodzaj, grupa, nazwa, adres]`.
 * @param {any} root
 * @param {string} kind
 * @returns {[string, string, string, string][]}
 */
export function readCatalog(root, kind) {
  /** @type {[string, string, string, string][]} */
  const out = []
  const seen = new Set()
  const clean = (/** @type {unknown} */ s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '')
  const walk = (/** @type {any} */ dir, /** @type {string[]} */ path) => {
    for (const s of Array.isArray(dir?.services) ? dir.services : []) {
      // Serwery geoportalu działają po HTTPS, a strona nie może pobierać po zwykłym HTTP.
      const url = clean(s?.serviceUrl).replace(/^http:\/\/(?=[\w.]+\.(geoportal|gugik)\.gov\.pl\/)/i, 'https://')
      if (!/^https?:\/\//i.test(url) || seen.has(url)) continue
      seen.add(url)
      // Kanały ATOM bywają wpisane między usługami WFS.
      const own = /^atom$/i.test(clean(s.type)) || path.some((p) => /\bATOM$/i.test(p)) ? 'atom' : kind
      out.push([own, group(path, own), clean(s.name) || clean(s.description) || url, url])
    }
    for (const f of Array.isArray(dir?.folders) ? dir.folders : []) walk(f, [...path, clean(f?.name) || clean(f?.path)])
  }
  walk(root, [])
  return out
}
