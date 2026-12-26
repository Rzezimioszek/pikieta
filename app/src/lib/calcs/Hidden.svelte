<script lang="ts">
  import { T } from '../i18n'
  import DataTable from '../DataTable.svelte'
  import Icon from '../Icon.svelte'
  import type { HiddenData } from '../calcs'
  import { fmt, type Pt } from '../core'
  import { loadGeo } from '../crs'
  import { offsetPoint, rodPoint } from '../fieldcalc'
  import type { Sketch } from '../mapapi'
  import { addNewPoints, addReport, findPoint } from '../project.svelte'
  import type { Column } from '../table'
  import PointField from './PointField.svelte'
  import { assignIds, coords, fc, fl, isBlank, keepTrailing, num, pointState, reportTable } from './util'

  interface Props {
    data: HiddenData
    epsg: number
    title: string
    crsLabel: string
    onsketch: (s: Sketch) => void
  }
  let { data, title, crsLabel, onsketch }: Props = $props()

  let ready = $state(false)
  void loadGeo().then(() => (ready = true))

  type Rod = HiddenData['rod'][number]
  type Off = HiddenData['offset'][number]
  const emptyRod = (): Rod => ({ id: '', a: '', b: '', dist: '', ab: '' })
  const emptyOff = (): Off => ({ id: '', target: '', along: '', right: '', up: '' })
  interface Item<S> {
    src: S
    id: string
    p?: { x: number; y: number; h: number | null }
    from?: Pt
    /** Różnica pomierzonej i nominalnej odległości luster [m]. */
    diff?: number | null
    status: string
    tone?: 'error' | 'muted' | 'ok'
  }
  const wrong = (status: string, tone: 'error' | 'muted' = 'error') => ({ status, tone })
  const say = (e: unknown) => wrong(e instanceof Error ? e.message : String(e))

  const rodIds = $derived(assignIds(data.rod.map((r) => (isBlank(r) ? 'x' : r.id))))
  const rods = $derived(
    data.rod.map((src, i): Item<Rod> => {
      if (isBlank(src)) return { src, id: '', status: '' }
      const base = { src, id: rodIds[i] }
      const [a, b, d, ab] = [findPoint(src.a), findPoint(src.b), num(src.dist), num(src.ab)]
      if (!src.a.trim() || !src.b.trim() || !src.dist.trim()) return { ...base, ...wrong(T('niepełny'), 'muted') }
      if (!a || !b) return { ...base, ...wrong(T('brak punktu {0}', !a ? src.a : src.b)) }
      if (d === null || (src.ab.trim() && ab === null)) return { ...base, ...wrong(T('błędna liczba')) }
      if (!ready) return { ...base, status: '' }
      try {
        const p = rodPoint(a, b, d, ab)
        return { ...base, p, from: b, diff: p.odchylka, ...pointState(rodIds[i], p) }
      } catch (e) {
        return { ...base, ...say(e) }
      }
    }),
  )
  const st = $derived(findPoint(data.station))
  const offIds = $derived(assignIds(data.offset.map((r) => (isBlank(r) ? 'x' : r.id))))
  const offs = $derived(
    data.offset.map((src, i): Item<Off> => {
      if (isBlank(src)) return { src, id: '', status: '' }
      const base = { src, id: offIds[i] }
      const target = findPoint(src.target)
      if (!src.target.trim()) return { ...base, ...wrong(T('niepełny'), 'muted') }
      if (!target) return { ...base, ...wrong(T('brak punktu')) }
      if (!st) return { ...base, ...wrong(T('brak stanowiska'), 'muted') }
      const v = [src.along, src.right, src.up].map((t) => (t.trim() ? num(t) : 0))
      if (v.some((x) => x === null)) return { ...base, ...wrong(T('błędna liczba')) }
      if (!ready) return { ...base, status: '' }
      try {
        const p = offsetPoint(st, target, v[0]!, v[1]!, v[2]!)
        return { ...base, p, from: target, ...pointState(offIds[i], p) }
      } catch (e) {
        return { ...base, ...say(e) }
      }
    }),
  )
  const items = $derived<Item<Rod | Off>[]>(data.mode === 'rod' ? rods : offs)
  const done = $derived(items.filter((i) => i.p))
  const fresh = $derived(done.filter((i) => i.tone === 'ok'))
  $effect(() => onsketch({ paths: done.map((i) => [i.from!, i.p!]), results: done.map((i) => ({ ...i.p!, label: i.id })) }))

  const opt = (v: number | null | undefined, f: (n: number) => string) => (v === null || v === undefined ? '' : f(v))
  const mm = (v: number) => fmt(v * 1000, 1)
  function out<S>(): Column<Item<S>>[] {
    return [
      { key: 'x', label: 'X', width: 112, align: 'right', value: (i) => opt(i.p?.x, fc) },
      { key: 'y', label: 'Y', width: 112, align: 'right', value: (i) => opt(i.p?.y, fc) },
      { key: 'h', label: 'H', width: 80, align: 'right', value: (i) => opt(i.p?.h, fc) },
      { key: 'status', label: T('Stan'), width: 130, value: (i) => i.status, tone: (i) => i.tone },
    ]
  }
  const er = (key: keyof Rod) => (it: Item<Rod>, v: string) => {
    it.src[key] = v
    keepTrailing(data.rod, emptyRod)
  }
  const eo = (key: keyof Off) => (it: Item<Off>, v: string) => {
    it.src[key] = v
    keepTrailing(data.offset, emptyOff)
  }
  const rodColumns: Column<Item<Rod>>[] = [
    { key: 'id', label: T('Nr'), width: 80, edit: 'text', value: (i) => i.src.id, set: er('id'), placeholder: (i) => i.id },
    { key: 'a', label: T('Lustro dalsze'), width: 104, edit: 'point', value: (i) => i.src.a, set: er('a') },
    { key: 'b', label: T('Lustro bliższe'), width: 104, edit: 'point', value: (i) => i.src.b, set: er('b') },
    { key: 'dist', label: T('Do punktu [m]'), width: 104, align: 'right', edit: 'number', value: (i) => i.src.dist, set: er('dist') },
    { key: 'ab', label: T('Między lustrami [m]'), width: 128, align: 'right', edit: 'number', value: (i) => i.src.ab, set: er('ab') },
    { key: 'diff', label: T('Odchyłka [mm]'), width: 104, align: 'right', value: (i) => opt(i.diff, mm) },
    ...out<Rod>(),
  ]
  const offColumns: Column<Item<Off>>[] = [
    { key: 'id', label: T('Nr'), width: 80, edit: 'text', value: (i) => i.src.id, set: eo('id'), placeholder: (i) => i.id },
    { key: 'target', label: T('Pomierzony cel'), width: 112, edit: 'point', value: (i) => i.src.target, set: eo('target') },
    { key: 'along', label: T('Dalej [m]'), width: 88, align: 'right', edit: 'number', value: (i) => i.src.along, set: eo('along') },
    { key: 'right', label: T('W prawo [m]'), width: 96, align: 'right', edit: 'number', value: (i) => i.src.right, set: eo('right') },
    { key: 'up', label: T('Wyżej [m]'), width: 88, align: 'right', edit: 'number', value: (i) => i.src.up, set: eo('up') },
    ...out<Off>(),
  ]

  function add() {
    for (const i of fresh) i.src.id = i.id
    addNewPoints(fresh.map((i) => ({ id: i.id, x: i.p!.x, y: i.p!.y, h: i.p!.h, code: '' })))
  }
  function save() {
    const tail = (i: Item<Rod | Off>) => [fc(i.p!.x), fc(i.p!.y), opt(i.p!.h, fc)]
    addReport({
      title: `${title} (${crsLabel})`,
      params: data.mode === 'offset' ? [[T('Stanowisko {0}', st!.id), coords(st!)]] : [],
      table:
        data.mode === 'rod'
          ? reportTable([T('Nr'), T('Lustro dalsze'), T('Lustro bliższe'), T('Do punktu [m]'), T('Odchyłka [mm]'), 'X', 'Y', 'H'], rods.filter((i) => i.p).map((i) => [i.id, i.src.a.trim(), i.src.b.trim(), fl(num(i.src.dist)!), opt(i.diff, mm), ...tail(i)]), 3)
          : reportTable([T('Nr'), T('Pomierzony cel'), T('Dalej [m]'), T('W prawo [m]'), T('Wyżej [m]'), 'X', 'Y', 'H'], offs.filter((i) => i.p).map((i) => [i.id, i.src.target.trim(), ...[i.src.along, i.src.right, i.src.up].map((t) => fl(num(t) ?? 0)), ...tail(i)]), 2),
    })
  }
