<script lang="ts">
  import { T } from '../i18n'
  import Icon from '../Icon.svelte'
  import type { DistIntData } from '../calcs'
  import { distanceIntersection } from '../core'
  import type { Sketch } from '../mapapi'
  import { addNewPoints, addReport, findPoint, nextId } from '../project.svelte'
  import PointField from './PointField.svelte'
  import { coords, fc, fl, num } from './util'

  interface Props {
    data: DistIntData
    epsg: number
    title: string
    crsLabel: string
    onsketch: (s: Sketch) => void
  }
  let { data, title, crsLabel, onsketch }: Props = $props()

  const a = $derived(findPoint(data.a))
  const b = $derived(findPoint(data.b))
  const ra = $derived(num(data.ra))
  const rb = $derived(num(data.rb))
  const id = $derived(data.id.trim() || nextId())

  const outcome = $derived.by(() => {
    if (!a || !b || ra === null || rb === null) return null
    const r = distanceIntersection(a, ra, b, rb)
    return r ? { p: r[data.side], other: r[data.side === 'left' ? 'right' : 'left'] } : 'none'
  })
  const p = $derived(outcome && outcome !== 'none' ? outcome.p : null)

  $effect(() =>
    onsketch({
      paths: p ? [[a!, p, b!]] : a && b ? [[a, b]] : [],
      results: p ? [{ ...p, label: id }] : [],
    }),
  )

  function save() {
    addReport({
      title: `${title} (${crsLabel})`,
      params: [
        [T('Punkt A {0}', a!.id), coords(a!)],
        [T('Punkt B {0}', b!.id), coords(b!)],
        [T('Długość od A'), `${fl(ra!)} m`],
        [T('Długość od B'), `${fl(rb!)} m`],
        [T('Strona względem A→B'), data.side === 'left' ? 'lewa' : 'prawa'],
      ],
      results: [[T('Punkt {0}', id), coords(p!)]],
    })
  }
</script>

<div class="calc">
  <div class="fields">
    <PointField label={T('Punkt A')} bind:value={data.a} />
    <PointField label={T('Punkt B')} bind:value={data.b} />
    <label class="field">{T('Długość od A [m]')}<input inputmode="decimal" bind:value={data.ra} /></label>
    <label class="field">{T('Długość od B [m]')}<input inputmode="decimal" bind:value={data.rb} /></label>
    <label class="field">
      {T('Strona względem A→B')}
      <select bind:value={data.side}>
        <option value="left">{T('lewa')}</option>
        <option value="right">{T('prawa')}</option>
      </select>
    </label>
    <label class="field">{T('Numer nowego punktu')}<input placeholder={nextId()} bind:value={data.id} /></label>
  </div>

  {#if outcome === 'none'}
    <p class="error" role="alert">{T('Okręgi się nie przecinają albo punkty A i B się pokrywają.')}</p>
  {:else if p}
    <dl class="card result">
      <dt>X</dt><dd>{fc(p.x)}</dd>
      <dt>Y</dt><dd>{fc(p.y)}</dd>
      {#if outcome}
        <dt>{T('Rozwiązanie po drugiej stronie')}</dt><dd class="muted">{coords(outcome.other)}</dd>
      {/if}
    </dl>
  {:else}
    <p class="hint">{T('Uzupełnij punkty i długości.')}</p>
  {/if}

  <div class="actions">
    <button disabled={!p || !!findPoint(id)} onclick={() => {
        data.id = id
        addNewPoints([{ id, ...p!, h: null, code: '' }])
      }}>
      <Icon name="pointAdd" /> {T('Dodaj punkt {0}', id)}
    </button>
    <button class="primary" disabled={!p} onclick={save}><Icon name="save" /> {T('Zapisz w raporcie')}</button>
  </div>
</div>
