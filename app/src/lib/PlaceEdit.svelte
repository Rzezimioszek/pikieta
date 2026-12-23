<script lang="ts">
  // Położenie chmury punktów albo modelu 3D: liczby i wpasowanie na punkty projektu.
  import { LOCALE, T } from './i18n'
  import PointField from './calcs/PointField.svelte'
  import { epsgOf, parsePoints, transformXY } from './core'
  import { mapView } from './gml.svelte'
  import type { Place } from './grid-engine'
  import Icon from './Icon.svelte'
  import { env, findPoint, notify, project } from './project.svelte'
  import { parseLocal, placing, solve, stopPlacing, localText, type Fitted } from './placing.svelte'
  import { setPlace, type FitPair, type RasterLayer } from './raster.svelte'

  let { layer }: { layer: RasterLayer } = $props()

  const place = $derived(layer.place)
  const model = $derived(layer.info.kind === 'model')

  function move(axis: 0 | 1 | 2, text: string) {
    const v = Number(text.replace(/\s/g, '').replace(',', '.'))
    if (text.trim() === '' || !Number.isFinite(v)) return
    const at: Place['at'] = [...place.at]
    at[axis] = v
    setPlace(layer, { ...place, at })
  }
  function lean(axis: 0 | 1, v: number) {
    const tilt: [number, number] = [...(place.tilt ?? [0, 0])]
    tilt[axis] = v || 0
    setPlace(layer, { ...place, tilt })
  }
  function toMiddle() {
    const v = mapView.get?.()
    if (!v) return
    const e = layer.extent
    const mid = { x: (v.extent[1] + v.extent[3]) / 2, y: (v.extent[0] + v.extent[2]) / 2 }
    const m = layer.crs === project.crs ? mid : transformXY(epsgOf(project.crs), epsgOf(layer.crs), mid)
    if (!m) return notify(T('Środka mapy nie da się przeliczyć do układu warstwy.'), 'error')
    const by = [m.y - (e[0] + e[2]) / 2, m.x - (e[1] + e[3]) / 2]
    setPlace(layer, { ...place, at: [+(place.at[0] + by[0]).toFixed(3), +(place.at[1] + by[1]).toFixed(3), place.at[2]] })
  }

  // --- Wpasowanie ---

  const blank = (): FitPair => ({ id: '', local: '', use: true })
  // Zdjęcia nie dają skali, a skaner tak.
  // svelte-ignore state_referenced_locally
  let scale = $state(layer.info.kind === 'model')
  let tilt = $state(false)
  let list = $state<string | null>(null)

  const outcome = $derived.by((): { ok: Fitted | null } | { error: string } => {
    if (!env.core) return { ok: null }
    try {
      return { ok: solve(layer, scale, tilt) }
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) }
    }
  })
  const fitted = $derived('ok' in outcome ? outcome.ok : null)
  const mm = (v: number | null | undefined) => (v === null || v === undefined ? '—' : (v * 1000).toLocaleString(LOCALE, { maximumFractionDigits: 1 }))
  const result = (p: FitPair) => {
    const i = fitted?.used.indexOf(p) ?? -1
    return i < 0 ? null : fitted!.fit.punkty[i]
  }
  /** Punkt najbardziej niezgodny z pozostałymi. */
  const worst = $derived.by(() => {
    const d = fitted?.fit.punkty.map((p) => p.bez ?? 0) ?? []
    const top = Math.max(0, ...d)
    return top > 0.001 ? fitted!.used[d.indexOf(top)] : null
  })

  function pickLocal(pair: FitPair) {
    if (placing.pair === pair) return stopPlacing()
    placing.layer = layer
    placing.pair = pair
  }
  /** Lista „nr x y z” ze skanera: numery takie jak w projekcie od razu tworzą pary. */
  function takeList() {
    const { points, errors } = parsePoints(list ?? '', false)
    const good = points.filter((p) => p.h !== null)
    if (!good.length) return notify(errors[0] ?? T('Wklej wiersze: numer, x, y, z.'), 'error')
    const kept = layer.pairs.filter((p) => (p.id.trim() || p.local.trim()) && !good.some((g) => g.id === p.id.trim()))
    layer.pairs = [...kept, ...good.map((p) => ({ id: p.id, local: localText([p.x, p.y, p.h!]), use: true }))]
    list = null
    const missing = good.filter((p) => !findPoint(p.id)).map((p) => p.id)
    if (missing.length) notify(T('Tych punktów nie ma w projekcie: {0}.', missing.slice(0, 10).join(', ')), 'error')
  }
  async function apply() {
    if (!fitted) return
    await setPlace(layer, fitted.place)
    notify(T('{0}: wpasowano na {1} pkt.', layer.name, fitted.used.length))
  }
