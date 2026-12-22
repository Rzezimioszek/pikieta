<script lang="ts">
  import { T } from '../i18n'
  import Icon from '../Icon.svelte'
  import type { ConstructData } from '../calcs'
  import { divideSegment, lineCircle, parallelIntersection, perpendicularFoot, type XY } from '../core'
  import type { Sketch } from '../mapapi'
  import { addNewPoints, addReport, findPoint, nextId } from '../project.svelte'
  import PointField from './PointField.svelte'
  import { coords, fc, fl, num, numberSeq, pointState, reportTable } from './util'

  interface Props {
    data: ConstructData
    epsg: number
    title: string
    crsLabel: string
    onsketch: (s: Sketch) => void
  }
  let { data, title, crsLabel, onsketch }: Props = $props()

  const MODES = {
    lineCircle: T('Przecięcie prostej z okręgiem'),
    parallel: T('Prosta równoległa przecięta prostą'),
    divide: T('Podział odcinka'),
    foot: T('Spodek prostopadłej'),
  } as const

  const a = $derived(findPoint(data.a))
  const b = $derived(findPoint(data.b))
  const c = $derived(findPoint(data.c))
  const d = $derived(findPoint(data.d))
  const value = $derived(num(data.value))

  /** Wynik: punkty albo komunikat, dlaczego ich nie ma. */
  const outcome = $derived.by((): { points: XY[] } | { message: string } | null => {
    if (!a || !b) return null
    switch (data.mode) {
      case 'lineCircle': {
        if (!c || value === null) return null
        if (value <= 0) return { message: T('Promień musi być dodatni.') }
        const pts = lineCircle(a, b, c, value)
        return pts.length ? { points: pts } : { message: T('Prosta nie przecina okręgu.') }
      }
      case 'parallel': {
        if (!c || !d || value === null) return null
        const p = parallelIntersection(a, b, data.side === 'right' ? value : -value, c, d)
        return p ? { points: [p] } : { message: T('Prosta równoległa nie przecina prostej C→D.') }
      }
      case 'divide': {
        if (value === null) return null
        if (data.divideBy === 'parts' && (!Number.isInteger(value) || value < 2))
          return { message: T('Liczba części musi być liczbą całkowitą, co najmniej 2.') }
        if (data.divideBy === 'step' && value <= 0) return { message: T('Krok musi być dodatni.') }
        const pts = data.divideBy === 'parts' ? divideSegment(a, b, value, 0) : divideSegment(a, b, 0, value)
        return pts.length ? { points: pts } : { message: T('Krok jest dłuższy niż odcinek.') }
      }
      case 'foot': {
        if (!c) return null
        const p = perpendicularFoot(a, b, c)
        return p ? { points: [p] } : { message: T('Punkty A i B się pokrywają.') }
      }
    }
  })
  const points = $derived(outcome && 'points' in outcome ? outcome.points : [])
  const ids = $derived(numberSeq(data.firstId, points.length))
  const items = $derived(points.map((p, i) => ({ id: ids[i], p, ...pointState(ids[i], p) })))
  const fresh = $derived(items.filter((i) => i.tone === 'ok'))

  $effect(() => {
    const paths: XY[][] = a && b ? [[a, b]] : []
    if (data.mode === 'parallel' && c && d) paths.push([c, d])
    if (data.mode === 'foot' && c && points[0]) paths.push([c, points[0]])
    if (data.mode === 'lineCircle' && c) for (const p of points) paths.push([c, p])
    onsketch({ paths, results: items.map((i) => ({ ...i.p, label: i.id })) })
  })

  function add() {
    if (fresh[0]) data.firstId = items[0].id
    addNewPoints(fresh.map((i) => ({ id: i.id, ...i.p, h: null, code: '' })))
  }

  function save() {
    const params: [string, string][] = [
      [T('Konstrukcja'), MODES[data.mode]],
      [T('Punkt A {0}', a!.id), coords(a!)],
      [T('Punkt B {0}', b!.id), coords(b!)],
    ]
    if (data.mode === 'lineCircle') params.push([T('Środek okręgu {0}', c!.id), coords(c!)], [T('Promień'), `${fl(value!)} m`])
    if (data.mode === 'parallel')
      params.push(
        [T('Odsunięcie'), T('{0} m w {1} od A→B', fl(value!), data.side === 'right' ? T('prawo') : T('lewo'))],
        [T('Prosta C {0} → D {1}', c!.id, d!.id), `${coords(c!)} → ${coords(d!)}`],
      )
    if (data.mode === 'divide')
      params.push([data.divideBy === 'parts' ? T('Liczba części') : T('Krok'), data.divideBy === 'parts' ? String(value) : `${fl(value!)} m`])
    if (data.mode === 'foot') params.push([T('Punkt rzutowany {0}', c!.id), coords(c!)])
    addReport({
      title: `${title} (${crsLabel})`,
      params,
      table: reportTable(
        [T('Nr'), 'X', 'Y'],
        items.map((i) => [i.id, fc(i.p.x), fc(i.p.y)]),
      ),
    })
  }
