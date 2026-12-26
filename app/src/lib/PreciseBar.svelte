<script lang="ts">
  // Następny wierzchołek z wartości: długość i kąt, współrzędne albo przyrosty. Puste pole idzie za kursorem,
  // a podpowiedź w nim pokazuje bieżącą wartość.
  import { num } from './calcs/util'
  import { fmt } from './core'
  import { precise } from './geomedit.svelte'
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import type { Drawing } from './view3d.svelte'
  import type { Live } from './precise'
  import { project } from './project.svelte'

  interface Props {
    map: Drawing | undefined
    /** Warstwa punktów: tylko współrzędne. */
    point: boolean
    /** Prostokąt: dwa narożniki, więc przyrosty zamiast kąta. */
    corners: boolean
    onfinish: () => void
  }
  let { map, point, corners, onfinish }: Props = $props()

  let a = $state('')
  let b = $state('')
  let live = $state.raw<Live | null>(null)
  let first = $state<HTMLInputElement>()

  const mode = $derived(point ? 'xy' : corners && precise.mode === 'polar' ? 'delta' : precise.mode)
  const started = $derived(live?.distance !== null && live?.distance !== undefined)
  const MODES = $derived((point ? [['xy', T('współrzędne')]] : [...(corners ? [] : [['polar', T('długość i kąt')]]), ['xy', T('współrzędne')], ['delta', T('przyrosty')]]) as [typeof precise.mode, string][])
  const names = $derived(mode === 'polar' ? [T('Długość [m]'), precise.relative ? T('Kąt [g]') : T('Azymut [g]')] : mode === 'xy' ? ['X [m]', 'Y [m]'] : ['ΔX [m]', 'ΔY [m]'])
  const hints = $derived.by(() => {
    if (!live) return ['', '']
    const [m, g] = [(v: number | null) => (v === null ? '' : fmt(v, project.precision.length)), (v: number | null) => (v === null ? '' : fmt(v, project.precision.angle))]
    if (mode === 'polar') return [m(live.distance), g(precise.relative ? live.angle : live.azimuth)]
    if (mode === 'xy') return [m(live.at[1]), m(live.at[0])]
    return started && live.azimuth !== null ? [m(live.distance! * Math.cos((live.azimuth * Math.PI) / 200)), m(live.distance! * Math.sin((live.azimuth * Math.PI) / 200))] : ['', '']
  })
  const wrong = $derived([a, b].map((t) => t.trim() !== '' && num(t) === null))
  const typed = $derived(a.trim() !== '' || b.trim() !== '')

  $effect(() => {
    const [p, q] = [num(a), num(b)]
    const base = { relative: precise.relative, step: precise.step }
    map?.setGuide(mode === 'polar' ? { ...base, distance: p, angle: q } : mode === 'xy' ? { ...base, x: p, y: q } : { ...base, dx: p, dy: q })
  })
  $effect(() => {
    const m = map
    m?.watchDrawing({
      live: (v) => (live = v),
      used: () => (a = b = ''),
    })
    return () => {
      m?.watchDrawing(null)
      m?.setGuide({})
    }
  })

  function add() {
    if (!typed) return onfinish()
    if (wrong[0] || wrong[1]) return
    if (map?.placeVertex()) first?.focus()
  }
  const inField = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('input, select, textarea, [contenteditable]')
  function key(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey || inField(e.target) || document.querySelector('dialog[open]')) return
    // Cyfra zaczyna wpisywanie: znak trafia do pola, które właśnie dostało fokus.
    if (/^[\d.,-]$/.test(e.key)) first?.focus()
    else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) onfinish()
    else if (e.key === 'Backspace') map?.undoVertex()
  }
  function fieldKey(e: KeyboardEvent) {
    if (e.key === 'Enter') add()
    // Pierwszy Esc czyści wartości, następny kończy rysowanie.
    else if (e.key === 'Escape' && typed) {
      e.stopPropagation()
      a = b = ''
    }
  }
</script>

<svelte:window onkeydown={key} />

<div class="line" role="group" aria-label={T('Następny wierzchołek')}>
  <select aria-label={T('Sposób podawania')} value={mode} onchange={(e) => ((precise.mode = e.currentTarget.value as typeof mode), (a = b = ''))}>
    {#each MODES as [k, n] (k)}<option value={k}>{n}</option>{/each}
  </select>
  <label>{names[0]}<input bind:this={first} inputmode="decimal" autocomplete="off" class:bad={wrong[0]} placeholder={hints[0]} bind:value={a} onkeydown={fieldKey} /></label>
  <label>{names[1]}<input inputmode="decimal" autocomplete="off" class:bad={wrong[1]} placeholder={hints[1]} bind:value={b} onkeydown={fieldKey} /></label>
  <button disabled={!typed || wrong[0] || wrong[1]} title={T('Dodaj wierzchołek z tych wartości (Enter); puste pole bierze wartość spod kursora')} onclick={add}><Icon name="plus" size={14} /> {T('Dodaj wierzchołek')}</button>
  {#if mode === 'polar'}
    <label title={T('Kąt w prawo od poprzedniego punktu: 200 to na wprost')}><input type="checkbox" bind:checked={precise.relative} /> {T('od poprzedniego punktu')}</label>
    <label>
      {T('Kierunek')}
      <select bind:value={precise.step}>
        <option value={0}>{T('dowolny')}</option>
        <option value={100}>{T('co 100 g (prostopadle)')}</option>
        <option value={50}>{T('co 50 g')}</option>
      </select>
    </label>
  {/if}
</div>

<style>
  .line {
    flex-basis: 100%;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 4px 10px;
  }
  label {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  select,
  input {
    width: auto;
    padding: 3px 6px;
    font-size: 0.78rem;
  }
  input:not([type='checkbox']) {
    width: 104px;
    font-variant-numeric: tabular-nums;
  }
  input.bad {
    border-color: var(--danger);
  }
  button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 9px;
    border-radius: 9px;
    font-size: 0.78rem;
  }
</style>
