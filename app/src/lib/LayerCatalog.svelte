<script lang="ts">
  // Okno dodawania warstw: katalog usług (GUGiK i inne instytucje oraz usługi dodane wcześniej)
  // albo nowa usługa po adresie: WMS, WMTS, WFS, OGC API Features, kafle XYZ.
  import { rovingKeys } from './a11y'
  import Icon from './Icon.svelte'
  import {
    addOverlay,
    addService,
    catalog,
    isOverlay,
    nextColor,
    removeOverlay,
    removeService,
    whyUnavailable,
  } from './layers.svelte'
  import { guessKind, probe, ProbeError, type Offer, type Probe } from './ogc'
  import { project, ui } from './project.svelte'
  import { crsName, grouped, isRaster, KIND_LABEL, OVERLAYS, requestCrs, type ServiceKind, type WmsService } from './services'

  let dialog = $state<HTMLDialogElement>()
  $effect(() => {
    if (!dialog) return
    if (catalog.tab && !dialog.open) dialog.showModal()
    else if (!catalog.tab && dialog.open) dialog.close()
  })
  const close = () => (catalog.tab = null)

  // --- Katalog ---
  let query = $state('')
  const fold = (t: string) =>
    t
      .toLowerCase()
      .replace(/ł/g, 'l')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
  const match = (s: WmsService) => !query.trim() || fold(`${s.label} ${s.group}`).includes(fold(query.trim()))
  const groups = $derived(grouped(OVERLAYS.filter(match)))
  const mine = $derived(ui.services.filter(match))
  const toggle = (id: string) => (isOverlay(id) ? removeOverlay(id) : addOverlay(id))

  function forget(s: WmsService) {
    if (confirm(`Usunąć usługę „${s.label}” z listy dodanych na tym urządzeniu?`)) removeService(s.id)
  }

  // --- Usługa z adresu ---
  const KINDS: ServiceKind[] = ['wms', 'wmts', 'wfs', 'oapif', 'xyz']
  const EXAMPLES: Record<ServiceKind, string> = {
    wms: 'https://mapy.geoportal.gov.pl/wss/service/PZGIK/PRG/WMS/AdministrativeBoundaries',
    wmts: 'https://mapy.geoportal.gov.pl/wss/service/PZGIK/ORTO/WMTS/StandardResolution',
    wfs: 'https://sdi.gdos.gov.pl/wfs',
    oapif: 'https://serwer.pl/ogc/features',
    xyz: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  }
  let url = $state('')
  let kind = $state<ServiceKind>('wms')
  let kindTouched = $state(false)
  let busy = $state(false)
  let error = $state('')
  let result = $state<Probe | null>(null)
  let picked = $state<string[]>([])
  let filter = $state('')
  let name = $state('')
  let color = $state('#e11d48')
  /** WMS bez dostępu do opisu (CORS): nazwy warstw wpisane ręcznie. */
  let manual = $state('')
  let manualMode = $state(false)

  $effect(() => {
    if (!kindTouched && url.trim()) kind = guessKind(url)
  })

  // Adres podany z zewnątrz (np. z EZiUDP): wpisz i od razu sprawdź usługę.
  $effect(() => {
    const p = catalog.prefill
    if (!p || catalog.tab !== 'url') return
    catalog.prefill = null
    url = p.url
    kind = p.kind
    kindTouched = true
    check()
  })

  function reset() {
    result = null
    picked = []
    error = ''
    manualMode = false
    manual = ''
    filter = ''
  }

  async function check() {
    reset()
    busy = true
    try {
      const r = await probe(kind, url)
      result = r
      name = r.kind === 'xyz' ? r.title : ''
      color = nextColor()
      if (r.offers.length === 1) picked = [r.offers[0].name]
      if (r.kind === 'xyz' && !r.cors) {
        error =
          'Serwer kafli nie zezwala na odczyt z przeglądarki (brak CORS). Kafle XYZ są w układzie Web Mercator i bez tego nie da się ich przeliczyć do układu mapy.'
      }
    } catch (e) {
      error = e instanceof ProbeError ? e.message : `Nie udało się odczytać opisu usługi: ${(e as Error).message}`
      if (kind === 'wms') manualMode = true
    } finally {
      busy = false
    }
  }

  const offers = $derived(
    result?.offers.filter((o) => !filter.trim() || fold(`${o.name} ${o.title}`).includes(fold(filter.trim()))) ?? [],
  )
  const raster = $derived(isRaster(kind))

  /** Jak warstwa będzie pokazana w układzie mapy. */
  function fitText(o: Offer): { text: string; ok: boolean } {
    const s = draft([o])
    const crs = requestCrs(s, project.crs)
    if (!crs) return { text: whyUnavailable(s), ok: false }
    if (crs === project.crs) return { text: 'w układzie mapy', ok: true }
    return { text: `przeliczana z układu ${crsName(crs)}`, ok: true }
  }

  /** Definicja usługi dla wybranych warstw (WMS: jedna warstwa z kilku nazw). */
  function draft(list: Offer[]): WmsService {
    const r = result!
    const crs = list.length ? list.map((o) => o.crs).reduce((a, b) => a.filter((c) => b.includes(c))) : []
    const host = (() => {
      try {
        return new URL(r.url.replace(/\{[^}]+\}/g, '0')).hostname
      } catch {
        return r.url
      }
    })()
    return {
      id: 'szkic',
      kind: r.kind,
      group: 'Dodane usługi',
      label: name.trim() || (list.length === 1 ? list[0].title : r.title),
      url: r.url,
      layers: list.map((o) => o.name).join(','),
      format: r.format,
      crs: r.kind === 'xyz' ? ['EPSG:3857'] : crs,
      cors: r.cors,
      attribution: `${r.title} (${host})`,
      version: r.version,
      outputFormat: r.outputFormat,
      infoFormats: r.infoFormats,
      color: isRaster(r.kind) ? undefined : color,
    }
  }

  const chosen = $derived(result ? result.offers.filter((o) => picked.includes(o.name)) : [])
  const canAdd = $derived(
    !!result && (result.kind === 'xyz' ? result.cors : chosen.length > 0) && !busy,
  )

  function add(as: 'overlay' | 'basemap') {
    if (!result) return
    const r = result
    if (r.kind === 'wms' || r.kind === 'xyz') addService(draft(chosen), as)
    else for (const o of chosen) addService({ ...draft([o]), label: chosen.length === 1 && name.trim() ? name.trim() : o.title, color: isRaster(r.kind) ? undefined : (chosen.length > 1 ? nextColor() : color) }, as)
    finish()
  }

  function addManual() {
    const names = manual
      .split(',')
      .map((n) => n.trim())
      .filter(Boolean)
    if (!names.length) return
    let base: string
    try {
      base = new URL(url.trim()).toString()
    } catch {
      error = 'To nie jest poprawny adres (np. https://…).'
      return
    }
    addService(
      {
        kind: 'wms',
        group: 'Dodane usługi',
        label: name.trim() || names.join(', '),
        url: base.replace(/\?.*$/, ''),
        layers: names.join(','),
        cors: false,
        attribution: new URL(base).hostname,
      },
      'overlay',
    )
    finish()
  }

  function finish() {
    url = ''
    kindTouched = false
    name = ''
    reset()
    close()
  }
