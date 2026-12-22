<script lang="ts">
  // Kontrola jakości działek warstwy: uruchomienie, liczby według reguł, lista zgłoszeń
  // (kliknięcie zaznacza obiekty i przybliża), sąsiedzi zaznaczonych.
  import { LOCALE, T } from './i18n'
  import Icon from './Icon.svelte'
  import { featureKey, gmlSelection, type GmlLayer } from './gml.svelte'
  import { fitTo } from './layers.svelte'
  import { quality, RULES, runQuality, selectNeighbours, clearQuality } from './quality.svelte'
  import type { QualityIssue } from './gml-engine'

  interface Props {
    layer: GmlLayer
  }
  let { layer }: Props = $props()

  const MAX = 200
  let tolerance = $state(0.01)
  let only = $state<string | null>(null)

  const report = $derived(quality.layer === layer.id ? quality.report : null)
  const count = (kind: string) => report?.counts.find(([k]) => k === kind)?.[1] ?? 0
  const list = $derived((report?.issues ?? []).filter((i) => !only || i.kind === only))
  const incomplete = $derived((report?.fields ?? []).filter(([, n]) => report && n < report.checked))

  const label = (f: number | null) => (f === null ? '' : layer.index?.label[f] || T('obiekt {0}', f + 1))
  const who = (i: QualityIssue) => (i.feature === null ? '' : `${label(i.feature)}${i.other !== null ? ` i ${label(i.other)}` : ''}: `)

  function focus(i: QualityIssue) {
    gmlSelection.clear()
    for (const f of [i.feature, i.other]) if (f !== null) gmlSelection.add(featureKey(layer.id, f))
    const pts = i.ring ?? [i.at]
    const xs = pts.map((p) => p[0])
    const ys = pts.map((p) => p[1])
    const pad = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 10) * 0.6
    fitTo([Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad], quality.crs)
  }
</script>

<section>
  <h3>
    {T('Kontrola działek')}
    {#if report}
      <span class="badges">
        {#if report.issues.some((i) => i.severity === 'blad')}<span class="b error">{T('{0} uwag', report.counts.filter(([k]) => k !== 'luka').reduce((a, [, n]) => a + n, 0))}</span>{/if}
        {#if count('luka')}<span class="b warning">{T('{0} luk', count('luka'))}</span>{/if}
        {#if !report.counts.length}<span class="b ok">{T('bez uwag')}</span>{/if}
      </span>
    {/if}
  </h3>
  <div class="row">
    <button class="primary" disabled={quality.running || layer.status !== 'ready'} onclick={() => runQuality(layer, tolerance)}>
      <Icon name="search" /> {quality.running ? T('Sprawdzanie…') : report ? T('Sprawdź ponownie') : T('Sprawdź')}
    </button>
    <label class="tol" title={T('Punkty bliżej niż tolerancja są tym samym punktem; krawędzie bliżej niż tolerancja się stykają')}>
      {T('tolerancja')}
      <input type="number" min="0.001" max="1" step="0.005" bind:value={tolerance} /> m
    </label>
    <button onclick={() => selectNeighbours(layer, Math.max(tolerance, 0.001))} title={T('Dodaj do zaznaczenia obiekty tej samej klasy, które stykają się z zaznaczonymi')}>
      <Icon name="selectAll" /> {T('Sąsiedzi zaznaczonych')}
    </button>
  </div>

  {#if report}
    <p class="hint">
      {T('Sprawdzono {0} wieloboków{1}.', report.checked.toLocaleString(LOCALE), report.idField ? T(', identyfikator: {0}', report.idField) : T(', bez pola identyfikatora'))}
      <label class="inline"><input type="checkbox" bind:checked={quality.shown} /> {T('na mapie')}</label>
      <button class="link" onclick={clearQuality}>{T('wyczyść')}</button>
    </p>
    <ul class="rules">
      {#each RULES as r (r.kind)}
        {@const n = count(r.kind)}
        <li>
          <button class:on={only === r.kind} disabled={!n} onclick={() => (only = only === r.kind ? null : r.kind)}>
            <span>{r.label}</span><span class="n" class:bad={n > 0}>{n.toLocaleString(LOCALE)}</span>
          </button>
        </li>
      {/each}
    </ul>
    {#if list.length}
      <ul class="issues">
        {#each list.slice(0, MAX) as i, k (k)}
          <li class={i.severity === 'blad' ? 'error' : 'warning'}>
            <button onclick={() => focus(i)}>{who(i)}{i.text}</button>
          </li>
        {/each}
      </ul>
      {#if list.length > MAX}<p class="hint">{T('Pokazano {0} z {1}.', MAX, list.length)}</p>{/if}
    {/if}
    {#if incomplete.length}
      <details>
        <summary>{T('Niepełne atrybuty ({0})', incomplete.length)}</summary>
        <ul class="fields">
          {#each incomplete as [k, n] (k)}
            <li><span>{k}</span><span class="n">{Math.round((100 * n) / report.checked)}%</span></li>
          {/each}
        </ul>
      </details>
    {/if}
    <p class="hint">
      {T('Luki przy brzegu pobranego obszaru mogą być działkami spoza niego (pobierz większy obszar albo cały obręb).')}
    </p>
  {:else}
    <p class="hint">
      {T('Wieloboki (w warstwie EGiB tylko działki): wzorzec i powtórzenia identyfikatorów, kompletność atrybutów, poprawność geometrii, duplikaty, nakładanie się i luki między działkami.')}
    </p>
  {/if}
</section>

<style>
  h3 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
    font-size: 0.86rem;
  }
  .badges {
    display: flex;
    gap: 6px;
  }
  .b {
    padding: 1px 8px;
    border-radius: 999px;
    font-size: 0.7rem;
    font-weight: 600;
  }
  .b.error {
    background: color-mix(in srgb, var(--danger) 25%, transparent);
    color: var(--danger);
  }
  .b.warning {
    background: color-mix(in srgb, var(--accent) 25%, transparent);
    color: var(--accent);
  }
  .b.ok {
    background: color-mix(in srgb, var(--ok) 22%, transparent);
    color: var(--ok);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .tol {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 0.8rem;
    color: var(--ink-soft);
  }
  .tol input {
    width: 72px;
    padding: 4px 6px;
  }
  .inline {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-left: 6px;
  }
  .link {
    padding: 0 4px;
    border: none;
    background: none;
    color: var(--accent);
    text-decoration: underline;
    font-size: inherit;
  }
  .rules,
  .issues,
  .fields {
    list-style: none;
    margin: 6px 0;
    padding: 0;
  }
  .rules button {
    display: flex;
    justify-content: space-between;
    width: 100%;
    padding: 4px 8px;
    border: 1px solid transparent;
    background: none;
    font-size: 0.85rem;
    text-align: left;
  }
  .rules button.on {
    border-color: var(--accent);
  }
  .n {
    font-variant-numeric: tabular-nums;
    color: var(--ink-soft);
  }
  .n.bad {
    color: var(--danger);
    font-weight: 600;
  }
  .issues {
    max-height: 240px;
    overflow: auto;
  }
  .issues button {
    width: 100%;
    padding: 3px 8px;
    border: none;
    background: none;
    font-size: 0.82rem;
    text-align: left;
  }
  .issues li.error {
    border-left: 3px solid var(--danger);
  }
  .issues li.warning {
    border-left: 3px solid #f59e0b;
  }
  .fields li {
    display: flex;
    justify-content: space-between;
    font-size: 0.82rem;
    padding: 2px 8px;
  }
</style>
