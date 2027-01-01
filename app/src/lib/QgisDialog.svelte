<script lang="ts">
  // Otwieranie projektu QGIS: lista warstw z tym, skąd są dane i czego brakuje, a po wczytaniu lista różnic.
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import { qgis } from './qgisdraft.svelte'
  import { fileName, readQgis, type QLayer, type QProject } from './qgisproject'
  import { findFiles, loadedAny, loadQgis, pickData, usesPaths, type Found, type Report } from './qgisload.svelte'
  import type { NamedFile } from './gml-engine'
  import { KIND_LABEL } from './services'

  let dialog = $state<HTMLDialogElement>()
  let p = $state.raw<QProject | null>(null)
  let error = $state('')
  let found = $state.raw(new Map<string, Found>())
  let chosen = $state<string[]>([])
  let given: (NamedFile & { path?: string })[] = []
  let busy = $state('')
  let report = $state.raw<Report | null>(null)
  const taken = loadedAny()
  let replace = $state(!taken)
  const draft = $derived(qgis.draft)

  $effect(() => {
    if (draft && dialog && !dialog.open) dialog.showModal()
  })
  $effect(() => {
    if (!draft) return
    given = [...draft.files]
    readQgis(draft.name, draft.data).then(
      async (r) => {
        p = r
        await search()
      },
      (e) => (error = e instanceof Error ? e.message : String(e)),
    )
  })

  const ready = (l: QLayer, f = found) => (l.source.kind === 'file' ? !!f.get(l.id) : l.source.kind === 'service')
  async function search() {
    if (!p || !draft) return
    const was = found
    found = await findFiles(p.layers, draft.path, given)
    // Zaznaczone jest wszystko, co da się wczytać; własne odznaczenia zostają.
    chosen = p.layers.filter((l) => ready(l) && (!ready(l, was) || was.size === 0 || chosen.includes(l.id))).map((l) => l.id)
  }
  async function add(folder: boolean) {
    given = [...given, ...(await pickData(folder))]
    await search()
  }
  async function load() {
    if (!p || !draft) return
    busy = T('Wczytywanie…')
    try {
      report = await loadQgis(p, draft.name, new Set(chosen), found, { replace, progress: (t) => (busy = t) })
      if (report && !report.notes.length) close()
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      busy = ''
    }
  }
  const close = () => (qgis.draft = null)
  const missing = $derived(p?.layers.filter((l) => l.source.kind === 'file' && !found.get(l.id)) ?? [])
  function where(l: QLayer): string {
    const s = l.source
    if (s.kind === 'none') return s.why
    if (s.kind === 'service') return `${KIND_LABEL[s.service]} · ${new URL(s.url.replace(/\{[^}]+\}/g, '0')).hostname}`
    return fileName(s.path) + (s.table && !fileName(s.path).startsWith(`${s.table}.`) ? ` · ${s.table}` : '') + (found.get(l.id) ? '' : ` · ${T('brak pliku')}`)
  }
</script>

