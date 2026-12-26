// Odnośnik do widoku mapy: położenie, podkład i nakładki (także usługi dodane z adresu, z warunkami).
// Projekt (punkty, warstwy GML) zostaje lokalny; odnośnik odtwarza tylko mapę.
import { T } from './i18n'
import { addOverlay, addService, basemapChoices, overlayOn, serviceOf, timeOf } from './layers.svelte'
import { notify, ui } from './project.svelte'
import { OVERLAYS, type Condition, type WmsService } from './services'

export interface ViewLink {
  center: number[]
  resolution: number
  crs: string
  basemap?: string
  /** Nakładki z katalogu. */
  layers: string[]
  /** Daty podkładu i nakładek z katalogu. */
  times: Record<string, string>
  /** Usługi dodane z adresu (bez identyfikatora), z warunkami nakładki. */
  services: (Omit<WmsService, 'id' | 'user'> & { where?: Condition[] })[]
}

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)))

/** Adres strony aplikacji: z konfiguracji (`VITE_WEB_URL`, wersja desktopowa) albo bieżący. */
function base(): string {
  const env = (import.meta.env.VITE_WEB_URL as string | undefined)?.trim()
  if (env) return env
  // Aplikacja desktopowa bez adresu strony: sama część po `?` (wklejana w wyszukiwarkę).
  return /^https?:/.test(location.protocol) ? location.origin + location.pathname : ''
}

/** Odnośnik do widoku `view` z bieżącym podkładem i widocznymi nakładkami. */
export function buildViewLink(view: { center: number[]; resolution: number; crs: string }): string {
  const p = new URLSearchParams()
  const r = (v: number) => (Math.round(v * 100) / 100).toString()
  p.set('widok', [r(view.center[0]), r(view.center[1]), String(+view.resolution.toPrecision(4)), view.crs.replace('EPSG:', '')].join(','))
  p.set('podklad', ui.basemap)
  const catalog: string[] = []
  const dates: string[] = []
  const dated = (id: string) => { const s = serviceOf(id); const at = s && !s.user && timeOf(s); if (at) dates.push(`${id}~${at}`) }
  dated(ui.basemap)
  const user: ViewLink['services'] = []
  for (const l of ui.layers) {
    if (!overlayOn(l)) continue
    const s = serviceOf(l.id)
    if (!s) continue
    if (s.user) {
      const { id: _id, user: _u, ...rest } = $state.snapshot(s) as WmsService
      user.push({ ...rest, ...(l.where?.length ? { where: $state.snapshot(l.where) } : {}), ...(s.time ? { at: timeOf(s) } : {}) })
    } else {
      catalog.push(l.id)
      dated(l.id)
    }
  }
  if (catalog.length) p.set('warstwy', catalog.join(','))
  if (dates.length) p.set('daty', dates.join(','))
  if (user.length) p.set('uslugi', b64(JSON.stringify(user)))
  return `${base()}?${p.toString()}`
}

/** Odczyt odnośnika (cały adres albo sama część po `?`); `null`, gdy to nie odnośnik do widoku. */
export function parseViewLink(text: string): ViewLink | null {
  const q = text.trim().replace(/^[^?]*\?/, '')
  const p = new URLSearchParams(q)
  const w = p.get('widok')?.split(',').map(Number)
  if (!w || w.length < 3 || !w.slice(0, 3).every(Number.isFinite)) return null
  let services: ViewLink['services'] = []
  try {
    const raw = p.get('uslugi')
    if (raw) services = JSON.parse(unb64(raw))
  } catch {
    services = []
  }
  return {
    center: [w[0], w[1]],
    resolution: w[2],
    crs: `EPSG:${w[3] || 2180}`,
    basemap: p.get('podklad') ?? undefined,
    times: Object.fromEntries((p.get('daty') ?? '').split(',').map((x) => x.split('~')).filter((x) => x.length === 2 && x.every(Boolean))),
    layers: (p.get('warstwy') ?? '').split(',').filter(Boolean),
    services: Array.isArray(services) ? services.filter((s) => s && typeof s.url === 'string' && /^https?:/.test(s.url)) : [],
  }
}

/** Nakłada podkład i nakładki z odnośnika; widok ustawia wołający (`setViewState`). */
export function applyViewLayers(link: ViewLink) {
  if (Object.keys(link.times).length) ui.times = { ...ui.times, ...link.times }
  if (link.basemap && basemapChoices().some((b) => b.id === link.basemap)) ui.basemap = link.basemap
  for (const id of link.layers) if (OVERLAYS.some((o) => o.id === id)) addOverlay(id)
  for (const { where, at, ...s } of link.services) {
    // Ta sama usługa już dodana: użyj jej.
    const same = ui.services.find((x) => x.url === s.url && x.layers === s.layers && (x.kind ?? 'wms') === (s.kind ?? 'wms'))
    const id = same ? (addOverlay(same.id), same.id) : addService(s, 'overlay').id
    if (typeof at === 'string') ui.times[id] = at
    const entry = ui.layers.find((l) => l.id === id)
    if (entry && where?.length) entry.where = where
  }
}

let setView: ((center: number[], resolution: number, crs: string) => void) | null = null
let getView: (() => { center: number[]; resolution: number; crs: string }) | null = null
/** Mapa, której widok odnośnik odczytuje i ustawia. */
export function setViewTarget(set: typeof setView, get: typeof getView) {
  setView = set
  getView = get
}

/** Bieżące położenie mapy (do pliku projektu). */
export const currentView = () => getView?.() ?? null
export const showView = (v: { center: number[]; resolution: number; crs: string }) => setView?.(v.center, v.resolution, v.crs)

/** Kopiuje odnośnik do bieżącego widoku do schowka. */
export async function copyViewLink() {
  const view = getView?.()
  if (!view) return
  const link = buildViewLink(view)
  try {
    await navigator.clipboard.writeText(link)
    notify(link.startsWith('?') ? T('Skopiowano odnośnik do widoku (wklej go w wyszukiwarkę nad mapą).') : T('Skopiowano odnośnik do widoku mapy.'))
  } catch {
    notify(T('Odnośnik do widoku: {0}', link))
  }
}

/** Otwiera odnośnik do widoku (podkład, nakładki, położenie); `false`, gdy tekst nie jest odnośnikiem. */
export function openViewLink(text: string): boolean {
  const link = parseViewLink(text)
  if (!link) return false
  applyViewLayers(link)
  setView?.(link.center, link.resolution, link.crs)
  return true
}
