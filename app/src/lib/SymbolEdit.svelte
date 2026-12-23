<script lang="ts">
  // Edycja symbolu: wypełnienie, linia i kształt punktu. Zmiana zawsze daje nowy obiekt.
  import { T } from './i18n'
  import { DASHES, SHAPES, SYMBOL, type Dash, type MapSymbol, type Shape } from './style'

  interface Props {
    symbol: MapSymbol
    onchange: (s: MapSymbol) => void
  }
  let { symbol, onchange }: Props = $props()
  const set = (p: Partial<MapSymbol>) => onchange({ ...symbol, ...p })
  const DASH_NAME: Record<Dash, string> = { solid: T('ciągła'), dash: T('kreskowana'), dot: T('kropkowana'), dashdot: T('kreska–kropka') }
  const SHAPE_NAME: Record<Shape, string> = { circle: T('koło'), square: T('kwadrat'), diamond: T('romb'), triangle: T('trójkąt'), cross: T('krzyżyk'), x: T('krzyżyk ukośny') }
  const number = (e: Event, min: number, max: number, alt: number) => {
    const v = Number((e.currentTarget as HTMLInputElement).value.replace(',', '.'))
    return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : alt
  }
</script>

<div class="sym">
  <label class="on"><input type="checkbox" checked={!!symbol.fill} onchange={(e) => set({ fill: e.currentTarget.checked ? (SYMBOL.fill as string) : null })} /> {T('Wypełnienie')}</label>
  {#if symbol.fill}
    <input type="color" aria-label={T('Kolor wypełnienia')} value={symbol.fill} oninput={(e) => set({ fill: e.currentTarget.value })} />
    <input type="range" min="0" max="1" step="0.05" aria-label={T('Krycie wypełnienia')} value={symbol.fillOpacity} oninput={(e) => set({ fillOpacity: +e.currentTarget.value })} />
    <output>{Math.round(symbol.fillOpacity * 100)}%</output>
  {/if}
  <label class="on"><input type="checkbox" checked={!!symbol.stroke} onchange={(e) => set({ stroke: e.currentTarget.checked ? (SYMBOL.stroke as string) : null })} /> {T('Linia')}</label>
  {#if symbol.stroke}
    <input type="color" aria-label={T('Kolor linii')} value={symbol.stroke} oninput={(e) => set({ stroke: e.currentTarget.value })} />
    <span class="pair">
      <input type="number" min="0.5" max="30" step="0.5" aria-label={T('Grubość linii')} value={symbol.width} onchange={(e) => set({ width: number(e, 0.5, 30, symbol.width) })} /> px
      <select aria-label={T('Rodzaj linii')} value={symbol.dash} onchange={(e) => set({ dash: e.currentTarget.value as Dash })}>
        {#each DASHES as d (d)}<option value={d}>{DASH_NAME[d]}</option>{/each}
      </select>
    </span>
    <span></span>
  {/if}
  <span class="on">{T('Punkt')}</span>
  <span class="pair wide">
    <input type="number" min="1" max="60" step="1" aria-label={T('Wielkość punktu')} value={symbol.size} onchange={(e) => set({ size: number(e, 1, 60, symbol.size) })} /> px
    <select aria-label={T('Kształt punktu')} value={symbol.shape} onchange={(e) => set({ shape: e.currentTarget.value as Shape })}>
      {#each SHAPES as s (s)}<option value={s}>{SHAPE_NAME[s]}</option>{/each}
    </select>
  </span>
</div>

<style>
  .sym {
    display: grid;
    grid-template-columns: auto 34px 1fr 3em;
    align-items: center;
    gap: 6px 8px;
    font-size: 0.8rem;
  }
  .on {
    grid-column: 1;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .on input {
    width: 15px;
    height: 15px;
    margin: 0;
    accent-color: var(--accent);
  }
  input[type='color'] {
    width: 34px;
    height: 24px;
    padding: 1px;
    border-radius: 6px;
  }
  input[type='range'] {
    min-width: 0;
    padding: 0;
    accent-color: var(--accent);
  }
  .pair {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
  }
  .wide {
    grid-column: 2 / -1;
  }
  .pair input {
    width: 58px;
    padding: 3px 6px;
  }
  .pair select {
    width: auto;
    min-width: 0;
    padding: 3px 6px;
  }
  output {
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: var(--ink-soft);
  }
</style>