</script>

<div class="calc">
  <div class="fields">
    <label class="field">
      {T('Sposób')}
      <select bind:value={data.mode}>
        <option value="rod">{T('tyczka z dwoma lustrami')}</option>
        <option value="offset">{T('przesunięcie od celu')}</option>
      </select>
    </label>
    {#if data.mode === 'offset'}<PointField label={T('Stanowisko')} bind:value={data.station} />{/if}
  </div>
  <p class="hint">
    {data.mode === 'rod'
      ? T('Oba lustra pomierzone tachimetrem (z wysokością) leżą na prostej z punktem. „Między lustrami” to odległość z opisu tyczki: jest tylko do kontroli.')
      : T('Cel stał obok punktu. Przesunięcia podaj patrząc ze stanowiska: dalej i w prawo na plus, bliżej i w lewo na minus. Dla osi słupa „dalej” to jego promień.')}
  </p>
  {#if data.mode === 'rod'}
    <DataTable columns={rodColumns} rows={rods} rowKey={(_, i) => `r${i}`} editing live canDelete={(i) => !isBlank(i.src)} ondelete={(_, i) => (data.rod.splice(i, 1), keepTrailing(data.rod, emptyRod))} maxHeight="min(50vh, 420px)" />
  {:else}
    <DataTable columns={offColumns} rows={offs} rowKey={(_, i) => `o${i}`} editing live canDelete={(i) => !isBlank(i.src)} ondelete={(_, i) => (data.offset.splice(i, 1), keepTrailing(data.offset, emptyOff))} maxHeight="min(50vh, 420px)" />
  {/if}
  <div class="actions">
    <span class="hint">{T('Obliczone: {0}, nowe: {1}', done.length, fresh.length)}</span>
    <button disabled={!fresh.length} onclick={add}><Icon name="pointAdd" /> {T('Dodaj do projektu')}</button>
    <button class="primary" disabled={!done.length} onclick={save}><Icon name="save" /> {T('Zapisz w raporcie')}</button>
  </div>
</div>
