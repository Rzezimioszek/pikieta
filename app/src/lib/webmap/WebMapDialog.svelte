<script lang="ts">
  // Zapis widocznych warstw jako strony HTML: tytuł, zakres, tło i wybór pól, które wolno pokazać.
  import { onMount, untrack } from 'svelte'
  import { projectFile, HTML, saveText } from '../files.svelte'
  import { engine } from '../gml-engine'
  import { className, type GmlLayer } from '../gml.svelte'
  import { LOCALE, T } from '../i18n'
  import Icon from '../Icon.svelte'
  import { webMap } from '../print/open.svelte'
  import { classesOf, collect, hasUnder, liveBase, pointsOn, visibleLayers } from './collect.svelte'
  import { buildPage } from './page'
  import { leaks, suspect } from './personal'
  import viewer from './viewer.ts?worker&url'

  let dialog = $state<HTMLDialogElement>()
  onMount(() => dialog?.showModal())
  const layers = untrack(visibleLayers)
  const live = untrack(liveBase)
  const under = untrack(hasUnder)
  interface Group { layer: GmlLayer; cls: string; fields: { name: string; on: boolean }[] }
  let groups = $state<Group[]>([])
  let labels = $state<Record<string, boolean>>(Object.fromEntries(layers.map((l) => [l.id, true])))
  let title = $state(projectFile.name?.replace(/\.pikieta$/i, '') || T('Mapa'))
  let scope = $state<'all' | 'view'>('all')
  let back = $state<'none' | 'image' | 'live'>(under ? 'image' : 'none')
  let photos = $state(true)
  let ready = $state(false)
  let busy = $state('')
  let error = $state('')
  let done = $state<{ size: number; features: number; missing: string[]; name: string } | null>(null)
  let stop: AbortController | null = null

  void Promise.all(
    layers.flatMap((layer) =>
      classesOf(layer).map(async (cls): Promise<Group> => {
        const f = await engine.fields(layer.doc, cls)
        return { layer, cls, fields: f.keys.flatMap((name, i) => (f.kinds[i] === 'blob' ? [] : [{ name, on: !suspect(name) }])) }
      }),
    ),
  ).then(
    (g) => ((groups = g), (ready = true)),
    (e: Error) => (error = e.message),
  )

  const marked = $derived(groups.reduce((n, g) => n + g.fields.filter((f) => f.on && suspect(f.name)).length, 0))
  /** Pola niewybrane, które i tak widać w opisach albo w legendzie. */
  const shownAnyway = $derived(
    groups.flatMap((g) => {
      const s = g.layer.styles[g.cls]
      if (!s) return []
      const [names, allowed] = [g.fields.map((f) => f.name), new Set(g.fields.filter((f) => f.on).map((f) => f.name))]
      const out: string[] = []
      if (labels[g.layer.id] && s.label.on) for (const f of leaks(s.label.expr, names, allowed)) out.push(T('{0}: pole „{1}” jest w opisach na mapie', g.layer.name, f))
      if (s.kind === 'values') for (const f of leaks(s.expr, names, allowed)) out.push(T('{0}: wartości pola „{1}” są w legendzie', g.layer.name, f))
      return out
    }),
  )
  const all = (g: Group, on: boolean) => g.fields.forEach((f) => (f.on = on))

  async function run() {
    stop = new AbortController()
    const signal = stop.signal
    error = ''
    done = null
    busy = T('Przygotowuję…')
    try {
      const fields = new Map<string, Map<string, Set<string>>>()
      for (const g of groups) {
        const m = fields.get(g.layer.id) ?? new Map<string, Set<string>>()
        m.set(g.cls, new Set(g.fields.filter((f) => f.on).map((f) => f.name)))
        fields.set(g.layer.id, m)
      }
      const code = fetch(viewer).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.text()
      })
      const r = await collect({ title, view: scope === 'view', back, fields, labels: new Set(layers.filter((l) => labels[l.id]).map((l) => l.id)), photos, signal, progress: (t) => (busy = t) })
      busy = T('Zapisuję plik')
      const html = await buildPage(r.map, await code)
      if (signal.aborted) return
      const name = await saveText(`${(title.trim() || 'mapa').replace(/[\\/:*?"<>|]+/g, '_')}.html`, html, HTML)
      if (name) done = { size: html.length, features: r.features, missing: r.missing, name }
    } catch (e) {
      if (!signal.aborted) error = e instanceof Error ? e.message : String(e)
    } finally {
      busy = ''
    }
  }
  function close() {
    stop?.abort()
    webMap.open = false
  }
  const mb = (n: number) => `${(n / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: 1 })} MB`
</script>

