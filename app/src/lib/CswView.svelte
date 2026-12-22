<script lang="ts">
  // Katalog CSW: wyszukiwanie rekordów metadanych; odnośniki do usług otwierają się w tym samym oknie.
  import { LOCALE, T } from './i18n'
  import { onMount } from 'svelte'
  import type { AutoKind } from './ogc'
  import { openExternal } from './portals.svelte'
  import { notify } from './project.svelte'
  import { searchCsw, type CswLink, type CswRecord, type LinkKind } from './sources'

  let { url, title, onopen }: { url: string; title: string; onopen: (url: string, kind: AutoKind | 'auto') => void } = $props()

  let query = $state('')
  let servicesOnly = $state(true)
  let busy = $state(false)
  let error = $state('')
  let records = $state<CswRecord[]>([])
  let total = $state(0)
  let next = $state(0)
  let unfiltered = $state(false)

  async function run(start = 1) {
    busy = true
    error = ''
    try {
      const r = await searchCsw(url, query, servicesOnly, start)
      records = start === 1 ? r.records : [...records, ...r.records]
      total = r.total
      next = r.next && r.next <= r.total ? r.next : 0
      unfiltered = !!r.unfiltered
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      busy = false
    }
  }
  onMount(() => run())

  const OPENABLE: Partial<Record<LinkKind, AutoKind | 'auto'>> = {
    WMS: 'wms',
    WMTS: 'wmts',
    WFS: 'wfs',
    'OGC API': 'oapif',
    ATOM: 'atom',
    CSW: 'csw',
    WCS: 'wcs',
    XYZ: 'xyz',
  }

  function follow(l: CswLink) {
    const k = OPENABLE[l.kind]
    if (k) onopen(l.url, k)
    else openExternal(l.url).catch((e: Error) => notify(e.message, 'error'))
  }
  const host = (u: string) => {
    try {
      return new URL(u).host
    } catch {
      return u
    }
  }
</script>

<section class="csw" aria-labelledby="csw-title">
  <h3 id="csw-title">{title} <small>{T('katalog CSW')}</small></h3>
  <form
    class="row"
    onsubmit={(e) => {
      e.preventDefault()
      run()
    }}
  >
    <input type="search" bind:value={query} placeholder={T('Szukaj, np. ortofotomapa, EGiB, nazwa powiatu')} aria-label={T('Szukaj w katalogu')} />
    <label class="check"><input type="checkbox" bind:checked={servicesOnly} /> {T('tylko usługi')}</label>
    <button class="primary" type="submit" disabled={busy}>{busy ? T('Szukanie…') : T('Szukaj')}</button>
  </form>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if !busy || records.length}
    <p class="hint">
      {T('Znaleziono: {0}{1}.{2}', total.toLocaleString(LOCALE), records.length < total ? T(', pokazano {0}', records.length) : '', unfiltered
        ? ' ' + T('Katalog nie filtruje po rodzaju, więc są wszystkie rekordy.')
        : '')}
    </p>
  {/if}
  <ul>
    {#each records as r, i (r.id || i)}
      <li>
        <div class="t">{r.title || T('(bez tytułu)')}</div>
        <div class="s">{[r.organisation, r.type].filter(Boolean).join(' · ')}</div>
        {#if r.abstract}<div class="a">{r.abstract}</div>{/if}
        {#if r.links.length}
          <div class="btns">
            {#each [...r.links].sort((a, b) => Number(!!OPENABLE[b.kind]) - Number(!!OPENABLE[a.kind])).slice(0, 8) as l (l.url)}
              <button class:primary={!!OPENABLE[l.kind]} onclick={() => follow(l)} title={l.url}>
                {l.kind === 'WWW' ? T('Strona') : l.kind} <span class="h">{host(l.url)}</span>
              </button>
            {/each}
          </div>
        {/if}
      </li>
    {/each}
  </ul>
  {#if next}<button onclick={() => run(next)} disabled={busy}>{T('Pokaż kolejne')}</button>{/if}
</section>

<style>
  .csw {
    display: grid;
    gap: 8px;
  }
  h3 {
    margin: 0;
    font-size: 1rem;
  }
  h3 small {
    color: var(--ink-soft);
    font-weight: 400;
  }
  .row {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }
  .row input[type='search'] {
    flex: 1;
    min-width: 12rem;
  }
  .check {
    display: flex;
    gap: 6px;
    align-items: center;
    font-size: 0.85rem;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 6px;
    max-height: 45vh;
    overflow: auto;
  }
  li {
    padding: 7px 10px;
    border: 1px solid var(--field-edge);
    border-radius: 10px;
    display: grid;
    gap: 3px;
  }
  .t {
    font-weight: 600;
    font-size: 0.88rem;
  }
  .s {
    font-size: 0.76rem;
    color: var(--ink-soft);
  }
  .a {
    font-size: 0.78rem;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .btns {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .btns button {
    padding: 3px 9px;
    font-size: 0.78rem;
    border-radius: 8px;
  }
  .h {
    font-weight: 400;
    opacity: 0.8;
  }
</style>