</script>

<div class="opts">
  <label>X <input class="xy" inputmode="decimal" value={place.at[1]} onchange={(e) => move(1, e.currentTarget.value)} /></label>
  <label>Y <input class="xy" inputmode="decimal" value={place.at[0]} onchange={(e) => move(0, e.currentTarget.value)} /></label>
  <label>H <input class="num" inputmode="decimal" value={place.at[2]} onchange={(e) => move(2, e.currentTarget.value)} /></label>
  <label>{T('Obrót [g]')}<input type="number" step="any" value={place.turn} onchange={(e) => setPlace(layer, { ...place, turn: +e.currentTarget.value || 0 })} /></label>
  <label>{T('Skala')}<input type="number" step="any" min="0" value={place.scale} onchange={(e) => setPlace(layer, { ...place, scale: +e.currentTarget.value || 1 })} /></label>
  <label>{T('Oś w górę')}<select value={place.yUp ? 'y' : 'z'} onchange={(e) => setPlace(layer, { ...place, yUp: e.currentTarget.value === 'y' })}><option value="z">Z</option><option value="y">Y</option></select></label>
  <label title={T('Obrót wokół osi x pliku')}>{T('Pochylenie x [g]')}<input type="number" step="any" value={place.tilt?.[0] ?? 0} onchange={(e) => lean(0, +e.currentTarget.value)} /></label>
  <label title={T('Obrót wokół osi y pliku')}>{T('Pochylenie y [g]')}<input type="number" step="any" value={place.tilt?.[1] ?? 0} onchange={(e) => lean(1, +e.currentTarget.value)} /></label>
  <button class="mini" onclick={toMiddle}>{T('Na środek mapy')}</button>
  <button class="mini" onclick={() => layer.filePlace && setPlace(layer, layer.filePlace)}>{T('Jak w pliku')}</button>
</div>
<p class="hint">{model ? T('Współrzędne początku układu modelu. Model z georeferencją ma tu zera albo przesunięcie z pliku obok.') : T('Współrzędne początku układu pliku. Chmura z georeferencją ma tu zera.')}</p>

