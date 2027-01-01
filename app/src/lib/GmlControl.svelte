<script lang="ts">
  // Kontrola pliku GML przed oddaniem: łuki do zamiany, rzędne GESUT bez obiektu, pole zabudowy.
  import { LOCALE, T } from './i18n'
  import Icon from './Icon.svelte'
  import { className, setGmlProperty, type GmlLayer } from './gml.svelte'
  import { controls, linkHeight, runControl, straightenArcs } from './control.svelte'

  interface Props {
    layer: GmlLayer
    onfocus: (layer: GmlLayer, feature: number) => void
  }
  let { layer, onfocus }: Props = $props()

  const MAX = 200
  let busy = $state(false)
  let tolerance = $state(0.01)
  /** Obiekt wybrany dla rzędnej; bez wyboru najbliższy. */
  let chosen = $state<Record<number, number>>({})

  const report = $derived(controls.get(layer.id))
  const total = $derived(report ? report.arcs.length + report.heights.length + report.areas.length : 0)
  const sum = (k: 1 | 2) => report!.arcs.reduce((a, x) => a + x[k], 0)
  const num = (n: number) => n.toLocaleString(LOCALE)
  const name = (i: number) => `${className(layer.classOf(i))} ${layer.index?.label[i] || i + 1}`

  async function act(f: () => Promise<unknown>) {
    busy = true
    try {
      await f()
    } finally {
      busy = false
    }
  }

  // Po każdej zmianie w warstwie (także po cofnięciu) wynik liczy się od nowa.
  $effect(() => {
    void [layer.geomRev, layer.attrRev, layer.dataRev]
    const l = layer
    if (!controls.has(l.id) || l.status !== 'ready' || l.released) return
    const t = setTimeout(() => void runControl(l), 150)
    return () => clearTimeout(t)
  })
</script>

