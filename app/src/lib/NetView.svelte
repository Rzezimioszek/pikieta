<script lang="ts">
  import Icon from './Icon.svelte'
  import { saveText, type FileType } from './files.svelte'
  import {
    clearNetLog,
    maskUrl,
    nativeHttp,
    NET_KIND_LABEL,
    netEntries,
    netLog,
    netLogJson,
    request,
    type NetEntry,
    type NetKind,
  } from './net.svelte'
  import { notify } from './project.svelte'

  const JSON_FILE: FileType = { name: 'Dziennik JSON', extensions: ['json'], mime: 'application/json' }
  const MAX_SHOWN = 30_000

  let kind = $state<'' | NetKind>('')
  let onlyErrors = $state(false)
  let selectedId = $state<number | null>(null)
  let checking = $state(false)

  const all = $derived.by(() => {
    void netLog.rev
    // Kopie: wpisy zmieniają się w miejscu (stan, czas), a widok porównuje obiekty.
    return netEntries().map((e) => ({ ...e }))
  })
  const services = $derived([...new Set(all.map((e) => e.service))].sort((a, b) => a.localeCompare(b, 'pl')))
  const shown = $derived(
    all.filter(
      (e) => (!netLog.service || e.service === netLog.service) && (!kind || e.kind === kind) && (!onlyErrors || e.state === 'error'),
    ),
  )
  const selected = $derived(all.find((e) => e.id === selectedId) ?? null)

  const time = (t: number) => new Date(t).toLocaleTimeString('pl-PL')
  const ms = (v?: number) => (v === undefined ? '' : v < 1000 ? `${Math.round(v)} ms` : `${(v / 1000).toFixed(1)} s`)
  const size = (b?: number) =>
    b === undefined ? '' : b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} kB` : `${(b / 1048576).toFixed(1)} MB`

  function stateText(e: NetEntry): string {
    if (e.kind === 'tile' && e.count !== undefined) {
      return `${e.count} wczytanych${e.failed ? `, ${e.failed} z błędem` : ''}`
    }
    if (e.state === 'pending') return 'w toku…'
    if (e.state === 'aborted') return 'przerwane'
    if (e.status !== undefined) return e.state === 'error' ? `błąd · HTTP ${e.status}` : `HTTP ${e.status}`
    return e.state === 'error' ? 'błąd' : 'wczytane'
  }

  /** Parametry zapytania (np. LAYERS, CRS, BBOX) do przejrzenia bez czytania całego adresu. */
  function params(url: string): [string, string][] {
    try {
      const u = new URL(maskUrl(url))
      return [...u.searchParams.entries()]
    } catch {
      return []
    }
  }
  const base = (url: string) => {
    try {
      const u = new URL(url)
      return `${u.origin}${u.pathname}`
    } catch {
      return url
    }
  }

  /** Treść do podglądu: XML z wcięciami, JSON sformatowany, reszta bez zmian. */
  function pretty(e: NetEntry): string {
    const t = e.body ?? ''
    if (!t) return ''
    if (/json/.test(e.contentType ?? '') || /^\s*[[{]/.test(t)) {
      try {
        return JSON.stringify(JSON.parse(t), null, 2).slice(0, MAX_SHOWN)
      } catch {
        /* nie JSON */
      }
    }
    if (/^\s*</.test(t) && t.length < 400_000 && !/\n\s+</.test(t.slice(0, 2000))) {
      let depth = 0
      return t
        .replace(/>\s*</g, '>\n<')
        .split('\n')
        .map((line) => {
          if (/^<\//.test(line)) depth = Math.max(0, depth - 1)
          const out = '  '.repeat(depth) + line
          if (/^<[^!?/][^>]*[^/]>$/.test(line) && !/<\/[^>]+>$/.test(line)) depth++
          return out
        })
        .join('\n')
        .slice(0, MAX_SHOWN)
    }
    return t.slice(0, MAX_SHOWN)
  }

  const isImage = (e: NetEntry) => (e.kind === 'map' || e.kind === 'tile') && e.state === 'ok' && !!e.url

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      notify('Skopiowano adres.')
    } catch {
      notify('Nie udało się skopiować do schowka.', 'error')
    }
  }

  /** Wysyła to samo zapytanie jeszcze raz i czyta odpowiedź (też dla obrazów z błędem). */
  async function check(e: NetEntry) {
    checking = true
    try {
      await request(e.url, { kind: e.kind, service: e.service })
      selectedId = netEntries()[0]?.id ?? null
    } catch {
      selectedId = netEntries()[0]?.id ?? null
    } finally {
      checking = false
    }
  }

  async function exportLog() {
    const name = await saveText('pikieta-dziennik-uslug.json', netLogJson(), JSON_FILE)
    if (name) notify(`Zapisano dziennik do ${name}.`)
  }
</script>

<div class="calc net">
  <div class="actions start">
    <div class="group">
      <label class="field">
        <span>Usługa</span>
        <select bind:value={netLog.service}>
          <option value="">wszystkie</option>
          {#each services as s (s)}<option value={s}>{s}</option>{/each}
        </select>
      </label>
      <label class="field">
        <span>Rodzaj</span>
        <select bind:value={kind}>
          <option value="">wszystkie</option>
          {#each Object.entries(NET_KIND_LABEL) as [k, label] (k)}<option value={k}>{label}</option>{/each}
        </select>
      </label>
      <label class="check"><input type="checkbox" bind:checked={onlyErrors} /> Tylko błędy ({netLog.errors})</label>
    </div>
    <div class="group">
      <button onclick={() => (netLog.paused = !netLog.paused)} aria-pressed={netLog.paused}>
        {netLog.paused ? 'Wznów zapis' : 'Wstrzymaj zapis'}
      </button>
      <button onclick={exportLog} disabled={all.length === 0}><Icon name="download" /> Zapisz</button>
      <button
        onclick={() => {
          clearNetLog()
          selectedId = null
        }}
        disabled={all.length === 0}><Icon name="trash" /> Wyczyść</button
      >
    </div>
  </div>

  <p class="hint">
    {#if nativeHttp}
      Opisy usług, obiekty i informacje o obiektach pobiera aplikacja, więc ograniczenia CORS ich nie dotyczą. Obrazy i
      kafle ładuje okno mapy.
    {:else}
      Wersja przeglądarkowa: usługi bez nagłówka CORS odpowiadają tylko obrazem, a ich odpowiedzi tekstowych nie da się
      odczytać. W aplikacji na komputer to ograniczenie nie obowiązuje.
    {/if}
    Dziennik obejmuje ostatnie 500 zapytań i nie trafia do projektu; klucze w adresach są ukryte.
  </p>

  {#if all.length === 0}
    <p class="hint">Brak zapytań. Włącz nakładkę z usługi albo dodaj usługę z adresu, a zapytania pojawią się tutaj.</p>
  {:else}
    <div class="list" role="listbox" aria-label="Zapytania do usług">
      <table>
        <thead>
          <tr><th>Czas</th><th>Usługa</th><th>Rodzaj</th><th>Stan</th><th class="r">Trwało</th><th class="r">Rozmiar</th></tr>
        </thead>
        <tbody>
          {#each shown as e (e.id)}
            <tr
              class:err={e.state === 'error' || !!e.failed}
              class:sel={e.id === selectedId}
              role="option"
              aria-selected={e.id === selectedId}
              tabindex="0"
              onclick={() => (selectedId = e.id)}
              onkeydown={(ev) => ev.key === 'Enter' && (selectedId = e.id)}
            >
              <td>{time(e.started)}</td>
              <td class="svc" title={e.service}>{e.service}</td>
              <td>{NET_KIND_LABEL[e.kind]}</td>
              <td>{stateText(e)}</td>
              <td class="r">{ms(e.ms)}</td>
              <td class="r">{size(e.bytes)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
      {#if shown.length === 0}<p class="hint">Żadne zapytanie nie pasuje do filtrów.</p>{/if}
    </div>
  {/if}

  {#if selected}
    {@const e = selected}
    <section class="details" aria-label="Szczegóły zapytania">
      <h3>{NET_KIND_LABEL[e.kind]} · {e.service}</h3>
      {#if e.diagnosis && (e.state === 'error' || e.state === 'aborted')}
        <p class="diag" role="status">{e.diagnosis}</p>
      {/if}
      {#if e.url}
        <div class="url">
          <code>{maskUrl(e.url)}</code>
          <div class="group">
            <button onclick={() => copy(e.url)}>Kopiuj adres</button>
            {#if !nativeHttp}<a class="button" href={e.url} target="_blank" rel="noopener noreferrer">Otwórz</a>{/if}
            <button onclick={() => check(e)} disabled={checking}>
              {e.state === 'error' && e.body === undefined ? 'Sprawdź odpowiedź' : 'Powtórz zapytanie'}
            </button>
          </div>
        </div>
        <dl>
          <dt>Adres usługi</dt>
          <dd>{base(e.url)}</dd>
          <dt>Metoda</dt>
          <dd>{e.method}{e.native ? ' · wysłane przez aplikację' : ' · wysłane przez przeglądarkę'}</dd>
          {#if e.contentType}<dt>Typ treści</dt><dd>{e.contentType}</dd>{/if}
          {#each params(e.url) as [k, v], i (i)}<dt>{k}</dt><dd>{v}</dd>{/each}
        </dl>
      {/if}
      {#if isImage(e)}
        <img class="preview" src={e.url} alt="Obraz zwrócony przez usługę" loading="lazy" />
      {/if}
      {#if e.body}
        <details open={e.state === 'error'}>
          <summary>Treść odpowiedzi{e.truncated ? ' (początek)' : ''}</summary>
          <pre>{pretty(e)}</pre>
        </details>
      {/if}
      {#if e.headers?.length}
        <details>
          <summary>Nagłówki odpowiedzi</summary>
          <dl>{#each e.headers as [k, v], i (i)}<dt>{k}</dt><dd>{v}</dd>{/each}</dl>
        </details>
      {/if}
    </section>
  {/if}
</div>

<style>
  .group {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 8px;
  }
  .field {
    display: grid;
    gap: 2px;
    font-size: 0.8rem;
  }
  .field select {
    max-width: 14rem;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.85rem;
    padding-bottom: 6px;
  }
  .list {
    max-height: 38vh;
    overflow: auto;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
    background: var(--table-bg);
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
  }
  th {
    position: sticky;
    top: 0;
    background: var(--table-head);
    text-align: left;
    font-weight: 600;
    padding: 4px 8px;
  }
  td {
    padding: 3px 8px;
    border-top: 1px solid var(--grid-line);
    white-space: nowrap;
  }
  .r {
    text-align: right;
  }
  td.svc {
    max-width: 14rem;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  tr {
    cursor: pointer;
  }
  tr:hover td {
    background: var(--table-stripe);
  }
  tr.sel td {
    background: var(--select-bg);
  }
  tr.err td {
    color: var(--danger);
  }
  .details {
    display: grid;
    gap: 8px;
    min-width: 0;
  }
  h3 {
    margin: 4px 0 0;
    font-size: 0.95rem;
  }
  .diag {
    margin: 0;
    padding: 8px 10px;
    border-left: 3px solid var(--danger);
    border-radius: 6px;
    background: color-mix(in srgb, var(--danger) 10%, transparent);
  }
  .url {
    display: grid;
    gap: 6px;
  }
  code {
    font-size: 0.78rem;
    word-break: break-all;
    padding: 6px 8px;
    border-radius: 8px;
    background: var(--field-bg);
    border: 1px solid var(--field-edge);
  }
  a.button {
    display: inline-flex;
    align-items: center;
    padding: 6px 12px;
    border-radius: 10px;
    border: 1px solid var(--control-edge);
    color: inherit;
    text-decoration: none;
  }
  dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 2px 12px;
    margin: 0;
    font-size: 0.8rem;
  }
  dt {
    color: var(--ink-soft);
  }
  dd {
    margin: 0;
    word-break: break-all;
  }
  .preview {
    max-width: 100%;
    max-height: 260px;
    justify-self: start;
    border: 1px solid var(--field-edge);
    border-radius: 8px;
    background: repeating-conic-gradient(#ddd 0 25%, #fff 0 50%) 0 0 / 16px 16px;
  }
  details summary {
    cursor: pointer;
    font-size: 0.85rem;
  }
  pre {
    margin: 6px 0 0;
    max-height: 40vh;
    overflow: auto;
    font-size: 0.75rem;
    padding: 8px;
    border-radius: 8px;
    background: var(--field-bg);
    border: 1px solid var(--field-edge);
    white-space: pre-wrap;
    word-break: break-all;
  }
</style>