<h3>{T('Wpasowanie na punkty')}</h3>
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="calc pairs">
  {#each layer.pairs as p, i (p)}
    {@const r = result(p)}
    <div class="pair" class:bad={p === worst}>
      <input type="checkbox" aria-label={T('Użyj pary {0}', i + 1)} bind:checked={p.use} />
      <PointField label={T('Punkt projektu')} bind:value={p.id} />
      <label class="field">
        {T('W pliku: x y z')}
        <input bind:value={p.local} autocomplete="off" spellcheck="false" class:wrong={p.local.trim() !== '' && !parseLocal(p.local)} />
        <small>{r ? `ΔX ${mm(r.v[1])}  ΔY ${mm(r.v[0])}  ΔH ${mm(r.v[2])} mm` : ' '}</small>
      </label>
      <span class="act">
        <button class="ib" class:on={placing.pair === p} aria-pressed={placing.pair === p} title={T('Wskaż punkt pliku na mapie albo w widoku 3D')} onclick={() => pickLocal(p)}><Icon name="pin" size={16} /></button>
        <button class="ib" title={T('Usuń parę')} onclick={() => (layer.pairs = layer.pairs.filter((x) => x !== p))}><Icon name="trash" size={16} /></button>
      </span>
    </div>
  {/each}
  <div class="actions start">
    <button onclick={() => (layer.pairs = [...layer.pairs, blank()])}><Icon name="plus" size={16} /> {T('Dodaj punkt')}</button>
    <button aria-expanded={list !== null} onclick={() => (list = list === null ? '' : null)}>{T('Wklej listę')}</button>
  </div>
  {#if list !== null}
    <label class="field">{T('Punkty w układzie pliku: nr x y z')}<textarea rows="4" bind:value={list} spellcheck="false" placeholder={'T1 1.204 -3.518 0.872'}></textarea></label>
    <div class="actions start"><button class="primary" onclick={takeList}>{T('Wczytaj listę')}</button></div>
  {/if}
  {#if layer.pairs.length}
    <div class="opts">
      <label class="chk"><input type="checkbox" bind:checked={scale} /> {T('dopasuj skalę')}</label>
      <label class="chk"><input type="checkbox" bind:checked={tilt} /> {T('dopasuj pochylenie')}</label>
    </div>
    {#if 'error' in outcome}
      <p class="error" role="alert">{outcome.error}</p>
    {:else if fitted}
      <dl class="card result">
        {#if fitted.fit.m0 !== null}<dt>{tilt ? T('Błąd średni') : T('Błąd średni położenia')}</dt><dd>{mm(fitted.fit.m0)} mm</dd>{/if}
        {#if fitted.fit.m0h !== null}<dt>{T('Błąd średni wysokości')}</dt><dd>{mm(fitted.fit.m0h)} mm</dd>{/if}
        <dt>{T('Obrót')}</dt><dd>{fitted.place.turn.toFixed(4)} g</dd>
        {#if tilt}<dt>{T('Pochylenie')}</dt><dd>{fitted.place.tilt!.map((v) => v.toFixed(4)).join(' g, ')} g</dd>{/if}
        {#if scale}<dt>{T('Skala')}</dt><dd>{fitted.place.scale.toFixed(6)}</dd>{/if}
        {#if worst}<dt>{T('Najbardziej odstaje')}</dt><dd>{worst.id}: {T('{0} mm od wpasowania na pozostałe', mm(result(worst)?.bez))}</dd>{/if}
      </dl>
      {#if fitted.fit.at[2] === null}<p class="hint">{T('Żaden punkt nie ma wysokości, więc H zostaje bez zmian.')}</p>{/if}
    {:else}
      <p class="hint">{tilt ? T('Potrzeba co najmniej 3 par z wysokością, nie na jednej prostej.') : T('Potrzeba co najmniej 2 par.')}</p>
    {/if}
    <div class="actions start"><button class="primary" disabled={!fitted} onclick={apply}>{T('Wpasuj')}</button></div>
  {/if}
</div>

<style>
  h3 {
    margin: 0;
    font-size: 0.86rem;
  }
  .opts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
  }
  .opts label {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    font-size: 0.8rem;
  }
  .opts select,
  .opts input {
    width: auto;
    min-width: 0;
    max-width: 100%;
    padding: 3px 6px;
    font-size: 0.8rem;
  }
  .opts input[type='number'] {
    width: 74px;
  }
  .opts .mini {
    padding: 3px 10px;
    font-size: 0.8rem;
  }
  .opts .num {
    width: 84px;
  }
  .opts .xy {
    width: 110px;
  }
  .chk input,
  .pair > input {
    width: 15px !important;
    height: 15px;
    margin: 0;
    accent-color: var(--accent);
  }
  .pairs {
    display: grid;
    gap: 8px;
    padding: 0;
  }
  .pair {
    display: grid;
    grid-template-columns: auto minmax(0, 2fr) minmax(0, 3fr) auto;
    align-items: center;
    gap: 4px 8px;
    padding-left: 6px;
    border-left: 3px solid transparent;
  }
  .pair.bad {
    border-left-color: var(--danger);
  }
  .pair small {
    min-height: 1.2em;
    font-size: 0.72rem;
    font-variant-numeric: tabular-nums;
    color: var(--ink-soft);
  }
  .act {
    display: flex;
    flex-direction: column;
  }
  .wrong {
    border-color: var(--danger);
  }
</style>