</script>

<div class="calc">
  <div class="fields">
    <label class="field">
      {T('Konstrukcja')}
      <select bind:value={data.mode}>
        {#each Object.entries(MODES) as [k, label] (k)}<option value={k}>{label}</option>{/each}
      </select>
    </label>
    <PointField label={T('Punkt A')} bind:value={data.a} />
    <PointField label={T('Punkt B')} bind:value={data.b} />
    {#if data.mode === 'lineCircle'}
      <PointField label={T('Środek okręgu')} bind:value={data.c} />
      <label class="field">{T('Promień [m]')}<input inputmode="decimal" bind:value={data.value} /></label>
    {:else if data.mode === 'parallel'}
      <label class="field">{T('Odsunięcie [m]')}<input inputmode="decimal" bind:value={data.value} /></label>
      <label class="field">
        {T('Strona względem A→B')}
        <select bind:value={data.side}>
          <option value="right">{T('prawa')}</option>
          <option value="left">{T('lewa')}</option>
        </select>
      </label>
      <PointField label={T('Prosta przecinająca C')} bind:value={data.c} />
      <PointField label={T('Prosta przecinająca D')} bind:value={data.d} />
    {:else if data.mode === 'divide'}
      <label class="field">
        {T('Podział')}
        <select bind:value={data.divideBy}>
          <option value="parts">{T('na równe części')}</option>
          <option value="step">{T('co zadany krok')}</option>
        </select>
      </label>
      <label class="field">
        {data.divideBy === 'parts' ? T('Liczba części') : T('Krok [m]')}<input inputmode="decimal" bind:value={data.value} />
      </label>
    {:else}
      <PointField label={T('Punkt rzutowany')} bind:value={data.c} />
    {/if}
    <label class="field">{T('Numer pierwszego punktu')}<input placeholder={nextId()} bind:value={data.firstId} /></label>
  </div>

  {#if outcome && 'message' in outcome}
    <p class="error" role="alert">{outcome.message}</p>
  {:else if items.length}
    <dl class="card result">
      {#each items as i (i.id)}
        <dt>{i.id}</dt>
        <dd>{coords(i.p)} <span class="muted">· {i.status}</span></dd>
      {/each}
    </dl>
  {:else}
    <p class="hint">{T('Uzupełnij punkty i wartości.')}</p>
  {/if}

  <div class="actions">
    <span class="hint">{T('Punkty: {0}, nowe: {1}', items.length, fresh.length)}</span>
    <button disabled={fresh.length === 0} onclick={add}><Icon name="pointAdd" /> {T('Dodaj do projektu')}</button>
    <button class="primary" disabled={items.length === 0} onclick={save}><Icon name="save" /> {T('Zapisz w raporcie')}</button>
  </div>
</div>
