<script lang="ts">
  // Kanał ATOM (usługa pobierania INSPIRE): zbiory danych i pliki; GML wczytywany jako warstwa.
  import { T } from './i18n'
  import { addLayer } from './gml.svelte'
  import Transfer from './Transfer.svelte'
  import { Transfer as Progress } from './progress.svelte'
  import { catalog } from './layers.svelte'
  import { request } from './net.svelte'
  import { openExternal } from './portals.svelte'
  import { notify } from './project.svelte'
  import { fetchAtom, fileName, isGmlFile, sizeText, type AtomFeed, type AtomLink } from './sources'

  let { feed }: { feed: AtomFeed } = $props()

  /** Kanały od usługi do bieżącego zbioru (powrót wstecz). */
  let stack = $state<AtomFeed[]>([])
  $effect(() => {
    stack = [feed]
  })
  const current = $derived(stack[stack.length - 1] ?? feed)
  let busy = $state('')
  let error = $state('')
  let filter = $state('')

  const entries = $derived(
    filter.trim()
      ? current.entries.filter((e) => `${e.title} ${e.summary}`.toLocaleLowerCase('pl').includes(filter.trim().toLocaleLowerCase('pl')))
      : current.entries,
  )

  async function openFeed(url: string) {
    busy = url
    error = ''
    try {
      stack = [...stack, await fetchAtom(url)]
      filter = ''
    } catch (e) {
      error = T('Nie udało się otworzyć kanału: {0}', e instanceof Error ? e.message : String(e))
    } finally {
      busy = ''
    }
  }

  const transfer = new Progress()
  let ctrl: AbortController | null = null
  async function load(l: AtomLink) {
    busy = l.href
    ctrl = new AbortController()
    transfer.start()
    error = ''
    try {
      const res = await request(l.href, { kind: 'features', service: `ATOM: ${current.title}`, signal: ctrl.signal, onprogress: transfer.receive })
      transfer.stop()
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      if (!/^\s*(<\?xml|<)/.test(res.text.slice(0, 200))) throw new Error(T('plik nie jest dokumentem XML (może archiwum ZIP: użyj „Pobierz”)'))
      catalog.tab = null
      await addLayer(fileName(l), { text: res.text })
    } catch (e) {
      if (ctrl.signal.aborted) error = T('Anulowano.')
      else error = T('Nie udało się wczytać pliku: {0}. Szczegóły w debugerze usług.', e instanceof Error ? e.message : String(e))
    } finally {
      busy = ''
      transfer.stop()
    }
  }

  const download = (l: AtomLink) => openExternal(l.href).catch((e: Error) => notify(e.message, 'error'))
</script>

<section class="atom" aria-labelledby="atom-title">
  <h3 id="atom-title">{current.title || T('Kanał ATOM')} <small>ATOM</small></h3>
  {#if stack.length > 1}
    <button class="link" onclick={() => (stack = stack.slice(0, -1))}>← {stack[stack.length - 2].title || 'wstecz'}</button>
  {/if}
  {#if current.subtitle}<p class="hint">{current.subtitle}</p>{/if}
  {#if current.entries.length > 8}
    <input class="filter" placeholder={T('Filtruj ({0} wpisów), np. nazwa gminy albo TERYT', current.entries.length)} aria-label={T('Filtruj wpisy')} bind:value={filter} />
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <ul>
    {#each entries.slice(0, 200) as e, i (i)}
      <li>
        <div class="t">{e.title}</div>
        {#if e.summary && e.summary !== e.title}<div class="s">{e.summary}</div>{/if}
        <div class="btns">
          {#if e.feed}
            <button onclick={() => openFeed(e.feed)} disabled={!!busy}>{busy === e.feed ? T('Otwieranie…') : T('Pliki zbioru')}</button>
          {/if}
          {#each e.files as l (l.href)}
            {#if isGmlFile(l) && busy === l.href && transfer.started}<button onclick={() => ctrl?.abort()}>{T('Anuluj')}</button>{/if}
            {#if isGmlFile(l)}
              <button class="primary" onclick={() => load(l)} disabled={!!busy} title={l.href}>
                {busy === l.href ? T('Wczytywanie…') : T('Wczytaj GML{0}', l.length ? ` (${sizeText(l.length)})` : '')}
              </button>
            {/if}
            <button onclick={() => download(l)} title={l.href}>{T('Pobierz {0}{1}', fileName(l), l.length ? ` · ${sizeText(l.length)}` : '')}</button>
          {/each}
        </div>
        {#if e.files.some((l) => l.href === busy)}<Transfer {transfer} />{/if}
      </li>
    {/each}
  </ul>
  {#if entries.length > 200}<p class="hint">{T('Pokazano 200 z {0}; użyj filtra.', entries.length)}</p>{/if}
</section>

<style>
  .atom {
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
    font-size: 0.78rem;
    color: var(--ink-soft);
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
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .link {
    justify-self: start;
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    text-decoration: underline;
    cursor: pointer;
  }
</style>
