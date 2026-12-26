<script lang="ts">
  // Informacje o obiektach nakładek w klikniętym miejscu (GetFeatureInfo, WFS, OGC API Features).
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import { identify } from './layers.svelte'
  import LinkText from './LinkText.svelte'
  import { ui } from './project.svelte'
  import { gmlSelection } from './gml.svelte'
  import type { InfoFeature } from './identify'
  import { chooseFeature, chooseOverlay, pointGml, setInfoFormat, workspace } from './workspace.svelte'

  let { onclose }: { onclose: () => void } = $props()

  const SCOPES: [typeof ui.identify, string][] = [
    ['top', T('obiekty pod kursorem (lista, gdy jest ich kilka)')],
    ['visible', T('wszystkie widoczne warstwy')],
    ['all', T('wszystkie wczytane warstwy')],
    ['current', T('bieżąca warstwa')],
  ]
  const show = pointGml

  const fmt = (v: number) => v.toFixed(2)
  const chosen = (id: string) => ui.layers.find((l) => l.id === id)?.info ?? ''
  // Pusta odpowiedź w wybranym formacie zostaje na liście, żeby dało się wybrać inny.
  const found = $derived(identify.items.filter((i) => i.state !== 'empty' || (i.formats && chosen(i.id))))
  const loading = $derived(identify.items.some((i) => i.state === 'loading'))
  const count = $derived(found.reduce((s, i) => s + i.features.length, 0))
  const choosing = $derived(found.some((i) => i.choose))
  /** Obiekt z listy wyboru wyróżniony na mapie (bez przybliżania). */
  function hover(f: InfoFeature) {
    gmlSelection.clear()
    if (f.key) gmlSelection.add(f.key)
    workspace.map?.markOverlay(f.over ?? null)
  }
</script>

