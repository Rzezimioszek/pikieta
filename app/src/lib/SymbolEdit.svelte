<script lang="ts">
  // Edycja symbolu: wypełnienie, linia i kształt punktu. Zmiana zawsze daje nowy obiekt.
  import { T } from './i18n'
  import { DASHES, preset, PRESETS, SHAPES, SYMBOL, type Dash, type MapSymbol, type Preset, type Shape } from './style'
  import { notify } from './project.svelte'
  import Swatch from './Swatch.svelte'
  import { ART, readArt } from './symbolart'

  interface Props {
    symbol: MapSymbol
    /** Rodzaj geometrii: 1 punkt, 2 linia, 3 wielobok. */
    kind?: number
    onchange: (s: MapSymbol) => void
  }
  let { symbol, kind = 3, onchange }: Props = $props()
  const set = (p: Partial<MapSymbol>) => onchange({ ...symbol, ...p })
  const DASH_NAME: Record<Dash, string> = { solid: T('ciągła'), dash: T('kreskowana'), dot: T('kropkowana'), dashdot: T('kreska–kropka') }
  const SHAPE_NAME: Record<Shape, string> = { circle: T('koło'), square: T('kwadrat'), diamond: T('romb'), triangle: T('trójkąt'), cross: T('krzyżyk'), x: T('krzyżyk ukośny') }
  const PRESET_NAME: Record<Preset, string> = { road: T('Droga'), rail: T('Tory'), fence: T('Ogrodzenie'), scarp: T('Skarpa'), boundary: T('Granica'), diagonal: T('Szraf'), grid: T('Krata'), dots: T('Kropki') }
  const presets = $derived(PRESETS.filter((p) => (kind === 2 ? !preset(p).hatch : !!preset(p).hatch)))
  const HATCH = { lines: T('kreski'), cross: T('krata'), dots: T('kropki') }
  /** Własny wzór kresek: „8 3 2 3”. */
  function setPattern(e: Event) {
    const v = (e.currentTarget as HTMLInputElement).value.trim().split(/[\s;,]+/).map(Number).filter((x) => x > 0)
    set({ pattern: v.length === 2 || v.length === 4 ? v : undefined })
  }
  /** Kształt, znak z biblioteki albo plik; znak potrzebuje więcej miejsca niż kropka. */
  function setMark(v: string) {
    if (v === 'file') return pickFile()
    if (v === 'own') return
    if (v.startsWith('art:')) set({ image: v.slice(4), ...(symbol.ground ? {} : { size: Math.max(20, symbol.size) }), ...(symbol.fill ? { fillOpacity: 1 } : {}) })
    else set({ shape: v as Shape, image: undefined })
  }
  function pickFile() {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.svg,image/svg+xml,image/png,image/jpeg,image/webp'
    input.onchange = async () => {
      const f = input.files?.[0]
      if (!f) return
      try {
        set({ image: await readArt(f), ...(symbol.ground ? {} : { size: Math.max(20, symbol.size) }) })
      } catch (e) {
        notify(T('Nie udało się wczytać {0}: {1}', f.name, e instanceof Error ? e.message : String(e)), 'error')
      }
    }
    input.click()
  }
  const number = (e: Event, min: number, max: number, alt: number) => {
    const v = Number((e.currentTarget as HTMLInputElement).value.replace(',', '.'))
    return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : alt
  }
</script>

