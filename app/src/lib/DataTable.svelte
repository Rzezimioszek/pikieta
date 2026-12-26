<script lang="ts" generics="R">
  import { T } from './i18n'
  import LinkText from './LinkText.svelte'
  import { tick } from 'svelte'
  import type { SvelteSet } from 'svelte/reactivity'
  import { copyText } from './copy'
  import { menuFor, type MenuList } from './menu.svelte'
  import { env, phone, picker } from './project.svelte'
  import type { Column } from './table'

  interface Props {
    columns: Column<R>[]
    rows: ArrayLike<R>
    rowKey: (row: R, index: number) => string
    /** Komórki z `edit` są polami do wpisywania. */
    editing?: boolean
    /** Zmiana trafia do danych po każdym znaku (obliczenia) zamiast po zatwierdzeniu (atrybuty). */
    live?: boolean
    sortable?: boolean
    /** Sortowanie poza tabelą (np. w silniku): wiersze przychodzą już w kolejności. */
    onsort?: (sort: { key: string; dir: 1 | -1 } | null) => void
    /** Zakres rysowanych wierszy, do pobrania ich treści. */
    onrange?: (start: number, end: number) => void
    selection?: SvelteSet<string>
    canDelete?: (row: R, index: number) => boolean
    ondelete?: (row: R, index: number) => void
    /** Zmiana kolejności wierszy; indeksy w tablicy `rows`. Niedostępna przy sortowaniu. */
    onmove?: (from: number, to: number) => void
    canMove?: (row: R, index: number) => boolean
    onactivate?: (row: R) => void
    empty?: string
    /** Wiersz zawsze na końcu (np. do wpisania nowego obiektu), poza sortowaniem i zaznaczaniem. */
    tail?: R
    /**
     * Zatwierdzenie wiersza końcowego: Enter (`explicit`) albo wyjście z wiersza.
     * Zwraca `true`, gdy wiersz został przyjęty (wtedy fokus wraca do nowego pustego wiersza).
     */
    ontailcommit?: (explicit: boolean) => boolean
    /** Wysokość tabeli dopasowana do treści, ale nie większa niż podana (CSS). */
    maxHeight?: string
    /** Pozycje menu podręcznego wiersza, przed kopiowaniem. */
    onmenu?: (row: R) => MenuList
  }

  let {
    columns,
    rows,
    rowKey,
    editing = false,
    live = false,
    sortable = false,
    onsort,
    onrange,
    selection,
    canDelete,
    ondelete,
    onmove,
    canMove,
    onactivate,
    empty = T('Brak danych.'),
    tail,
    ontailcommit,
    maxHeight,
    onmenu,
  }: Props = $props()

  /** Wiersz wyższy na ekranie dotykowym, żeby dało się w niego trafić palcem. */
  const ROW_H = $derived(env.phone || env.touch ? 42 : 30)
  const OVERSCAN = 8

  const uid = $props.id()
  let wrap = $state<HTMLDivElement>()
  let scrollTop = $state(0)
  let viewport = $state(400)
  let sort = $state<{ key: string; dir: 1 | -1 } | null>(null)
  let widths = $state<Record<string, number>>({})
  let anchor: number | null = null
  let drag = $state<{ from: number; to: number } | null>(null)

  /** Na telefonie węższe kolumny: numer i obie współrzędne mają się zmieścić bez przewijania. */
  const width = (c: Column<R>) => widths[c.key] ?? (env.phone ? Math.max(68, Math.round(c.width * 0.78)) : c.width)
  const RN_W = $derived(env.phone ? 38 : 52)
  const totalWidth = $derived(RN_W + columns.reduce((s, c) => s + width(c), 0))

  const collator = new Intl.Collator('pl', { numeric: true, sensitivity: 'base' })
  function compare(a: string, b: string) {
    const [na, nb] = [Number(a), Number(b)]
    if (a !== '' && b !== '' && !Number.isNaN(na) && !Number.isNaN(nb)) return na - nb
    return collator.compare(a, b)
  }

  /** Kolejność wyświetlania: numery wierszy po sortowaniu; `null`, gdy wiersze są już w kolejności. */
  const order = $derived.by((): number[] | null => {
    const col = !onsort && sort && columns.find((c) => c.key === sort!.key)
    if (!col) return null
    const list = Array.from(rows, (row, i) => ({ i, v: col.value(row) }))
    return list.sort((a, b) => compare(a.v, b.v) * sort!.dir).map((x) => x.i)
  })
  /** Liczba wierszy z końcowym. Wiersze opisywane są dopiero przy rysowaniu, bo może ich być milion. */
  const total = $derived(rows.length + (tail ? 1 : 0))
  function item(pos: number): { row: R; index: number; key: string } {
    if (pos === rows.length) return { row: tail!, index: rows.length, key: '#tail' }
    const index = order ? order[pos] : pos
    return { row: rows[index], index, key: rowKey(rows[index], index) }
  }
  function posOf(key: string) {
    for (let i = 0; i < total; i++) if (item(i).key === key) return i
    return -1
  }

  /** Przeglądarki obcinają bardzo wysokie elementy: powyżej tej wysokości przewijanie jest gęstsze. */
  const MAX_HEIGHT = 30_000_000
  const squeeze = $derived(Math.max(1, (total * ROW_H) / MAX_HEIGHT))
  const start = $derived(Math.min(total, Math.max(0, Math.floor((scrollTop * squeeze) / ROW_H) - OVERSCAN)))
  const end = $derived(Math.min(total, start + Math.ceil(viewport / ROW_H) + 2 * OVERSCAN))
  const visible = $derived(Array.from({ length: end - start }, (_, i) => ({ ...item(start + i), pos: start + i })))
  $effect(() => onrange?.(start, end))

  function toggleSort(key: string) {
    if (!sortable) return
    if (sort?.key !== key) sort = { key, dir: 1 }
    else sort = sort.dir === 1 ? { key, dir: -1 } : null
    onsort?.(sort)
  }

  function startResize(e: PointerEvent, c: Column<R>) {
    e.preventDefault()
    e.stopPropagation()
    const [x0, w0] = [e.clientX, width(c)]
    const move = (ev: PointerEvent) => (widths[c.key] = Math.max(48, Math.round(w0 + ev.clientX - x0)))
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), { once: true })
  }

  function rowMenu(e: MouseEvent, row: R, key: string) {
    if (key === '#tail') return
    const c = columns[Array.prototype.indexOf.call((e.currentTarget as HTMLElement).children, (e.target as HTMLElement).closest('td')) - 1]
    const value = c?.value(row) ?? ''
    menuFor(e, () => [
      ...(onmenu?.(row) ?? []),
      null,
      { icon: 'copy', label: T('Kopiuj wartość'), disabled: !value, run: () => copyText(value) },
      { icon: 'duplicate', label: T('Kopiuj wiersz'), run: () => copyText(columns.map((x) => x.value(row)).join('\t')) },
    ])
  }

  function select(pos: number, key: string, e: MouseEvent) {
    if (key === '#tail') return
    if (!selection || (e.target as HTMLElement).closest('input, button')) return
    if (e.shiftKey && anchor !== null) {
      if (!(e.ctrlKey || e.metaKey)) selection.clear()
      const [a, b] = [Math.min(anchor, pos), Math.max(anchor, pos)]
      for (let i = a; i <= b; i++) if (item(i).key !== '#tail') selection.add(item(i).key)
      return
    }
    // Na ekranie dotykowym nie ma Ctrl: dotknięcie dokłada wiersz do zaznaczenia albo go odejmuje.
    if (e.ctrlKey || e.metaKey || env.touch || env.phone) {
      if (!selection.delete(key)) selection.add(key)
    } else {
      selection.clear()
      selection.add(key)
    }
    anchor = pos
  }

  /** Ustawia fokus w pierwszej komórce wiersza końcowego. */
  export function focusNew() {
    if (tail) focusTail(0)
  }

  /** Przewija tabelę tak, żeby wiersz był widoczny. */
  export function reveal(key: string) {
    revealAt(posOf(key))
  }

  /** Jak `reveal`, gdy pozycja wiersza jest znana. */
  export function revealAt(pos: number) {
    if (pos < 0 || !wrap) return
    const top = (pos * ROW_H) / squeeze
    const header = ROW_H
    if (top < wrap.scrollTop) wrap.scrollTop = top
    else if (top + ROW_H > wrap.scrollTop + wrap.clientHeight - header) wrap.scrollTop = top + ROW_H * 2 - wrap.clientHeight
  }

  async function focusCell(pos: number, ci: number) {
    await tick()
    if (pos < 0 || pos >= total || !wrap) return
    revealAt(pos)
    await tick()
    const el = wrap.querySelector<HTMLInputElement>(`input[data-r="${pos}"][data-c="${ci}"]`)
    el?.focus({ preventScroll: phone.picking })
    el?.select()
  }

  /** Przenosi wiersz z pozycji `from` na `to` (pozycje w kolejności wyświetlania). */
  function moveRow(from: number, to: number) {
    if (!onmove || from === to || to < 0 || to >= total) return false
    if (!(canMove?.(item(to).row, item(to).index) ?? true)) return false
    onmove(item(from).index, item(to).index)
    return true
  }

  /** Przeciąganie za kolumnę numerów: działa myszą i palcem (zdarzenia wskaźnika). */
  function startDrag(e: PointerEvent, pos: number) {
    if ((e.target as HTMLElement).closest('button') || !wrap) return
    e.preventDefault()
    const body = wrap.querySelector('tbody')!
    drag = { from: pos, to: pos }
    const move = (ev: PointerEvent) => {
      const r = wrap!.getBoundingClientRect()
      // Przy krawędzi tabela przewija się sama.
      if (ev.clientY < r.top + ROW_H * 1.5) wrap!.scrollTop -= ROW_H / 2
      else if (ev.clientY > r.bottom - ROW_H / 2) wrap!.scrollTop += ROW_H / 2
      const at = Math.floor((ev.clientY - body.getBoundingClientRect().top) / ROW_H)
      drag = { from: pos, to: Math.max(0, Math.min(total - 1, at)) }
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointercancel', up)
      if (drag) moveRow(drag.from, drag.to)
      drag = null
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up, { once: true })
    window.addEventListener('pointercancel', up, { once: true })
  }

  async function focusTail(ci: number) {
    await tick()
    // Szkic wiersza zmienił się na pusty w jednym kroku, więc Svelte nie widzi zmiany wartości pól.
    const pos = total - 1
    for (const input of wrap?.querySelectorAll<HTMLInputElement>(`input[data-r="${pos}"]`) ?? []) {
      input.value = tail ? columns[Number(input.dataset.c)].value(tail) : ''
    }
    focusCell(pos, ci)
  }

  /**
   * Zatwierdza wartość komórki od razu (bez czekania na zdarzenie `change` przy utracie fokusu,
   * które przyszłoby już po przejściu do innego wiersza).
   */
  function commitNow(input: HTMLInputElement, c: Column<R>, row: R) {
    if (live || input.value === c.value(row)) return
    c.set?.(row, input.value)
    // Przypisanie wartości ustala ją jako zatwierdzoną; przeglądarka nie wyśle już `change`.
    input.value = c.value(row)
  }

  function onKey(e: KeyboardEvent, pos: number, ci: number, c: Column<R>, row: R) {
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      const to = pos + (e.key === 'ArrowUp' ? -1 : 1)
      if (moveRow(pos, to)) focusCell(to, ci)
    } else if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault()
      commitNow(e.target as HTMLInputElement, c, row)
      if (pos < total && item(pos).key === '#tail') {
        if (e.key === 'Enter' && ontailcommit?.(true)) focusTail(0)
        return
      }
      focusCell(pos + 1, ci)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      focusCell(pos - 1, ci)
    } else if (e.key === 'Escape') {
      ;(e.currentTarget as HTMLInputElement).blur()
    }
  }

  function arm(c: Column<R>, row: R, pos: number, ci: number) {
    if (c.edit !== 'point') return
    picker.label = c.label
    picker.fill = (id) => {
      c.set?.(row, id)
      // Telefon: panel jest schowany, więc kolejne pole punktu w wierszu trzeba wybrać samemu.
      const next = phone.picking ? columns.findIndex((x, k) => k > ci && x.edit === 'point') : -1
      if (next > 0) focusCell(pos, next)
      else focusCell(pos + 1, phone.picking ? columns.findIndex((x) => x.edit === 'point') : ci)
    }
  }

  async function commit(e: Event, c: Column<R>, row: R) {
    const input = e.currentTarget as HTMLInputElement
    c.set?.(row, input.value)
    if (live) return
    // Odrzucona zmiana (np. litera w polu liczbowym) wraca do zapisanej wartości.
    await tick()
    input.value = c.value(row)
  }