<dialog bind:this={dialog} aria-labelledby="web-title" onclose={close}>
  <h2 id="web-title"><Icon name="globe" /> {T('Mapa jako plik HTML')}</h2>
  {#if !layers.length && !pointsOn() && !under}
    <p>{T('Włącz warstwy, które mają być na mapie.')}</p>
  {:else}
    <fieldset disabled={!!busy}>
      <label class="wide">{T('Tytuł')}<input bind:value={title} maxlength="120" /></label>
      <div class="opts">
        <label>{T('Zakres')}
          <select bind:value={scope}><option value="all">{T('całe warstwy')}</option><option value="view">{T('widok na ekranie')}</option></select>
        </label>
        <label>{T('Tło')}
          <select bind:value={back}>
            <option value="none">{T('bez tła')}</option>
            {#if under}<option value="image">{T('obraz w pliku (działa bez sieci)')}</option>{/if}
            {#if live}<option value="live">{T('z internetu: {0}', live.label)}</option>{/if}
          </select>
        </label>
        <label class="chk"><input type="checkbox" bind:checked={photos} /> {T('zdjęcia obiektów')}</label>
      </div>
      <h3>{T('Pola widoczne po kliknięciu obiektu')}</h3>
      <p class="hint">{T('Kto dostanie plik, odczyta z niego wszystkie wybrane pola. Pola, które mogą zawierać dane osobowe, są na początku wyłączone; sprawdź też pozostałe.')}</p>
      <div class="list">
        {#each groups as g (`${g.layer.id} ${g.cls}`)}
          <details>
            <summary>{g.layer.name}{#if classesOf(g.layer).length > 1}: {className(g.cls)}{/if} <small>{T('{0} z {1} pól', g.fields.filter((f) => f.on).length, g.fields.length)}</small></summary>
            <div class="opts">
              <button onclick={() => all(g, true)}>{T('Wszystkie')}</button>
              <button onclick={() => all(g, false)}>{T('Żadne')}</button>
              <label class="chk"><input type="checkbox" bind:checked={labels[g.layer.id]} /> {T('opisy na mapie')}</label>
            </div>
            <div class="fields">
              {#each g.fields as f (f.name)}<label class="chk" class:warn={suspect(f.name)}><input type="checkbox" bind:checked={f.on} /> {f.name}</label>{/each}
            </div>
          </details>
        {/each}
      </div>
    </fieldset>
    {#if marked}<p class="warn" role="status">{T('Wybrane pola, które mogą zawierać dane osobowe: {0}. Upewnij się, że wolno je udostępnić.', marked)}</p>{/if}
    {#each shownAnyway as t (t)}<p class="warn">{t}</p>{/each}
  {/if}
  {#if busy}<p role="status">{busy}</p>{/if}
  {#if error}<p class="bad" role="alert">{error}</p>{/if}
  {#if done}
    <p role="status">{T('Zapisano {0}: {1} obiektów, {2}.', done.name, done.features.toLocaleString(LOCALE), mb(done.size))}{#if done.size > 30e6} {T('Duży plik może się długo otwierać na telefonie; mniejszy da zakres „widok na ekranie”.')}{/if}</p>
    {#each done.missing as m (m)}<p class="warn">{T('Nie ma na obrazie tła: {0}', m)}</p>{/each}
  {/if}
  <div class="foot">
    <button onclick={() => (busy ? stop?.abort() : dialog?.close())}>{busy ? T('Przerwij') : T('Zamknij')}</button>
    <button class="primary" disabled={!!busy || !ready || (!layers.length && !pointsOn() && !under)} onclick={run}><Icon name="download" size={16} /> {T('Zapisz mapę')}</button>
  </div>
</dialog>

<style>
  dialog {
    width: min(640px, calc(100vw - 32px));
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
  }
  h3 {
    margin: 12px 0 0;
    font-size: 0.92rem;
  }
  p {
    margin: 6px 0;
    font-size: 0.88rem;
  }
  fieldset {
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  .wide {
    display: grid;
    gap: 2px;
    font-size: 0.85rem;
  }
  .opts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 14px;
    align-items: center;
    margin: 8px 0;
    font-size: 0.85rem;
  }
  .opts label:not(.chk) {
    display: grid;
    gap: 2px;
    min-width: 0;
  }
  select {
    max-width: 100%;
  }
  .chk {
    display: flex;
    gap: 6px;
    align-items: center;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .list {
    max-height: 34vh;
    overflow: auto;
  }
  details {
    border: 1px solid var(--field-edge);
    border-radius: 10px;
    margin: 6px 0;
    padding: 6px 10px;
  }
  summary {
    cursor: pointer;
    font-size: 0.88rem;
    overflow-wrap: anywhere;
  }
  .fields {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
    gap: 4px 10px;
    font-size: 0.82rem;
  }
  .warn {
    color: var(--accent-ink, var(--accent));
    font-weight: 600;
  }
  .bad {
    color: var(--danger);
  }
  .foot {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 12px;
  }
</style>
