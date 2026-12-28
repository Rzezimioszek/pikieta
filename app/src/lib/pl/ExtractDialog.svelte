<script lang="ts">
  // Wypis z pliku EGiB: podgląd wydruku, zakres danych i skala rysunku.
  import { crsLabel } from '../crs'
  import { printHtml, saveText } from '../files.svelte'
  import { engine } from '../gml-engine'
  import { T } from '../i18n'
  import Icon from '../Icon.svelte'
  import { notify } from '../project.svelte'
  import { extracting, MAX_PARCELS } from './extract.svelte'
  import { extractHtml, SCALES, type Extract, type ExtractOptions } from './wypis'

  let dialog = $state<HTMLDialogElement>()
  let data = $state.raw<Extract[]>([])
  let error = $state('')
  let busy = $state(false)
  const opts = $state({ owners: true, pesel: false, sketch: true, scale: 0 })

  $effect(() => {
    const job = extracting.job
    if (!dialog) return
    if (!job) return dialog.close()
    if (!dialog.open) dialog.showModal()
    let stale = false
    data = []
    error = ''
    busy = true
    const load = async () => {
      const out: Extract[] = []
      for (const n of job.list.slice(0, MAX_PARCELS)) {
        out.push(await engine.extract(job.layer.doc, n))
        if (stale) return
      }
      data = out
    }
    load()
      .catch((e) => !stale && (error = e instanceof Error ? e.message : String(e)))
      .finally(() => !stale && (busy = false))
    return () => (stale = true)
  })
  const full = $derived<ExtractOptions>({
    ...opts,
    source: extracting.job?.layer.name ?? '',
    crs: extracting.job?.layer.epsg ? crsLabel(`EPSG:${extracting.job.layer.epsg}`) : '',
    date: new Date(),
  })
  const html = $derived(data.length ? extractHtml(data, full) : '')
  async function save() {
    const name = data.length === 1 ? `dzialka_${data[0].id.replace(/[^\w.]+/g, '_')}.html` : 'dzialki.html'
    const saved = await saveText(name, html, { name: 'HTML', extensions: ['html'], mime: 'text/html' })
    if (saved) notify(T('Zapisano {0}.', saved.split(/[\\/]/).pop() ?? saved))
  }
</script>

<dialog bind:this={dialog} class="surface" aria-labelledby="extract-title" onclose={() => (extracting.job = null)}>
  <header>
    <h2 id="extract-title"><Icon name="report" /> {data.length > 1 ? T('Wypis z pliku: {0} działek', data.length) : T('Wypis z pliku')}</h2>
    <button class="ib" title={T('Zamknij')} onclick={() => dialog?.close()}><Icon name="x" /></button>
  </header>
  <div class="opts">
    <label><input type="checkbox" bind:checked={opts.owners} /> {T('Właściciele i księgi wieczyste')}</label>
    <label><input type="checkbox" bind:checked={opts.pesel} disabled={!opts.owners} /> {T('Numery PESEL')}</label>
    <label><input type="checkbox" bind:checked={opts.sketch} /> {T('Rysunek działki')}</label>
    <label>{T('Skala')} <select bind:value={opts.scale} disabled={!opts.sketch}><option value={0}>{T('dobrana')}</option>{#each SCALES as s (s)}<option value={s}>1:{s}</option>{/each}</select></label>
  </div>
  {#if error}<p class="error" role="alert">{error}</p>
  {:else if busy}<p class="hint" role="status">{T('Zbieram dane…')}</p>
  {:else}<iframe title={T('Podgląd wydruku')} srcdoc={html}></iframe>{/if}
  {#if (extracting.job?.list.length ?? 0) > MAX_PARCELS}<p class="hint">{T('Pokazano pierwsze {0} działek.', MAX_PARCELS)}</p>{/if}
  <p class="hint">{T('Wydruk informacyjny, po polsku. Nie zastępuje wypisu ani wyrysu ze starostwa.')}</p>
  <div class="actions">
    <button onclick={save} disabled={!html}><Icon name="download" /> {T('Zapisz HTML')}</button>
    <button class="primary" onclick={() => printHtml(html)} disabled={!html}><Icon name="printer" /> {T('Drukuj albo zapisz PDF')}</button>
  </div>
</dialog>

<style>
  dialog {
    width: min(900px, calc(100vw - 24px));
    height: min(1000px, calc(100dvh - 24px));
    margin: auto;
    padding: 16px;
    border: none;
    color: var(--ink);
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  header,
  .opts,
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 18px;
  }
  header {
    justify-content: space-between;
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font-size: 1.05rem;
  }
  .opts label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 0.86rem;
  }
  .opts select {
    width: auto;
    padding: 4px 8px;
  }
  iframe {
    flex: 1;
    min-height: 0;
    width: 100%;
    border: 1px solid var(--field-edge);
    border-radius: 10px;
    background: #fff;
  }
  .hint {
    margin: 0;
  }
  .actions {
    justify-content: flex-end;
  }
</style>
