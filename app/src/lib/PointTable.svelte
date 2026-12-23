<script lang="ts">
  import { POLAND } from './poland'
  import { T } from './i18n'
  import { untilFrame } from './perf'
  import DataTable from './DataTable.svelte'
  import Icon from './Icon.svelte'
  import type { Pt } from './core'
  import { fc, num } from './calcs/util'
  import {
    env,
    addPoints,
    findPoint,
    nextId,
    notify,
    pointsChanged,
    project,
    removePoints,
    renamePoint,
    selection,
  } from './project.svelte'
  import type { Column } from './table'
  import { currentPortal, openPointInPortal } from './portals.svelte'
  import { hasHeights, heightsAt, rasters } from './raster.svelte'

  interface Props {
    onzoom: (points: Pt[]) => void
    onclose: () => void
  }
  let { onzoom, onclose }: Props = $props()

  let table = $state<ReturnType<typeof DataTable<Pt>>>()
  /** Tabela pozwala od razu wpisywać i poprawiać punkty; przycisk ołówka to blokada edycji. */
  let editing = $state(true)
  let filter = $state('')
  let onlySelected = $state(false)
  let draft = $state({ id: '', x: '', y: '', h: '', code: '' })

  const rows = $derived.by(() => {
    const q = filter.trim().toLowerCase()
    return project.points.filter(
      (p) =>
        (!onlySelected || selection.has(p.id)) &&
        (q === '' || p.id.toLowerCase().includes(q) || p.code.toLowerCase().includes(q)),
    )
  })

  function setNumber(label: string, apply: (v: number | null) => void, optional = false) {
    return (raw: string) => {
      const v = num(raw)
      if (v === null && !(optional && raw.trim() === '')) notify(T('{0}: „{1}” nie jest liczbą.', label, raw), 'error')
      else apply(v)
    }
  }

  /** Wiersz na końcu tabeli do wpisania nowego punktu. */
  const NEW: Pt = { id: '', x: NaN, y: NaN, h: null, code: '' }
  const isNew = (p: Pt) => p === NEW
  type DraftKey = keyof typeof draft

  /** Kolumna punktu: istniejący punkt zmienia się od razu, nowy trafia do szkicu wiersza. */
  function col(key: DraftKey, label: string, width: number, edit: 'text' | 'number', value: (p: Pt) => string, set: (p: Pt, v: string) => void, align?: 'right'): Column<Pt> {
    return {
      key,
      label,
      width,
      align,
      edit,
      value: (p) => (isNew(p) ? draft[key] : value(p)),
      set: (p, v) => {
        if (isNew(p)) return (draft[key] = v)
        untilFrame('edycja punktu')
        const out = set(p, v)
        pointsChanged()
        return out
      },
      placeholder: (p) => (isNew(p) ? (key === 'id' ? T('nowy ({0})', nextId()) : key === 'x' || key === 'y' ? label : '') : ''),
    }
  }

  const columns: Column<Pt>[] = [
    col('id', T('Nr'), 96, 'text', (p) => p.id, (p, v) => renamePoint(p.id, v)),
    col('x', 'X', 128, 'number', (p) => fc(p.x), (p, v) => setNumber('X', (n) => (p.x = n!))(v), 'right'),
    col('y', 'Y', 128, 'number', (p) => fc(p.y), (p, v) => setNumber('Y', (n) => (p.y = n!))(v), 'right'),
    col('h', 'H', 90, 'number', (p) => (p.h === null ? '' : fc(p.h)), (p, v) => setNumber('H', (n) => (p.h = n), true)(v), 'right'),
    col('code', T('Kod'), 160, 'text', (p) => p.code, (p, v) => (p.code = v.trim())),
  ]

  /** Dodaje punkt z wiersza końcowego, gdy ma liczbowe X i Y. */
  function commitNew(explicit: boolean): boolean {
    const filled = Object.values(draft).some((v) => v.trim() !== '')
    if (!filled) return false
    const [x, y, h] = [num(draft.x), num(draft.y), num(draft.h)]
    if (x === null || y === null) {
      if (explicit) notify(T('Nowy punkt: podaj liczbowe X i Y.'), 'error')
      return false
    }
    if (draft.h.trim() !== '' && h === null) {
      notify(T('Nowy punkt: H nie jest liczbą.'), 'error')
      return false
    }
    const id = draft.id.trim() || nextId()
    if (findPoint(id)) {
      notify(T('Punkt {0} już istnieje.', id), 'error')
      return false
    }
    addPoints([{ id, x, y, h, code: draft.code.trim() }])
    draft = { id: '', x: '', y: '', h: '', code: '' }
    return true
  }

  const selectedPoints = () => project.points.filter((p) => selection.has(p.id))

  /** Wysokość H z rastra wysokościowego dla zaznaczonych punktów (bez zaznaczenia: dla wszystkich). */
  async function heightsFromRaster() {
    const list = selection.size ? selectedPoints() : project.points
    let set = 0
    let missing = 0
    let source = ''
    const found = await heightsAt(list)
    for (const [i, p] of list.entries()) {
      const r = found[i]
      if (!r) {
        missing++
        continue
      }
      p.h = Math.round(r.h * 100) / 100
      source = r.layer.name
      set++
    }
    if (set) pointsChanged()
    notify(
      set
        ? T('Wysokość z {0}: {1} pkt{2}. Cofniesz Ctrl+Z.', source, set, missing ? T('; {0} poza rastrem (bez zmian)', missing) : '')
        : T('Żaden punkt nie leży na wczytanym rastrze wysokościowym.'),
      set ? 'info' : 'error',
    )
  }

  function showInPortal() {
    const p = selectedPoints()[0]
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return notify(T('Zaznaczony punkt nie ma współrzędnych.'), 'error')
    openPointInPortal(p.x, p.y, project.crs).then(
      (name) => notify(T('Otwieram punkt {0} w: {1}.', p.id, name)),
      (e: Error) => notify(T('Nie udało się otworzyć adresu: {0}', e.message), 'error'),
    )
  }

  function remove() {
    const n = selection.size
    if (n === 0) return
    if (n > 1 && !confirm(T('Usunąć zaznaczone punkty ({0})?', n))) return
    removePoints([...selection])
  }

  function invert() {
    for (const p of project.points) if (!selection.delete(p.id)) selection.add(p.id)
  }

  export function reveal(id: string) {
    table?.reveal(id)
  }