<dialog bind:this={dialog} aria-labelledby="qgis-title" onclose={close} oncancel={(e) => busy && e.preventDefault()}>
  <h2 id="qgis-title"><Icon name="layers" /> {draft?.name}</h2>
  {#if error}
    <p class="error" role="alert">{error}</p>
    <div class="actions"><button onclick={close}>{T('Zamknij')}</button></div>
  {:else if report}
    <p>{T('Warstwy na mapie: {0}. Poniżej to, co wygląda inaczej niż w QGIS albo czego nie przeniesiono.', report.done)}</p>
    <ul class="list notes">
      {#each report.notes as n, i (i)}
        <li><b>{n.layer}</b>{#each n.text as t, k (k)}<span>{t}</span>{/each}</li>
      {/each}
    </ul>
    <div class="actions"><button class="primary" onclick={close}>{T('Zamknij')}</button></div>
  {:else if p}
    <p class="hint">{T('Projekt QGIS {0}, układ {1}. Pikieta przeniesie warstwy, ich wygląd, filtry, kolejność i grupy. Pliku QGIS nie zmienia.', p.version, p.crs ?? T('nieznany'))}</p>
    <div class="list" role="group" aria-label={T('Warstwy')}>
      {#each p.layers as l (l.id)}
        <label class:off={!ready(l)}>
          <input type="checkbox" value={l.id} bind:group={chosen} disabled={!ready(l) || !!busy} />
          <span class="t">{l.name}</span>
          <small>{where(l)}</small>
        </label>
      {/each}
    </div>
    {#if missing.length}
      <p class="warn">
        {usesPaths() ? T('Brakuje plików: {0}. Wskaż je, jeśli są w innym miejscu.', missing.length) : T('Przeglądarka nie widzi plików obok projektu (brakuje: {0}). Wskaż folder z danymi albo same pliki; zostają na tym urządzeniu.', missing.length)}
      </p>
      <div class="actions start">
        {#if !usesPaths()}<button disabled={!!busy} onclick={() => add(true)}><Icon name="folder" size={16} /> {T('Wskaż folder')}</button>{/if}
        <button disabled={!!busy} onclick={() => add(false)}><Icon name="upload" size={16} /> {T('Wskaż pliki')}</button>
      </div>
    {/if}
    {#if taken}
      <div class="how" role="radiogroup" aria-label={T('Bieżący projekt')}>
        <label><input type="radio" name="qgis-how" checked={!replace} onchange={() => (replace = false)} /> {T('Dodaj do bieżącego projektu')}</label>
        <label><input type="radio" name="qgis-how" checked={replace} onchange={() => (replace = true)} /> {T('Zastąp bieżący projekt')}</label>
      </div>
    {/if}
    <div class="actions">
      <span class="busy" role="status">{busy}</span>
      <button disabled={!!busy} onclick={close}>{T('Anuluj')}</button>
      <button class="primary" disabled={!chosen.length || !!busy} onclick={load}><Icon name="upload" /> {T('Wczytaj ({0})', chosen.length)}</button>
    </div>
  {:else}
    <p class="hint">{T('Czytam projekt…')}</p>
  {/if}
</dialog>

<style>
  dialog {
    width: min(560px, calc(100vw - 32px));
    border: 1px solid var(--field-edge);
    border-radius: 18px;
    margin: auto;
    padding: 16px 18px;
    background: var(--menu-bg);
    color: var(--ink);
  }
  h2 {
    display: flex;
    gap: 8px;
    align-items: center;
    margin: 0 0 6px;
    font-size: 1.05rem;
    overflow-wrap: anywhere;
  }
  p {
    margin: 6px 0;
    font-size: 0.88rem;
  }
  .list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
    max-height: 42vh;
    overflow: auto;
    margin: 8px 0;
    padding: 0;
    list-style: none;
  }
  .list label {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    column-gap: 8px;
    padding: 6px 8px;
    border: 1px solid var(--field-edge);
    border-radius: 10px;
  }
  .list label.off .t {
    color: var(--ink-soft);
  }
  .list small {
    grid-column: 2;
    color: var(--ink-soft);
    overflow-wrap: anywhere;
  }
  .t {
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .notes li {
    display: grid;
    gap: 2px;
    padding: 6px 8px;
    border: 1px solid var(--field-edge);
    border-radius: 10px;
    font-size: 0.85rem;
    overflow-wrap: anywhere;
  }
  .how {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 16px;
    font-size: 0.88rem;
  }
  .warn,
  .error {
    color: var(--danger);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    align-items: center;
    gap: 8px;
    margin-top: 10px;
  }
  .start {
    justify-content: flex-start;
    margin-top: 0;
  }
  .busy {
    flex: 1;
    min-width: 0;
    font-size: 0.82rem;
    color: var(--ink-soft);
  }
</style>