</script>

<dialog bind:this={dialog} class="cat surface" aria-labelledby="cat-title" onclose={() => catalog.tab && close()}>
  {#if catalog.tab}
    <header>
      <h2 id="cat-title">Dodaj warstwę</h2>
      <button class="ib" aria-label="Zamknij" title="Zamknij" onclick={close}><Icon name="x" size={16} /></button>
    </header>
    <div class="tabs" role="tablist" aria-label="Źródło warstwy" use:rovingKeys>
      <button role="tab" aria-selected={catalog.tab === 'catalog'} tabindex={catalog.tab === 'catalog' ? 0 : -1} onclick={() => (catalog.tab = 'catalog')}>
        Katalog usług
      </button>
      <button role="tab" aria-selected={catalog.tab === 'url'} tabindex={catalog.tab === 'url' ? 0 : -1} onclick={() => (catalog.tab = 'url')}>
        Usługa z adresu
      </button>
    </div>

    <div class="body" role="tabpanel">
      {#if catalog.tab === 'catalog'}
        <label class="search">
          <Icon name="search" size={16} />
          <input placeholder="Szukaj, np. działki, osnowa, plany" aria-label="Szukaj w katalogu" bind:value={query} />
        </label>
        {#if mine.length}
          <p class="group">Dodane przez Ciebie</p>
          {#each mine as s (s.id)}
            {@const why = whyUnavailable(s)}
            <div class="item" class:off={!!why}>
              <label title={why || s.url}>
                <input type="checkbox" checked={isOverlay(s.id)} disabled={!!why} onchange={() => toggle(s.id)} />
                <span>
                  {s.label} <small>{KIND_LABEL[s.kind ?? 'wms']}</small>
                  {#if why}<small class="why">{why}</small>{/if}
                </span>
              </label>
              <button class="ib" title="Usuń z listy" aria-label={`Usuń z listy: ${s.label}`} onclick={() => forget(s)}>
                <Icon name="trash" size={15} />
              </button>
            </div>
          {/each}
        {/if}
        {#each groups as [group, list] (group)}
          <p class="group">{group}</p>
          {#each list as s (s.id)}
            {@const why = whyUnavailable(s)}
            <div class="item" class:off={!!why}>
              <label title={why || s.attribution}>
                <input type="checkbox" checked={isOverlay(s.id)} disabled={!!why} onchange={() => toggle(s.id)} />
                <span>
                  {s.label}
                  {#if why}<small class="why">{why}</small>{/if}
                </span>
              </label>
            </div>
          {/each}
        {/each}
        {#if !groups.length && !mine.length}<p class="hint">Nic nie pasuje do „{query}”.</p>{/if}
        <p class="hint">Część usług pokazuje treść dopiero po przybliżeniu mapy.</p>
      {:else}
        <form
          class="probe"
          onsubmit={(e) => {
            e.preventDefault()
            check()
          }}
        >
          <label class="field">
            <span>Adres usługi</span>
            <input type="url" bind:value={url} placeholder={EXAMPLES[kind]} required oninput={reset} />
          </label>
          <label class="field">
            <span>Rodzaj</span>
            <select
              bind:value={kind}
              onchange={() => {
                kindTouched = true
                reset()
              }}
            >
              {#each KINDS as k (k)}<option value={k}>{KIND_LABEL[k]}</option>{/each}
            </select>
          </label>
          <button class="primary" type="submit" disabled={busy || !url.trim()}>{busy ? 'Sprawdzanie…' : 'Sprawdź usługę'}</button>
        </form>
        <p class="hint">
          Wklej adres usługi bez parametrów albo z nimi (np. skopiowany z Geoportalu). Rodzaj rozpoznaję z adresu; zmień
          go, jeśli się pomylę. Dla kafli XYZ adres zawiera {'{z}'}, {'{x}'} i {'{y}'}.
        </p>

        {#if error}<p class="error" role="alert">{error}</p>{/if}

        {#if manualMode}
          <fieldset>
            <legend>Warstwy wpisane ręcznie</legend>
            <p class="hint">
              Bez opisu usługi nie wiem, w jakich układach działa. Obraz zostanie pobrany w układzie mapy; jeśli usługa go nie
              obsługuje, warstwa pokaże błąd.
            </p>
            <label class="field">
              <span>Nazwy warstw WMS (po przecinku)</span>
              <input bind:value={manual} placeholder="np. dzialki,budynki" />
            </label>
            <label class="field"><span>Nazwa na liście</span><input bind:value={name} /></label>
            <div class="actions"><button class="primary" disabled={!manual.trim()} onclick={addManual}>Dodaj jako nakładkę</button></div>
          </fieldset>
        {/if}

        {#if result}
          <section class="found" aria-labelledby="found-title">
            <h3 id="found-title">{result.title} <small>{KIND_LABEL[result.kind]}</small></h3>
            {#if result.offers.length}
              {#if result.offers.length > 8}
                <input class="filter" placeholder="Filtruj warstwy" aria-label="Filtruj warstwy" bind:value={filter} />
              {/if}
              <div class="offers" role="group" aria-label="Warstwy usługi">
                {#each offers as o (o.name)}
                  {@const fit = fitText(o)}
                  <label class="offer" class:off={!fit.ok}>
                    <input type="checkbox" value={o.name} bind:group={picked} disabled={!fit.ok} />
                    <span>
                      <span class="t">{o.title}</span>
                      <small>{o.name !== o.title ? `${o.name} · ` : ''}<span class:why={!fit.ok}>{fit.text}</span></small>
                    </span>
                  </label>
                {/each}
              </div>
              <p class="hint">
                {result.kind === 'wms' ? 'Zaznaczone warstwy WMS trafią na mapę jako jedna nakładka.' : 'Każda zaznaczona warstwa będzie osobną nakładką.'}
              </p>
            {/if}
            <div class="opts">
              <label class="field"><span>Nazwa na liście</span><input bind:value={name} placeholder={chosen.length === 1 ? chosen[0].title : result.title} /></label>
              {#if !raster}
                <label class="field color"><span>Kolor obiektów</span><input type="color" bind:value={color} /></label>
              {/if}
            </div>
            {#if !raster}
              <p class="hint">Obiekty są pobierane dla widocznego obszaru, dopiero po przybliżeniu mapy (ok. 1:150 000), do 2000 naraz.</p>
            {/if}
            <div class="actions">
              {#if raster}<button disabled={!canAdd} onclick={() => add('basemap')}>Ustaw jako podkład</button>{/if}
              <button class="primary" disabled={!canAdd} onclick={() => add('overlay')}>
                Dodaj jako nakładkę{chosen.length > 1 && result.kind !== 'wms' ? ` (${chosen.length})` : ''}
              </button>
            </div>
          </section>
        {/if}
        <p class="hint">Dodane usługi są zapisywane na tym urządzeniu i widoczne w katalogu w grupie „Dodane przez Ciebie”.</p>
      {/if}
    </div>
  {/if}
</dialog>

<style>
  .cat {
    width: min(620px, calc(100vw - 32px));
    max-height: min(86vh, 760px);
    margin: auto;
    position: fixed;
    padding: 0;
    color: var(--ink);
    background: var(--menu-bg);
    font-size: 0.86rem;
  }
  .cat[open] {
    display: grid;
    grid-template-rows: auto auto 1fr;
  }
  .cat::backdrop {
    background: rgb(0 0 0 / 0.45);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 16px 6px 18px;
  }
  h2 {
    margin: 0;
    font-size: 1.05rem;
  }
  .tabs {
    display: flex;
    gap: 4px;
    padding: 0 18px;
    border-bottom: 1px solid var(--field-edge);
  }
  .tabs button {
    padding: 8px 12px;
    border: none;
    border-bottom: 3px solid transparent;
    border-radius: 0;
    background: none;
    color: var(--ink-soft);
  }
  .tabs button[aria-selected='true'] {
    border-bottom-color: var(--accent);
    color: var(--ink);
  }
  .body {
    display: grid;
    align-content: start;
    gap: 8px;
    min-height: 0;
    overflow-y: auto;
    padding: 12px 18px 16px;
  }
  .search {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 10px;
    border-radius: 12px;
    border: 1px solid var(--control-edge);
    background: var(--surface);
    color: var(--ink-soft);
  }
  .search input {
    padding: 8px 0;
    border: none;
    background: none;
  }
  .group {
    margin: 8px 0 0;
    font-size: 0.72rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink-soft);
  }
  .item {
    display: flex;
    align-items: center;
    gap: 6px;
    border-radius: 8px;
  }
  .item:hover {
    background: var(--field-bg);
  }
  .item label,
  .offer {
    flex: 1;
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 5px 6px;
    cursor: pointer;
  }
  .item input,
  .offer input {
    flex: none;
    width: 16px;
    height: 16px;
    margin: 2px 0 0;
    padding: 0;
  }
  .item span,
  .offer > span {
    display: grid;
    gap: 1px;
  }
  small {
    font-size: 0.75rem;
    color: var(--ink-soft);
  }
  .why {
    color: var(--danger);
  }
  .off {
    cursor: default;
  }
  .off .t,
  .item.off label > span {
    color: var(--ink-soft);
  }
  .probe {
    display: grid;
    grid-template-columns: 1fr 170px auto;
    align-items: end;
    gap: 8px;
  }
  fieldset,
  .found {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 10px 12px 12px;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
  }
  legend {
    padding: 0 4px;
    font-weight: 600;
  }
  h3 {
    margin: 0;
    font-size: 0.95rem;
  }
  .offers {
    display: grid;
    max-height: 260px;
    overflow-y: auto;
    border: 1px solid var(--field-edge);
    border-radius: 10px;
    background: var(--surface);
  }
  .offer {
    border-bottom: 1px solid var(--field-edge);
  }
  .offer:last-child {
    border-bottom: none;
  }
  .opts {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 8px;
  }
  .color input {
    width: 64px;
    height: 38px;
    padding: 2px;
  }
  .hint {
    margin: 0;
  }
  @media (max-width: 600px) {
    .cat {
      width: 100vw;
      max-width: 100vw;
      height: 100dvh;
      max-height: 100dvh;
      border-radius: 0;
    }
    .probe {
      grid-template-columns: 1fr;
    }
  }
</style>