</script>

<div class="pt">
  <div class="bar">
    <strong class="name"><Icon name="table" /> {T('Punkty')}</strong>
    <div class="tools">
      <button
        class="ib"
        class:on={editing}
        title={editing ? T('Edycja włączona (kliknij, aby zablokować)') : T('Edycja zablokowana (kliknij, aby włączyć)')}
        aria-pressed={editing}
        onclick={() => (editing = !editing)}
      >
        <Icon name="pencil" />
      </button>
      <button class="ib" title={T('Nowy punkt: wpisz w ostatnim wierszu tabeli')} disabled={!editing} onclick={() => table?.focusNew()}>
        <Icon name="plus" />
      </button>
      <button class="ib" title={T('Usuń zaznaczone')} disabled={selection.size === 0} onclick={remove}>
        <Icon name="trash" />
      </button>
      <span class="sep"></span>
      <button class="ib" title={T('Zaznacz wszystkie')} onclick={() => project.points.forEach((p) => selection.add(p.id))}>
        <Icon name="selectAll" />
      </button>
      <button class="ib" title={T('Odwróć zaznaczenie')} onclick={invert}><Icon name="invert" /></button>
      <button class="ib" title={T('Odznacz wszystkie')} disabled={selection.size === 0} onclick={() => selection.clear()}>
        <Icon name="deselect" />
      </button>
      <span class="sep"></span>
      <button
        class="ib"
        title={T('Przybliż do zaznaczonych')}
        disabled={selection.size === 0}
        onclick={() => onzoom(selectedPoints())}
      >
        <Icon name="fit" />
      </button>
      <button
        class="ib"
        title={rasters.layers.length
          ? T('Wysokość H z rastra wysokościowego ({0})', selection.size ? T('zaznaczone punkty') : T('wszystkie punkty'))
          : POLAND
            ? T('Wysokość H z NMT: najpierw wczytaj raster (panel Warstwy albo Pobierz dane GUGiK)')
            : T('Wysokość H z NMT: najpierw wczytaj raster (panel Warstwy)')}
        disabled={!hasHeights() || !project.points.length}
        onclick={heightsFromRaster}
      >
        <Icon name="mountain" />
      </button>
      <button
        class="ib"
        title={T('Pokaż zaznaczony punkt w portalu ({0}; portal wybierzesz na karcie Usługi sieciowe)', currentPortal().name)}
        disabled={selection.size !== 1}
        onclick={showInPortal}
      >
        <Icon name="pin" />
      </button>
      <button
        class="ib"
        class:on={onlySelected}
        title={T('Pokaż tylko zaznaczone')}
        aria-pressed={onlySelected}
        onclick={() => (onlySelected = !onlySelected)}
      >
        <Icon name="filter" />
      </button>
    </div>
    <label class="search">
      <Icon name="search" size={16} />
      <input placeholder={T('Szukaj numeru lub kodu')} aria-label={T('Szukaj punktu')} bind:value={filter} />
    </label>
    <button class="ib" title={T('Zamknij tabelę')} onclick={onclose}><Icon name="x" /></button>
  </div>


  <DataTable
    bind:this={table}
    {columns}
    {rows}
    tail={editing ? NEW : undefined}
    ontailcommit={commitNew}
    rowKey={(p) => p.id}
    {editing}
    sortable
    {selection}
    onactivate={(p) => onzoom([p])}
    empty={project.points.length
      ? T('Żaden punkt nie pasuje do filtra.')
      : T('Brak punktów. Zaimportuj wykaz (Projekt → Importuj) albo dodaj punkt.')}
  />

  <footer>
    <span>{T('Punkty: {0}', project.points.length)}</span>
    <span>{T('widoczne: {0}', rows.length)}</span>
    <span>{T('zaznaczone: {0}', selection.size)}</span>
    {#if editing && !env.phone}<span class="edit">{T('nowy punkt wpisz w ostatnim wierszu; Enter zatwierdza')}</span>{/if}
  </footer>
</div>

<style>
  .pt {
    display: grid;
    grid-template-rows: auto 1fr auto;
    gap: 8px;
    height: 100%;
    min-height: 0;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.9rem;
    white-space: nowrap;
  }
  .tools {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    border-radius: 12px;
    background: var(--field-bg);
    border: 1px solid var(--field-edge);
    overflow-x: auto;
    scrollbar-width: none;
  }
  .sep {
    width: 1px;
    height: 18px;
    margin: 0 3px;
    background: var(--field-edge);
  }
  .search {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 120px;
    max-width: 280px;
    margin-left: auto;
    padding: 0 10px;
    border-radius: 12px;
    border: 1px solid var(--field-edge);
    background: var(--field-bg);
    color: var(--ink-soft);
  }
  .search input {
    padding: 6px 0;
    border: none;
    background: none;
    box-shadow: none;
    font-size: 0.85rem;
  }
  footer {
    display: flex;
    gap: 14px;
    font-size: 0.75rem;
    color: var(--ink-soft);
    font-variant-numeric: tabular-nums;
  }
  .edit {
    color: var(--accent);
  }
  @media (max-width: 700px) {
    .name {
      display: none;
    }
  }
  /* Telefon: narzędzia i szukanie w osobnych wierszach, zamyka się panel, a nie tabelę. */
  :global(.phone) .bar {
    flex-wrap: wrap;
  }
  :global(.phone) .bar > .name,
  :global(.phone) .bar > .ib {
    display: none;
  }
  :global(.phone) .tools {
    display: flex;
    max-width: 100%;
    overflow-x: auto;
    scrollbar-width: none;
  }
  :global(.phone) .search {
    max-width: none;
    min-height: 42px;
  }
  :global(.phone) footer {
    overflow-x: auto;
    white-space: nowrap;
    scrollbar-width: none;
  }
</style>
