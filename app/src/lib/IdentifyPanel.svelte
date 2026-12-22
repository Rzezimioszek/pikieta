<script lang="ts">
  // Informacje o obiektach nakładek w klikniętym miejscu (GetFeatureInfo, WFS, OGC API Features).
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import { identify } from './layers.svelte'

  let { onclose }: { onclose: () => void } = $props()

  const fmt = (v: number) => v.toFixed(2)
  const found = $derived(identify.items.filter((i) => i.state !== 'empty'))
  const loading = $derived(identify.items.some((i) => i.state === 'loading'))
</script>

<section class="identify" aria-labelledby="identify-title" aria-busy={loading}>
  <header>
    <h2 id="identify-title"><Icon name="search" size={16} /> {T('Informacje o obiektach')}</h2>
    <button class="ib" title={T('Zamknij')} aria-label={T('Zamknij informacje o obiektach')} onclick={onclose}><Icon name="x" size={16} /></button>
  </header>
  {#if identify.at}
    <p class="at">X {fmt(identify.at.x)} · Y {fmt(identify.at.y)}</p>
  {/if}

  <div class="list" role="status" aria-live="polite">
    {#each found as item (item.id)}
      <section class="layer">
        <h3>{item.label}{#if item.source}<small> · {item.source}</small>{/if}</h3>
        {#if item.state === 'loading'}
          <p class="muted">{T('wczytywanie…')}</p>
        {:else if item.state === 'error'}
          <p class="err">{item.error}</p>
        {:else}
          {#each item.features as f, i (i)}
            <details open={item.features.length <= 3}>
              <summary>{f.title}</summary>
              <table>
                <tbody>
                  {#each f.props as [k, v] (k)}<tr><th scope="row">{k}</th><td>{v}</td></tr>{/each}
                </tbody>
              </table>
            </details>
          {/each}
          {#if item.text}<pre>{item.text}</pre>{/if}
          {#if item.html}
            <iframe title={T('Odpowiedź usługi: {0}', item.label)} sandbox="" srcdoc={item.html}></iframe>
          {:else if item.htmlUrl}
            <iframe title={T('Odpowiedź usługi: {0}', item.label)} sandbox="" src={item.htmlUrl}></iframe>
            <p class="muted">{T('Serwer nie zezwala na odczyt danych, więc pokazuję jego odpowiedź w oryginalnej postaci.')}</p>
          {/if}
        {/if}
      </section>
    {/each}
    {#if !loading && !found.length}
      <p class="muted">{T('W tym miejscu nakładki nie mają obiektów. Kliknij dokładniej albo przybliż mapę.')}</p>
    {/if}
  </div>
</section>

<style>
  .identify {
    display: grid;
    grid-template-rows: auto auto 1fr;
    gap: 6px;
    width: min(360px, 100%);
    max-height: 100%;
    padding: 12px;
    border-radius: 16px;
    border: 1px solid var(--field-edge);
    background: var(--menu-bg);
    box-shadow: 0 8px 24px rgb(15 23 42 / 0.25);
    color: var(--ink);
    font-size: 0.84rem;
  }
  header {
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
    min-height: 0;
    overflow: auto;
  }
  .layer {
    display: grid;
    gap: 4px;
    padding-top: 8px;
    border-top: 1px solid var(--field-edge);
  }
  h3 {
    margin: 0;
    font-size: 0.86rem;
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
