// Lista zapisanych adresów usług: porządkowanie adresu, plik do przeniesienia i odczyt połączeń z QGIS. Bez zależności.

export interface SavedAddress {
  id: string
  url: string
  /** Rodzaj usługi albo `auto`. */
  kind: string
  name: string
  group: string
  note: string
}
export const KINDS = ['auto', 'wms', 'wmts', 'wfs', 'wcs', 'oapif', 'oapim', 'xyz', 'mvt', 'atom', 'csw']

const PASSWORD = /^(pass|passwd|password|pwd)$/i
const KEY = /^(token|key|api[-_]?key|access[-_]?token|auth[-_]?key|authkey)$/i

/** Adres bez użytkownika i hasła; `secret`: coś usunięto, `key`: został klucz dostępu, bez którego usługa nie zadziała. */
export function cleanAddress(raw: string): { url: string; secret: boolean; key: boolean } | null {
  const t = raw.trim()
  if (!/^https?:\/\//i.test(t)) return null
  try {
    // Szablon kafli zostaje bez zmian: `URL` zakodowałby nawiasy.
    const u = new URL(t)
    const drop = [...u.searchParams.keys()].filter((k) => PASSWORD.test(k))
    const key = [...u.searchParams.keys()].some((k) => KEY.test(k))
    if (!u.username && !u.password && !drop.length) return { url: t, secret: false, key }
    u.username = u.password = ''
    for (const k of drop) u.searchParams.delete(k)
    return { url: u.toString().replace(/%7B/gi, '{').replace(/%7D/gi, '}'), secret: true, key }
  } catch {
    return null
  }
}

const same = (a: string) => a.replace(/^https?:\/\//i, '').replace(/[?&]$/, '').replace(/\/$/, '').toLowerCase()
export const isSame = (a: SavedAddress, url: string, kind: string) => same(a.url) === same(url) && a.kind === kind

export const FORMAT = 'pikieta-uslugi'
export const listText = (list: SavedAddress[]) => JSON.stringify({ format: FORMAT, version: 1, services: list.map(({ id: _, ...a }) => a) }, null, 1)

type Fresh = Omit<SavedAddress, 'id'>

/** Połączenia zapisane przez QGIS: elementy z nazwą i adresem. Haseł z pliku nie czyta. */
function fromQgis(doc: Document): Fresh[] {
  const KIND: Record<string, string> = { wfs: 'wfs', wcs: 'wcs', csw: 'csw', xyztiles: 'xyz', vectortile: 'mvt', vectortiles: 'mvt', wms: 'auto' }
  return [...doc.getElementsByTagName('*')].flatMap((e) => {
    const [url, name] = [e.getAttribute('url') ?? '', e.getAttribute('name') ?? '']
    const kind = KIND[e.localName.toLowerCase()]
    if (!url || !kind) return []
    // Usługi OGC API Features QGIS trzyma razem z WFS.
    const ogcapi = kind === 'wfs' && /OGC_?API/i.test(e.getAttribute('version') ?? '')
    return [{ url, kind: ogcapi ? 'oapif' : kind, name, group: 'QGIS', note: '' }]
  })
}

/** Plik z listą: własny (JSON), połączenia QGIS (XML) albo adresy w wierszach. `null`: nic takiego. */
export function readList(text: string, parseXml: (t: string) => Document | null): Fresh[] | null {
  const t = text.replace(/^﻿/, '').trim()
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  if (t.startsWith('{')) {
    try {
      const j = JSON.parse(t) as { format?: string; services?: unknown[] }
      if (j.format !== FORMAT || !Array.isArray(j.services)) return null
      return j.services.map((s) => {
        const o = (s ?? {}) as Record<string, unknown>
        const kind = str(o.kind)
        return { url: str(o.url), kind: KINDS.includes(kind) ? kind : 'auto', name: str(o.name), group: str(o.group), note: str(o.note) }
      })
    } catch {
      return null
    }
  }
  if (t.startsWith('<')) {
    const doc = parseXml(t)
    const list = doc ? fromQgis(doc) : []
    return list.length ? list : null
  }
  const lines = t.split(/\r?\n/).flatMap((l) => {
    const m = /https?:\/\/[^\s;"']+/i.exec(l)
    if (!m) return []
    const name = l.replace(m[0], '').replace(/^[\s;,|"']+|[\s;,|"']+$/g, '')
    return [{ url: m[0], kind: 'auto', name, group: '', note: '' }]
  })
  return lines.length ? lines : null
}
