// Cała usługa WFS albo OGC API Features prosto do GeoPackage na dysku (tylko komputer): obiekty przechodzą porcjami,
// więc ich liczba nie jest ograniczona pamięcią.
import { invoke } from '@tauri-apps/api/core'
import type Feature from 'ol/Feature'
import GeoJSON from 'ol/format/GeoJSON'
import { cellsOver } from './areacells'
import { AreaWalk } from './areawalk'
import { epsgOf } from './crs'
import { coreText } from './i18n'
import { request } from './net.svelte'
import { withParams } from './ogc'
import { requestCrs, type WmsService } from './services'
import { oapifQuery, wfsQuery } from './vectorlayers'
import { readType, typed, versionOf, type FieldKind } from './wfst'

/** Obiektów w jednej porcji zapisu. */
const PART = 5000

/** Rodzaje pól z opisu usługi: GML podaje same teksty. */
async function kinds(s: WmsService): Promise<Map<string, FieldKind>> {
  if (s.kind !== 'wfs') return new Map()
  try {
    const version = versionOf(s.version)
    const r = await request(withParams(s.url, { SERVICE: 'WFS', VERSION: version, REQUEST: 'DescribeFeatureType', [version === '2.0.0' ? 'TYPENAMES' : 'TYPENAME']: s.layers }), { kind: 'features', service: s.label })
    return new Map(readType(r.text, s.layers)?.fields.map((f) => [f.name, f.kind]))
  } catch {
    return new Map()
  }
}

/** Zapisuje usługę do `path`; zwraca liczbę obiektów, także po przerwaniu przez `signal`. */
export async function serviceToFile(s: WmsService, mapCrs: string, area: ((crs: string) => number[] | undefined) | null, path: string, table: string, onsaved: (n: number) => void, signal: AbortSignal): Promise<number> {
  const crs = requestCrs(s, mapCrs) ?? mapCrs
  const query = s.kind === 'oapif' ? oapifQuery(s, crs) : wfsQuery(s, crs, crs)
  const types = await kinds(s)
  const epsg = epsgOf(crs)
  const format = new GeoJSON()
  let batch: object[] = []
  let saved = 0
  const row = (f: Feature) => {
    const name = f.getGeometryName()
    const props: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(f.getProperties())) {
      if (k === name || k === 'boundedBy' || (v && typeof v === 'object' && 'getType' in v)) continue
      props[k] = typeof v === 'string' ? typed(v, types.get(k) ?? 'text') : v && typeof v === 'object' ? JSON.stringify(v) : v
    }
    const g = f.getGeometry()
    return { type: 'Feature', ...(f.getId() === undefined || 'id' in props ? {} : { id: f.getId() }), properties: props, geometry: g ? format.writeGeometryObject(g, { decimals: crs === 'EPSG:4326' ? 9 : 4 }) : null }
  }
  const save = async () => {
    if (!batch.length) return
    const features = batch
    batch = []
    const body = JSON.stringify({ type: 'FeatureCollection', crs: { type: 'name', properties: { name: `urn:ogc:def:crs:EPSG::${epsg}` } }, features })
    const meta = { path, table, epsg, first: saved === 0 }
    try {
      await invoke('gpkg_part', new TextEncoder().encode(body), { headers: { meta: encodeURIComponent(JSON.stringify(meta)) } })
    } catch (e) {
      throw new Error(coreText(String(e)))
    }
    saved += features.length
    onsaved(saved)
  }
  // Zapisy jeden po drugim: porcje z równoległych zapytań trafiają do tego samego pliku.
  let last: Promise<void> = Promise.resolve()
  const add = (fresh: Feature[]) => {
    batch.push(...fresh.map(row))
    return batch.length >= PART ? (last = last.then(save)) : undefined
  }
  const extent = area?.(crs)
  let failed: unknown = null
  try {
    await new Promise<void>((done, fail) => {
      const walk = new AreaWalk(query, { add, idle: done, error: fail })
      signal.addEventListener('abort', () => (walk.stop(), done()), { once: true })
      if (extent) walk.go(cellsOver(extent, 4))
      else walk.everything(signal).then(done, fail)
    })
    await last
    await save()
  } catch (e) {
    failed = e
    await last.catch(() => {})
  }
  if (failed && !signal.aborted) throw Object.assign(failed as Error, { saved })
  return saved
}
