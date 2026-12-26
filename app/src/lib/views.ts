// Zapisane widoki projektu: miejsce na mapie (zakładka) i kompozycja warstw, czyli co jest włączone i jak wygląda.
// Kompozycję może mieć też mapa na wydruku, niezależnie od ekranu.
import { T } from './i18n'
import { readStyle, type LayerStyle } from './style'

/** Odnośniki warstw jak w drzewie: `g:` plik, `s:` usługa, `r:` raster, `t:` grupa, `p` punkty. */
export interface LayerState {
  basemap: string
  /** Włączenie warstw i grup; warstwa, której tu nie ma, jest wyłączona, a grupa włączona. */
  on: Record<string, boolean>
  opacity: Record<string, number>
  /** Daty usług z wymiarem czasu. */
  times?: Record<string, string>
  /** Ukryte klasy i style warstw z plików. */
  hidden: Record<string, string[]>
  styles: Record<string, Record<string, LayerStyle>>
}
export interface SavedView {
  id: string
  name: string
  place?: { center: [number, number]; resolution: number; crs: string }
  layers?: LayerState
}

/** Czy warstwa jest widoczna w kompozycji razem ze wszystkimi grupami nad nią (`groups`). */
export const onIn = (s: LayerState, ref: string, groups: string[]) => s.on[ref] === true && groups.every((g) => s.on[g] !== false)

type Json = Record<string, unknown>
const entries = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v as Json) : [])

/** Widoki z pliku albo pamięci: tylko znane pola. `map` zmienia odnośniki na nowe numery warstw; `undefined` je usuwa. */
export function cleanViews(list: unknown, map: (ref: string) => string | undefined = (r) => r): SavedView[] {
  if (!Array.isArray(list)) return []
  return list.slice(0, 200).flatMap((o: Json | null): SavedView[] => {
    if (!o || typeof o !== 'object' || typeof o.id !== 'string') return []
    const v: SavedView = { id: o.id, name: typeof o.name === 'string' && o.name ? o.name : T('Widok') }
    const p = o.place as SavedView['place'] | undefined
    if (p && Array.isArray(p.center) && p.center.length === 2 && [...p.center, p.resolution].every(Number.isFinite) && p.resolution > 0 && typeof p.crs === 'string') v.place = { center: [p.center[0], p.center[1]], resolution: p.resolution, crs: p.crs }
    const l = o.layers as Partial<LayerState> | undefined
    if (l && typeof l === 'object') {
      const refs = <X>(src: unknown, ok: (x: unknown) => x is X): Record<string, X> =>
        Object.fromEntries(entries(src).flatMap(([k, x]) => { const to = k === 'p' || k.startsWith('t:') ? k : map(k); return to && ok(x) ? [[to, x]] : [] }))
      const ids = <X>(src: unknown, read: (x: unknown) => X | null): Record<string, X> =>
        Object.fromEntries(entries(src).flatMap(([k, x]) => { const [to, y] = [map(`g:${k}`), read(x)]; return to && y ? [[to.slice(2), y]] : [] }))
      const base = typeof l.basemap === 'string' ? l.basemap : 'none'
      v.layers = {
        basemap: base === 'none' ? base : (map(`b:${base}`)?.replace(/^b:/, '') ?? 'none'),
        on: refs(l.on, (x): x is boolean => typeof x === 'boolean'),
        opacity: refs(l.opacity, (x): x is number => typeof x === 'number' && x >= 0 && x <= 1),
        ...(l.times ? { times: Object.fromEntries(entries(l.times).flatMap(([k, x]) => { const to = map(`b:${k}`); return to && typeof x === 'string' ? [[to.slice(2), x]] : [] })) } : {}),
        hidden: ids(l.hidden, (x) => (Array.isArray(x) ? x.filter((c): c is string => typeof c === 'string') : null)),
        styles: ids(l.styles, (x) => Object.fromEntries(entries(x).flatMap(([c, s]) => { const r = readStyle(s); return r ? [[c, r]] : [] }))),
      }
    }
    return v.place || v.layers ? [v] : []
  })
}