</script>

{#each columns as c, ci (c.key)}
  {#if editing && c.choices}<datalist id={`${uid}-${ci}`}>{#each c.choices as v (v)}<option value={v}></option>{/each}</datalist>{/if}
{/each}
<div
  class="wrap"
  style:--row-h={`${ROW_H}px`}
  style:max-height={maxHeight}
  bind:this={wrap}
  bind:clientHeight={viewport}
  onscroll={(e) => (scrollTop = e.currentTarget.scrollTop)}
>
  <table style:width={`${totalWidth}px`}>
    <colgroup>
      <col style:width={`${RN_W}px`} />
      {#each columns as c (c.key)}<col style:width={`${width(c)}px`} />{/each}
    </colgroup>
    <thead>
      <tr>
        <th class="rn"><span class="sr-only">{T('Lp.')}</span></th>
        {#each columns as c (c.key)}
          <th
            class:right={c.align === 'right'}
            aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}
          >
            {#if sortable}
              <button class="head" onclick={() => toggleSort(c.key)}>
                {c.label}{#if sort?.key === c.key}<span class="arrow">{sort.dir === 1 ? '▲' : '▼'}</span>{/if}
              </button>
            {:else}
              <span class="head">{c.label}</span>
            {/if}
            <span class="grip" role="presentation" onpointerdown={(e) => startResize(e, c)}></span>
          </th>
        {/each}
      </tr>
    </thead>
    <tbody>
      {#if start > 0}<tr class="spacer" style:height={`${(start * ROW_H) / squeeze}px`}><td colspan={columns.length + 1}></td></tr>{/if}
      {#each visible as it (it.key)}
        {@const movable = !!onmove && !sort && (canMove?.(it.row, it.index) ?? true)}
        <tr
          class:selected={selection?.has(it.key)}
          class:dragging={drag?.from === it.pos}
          class:drop-above={drag && drag.to === it.pos && drag.to < drag.from}
          class:drop-below={drag && drag.to === it.pos && drag.to > drag.from}
          style:height={`${ROW_H}px`}
          onclick={(e) => select(it.pos, it.key, e)}
          oncontextmenu={(e) => rowMenu(e, it.row, it.key)}
          class:tail={it.key === '#tail'}
          ondblclick={(e) => !(e.target as HTMLElement).closest('input') && it.key !== '#tail' && onactivate?.(it.row)}
          onfocusout={it.key === '#tail'
            ? (e) => !e.currentTarget.contains(e.relatedTarget as Node) && ontailcommit?.(false)
            : undefined}
        >
          <td
            class="rn"
            class:movable
            title={movable ? T('Przeciągnij, żeby zmienić kolejność (albo Alt+↑/↓ w komórce)') : undefined}
            onpointerdown={movable ? (e) => startDrag(e, it.pos) : undefined}
          >
            <span>{it.pos + 1}</span>
            {#if ondelete && (canDelete?.(it.row, it.index) ?? true)}
              <button class="del" aria-label={T('Usuń wiersz {0}', it.pos + 1)} onclick={() => ondelete(it.row, it.index)}>×</button>
            {/if}
          </td>
          {#each columns as c, ci (c.key)}
            {@const tone = c.tone?.(it.row)}
            <td class:right={c.align === 'right'} class={tone}>
              {#if c.hidden?.(it.row)}
                <span class="cell"></span>
              {:else if c.edit === 'check' && c.set}
                <input
                  type="checkbox"
                  class="check"
                  aria-label={T('{0}, wiersz {1}', c.label, it.pos + 1)}
                  checked={c.value(it.row) === '1'}
                  disabled={!editing}
                  onchange={(e) => c.set?.(it.row, e.currentTarget.checked ? '1' : '')}
                />
              {:else if editing && c.edit && c.set}
                <input
                  data-r={it.pos}
                  data-c={ci}
                  data-pick={c.edit === 'point' ? '' : undefined}
                  list={c.edit === 'point' ? 'point-ids' : c.choices ? `${uid}-${ci}` : undefined}
                  inputmode={phone.picking ? 'none' : c.edit === 'number' ? 'decimal' : undefined}
                  aria-label={T('{0}, wiersz {1}', c.label, it.pos + 1)}
                  value={c.value(it.row)}
                  placeholder={c.placeholder?.(it.row)}
                  oninput={live ? (e) => commit(e, c, it.row) : undefined}
                  onchange={live ? undefined : (e) => commit(e, c, it.row)}
                  onkeydown={(e) => onKey(e, it.pos, ci, c, it.row)}
                  onfocus={() => arm(c, it.row, it.pos, ci)}
                />
              {:else}
                <span class="cell" title={c.value(it.row)}><LinkText text={c.value(it.row)} /></span>
              {/if}
            </td>
          {/each}
        </tr>
      {/each}
      {#if end < total}
        <tr class="spacer" style:height={`${((total - end) * ROW_H) / squeeze}px`}><td colspan={columns.length + 1}></td></tr>
      {/if}
    </tbody>
  </table>
  {#if total === 0}<p class="empty">{empty}</p>{/if}
</div>

<style>
  .wrap {
    position: relative;
    overflow: auto;
    min-height: 0;
    border-radius: 14px;
    border: 1px solid var(--field-edge);
    background: var(--table-bg);
    scrollbar-width: thin;
  }
  table {
    table-layout: fixed;
    border-collapse: separate;
    border-spacing: 0;
    min-width: 100%;
    font-size: 0.82rem;
    font-variant-numeric: tabular-nums;
  }
  th {
    position: sticky;
    top: 0;
    z-index: 2;
    height: var(--row-h);
    padding: 0;
    background: var(--table-head);
    border-bottom: 1px solid var(--field-edge);
    border-right: 1px solid var(--grid-line);
    font-weight: 600;
    color: var(--ink-soft);
    text-align: left;
  }
  th.right {
    text-align: right;
  }
  .head {
    display: block;
    width: 100%;
    height: 100%;
    padding: 0 10px;
    border: none;
    border-radius: 0;
    background: none;
    font: inherit;
    font-weight: 600;
    color: inherit;
    text-align: inherit;
    line-height: var(--row-h);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  button.head:hover {
    background: color-mix(in srgb, var(--ink) 8%, transparent);
  }
  .arrow {
    margin-left: 4px;
    font-size: 0.65rem;
  }
  .grip {
    position: absolute;
    top: 0;
    right: 0;
    width: 8px;
    height: 100%;
    cursor: col-resize;
    z-index: 3;
  }
  td {
    height: var(--row-h);
    padding: 0 10px;
    border-bottom: 1px solid var(--grid-line);
    border-right: 1px solid var(--grid-line);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  td.right {
    text-align: right;
  }
  .cell {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  tbody tr:nth-child(even of :not(.spacer)) td {
    background: var(--table-stripe);
  }
  tbody tr:hover td {
    background: color-mix(in srgb, var(--ink) 6%, transparent);
  }
  tbody tr.selected td {
    background: var(--select-bg);
  }
  /* Kolumna numerów jest przyklejona do lewej, więc jej tło musi być kryjące. */
  tbody tr td.rn {
    background: var(--table-head);
  }
  tbody tr.selected td.rn {
    background: var(--focus);
    color: #fff;
  }
  .rn {
    position: sticky;
    left: 0;
    z-index: 1;
    padding: 0 6px;
    text-align: right;
    color: var(--ink-soft);
    background: var(--table-head);
    font-size: 0.74rem;
    cursor: default;
  }
  th.rn {
    z-index: 3;
  }
  .rn.movable {
    cursor: grab;
    touch-action: none;
  }
  .rn.movable::before {
    content: '⋮⋮';
    float: left;
    letter-spacing: -2px;
    opacity: 0.35;
  }
  .del {
    position: absolute;
    top: 4px;
    right: 3px;
    display: none;
    width: 20px;
    height: 20px;
    padding: 0;
    border: none;
    border-radius: 6px;
    background: var(--danger);
    color: #fff;
    font-size: 0.9rem;
    line-height: 1;
  }
  tr:hover .del {
    display: block;
  }
  tr:hover .rn > span:has(+ .del) {
    visibility: hidden;
  }
  tr.dragging td {
    opacity: 0.45;
  }
  tr.drop-above td {
    box-shadow: inset 0 2px 0 var(--accent);
  }
  tr.drop-below td {
    box-shadow: inset 0 -2px 0 var(--accent);
  }
  td:has(input) {
    padding: 0;
  }
  td input {
    width: 100%;
    height: calc(var(--row-h) - 1px);
    padding: 0 10px;
    border: none;
    border-radius: 0;
    background: transparent;
    box-shadow: none;
    font-size: inherit;
    text-align: inherit;
  }
  td input:focus-visible {
    box-shadow: inset 0 0 0 2px var(--focus);
    background: var(--field-bg);
  }
  td input::placeholder {
    font-style: italic;
  }
  td input.check {
    display: block;
    width: 16px;
    height: 16px;
    margin: 0 auto;
    padding: 0;
    accent-color: var(--accent, currentColor);
  }
  td.error {
    color: var(--danger);
  }
  td.muted {
    color: var(--ink-soft);
  }
  td.ok {
    color: var(--ok);
    font-weight: 600;
  }
  tbody tr.tail td {
    background: color-mix(in srgb, var(--accent) 7%, transparent);
  }
  .spacer td {
    padding: 0;
    border: none;
    background: none !important;
  }
  .empty {
    padding: 18px 12px;
    font-size: 0.85rem;
    color: var(--ink-soft);
    text-align: center;
  }
</style>
