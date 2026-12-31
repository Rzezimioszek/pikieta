// Drzewo warstw: jedna kolejność rysowania (od wierzchu) i grupy dla wszystkich rodzajów warstw.
// Drzewo przechowuje tylko odnośniki; stan warstw zostaje tam, gdzie był (`gml.layers`, `ui.layers`,
// `rasters.layers`), a kolejność tych list wynika z drzewa. Podkład leży zawsze pod wszystkim.
import { T } from './i18n'
import { ui } from './project.svelte'

/**
 * Odnośnik: `p` punkty projektu, `g:` warstwa z pliku, `s:` usługa, `r:` raster, `t:` grupa.
 * Grupa ma `items`; pozostałe pola dotyczą tylko grup.
 */
export interface TreeNode {
  ref: string
  name?: string
  visible?: boolean
  open?: boolean
  items?: TreeNode[]
}

export const POINTS = 'p'
/** Domyślne położenie rodzajów warstw od wierzchu: punkty, pliki, usługi, rastry. */
const RANK: Record<string, number> = { p: 0, g: 1, s: 2, r: 3 }

const newGroupRef = () => `t:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** Warstwy (bez grup) od wierzchu. */
export function leaves(nodes: TreeNode[], out: string[] = []): string[] {
  for (const n of nodes) {
    if (n.items) leaves(n.items, out)
    else out.push(n.ref)
  }
  return out
}

function hiddenLeaves(nodes: TreeNode[], off: boolean, out: Set<string>) {
  for (const n of nodes) {
    if (n.items) hiddenLeaves(n.items, off || n.visible === false, out)
    else if (off) out.add(n.ref)
  }
  return out
}

class TreeState {
  /** Kolejność warstw od wierzchu. */
  order = $derived(leaves(ui.tree))
  /** Warstwy ukryte przez wyłączoną grupę. */
  off = $derived(hiddenLeaves(ui.tree, false, new Set()))
}
const state = new TreeState()

export const treeOrder = () => state.order
/** Czy wszystkie grupy nad warstwą są włączone. */
export const groupOn = (ref: string) => !state.off.has(ref)

/** Grupy, w których leży warstwa. */
export function groupsOf(ref: string, nodes: TreeNode[] = ui.tree): string[] | null {
  for (const n of nodes) {
    if (n.ref === ref) return []
    const inner = n.items && groupsOf(ref, n.items)
    if (inner) return [n.ref, ...inner]
  }
  return null
}

/** Czy warstwa `a` leży nad `b`. */
export const isAbove = (a: string, b: string) => state.order.indexOf(a) < state.order.indexOf(b)

interface Place {
  list: TreeNode[]
  i: number
  parent: TreeNode | null
}
function locate(ref: string, list: TreeNode[] = ui.tree, parent: TreeNode | null = null): Place | null {
  for (let i = 0; i < list.length; i++) {
    const n = list[i]
    if (n.ref === ref) return { list, i, parent }
    if (n.items) {
      const hit = locate(ref, n.items, n)
      if (hit) return hit
    }
  }
  return null
}

export function findNode(ref: string): TreeNode | undefined {
  const at = locate(ref)
  return at?.list[at.i]
}

const rankOf = (n: TreeNode): number => (n.items ? Math.min(Infinity, ...n.items.map(rankOf)) : (RANK[n.ref[0]] ?? 9))

/** Nowa warstwa trafia nad najwyższą warstwę swojego rodzaju (albo rodzaju leżącego niżej). */
function insertDefault(ref: string) {
  const rank = RANK[ref[0]] ?? 9
  const at = ui.tree.findIndex((n) => {
    const r = rankOf(n)
    return Number.isFinite(r) && r >= rank
  })
  ui.tree.splice(at < 0 ? ui.tree.length : at, 0, { ref })
}

/**
 * Uzgadnia drzewo z listą istniejących warstw (`refs` w kolejności dodania). `prune` usuwa odnośniki
 * warstw, których już nie ma; przed wczytaniem warstw z poprzedniej sesji nie wolno tego robić.
 */
export function syncTree(refs: string[], prune: boolean) {
  const have = new Set(state.order)
  for (const r of refs) if (!have.has(r)) insertDefault(r)
  if (!prune) return
  const want = new Set(refs)
  const clean = (list: TreeNode[]) => {
    for (let i = list.length - 1; i >= 0; i--) {
      const n = list[i]
      if (n.items) clean(n.items)
      else if (!want.has(n.ref)) list.splice(i, 1)
    }
  }
  if (state.order.some((r) => !want.has(r))) clean(ui.tree)
}

/** Sortuje listę warstw (od spodu) według drzewa; zwraca tę samą tablicę, gdy kolejność się zgadza. */
export function byTree<T>(list: T[], ref: (x: T) => string): T[] {
  const at = new Map(state.order.map((r, i) => [r, i]))
  const pos = (x: T) => at.get(ref(x)) ?? -1
  const sorted = [...list].sort((a, b) => pos(b) - pos(a))
  return sorted.every((x, i) => x === list[i]) ? list : sorted
}

// --- Zmiany kolejności i grup ---

/** Czy ruch o jedno miejsce jest możliwy: `1` wyżej, `-1` niżej. */
export function canMove(ref: string, dir: 1 | -1): boolean {
  const at = locate(ref)
  return !!at && (!!at.parent || (dir > 0 ? at.i > 0 : at.i < at.list.length - 1))
}

/** Przesuwa o jedno miejsce; na skraju grupy wychodzi z niej, a przy rozwiniętej grupie do niej wchodzi. */
export function moveNode(ref: string, dir: 1 | -1) {
  const at = locate(ref)
  if (!at || !canMove(ref, dir)) return
  const { list, i, parent } = at
  const next = list[i - dir]
  const [node] = list.splice(i, 1)
  if (!next) {
    const up = locate(parent!.ref)!
    up.list.splice(dir > 0 ? up.i : up.i + 1, 0, node)
  } else if (next.items && next.open !== false) {
    // Lista w grupie wskazana przez jej odnośnik: po wycięciu indeksy się przesunęły.
    if (dir > 0) next.items.push(node)
    else next.items.unshift(node)
  } else list.splice(i - dir, 0, node)
}

export type DropPlace = 'before' | 'after' | 'in'

/** Czy `ref` można upuścić przy `target` (grupa nie może trafić do samej siebie). */
export function canDrop(ref: string, target: string): boolean {
  if (ref === target) return false
  const at = locate(ref)
  if (!at) return false
  const items = at.list[at.i].items
  return !items || !locate(target, items)
}

export function dropNode(ref: string, target: string, place: DropPlace) {
  if (!canDrop(ref, target)) return
  const from = locate(ref)!
  const [node] = from.list.splice(from.i, 1)
  const to = locate(target)!
  const t = to.list[to.i]
  if (place === 'in' && t.items) t.items.unshift(node)
  else to.list.splice(place === 'before' ? to.i : to.i + 1, 0, node)
}

/** Nowa grupa: na miejscu wskazanej warstwy (razem z nią) albo pusta na wierzchu. */
export function addGroup(around?: string): string {
  const names = new Set<string>()
  const collect = (l: TreeNode[]) => l.forEach((n) => n.items && (names.add(n.name ?? ''), collect(n.items)))
  collect(ui.tree)
  let k = 1
  while (names.has(T('Grupa {0}', k))) k++
  const group: TreeNode = { ref: newGroupRef(), name: T('Grupa {0}', k), visible: true, open: true, items: [] }
  const at = around ? locate(around) : null
  if (at) group.items = [$state.snapshot(at.list[at.i]) as TreeNode]
  if (at) at.list.splice(at.i, 1, group)
  else ui.tree.unshift(group)
  return group.ref
}

/** Usuwa grupę, a jej zawartość zostawia na tym samym miejscu. */
export function ungroup(ref: string) {
  const at = locate(ref)
  const items = at?.list[at.i].items
  if (at && items) at.list.splice(at.i, 1, ...($state.snapshot(items) as TreeNode[]))
}

/** Sprawdza drzewo odczytane z ustawień albo pliku: tylko znane pola, bez powtórzeń. */
export function cleanTree(v: unknown, map: (ref: string) => string | undefined = (r) => r, seen = new Set<string>()): TreeNode[] {
  if (!Array.isArray(v)) return []
  const out: TreeNode[] = []
  for (const n of v as Partial<TreeNode>[]) {
    if (!n || typeof n.ref !== 'string') continue
    if (Array.isArray(n.items)) {
      const ref = n.ref.startsWith('t:') && !seen.has(n.ref) ? n.ref : newGroupRef()
      seen.add(ref)
      out.push({
        ref,
        name: typeof n.name === 'string' ? n.name : T('Grupa'),
        visible: n.visible !== false,
        open: n.open !== false,
        items: cleanTree(n.items, map, seen),
      })
      continue
    }
    const ref = map(n.ref)
    if (!ref || seen.has(ref)) continue
    seen.add(ref)
    out.push({ ref })
  }
  return out
}

// Ustawienia mogły być zapisane przez inną wersję albo zmienione ręcznie.
ui.tree = cleanTree(ui.tree)
