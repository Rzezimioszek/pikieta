<script lang="ts">
  // Wykres na obiektach: rodzaj, pola z kolorami, wielkość i skala.
  import { epsgOf } from './crs'
  import { chartExprs, MAX_PARTS, newChart, scaleExpr, type ChartConf, type ChartPart } from './chart'
  import ExprInput from './ExprInput.svelte'
  import { engine, type FieldKind } from './gml-engine'
  import type { GmlLayer } from './gml.svelte'
  import { coreText, T } from './i18n'
  import Icon from './Icon.svelte'
  import { notify, project } from './project.svelte'
  import { categoryColor } from './style'

  let { layer, cls, chart, onchange }: { layer: GmlLayer; cls: string; chart: ChartConf | undefined; onchange: (c: ChartConf, wait?: number) => void } = $props()
  let fields = $state.raw<[string, FieldKind][]>([])
  $effect(() => {
    const c = cls
    engine.fields(layer.doc, c).then(
      (f) => c === cls && (fields = f.keys.map((k, i): [string, FieldKind] => [k, f.kinds[i]])),
      () => {},
    )
  })
  const used = $derived(new Set(chart?.parts.map((p) => p.expr)))
  const quote = (k: string) => `"${k.replaceAll('"', '""')}"`
  const free = $derived(fields.filter(([k, t]) => (t === 'int' || t === 'real' || layer.isGml) && !used.has(quote(k))))

  /** Skala z danych całej warstwy, a nie z widoku: te same wielkości po przesunięciu mapy. */
  async function scaled(c: ChartConf): Promise<ChartConf> {
    const list = c.kind === 'pie' ? [scaleExpr(c)] : chartExprs(c).filter((e) => e !== null)
    if (!list.length || !list[0]) return { ...c, max: 0 }
    try {
      let max = 0
      for (const e of list) for (const b of (await engine.breaks(layer.doc, cls, e, epsgOf(project.crs), 'equal', 1)).breaks) max = Math.max(max, c.kind === 'pie' ? b : Math.abs(b))
      return { ...c, max }
    } catch (e) {
      notify(coreText(e instanceof Error ? e.message : String(e)), 'error')
      return c
    }
  }
  const put = async (p: Partial<ChartConf>) => onchange(await scaled({ ...(chart ?? newChart()), ...p }))
  const look = (p: Partial<ChartConf>, wait = 0) => onchange({ ...chart!, ...p }, wait)
  const part = (i: number, p: Partial<ChartPart>) => chart!.parts.map((x, k) => (k === i ? { ...x, ...p } : x))
  const number = (e: Event) => Number((e.currentTarget as HTMLInputElement).value.replace(/\s/g, '').replace(',', '.')) || 0
</script>

<h3><label class="chk"><input type="checkbox" checked={chart?.on ?? false} onchange={(e) => put({ on: e.currentTarget.checked })} /> {T('Wykres')}</label></h3>
{#if chart?.on}
  <div class="opts">
    <label>{T('Rodzaj')}
      <select aria-label={T('Rodzaj wykresu')} value={chart.kind} onchange={(e) => put({ kind: e.currentTarget.value as ChartConf['kind'] })}>
        <option value="pie">{T('kołowy')}</option>
        <option value="bars">{T('słupkowy')}</option>
      </select>
    </label>
    <label>{chart.kind === 'pie' ? T('Średnica') : T('Wysokość')}<input type="number" min="4" max="400" value={chart.size} onchange={(e) => look({ size: Math.min(400, Math.max(4, number(e) || 32)) })} /></label>
    {#if chart.kind === 'pie'}<label class="chk"><input type="checkbox" checked={chart.bySum} onchange={(e) => look({ bySum: e.currentTarget.checked })} /> {T('wielkość według sumy')}</label>{/if}
    {#if chart.kind === 'bars' || chart.bySum}<label>{chart.kind === 'pie' ? T('Średnica dla sumy') : T('Wysokość dla wartości')}<input class="den" inputmode="decimal" value={+chart.max.toPrecision(6)} onchange={(e) => look({ max: Math.max(0, number(e)) })} /></label>{/if}
    <label>{T('Widoczne od skali 1:')}<input class="den" inputmode="numeric" placeholder={T('zawsze')} value={chart.maxScale || ''} onchange={(e) => look({ maxScale: Math.max(0, Math.round(number(e))) })} /></label>
  </div>
  <ul>
    {#each chart.parts as p, i (i)}
      <li>
        <input type="color" aria-label={T('Kolor: {0}', p.label)} value={p.color} oninput={(e) => look({ parts: part(i, { color: e.currentTarget.value }) }, 120)} />
        <input class="name" aria-label={T('Nazwa części {0}', i + 1)} value={p.label} onchange={(e) => look({ parts: part(i, { label: e.currentTarget.value }) })} />
        <button class="ib" title={T('Usuń')} aria-label={T('Usuń część: {0}', p.label)} onclick={() => put({ parts: chart!.parts.filter((_, k) => k !== i) })}><Icon name="x" size={14} /></button>
        <div class="expr"><ExprInput {layer} {cls} label={T('Wartość części {0}', i + 1)} placeholder={T('pole albo wyrażenie')} value={p.expr} onchange={(expr) => put({ parts: part(i, { expr }) })} /></div>
      </li>
    {/each}
  </ul>
  {#if chart.parts.length < MAX_PARTS}
    <div class="opts">
      <select aria-label={T('Dodaj pole do wykresu')} value="" onchange={(e) => {
        const k = e.currentTarget.value
        e.currentTarget.value = ''
        if (k) void put({ parts: [...chart!.parts, { expr: k === '\0' ? '' : quote(k), label: k === '\0' ? T('część {0}', chart!.parts.length + 1) : k, color: categoryColor(chart!.parts.length) }] })
      }}>
        <option value="">{T('Dodaj pole…')}</option>
        {#each free as [k] (k)}<option value={k}>{k}</option>{/each}
        <option value={'\0'}>{T('własne wyrażenie')}</option>
      </select>
    </div>
  {/if}
  <p class="hint">{chart.kind === 'pie' ? T('Koło pokazuje udziały. Wartości ujemne i puste są pomijane.') : T('Słupki mają wspólną skalę w całej warstwie; ujemne idą w dół.')}</p>
{/if}

<style>
  h3 {
    margin: 0;
    font-size: 0.86rem;
  }
  .chk {
    display: inline-flex;
    gap: 6px;
    align-items: center;
  }
  .opts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 12px;
    align-items: center;
  }
  .opts label {
    display: inline-flex;
    gap: 6px;
    align-items: center;
  }
  .opts input[type='number'] {
    width: 64px;
  }
  .den {
    width: 92px;
  }
  ul {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 4px 6px;
    align-items: center;
  }
  li .name {
    min-width: 0;
  }
  .expr {
    grid-column: 1 / -1;
  }
  .ib {
    padding: 4px;
  }
</style>