{#snippet unit()}
  <select class="unit" aria-label={T('Jednostka')} title={T('Piksele: stała wielkość na ekranie. Metry: wielkość w terenie, rośnie przy przybliżaniu.')} value={symbol.ground ? 'm' : 'px'} onchange={(e) => set({ ground: e.currentTarget.value === 'm' || undefined })}>
    <option value="px">px</option><option value="m">{T('m w terenie')}</option>
  </select>
{/snippet}

{#if kind !== 1}
  <div class="presets" role="group" aria-label={T('Gotowe wzory')}>
    {#each presets as p (p)}<button type="button" class="ib" title={PRESET_NAME[p]} aria-label={T('Wzór: {0}', PRESET_NAME[p])} onclick={() => onchange(preset(p))}><Swatch symbol={preset(p)} {kind} size={26} /></button>{/each}
  </div>
{/if}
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
      <input type="number" min="0.01" max="1000" step="any" aria-label={T('Grubość linii')} value={symbol.width} onchange={(e) => set({ width: symbol.ground && kind !== 1 ? number(e, 0.01, 1000, symbol.width) : number(e, 0.5, 30, symbol.width) })} />
      {#if kind === 1}px{:else}{@render unit()}{/if}
      <select aria-label={T('Rodzaj linii')} value={symbol.dash} onchange={(e) => set({ dash: e.currentTarget.value as Dash })}>
        {#each DASHES as d (d)}<option value={d}>{DASH_NAME[d]}</option>{/each}
      </select>
    </span>
    <span></span>
    {#if kind !== 1}
      <span class="on">{T('Własne kreski')}</span>
      <span class="pair wide"><input class="long" aria-label={T('Własny wzór kresek [px]')} placeholder={T('np. 8 3 2 3')} value={symbol.pattern?.join(' ') ?? ''} onchange={setPattern} /> <small>{T('kreska i odstęp, px')}</small></span>
      <label class="on"><input type="checkbox" checked={!!symbol.casing} onchange={(e) => set({ casing: e.currentTarget.checked ? { color: '#475569', width: 1.5 } : undefined })} /> {T('Obwódka')}</label>
      {#if symbol.casing}
        <input type="color" aria-label={T('Kolor obwódki')} value={symbol.casing.color} oninput={(e) => set({ casing: { ...symbol.casing!, color: e.currentTarget.value } })} />
        <span class="pair"><input type="number" min="0.5" max="30" step="0.5" aria-label={T('Grubość obwódki')} value={symbol.casing.width} onchange={(e) => set({ casing: { ...symbol.casing!, width: number(e, 0.5, 30, symbol.casing!.width) } })} /> px</span>
        <span></span>
      {/if}
      <label class="on"><input type="checkbox" checked={!!symbol.ticks} onchange={(e) => set({ ticks: e.currentTarget.checked ? { every: 10, length: 5, width: 1, side: 0, alternate: false } : undefined })} /> {T('Kreski w poprzek')}</label>
      {#if symbol.ticks}
        {@const t = symbol.ticks}
        <span class="pair wide wrap">
          {T('co')} <input type="number" min="2" max="500" aria-label={T('Odstęp kresek w poprzek')} value={t.every} onchange={(e) => set({ ticks: { ...t, every: number(e, 2, 500, t.every) } })} />
          {T('długość')} <input type="number" min="1" max="100" aria-label={T('Długość kresek w poprzek')} value={t.length} onchange={(e) => set({ ticks: { ...t, length: number(e, 1, 100, t.length) } })} /> px
          <select aria-label={T('Strona kresek')} value={t.side} onchange={(e) => set({ ticks: { ...t, side: +e.currentTarget.value as -1 | 0 | 1 } })}>
            <option value={0}>{T('obie strony')}</option><option value={1}>{T('w prawo')}</option><option value={-1}>{T('w lewo')}</option>
          </select>
          <label class="on"><input type="checkbox" checked={t.alternate} onchange={(e) => set({ ticks: { ...t, alternate: e.currentTarget.checked } })} /> {T('co druga krótsza')}</label>
        </span>
      {/if}
    {/if}
  {/if}
  {#if kind !== 1 && kind !== 2}
    <label class="on"><input type="checkbox" checked={!!symbol.hatch} onchange={(e) => set({ hatch: e.currentTarget.checked ? { kind: 'lines', angle: 45, gap: 8, width: 1, color: symbol.stroke ?? '#111827' } : undefined })} /> {T('Szraf')}</label>
    {#if symbol.hatch}
      {@const h = symbol.hatch}
      <input type="color" aria-label={T('Kolor szrafu')} value={h.color} oninput={(e) => set({ hatch: { ...h, color: e.currentTarget.value } })} />
      <span class="pair wrap" style:grid-column="3 / -1">
        <select aria-label={T('Rodzaj szrafu')} value={h.kind} onchange={(e) => set({ hatch: { ...h, kind: e.currentTarget.value as typeof h.kind } })}>{#each Object.entries(HATCH) as [k, n] (k)}<option value={k}>{n}</option>{/each}</select>
        <input type="number" min="-180" max="180" step="15" aria-label={T('Kąt szrafu [°]')} value={h.angle} onchange={(e) => set({ hatch: { ...h, angle: number(e, -180, 180, h.angle) } })} />°
        {T('co')} <input type="number" min="2" max="200" aria-label={T('Odstęp szrafu')} value={h.gap} onchange={(e) => set({ hatch: { ...h, gap: number(e, 2, 200, h.gap) } })} />
        {T('grubość')} <input type="number" min="0.5" max="60" step="0.5" aria-label={T('Grubość szrafu')} value={h.width} onchange={(e) => set({ hatch: { ...h, width: number(e, 0.5, 60, h.width) } })} /> px
      </span>
    {/if}
  {/if}
  {#if kind !== 2}
  <span class="on">{T('Punkt')}</span>
  <span class="pair wide">
    <input type="number" min="0.1" max="1000" step="any" aria-label={T('Wielkość punktu')} value={symbol.size} onchange={(e) => set({ size: symbol.ground ? number(e, 0.01, 1000, symbol.size) : number(e, 1, 200, symbol.size) })} />
    {@render unit()}
    <select
      aria-label={T('Kształt punktu')}
      value={symbol.image ? (symbol.image.startsWith('<') ? 'own' : `art:${symbol.image}`) : symbol.shape}
      onchange={(e) => (setMark(e.currentTarget.value), e.currentTarget.value === 'file' && (e.currentTarget.value = symbol.shape))}
    >
      {#each SHAPES as s (s)}<option value={s}>{SHAPE_NAME[s]}</option>{/each}
      <optgroup label={T('Znaki')}>{#each ART as [k, n] (k)}<option value={`art:${k}`}>{n}</option>{/each}</optgroup>
      <optgroup label={T('Własny znak')}>
        {#if symbol.image?.startsWith('<')}<option value="own">{T('wczytany z pliku')}</option>{/if}
        <option value="file">{T('z pliku SVG albo PNG…')}</option>
      </optgroup>
    </select>
  </span>
  {/if}
</div>

<style>
  .sym {
    display: grid;
    grid-template-columns: auto 34px 1fr 3em;
    align-items: center;
    gap: 6px 8px;
    font-size: 0.8rem;
  }
  .presets {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 8px;
  }
  .wrap {
    flex-wrap: wrap;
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
  .pair input.long {
    width: 96px;
  }
  .pair .on {
    grid-column: auto;
  }
  .pair .on input {
    width: 15px;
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
