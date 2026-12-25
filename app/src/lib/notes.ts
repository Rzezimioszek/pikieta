// Adnotacje na mapie: opis ze strzałką, strzałka, linia, obszar i wymiar. Zapisują się z projektem, cofają się
// Ctrl+Z i drukują się razem z mapą.
export const NOTE_KINDS = ['text', 'arrow', 'line', 'area', 'dim'] as const
export type NoteKind = (typeof NOTE_KINDS)[number]
export interface MapNote {
  id: string
  kind: NoteKind
  /** Wierzchołki [wschód, północ]; opis: wskazywane miejsce i (opcjonalnie) położenie tekstu. */
  at: [number, number][]
  crs: string
  text: string
  color: string
  /** Wysokość pisma [px]. */
  size: number
}

/** Najmniej wierzchołków. */
const LEAST: Record<NoteKind, number> = { text: 1, arrow: 2, line: 2, area: 3, dim: 2 }
export const noteId = () => `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`

/** Adnotacje z pliku projektu: niepełne wpisy odpadają. */
export function cleanNotes(v: unknown): MapNote[] {
  if (!Array.isArray(v)) return []
  return v.flatMap((x: Partial<MapNote> | null): MapNote[] => {
    const kind = x?.kind as NoteKind
    const at = Array.isArray(x?.at) ? x.at.filter((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) : []
    if (!NOTE_KINDS.includes(kind) || at.length < LEAST[kind] || typeof x?.crs !== 'string') return []
    return [{ id: typeof x.id === 'string' ? x.id : noteId(), kind, at, crs: x.crs, text: String(x.text ?? ''), color: /^#[0-9a-f]{6}$/i.test(x.color ?? '') ? x.color! : '#b91c1c', size: Number.isFinite(x.size) ? Math.min(60, Math.max(6, x.size!)) : 14 }]
  })
}

/** Napis przy adnotacji: wymiar podaje długość, a własny tekst ją poprzedza. */
export function noteText(n: MapNote, length: number): string {
  if (n.kind !== 'dim') return n.text
  return [n.text, length.toFixed(2)].filter(Boolean).join(' ')
}
