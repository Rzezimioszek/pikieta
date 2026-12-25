<script lang="ts">
  // Przekrój wzdłuż linii: teren, chmury, przewody z rzędnymi, bryły i działki na jednym rysunku w skali.
  import { LOCALE, T } from '../i18n'
  import { onMount, untrack } from 'svelte'
  import Icon from '../Icon.svelte'
  import { epsgOf, transformXY } from '../core'
  import { gml } from '../gml.svelte'
  import { project } from '../project.svelte'
  import { rasters } from '../raster.svelte'
  import { mapDraw } from '../mapdraw.svelte'
  import { sectionLine } from '../sectionline.svelte'
  import { collect, sources } from './collect'
  import { drawSection, heightOn, svgOf, type Section } from './draw'
  import { axisOf, lengthOf } from './geometry'
  import { axisFromLine, axisFromPoints, drawAxis, nameAt, savePdfOf, saveSvg, section } from './section.svelte'

  const axis = $derived.by(() => {
    if (section.at.length < 2) return null
    const at = section.at.map((p): [number, number] => {
      if (section.crs === project.crs) return [p[0], p[1]]
      const q = transformXY(epsgOf(section.crs), epsgOf(project.crs), { x: p[1], y: p[0] })
      return q ? [q.y, q.x] : [NaN, NaN]
    })
    const a = at.flat().every(Number.isFinite) ? axisOf(at) : null
    return a && lengthOf(a) > 0 ? a : null
  })
  const list = $derived(sources())
  let data = $state.raw<{ section: Section; notes: string[] } | null>(null)
  let busy = $state(false)
  let error = $state('')
  $effect(() => {
    // Przekrój odświeża się po zmianie osi, ustawień i warstw.
    const a = axis
    for (const l of rasters.layers) void [l.on, l.rev, l.crs]
    for (const l of gml.layers) void [l.on, l.status, l.geomRev, l.lookRev, l.hidden]
    const o = { step: Number(section.step) || 0, near: Math.max(0, Number(section.near) || 0), skip: [...section.skip] }
    data = null
    error = ''
    if (!a) return
    let stale = false
    // Chwila spokoju: przesuwanie suwaka albo wpisywanie nie liczy każdej wartości.
    const t = setTimeout(async () => {
      busy = true
      try {
        const names = a.at.map((_, i) => nameAt(i))
        const r = await collect(a, names, o)
        if (!stale) data = r
      } catch (e) {
        if (!stale) error = e instanceof Error ? e.message : String(e)
      } finally {
        if (!stale) busy = false
      }
    }, 250)
    return () => {
      stale = true
      clearTimeout(t)
    }
  })
  $effect(() => {
    const at = axis?.at ?? null
    untrack(() => (sectionLine.axis = at))
  })
  onMount(() => () => {
    Object.assign(sectionLine, { axis: null, at: null })
    mapDraw.now = null
  })

  const drawing = $derived(data ? drawSection(data.section, { h: Number(section.h) || 0, v: Number(section.v) || 0 }) : null)
  const H = [0, 100, 200, 250, 500, 1000, 2000, 5000, 10_000]
  const V = [0, 10, 20, 50, 100, 200, 500, 1000]
  const f = (v: number) => v.toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 })

  /** Miejsce pod kursorem na wykresie: pokazane też na mapie. */
  let hover = $state<{ d: number; h: number } | null>(null)
  function move(e: PointerEvent) {
    if (!drawing || !data || !axis) return
    const r = (e.currentTarget as HTMLElement).querySelector('svg')!.getBoundingClientRect()
    const d = ((((e.clientX - r.left) / r.width) * drawing.w - 27) * drawing.scale.h) / 1000
    if (d < 0 || d > data.section.length) return leave()
    hover = { d, h: heightOn(data.section.terrain[0]?.line ?? [], d) }
    const i = Math.max(0, axis.d.findLastIndex((x, k) => x <= d && k + 1 < axis.d.length))
    const t = (d - axis.d[i]) / (axis.d[i + 1] - axis.d[i])
    sectionLine.at = [axis.at[i][0] + t * (axis.at[i + 1][0] - axis.at[i][0]), axis.at[i][1] + t * (axis.at[i + 1][1] - axis.at[i][1])]
  }
  function leave() {
    hover = null
    sectionLine.at = null
  }
  const toggle = (key: string) => (section.skip = section.skip.includes(key) ? section.skip.filter((k) => k !== key) : [...section.skip, key])
