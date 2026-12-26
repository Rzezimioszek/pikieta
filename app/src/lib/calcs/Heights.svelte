<script lang="ts">
  import { T } from '../i18n'
  import DataTable from '../DataTable.svelte'
  import Icon from '../Icon.svelte'
  import type { HeightsData } from '../calcs'
  import { fmt, toGeodetic, type Pt } from '../core'
  import type { Sketch } from '../mapapi'
  import { loadShift, shiftAt, type ShiftGrid } from '../heightshift'
  import { addPoints, addReport, findPoint, notify, project, selection } from '../project.svelte'
  import type { Column } from '../table'
  import { fc, isBlank, keepTrailing, moveRow, num, reportTable } from './util'

  interface Props {
    data: HeightsData
    epsg: number
    title: string
    crsLabel: string
    onsketch: (s: Sketch) => void
  }
  let { data, epsg, title, crsLabel, onsketch }: Props = $props()

  type Row = HeightsData['rows'][number]
  interface Item {
    src: Row
    p?: Pt
    from?: number
    shift?: number
    to?: number
    status: string
    tone?: 'error' | 'muted'
  }
  const empty = (): Row => ({ id: '', h: '' })
  const [KRON, EVRF] = ['PL-KRON86-NH', 'PL-EVRF2007-NH']
  const names = $derived(data.dir === 'up' ? [KRON, EVRF] : [EVRF, KRON])

  let grid = $state.raw<ShiftGrid | null>(null)
  let error = $state('')
  loadShift().then((g) => (grid = g), (e: Error) => (error = T('Nie udało się wczytać modelu różnic wysokości: {0}', e.message)))

  const items = $derived(
    data.rows.map((src): Item => {
      if (isBlank(src)) return { src, status: '' }
      const p = findPoint(src.id)
      if (!p) return { src, status: src.id.trim() ? T('brak punktu') : T('niepełny'), tone: src.id.trim() ? 'error' : 'muted' }
      const from = src.h.trim() ? num(src.h) : p.h
      if (from === null) return { src, p, status: src.h.trim() ? T('błędna liczba') : T('brak wysokości'), tone: 'error' }
      if (!grid) return { src, p, from, status: '' }
      const g = toGeodetic(epsg, p)
      const d = g && shiftAt(grid, g.lon, g.lat)
      if (d === null) return { src, p, from, status: T('poza modelem'), tone: 'error' }
      const shift = data.dir === 'up' ? d : -d
      return { src, p, from, shift, to: from + shift, status: '' }
    }),
  )
  const done = $derived(items.filter((i) => i.to !== undefined))
  $effect(() => onsketch({ paths: [], results: done.map((i) => ({ ...i.p!, label: i.p!.id })) }))

  const edit = (key: keyof Row) => (it: Item, v: string) => {
    it.src[key] = v
    keepTrailing(data.rows, empty)
  }
  const opt = (v: number | undefined, f: (n: number) => string) => (v === undefined ? '' : f(v))
  const f4 = (v: number) => fmt(v, 4)
  const signed = (v: number) => (v > 0 ? '+' : '') + f4(v)
  const columns = $derived<Column<Item>[]>([
    { key: 'id', label: T('Nr'), width: 96, edit: 'point', value: (i) => i.src.id, set: edit('id') },
    { key: 'h', label: `H ${names[0]}`, width: 140, align: 'right', edit: 'number', value: (i) => i.src.h, set: edit('h'), placeholder: (i) => (i.p?.h != null ? fc(i.p.h) : '') },
    { key: 'd', label: T('Różnica [m]'), width: 100, align: 'right', value: (i) => opt(i.shift, signed) },
    { key: 'to', label: `H ${names[1]}`, width: 140, align: 'right', value: (i) => opt(i.to, f4) },
    { key: 'status', label: T('Uwagi'), width: 120, value: (i) => i.status, tone: (i) => i.tone },
  ])

  function take(points: Pt[]) {
    const have = new Set(data.rows.map((r) => r.id.trim()))
    data.rows = [...data.rows.filter((r) => !isBlank(r)), ...points.filter((p) => p.h !== null && !have.has(p.id)).map((p) => ({ id: p.id, h: '' })), empty()]
  }
  /** Nowe wysokości w projekcie: cofa je Ctrl+Z. */
  function apply() {
    addPoints(done.map((i) => ({ ...$state.snapshot(i.p!), h: Math.round(i.to! * 10000) / 10000 })))
    notify(T('Zmieniono wysokości {0} punktów na {1}. Ctrl+Z cofa.', done.length, names[1]))
    // Punkty mają już nowe wysokości: drugie kliknięcie nie może dodać różnicy jeszcze raz.
    data.rows = [empty()]
  }
  function save() {
    addReport({
      title: `${title} (${crsLabel})`,
      params: [
        [T('Z układu'), names[0]],
        [T('Do układu'), names[1]],
        [T('Model'), T('różnice z modeli PL-geoid-2011, GUGiK (CC BY 4.0)')],
      ],
      table: reportTable([T('Nr'), `H ${names[0]}`, T('Różnica [m]'), `H ${names[1]}`], done.map((i) => [i.p!.id, f4(i.from!), signed(i.shift!), f4(i.to!)])),
    })
  }
</script>

<div class="calc">
  <div class="fields">
    <label class="field">
      {T('Kierunek')}
      <select bind:value={data.dir}>
        <option value="up">{KRON} → {EVRF}</option>
        <option value="down">{EVRF} → {KRON}</option>
      </select>
    </label>
  </div>
  <p class="hint">{T('Różnica zależy od miejsca (w Polsce 13–21 cm). Wysokość bierze się z punktu projektu albo z wpisanej w tabeli.')}</p>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <div class="actions start">
    <button onclick={() => take(project.points)} disabled={!project.points.some((p) => p.h !== null)}>{T('Wszystkie punkty z wysokością')}</button>
    <button onclick={() => take(project.points.filter((p) => selection.has(p.id)))} disabled={!selection.size}>{T('Zaznaczone')}</button>
  </div>

  <DataTable
    {columns}
    rows={items}
    rowKey={(_, i) => String(i)}
    editing
    live
    canDelete={(i) => !isBlank(i.src)}
    canMove={(i) => !isBlank(i.src)}
    onmove={(from, to) => moveRow(data.rows, from, to, empty)}
    ondelete={(_, i) => {
      data.rows.splice(i, 1)
      keepTrailing(data.rows, empty)
    }}
    maxHeight="min(50vh, 460px)"
  />
  <div class="actions">
    <span class="hint">{T('Obliczone: {0}', done.length)}</span>
    <button disabled={!done.length} onclick={apply} title={T('Zastępuje wysokości punktów projektu przeliczonymi')}>{T('Zmień w projekcie')}</button>
    <button class="primary" disabled={!done.length} onclick={save}><Icon name="save" /> {T('Zapisz w raporcie')}</button>
  </div>
</div>