{#snippet more(n: number)}
  {#if n > MAX}<p class="hint">{T('Pokazano {0} z {1}.', MAX, n)}</p>{/if}
{/snippet}

<section aria-label={T('Kontrola przed oddaniem pliku')}>
  <h3>
    {T('Kontrola przed oddaniem pliku')}
    {#if report}
      {#if total}<span class="b warning">{T('{0} uwag', num(total))}</span>{:else}<span class="b ok">{T('bez uwag')}</span>{/if}
    {/if}
  </h3>
  {#if !report}
    <button class="primary" disabled={busy || layer.status !== 'ready'} onclick={() => act(() => runControl(layer))}>
      <Icon name="search" /> {busy ? T('Sprawdzanie…') : T('Sprawdź plik')}
    </button>
    <p class="hint">{T('Łuki i okręgi w geometrii, rzędne GESUT bez obiektu oraz pole powierzchni zabudowy inne niż pole konturu budynku.')}</p>
  {:else}
    {#if report.arcs.length}
      <h4>{T('Łuki i okręgi')} <span class="n">{num(report.arcs.length)}</span></h4>
      <p class="hint">{T('Łuki: {0}, okręgi: {1}. Rozporządzenia ich nie zabraniają, ale część programów ich nie czyta.', num(sum(1)), num(sum(2)))}</p>
      <div class="row">
        <label title={T('Największa odległość łamanej od łuku. Punkty łuku z pliku zostają wierzchołkami.')}>
          {T('odchyłka')}
          <input type="number" min="0.001" max="1" step="0.005" bind:value={tolerance} /> m
        </label>
        <button disabled={busy || !(tolerance >= 0.001 && tolerance <= 1)} onclick={() => act(() => straightenArcs(layer, report.arcs.map((a) => a[0]), tolerance))}>{T('Zamień wszystkie na łamane')}</button>
      </div>
      <ul>
        {#each report.arcs.slice(0, MAX) as [i, a, c] (i)}
          <li>
            <button class="go" onclick={() => onfocus(layer, i)}>{name(i)}: {[a && T('łuki: {0}', a), c && T('okręgi: {0}', c)].filter(Boolean).join(', ')}</button>
            <button disabled={busy || !(tolerance >= 0.001 && tolerance <= 1)} onclick={() => act(() => straightenArcs(layer, [i], tolerance))}>{T('Zamień')}</button>
          </li>
        {/each}
      </ul>
      {@render more(report.arcs.length)}
    {/if}

    {#if report.heights.length}
      <h4>{T('Rzędne bez obiektu')} <span class="n">{T('{0} z {1}', num(report.heights.length), num(report.checked.heights))}</span></h4>
      <p class="hint">{T('Żaden obiekt nie wskazuje na te rzędne (rzednaObiektu). Do wyboru są obiekty do 10 m, od najbliższego.')}</p>
      <ul>
        {#each report.heights.slice(0, MAX) as h (h.i)}
          <li>
            <button class="go" onclick={() => onfocus(layer, h.i)}>{name(h.i)}</button>
            {#if h.near.length}
              <select aria-label={T('Obiekt dla rzędnej {0}', layer.index?.label[h.i] ?? '')} value={chosen[h.i] ?? h.near[0][0]} onchange={(e) => (chosen[h.i] = Number(e.currentTarget.value))}>
                {#each h.near as [o, d] (o)}
                  <option value={o}>{d.toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m · {name(o)}</option>
                {/each}
              </select>
              <button title={T('Pokaż wybrany obiekt na mapie')} aria-label={T('Pokaż wybrany obiekt na mapie')} onclick={() => onfocus(layer, chosen[h.i] ?? h.near[0][0])}><Icon name="search" /></button>
              <button disabled={busy} onclick={() => act(() => linkHeight(layer, h.i, chosen[h.i] ?? h.near[0][0]))}>{T('Powiąż')}</button>
            {:else}
              <span class="hint">{T('brak obiektu w promieniu 10 m')}</span>
            {/if}
          </li>
        {/each}
      </ul>
      {@render more(report.heights.length)}
    {/if}

    {#if report.areas.length}
      <h4>{T('Pole powierzchni zabudowy')} <span class="n">{T('{0} z {1}', num(report.areas.length), num(report.checked.buildings))}</span></h4>
      <p class="hint">{T('Brak wartości albo różnica od pola konturu ponad 1 m² i 2%. Przy filarach i nawisach różnica bywa prawidłowa, ocenia ją geodeta.')}</p>
      <ul>
        {#each report.areas.slice(0, MAX) as [i, was, own] (i)}
          <li>
            <button class="go" onclick={() => onfocus(layer, i)}>{layer.index?.label[i] || i + 1}: {was ? T('{0} m², kontur {1} m²', was, own) : T('brak, kontur {0} m²', own)}</button>
            <button disabled={busy} onclick={() => act(async () => { if (await setGmlProperty(layer, i, 'powZabudowy', own)) layer.attrRev++ })}>{T('Wpisz {0}', own)}</button>
          </li>
        {/each}
      </ul>
      {@render more(report.areas.length)}
    {/if}

    {#if !total}
      <p class="hint">{T('Sprawdzono obiektów: {0}, w tym rzędnych GESUT: {1} i budynków: {2}.', num(report.checked.objects), num(report.checked.heights), num(report.checked.buildings))}</p>
    {/if}
    <button class="link" onclick={() => controls.delete(layer.id)}>{T('wyczyść')}</button>
  {/if}
</section>

<style>
  h3,
  h4 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 8px;
    font-size: 0.86rem;
  }
  h4 {
    margin: 12px 0 4px;
    font-size: 0.82rem;
  }
  .b {
    padding: 1px 8px;
    border-radius: 999px;
    font-size: 0.7rem;
    font-weight: 600;
  }
  .b.warning {
    background: color-mix(in srgb, var(--accent) 25%, transparent);
    color: var(--accent);
  }
  .b.ok {
    background: color-mix(in srgb, var(--ok) 22%, transparent);
    color: var(--ok);
  }
  .n {
    font-weight: 400;
    font-variant-numeric: tabular-nums;
    color: var(--ink-soft);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .row label {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 0.8rem;
    color: var(--ink-soft);
  }
  .row button {
    padding: 4px 10px;
    font-size: 0.8rem;
  }
  .row input {
    width: 72px;
    padding: 4px 6px;
  }
  ul {
    max-height: 260px;
    margin: 6px 0;
    padding: 0;
    overflow: auto;
    list-style: none;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 6px;
    padding: 2px 0;
    border-left: 3px solid #f59e0b;
  }
  li button {
    padding: 3px 8px;
    font-size: 0.78rem;
  }
  li .go {
    flex: 1 1 150px;
    min-width: 0;
    border: none;
    white-space: normal;
    background: none;
    font-size: 0.82rem;
    text-align: left;
    overflow-wrap: anywhere;
  }
  li select {
    flex: 1 1 150px;
    margin-left: 6px;
    min-width: 0;
    padding: 3px 6px;
    font-size: 0.78rem;
  }
  .link {
    padding: 0 4px;
    border: none;
    background: none;
    color: var(--accent);
    text-decoration: underline;
    font-size: 0.8rem;
  }
</style>