</script>

<div class="calc section">
  <div class="actions start">
    <button class:primary={!axis} aria-pressed={!!mapDraw.now} onclick={() => (mapDraw.now ? (mapDraw.now = null) : drawAxis())}><Icon name="pencil" size={16} /> {mapDraw.now ? T('Rysuj na mapie…') : T('Narysuj linię')}</button>
    <button onclick={axisFromPoints}>{T('Z zaznaczonych punktów')}</button>
    <button onclick={axisFromLine}>{T('Z zaznaczonej linii')}</button>
    {#if axis}<button onclick={() => Object.assign(section, { at: [...section.at].reverse(), names: [...section.names].reverse() })}>{T('Odwróć')}</button>{/if}
  </div>
  {#if !axis}
    <p class="hint">{T('Przekrój pionowy przez wszystkie widoczne warstwy: teren z NMT, chmury punktów, przewody z rzędnymi, budynki i bryły, a w tabelce działki. Narysuj linię na mapie albo weź ją z punktów lub warstwy.')}</p>
  {:else}
    <div class="opts">
      <label>{T('Skala pozioma')}<select bind:value={section.h}>{#each H as v (v)}<option value={v}>{v ? `1:${v}` : T('dobrana')}</option>{/each}</select></label>
      <label>{T('Skala pionowa')}<select bind:value={section.v}>{#each V as v (v)}<option value={v}>{v ? `1:${v}` : T('dobrana')}</option>{/each}</select></label>
      <label title={T('Punkty i chmury nie dalej od linii niż tyle metrów')}>{T('Pas po bokach [m]')}<input type="number" min="0" step="any" bind:value={section.near} /></label>
      <label title={T('0: dobrany')}>{T('Próbki terenu co [m]')}<input type="number" min="0" step="any" bind:value={section.step} /></label>
    </div>
    {#if list.length > 1}
      <div class="opts layers" role="group" aria-label={T('Warstwy na przekroju')}>
        {#each list as l (l.key)}<label class="chk"><input type="checkbox" checked={!section.skip.includes(l.key)} onchange={() => toggle(l.key)} /> {l.name}</label>{/each}
      </div>
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if drawing}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="paper" onpointermove={move} onpointerleave={leave}>{@html svgOf(drawing)}</div>
      <p class="hint" role="status">
        {hover ? T('{0} m od początku, teren {1}', f(hover.d), Number.isFinite(hover.h) ? `${f(hover.h)} m` : '—') : T('Długość {0} m, rysunek {1} × {2} mm', f(data!.section.length), Math.ceil(drawing.w), Math.ceil(drawing.h))}
      </p>
      {#each data!.notes as t (t)}<p class="hint">{t}</p>{/each}
      {#if data!.section.strips.length}<p class="hint">{T('Opisy w tabelce i nad przewodami to etykiety warstwy. Ustawisz je w jej stylu, np. numer działki.')}</p>{/if}
      <div class="actions start">
        <button class="primary" onclick={() => savePdfOf(drawing)}><Icon name="download" size={16} /> {T('Zapisz PDF w skali')}</button>
        <button onclick={() => saveSvg(drawing)}><Icon name="download" size={16} /> SVG</button>
      </div>
    {:else if busy || !data}
      {#if !error}<p class="hint" role="status">{T('Liczę przekrój…')}</p>{/if}
    {:else}
      <p class="hint">{T('Na tej linii nic nie ma wysokości. Włącz NMT, chmurę punktów albo warstwę z rzędnymi.')}</p>
    {/if}
  {/if}
</div>

<style>
  .section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    padding: 0;
  }
  .section p {
    margin: 0;
  }
  .opts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 14px;
  }
  .opts label {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-size: 0.82rem;
  }
  .opts select,
  .opts input {
    width: auto;
    padding: 4px 6px;
    font-size: 0.82rem;
  }
  .opts input[type='number'] {
    width: 70px;
  }
  .opts input[type='checkbox'] {
    width: 15px;
    height: 15px;
    margin: 0;
    accent-color: var(--accent);
  }
  .layers {
    max-height: 96px;
    overflow: auto;
  }
  /* Papier zostaje biały także w ciemnym motywie. */
  .paper {
    overflow: auto;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
    background: #fff;
  }
  .paper :global(svg) {
    display: block;
    width: 100%;
    min-width: 560px;
    height: auto;
  }
</style>