<section class="identify" aria-labelledby="identify-title" aria-busy={loading}>
  <header>
    <h2 id="identify-title"><Icon name="search" size={16} /> {choosing ? T('Który obiekt?') : T('Informacje o obiektach')}</h2>
    <button class="ib" title={T('Zamknij')} aria-label={T('Zamknij informacje o obiektach')} onclick={onclose}><Icon name="x" size={16} /></button>
  </header>
  {#if choosing}<p class="at">{T('W tym miejscu leży kilka obiektów. Wybierz, którego właściwości pokazać.')}</p>{/if}
  <label class="scope" title={T('Co pokazuje kliknięcie narzędziem „Atrybuty”')}>
    {T('Zakres')}
    <select bind:value={ui.identify}>{#each SCOPES as [k, l] (k)}<option value={k}>{l}</option>{/each}</select>
  </label>
  {#if identify.at}
    <p class="at">X {fmt(identify.at.x)} · Y {fmt(identify.at.y)}{#if count > 1} · {T('obiekty: {0}', count)}{/if}</p>
  {/if}

  <div class="list" role="status" aria-live="polite">
    {#each found as item (item.id)}
      <details class="layer" open>
        <summary class="lh">{item.label}{#if item.source}<small> · {item.source}</small>{/if}</summary>
        {#if (item.formats?.length ?? 0) > 1}
          <label class="scope" title={T('Format odpowiedzi serwera na GetFeatureInfo; wybór zapamiętuje się dla tej warstwy')}>
            {T('Format')}
            <select aria-label={T('Format odpowiedzi: {0}', item.label)} value={chosen(item.id)} onchange={(e) => setInfoFormat(item.id, e.currentTarget.value)}>
              <option value="">{chosen(item.id) || !item.format ? T('automatycznie') : T('automatycznie ({0})', item.format)}</option>
              {#each item.formats! as f (f)}<option value={f}>{f}</option>{/each}
            </select>
          </label>
        {/if}
        {#if item.state === 'loading'}
          <p class="muted">{T('wczytywanie…')}</p>
        {:else if item.state === 'error'}
          <p class="err">{item.error}</p>
        {:else if item.state === 'empty'}
          <p class="muted">{T('Serwer nie zwrócił obiektów w tym miejscu.')}</p>
        {:else if item.choose}
          <ul class="choose">
            {#each item.features as f (f.key ?? f.over?.id)}
              <li><button onclick={() => (f.key ? chooseFeature(f.key) : chooseOverlay(item.label, f))} onpointerenter={() => hover(f)} onfocus={() => hover(f)}><span>{f.title}</span><Icon name="chevronRight" size={14} /></button></li>
            {/each}
          </ul>
          {#if item.text}<p class="muted">{item.text}</p>{/if}
        {:else}
          {#each item.features as f, i (i)}
            <details open={count <= 3}>
              <summary>
                <span>{f.title}</span>
                {#if f.key}<button class="mini show" title={T('Zaznacz obiekt i przybliż mapę')} onclick={(e) => (e.preventDefault(), show(f.key!))}><Icon name="fit" size={13} /> {T('Pokaż')}</button>{/if}
              </summary>
              <table>
                <tbody>
                  {#each f.props as [k, v] (k)}<tr><th scope="row">{k}</th><td><LinkText text={v} /></td></tr>{/each}
                </tbody>
              </table>
            </details>
          {/each}
          {#if item.text}<pre><LinkText text={item.text} /></pre>{/if}
          {#if item.html}
            <iframe title={T('Odpowiedź usługi: {0}', item.label)} sandbox="allow-popups allow-popups-to-escape-sandbox" srcdoc={`<base target="_blank">${item.html}`}></iframe>
          {:else if item.htmlUrl}
            <iframe title={T('Odpowiedź usługi: {0}', item.label)} sandbox="allow-popups allow-popups-to-escape-sandbox" src={item.htmlUrl}></iframe>
            <p class="muted">{T('Serwer nie zezwala na odczyt danych, więc pokazuję jego odpowiedź w oryginalnej postaci.')}</p>
          {/if}
          {#if item.body && !item.text}
            <details class="raw"><summary>{T('Odpowiedź serwera')}</summary><pre>{item.body}</pre></details>
          {/if}
        {/if}
      </details>
    {/each}
    {#if !loading && !found.length}
      <p class="muted">{ui.identify === 'top' ? T('W tym miejscu nakładki nie mają obiektów. Kliknij dokładniej albo przybliż mapę.') : T('W tym miejscu nie ma obiektów. Kliknij dokładniej albo zmień zakres.')}</p>
    {/if}
  </div>
</section>

<style>
  .identify {
    /* Przewija się całość, a nie sama lista: w niskim panelu na listę nie zostałoby miejsca. */
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: min(360px, 100%);
    min-height: 0;
    max-height: 100%;
    overflow: auto;
    overscroll-behavior: contain;
    padding: 12px;
    border-radius: 16px;
    border: 1px solid var(--field-edge);
    background: var(--menu-bg);
    box-shadow: 0 8px 24px rgb(15 23 42 / 0.25);
    color: var(--ink);
    font-size: 0.84rem;
  }
  .identify > :global(*) {
    flex: none;
  }
  header {
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--surface);
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font-size: 0.98rem;
  }
  h2 :global(svg) {
    color: var(--accent);
  }
  .scope {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.78rem;
    color: var(--ink-soft);
  }
  .scope select {
    flex: 1;
    min-width: 0;
    padding: 3px 6px;
    font-size: 0.8rem;
  }
  .lh {
    font-size: 0.86rem;
    padding: 2px 0;
  }
  details.layer {
    border: 0;
    background: none;
  }
  summary {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  summary > span {
    flex: 1;
    min-width: 0;
  }
  .show {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 1px 7px;
    font-size: 0.72rem;
    font-weight: 500;
  }
  .at {
    margin: 0;
    font-size: 0.76rem;
    color: var(--ink-soft);
    font-variant-numeric: tabular-nums;
  }
  .list {
    display: grid;
    align-content: start;
    gap: 10px;
  }
  .layer {
    display: grid;
    padding-left: 0;
    gap: 4px;
    padding-top: 8px;
    border-top: 1px solid var(--field-edge);
  }
  small {
    font-weight: 400;
    color: var(--ink-soft);
  }
  details {
    border: 1px solid var(--field-edge);
    border-radius: 10px;
    background: var(--field-bg);
  }
  summary {
    padding: 5px 8px;
    font-weight: 600;
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.78rem;
  }
  th,
  td {
    padding: 3px 8px;
    border-top: 1px solid var(--field-edge);
    text-align: left;
    vertical-align: top;
    overflow-wrap: anywhere;
  }
  th {
    width: 40%;
    font-weight: 500;
    color: var(--ink-soft);
  }
  pre {
    margin: 0;
    padding: 6px 8px;
    max-height: 200px;
    overflow: auto;
    border-radius: 8px;
    background: var(--field-bg);
    font-size: 0.75rem;
    white-space: pre-wrap;
  }
  iframe {
    width: 100%;
    height: 200px;
    border: 1px solid var(--field-edge);
    border-radius: 8px;
    background: #fff;
  }
  .choose {
    display: grid;
    gap: 3px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .choose button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    width: 100%;
    padding: 6px 9px;
    border-radius: 9px;
    text-align: left;
    font-size: 0.8rem;
    font-weight: 500;
  }
  .choose span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .raw summary {
    font-weight: 500;
    font-size: 0.78rem;
  }
  .muted {
    margin: 0;
    color: var(--ink-soft);
  }
  .err {
    margin: 0;
    color: var(--danger);
  }
  :global(.phone) .identify {
    width: 100%;
    padding: 0 14px 12px;
    border: none;
    border-radius: 0;
    box-shadow: none;
  }
</style>
