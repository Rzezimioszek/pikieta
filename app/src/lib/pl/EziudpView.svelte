<script lang="ts">
  import { LOCALE, T } from '../i18n'
  import { onMount, tick } from 'svelte'
  import { crsLabel } from '../crs'
  import Icon from '../Icon.svelte'
  import {
    cardUrl,
    eziudp,
    geoportalPreview,
    offlineDate,
    RODZAJE,
    saveOffline,
    search,
    TEMATY,
    validatorUrl,
    type Dataset,
    type ServiceLink,
  } from './eziudp.svelte'
  import { addServiceFromUrl, catalog } from '../layers.svelte'
  import { zoomToTeryt } from './gugik.svelte'
  import { applySet, SETS } from './sets.svelte'
  import { openExternal } from '../portals.svelte'
  import { env, isWide, notify, showNetLog, ui } from '../project.svelte'

  let ctrl: AbortController | null = null
  let saved = $state<number | null>(null)
  let saving = $state(false)
  let filter = $state('')

  onMount(() => {
    offlineDate().then((d) => (saved = d))
  })

  const dateText = (t: number) => new Date(t).toLocaleDateString(LOCALE)

  async function run() {
    ctrl?.abort()
    ctrl = new AbortController()
    eziudp.busy = true
    eziudp.error = ''
    try {
      const r = await search(eziudp.query, ctrl.signal)
      eziudp.results = r.items
      eziudp.offline = r.offline
      eziudp.reason = r.reason ?? ''
      eziudp.searched = true
      filter = ''
    } catch (e) {
      if (!ctrl.signal.aborted) eziudp.error = e instanceof Error ? e.message : String(e)
    } finally {
      eziudp.busy = false
    }
  }

  async function storeOffline() {
    saving = true
    try {
      const n = await saveOffline()
      saved = await offlineDate()
      notify(T('Zapisano listę EZiUDP na urządzeniu ({0} zbiorów).', n.toLocaleString(LOCALE)))
    } catch (e) {
      notify(T('Nie udało się zapisać listy: {0}', e instanceof Error ? e.message : String(e)), 'error')
    } finally {
      saving = false
    }
  }

  function pickOnMap() {
    eziudp.picking = !eziudp.picking
    // Szerokie okno zasłania mapę: wraca po wskazaniu miejsca.
    if (eziudp.picking && !env.phone && isWide('eziudp')) ui.active = null
    if (eziudp.picking) {
      notify(T('Kliknij miejsce na mapie, żeby ustalić gminę, powiat i województwo. Esc anuluje.'))
    }
  }

  /** Kod TERYT, do którego właśnie przybliżamy (wyszukiwanie granicy w ULDK). */
  let zooming = $state('')
  async function zoomTeryt(t: string) {
    const code = t.trim()
    if (!code || zooming) return
    zooming = code
    try {
      const u = await zoomToTeryt(code)
      notify(T('Mapa: {0} {1} ({2}).', u.kind, u.name, u.teryt))
    } catch (e) {
      notify(T('Nie udało się przybliżyć do {0}: {1}', code, e instanceof Error ? e.message : String(e)), 'error')
    } finally {
      zooming = ''
    }
  }

  let setId = $state(SETS[0].id)
  const chosen = $derived(SETS.find((s) => s.id === setId)!)
  async function loadSet() {
    const code = eziudp.query.teryt.trim()
    if (!code || zooming) return
    zooming = code
    try {
      const { unit, crs } = await applySet(chosen, code)
      notify(T('Zestaw „{0}” dla: {1} {2}.', chosen.name, unit.kind, unit.name) + (crs ? ' ' + T('Układ projektu: {0}.', crsLabel(crs)) : ''))
    } catch (e) {
      notify(T('Nie udało się wczytać zestawu dla {0}: {1}', code, e instanceof Error ? e.message : String(e)), 'error')
    } finally {
      zooming = ''
    }
  }

  function useTeryt(t: string) {
    eziudp.query.teryt = t
    run()
  }

  /** Usługi do dodania: WMS i WMTS z „przeglądania”, WFS z „pobierania”. */
  const addable = (d: Dataset): ServiceLink[] =>
    [...d.przegladania, ...d.pobierania].filter((l) => l.kind === 'wms' || l.kind === 'wmts' || l.kind === 'wfs')

  /** Wszystkie usługi zbioru z kategorią. */
  type Cat = 'przegladania' | 'pobierania' | 'wyszukiwania'
  const CATS: [Cat, string][] = [
    ['przegladania', T('Przeglądania')],
    ['pobierania', T('Pobierania')],
    ['wyszukiwania', T('Wyszukiwania')],
  ]
  const KINDS: [string, string][] = [
    ['', T('wszystkie usługi')],
    ['wms', 'WMS'],
    ['wmts', 'WMTS'],
    ['wfs', 'WFS'],
    ['atom', 'ATOM'],
    ['csw', 'CSW'],
    ['none', T('bez usług')],
  ]
  const SORTS: [string, string][] = [
    ['', T('kolejność z ewidencji')],
    ['zbior', T('nazwa')],
    ['teryt', 'TERYT'],
    ['organ', T('organ')],
  ]
  let kind = $state('')
  let sort = $state('')
  const services = (d: Dataset) => [...d.przegladania, ...d.pobierania, ...d.wyszukiwania]
  /** Liczba usług każdego rodzaju, do plakietek na liście. */
  const counts = (d: Dataset) => {
    const m = new Map<string, number>()
    for (const s of services(d)) m.set(s.kind, (m.get(s.kind) ?? 0) + 1)
    return [...m]
  }
  const keyOf = (d: Dataset) => `${d.idiip}|${d.teryt}|${d.zbior}`
  const shown = $derived.by(() => {
    const f = filter.trim().toLocaleLowerCase('pl')
    let list = f ? eziudp.results.filter((d) => `${d.zbior} ${d.organ} ${d.teryt} ${d.obszar} ${d.idiip}`.toLocaleLowerCase('pl').includes(f)) : eziudp.results
    if (kind === 'none') list = list.filter((d) => !services(d).length)
    else if (kind) list = list.filter((d) => services(d).some((s) => s.kind === kind))
    if (sort) list = [...list].sort((a, b) => String(a[sort as keyof Dataset]).localeCompare(String(b[sort as keyof Dataset]), LOCALE))
    return list
  })
  let pickedKey = $state(eziudp.picked)
  /** W wąskim panelu usługi zbioru otwierają się pod nim na liście, a w szerokim oknie w drugiej kolumnie. */
  let width = $state(0)
  const narrow = $derived(width > 0 && width < 600)
  function pick(d: Dataset, e: MouseEvent) {
    const again = narrow && pickedKey === keyOf(d)
    pickedKey = again ? '' : keyOf(d)
    if (!narrow || again) return
    // Zwinięcie poprzedniego zbioru przesuwa listę: wybrany zostaje na widoku.
    const li = (e.currentTarget as HTMLElement).closest('li')
    void tick().then(() => li?.scrollIntoView({ block: 'nearest' }))
  }
  let wider = $state(eziudp.wider)
  // Zmiana szerokości okna otwiera widok od nowa: wybrany zbiór i rozwinięcie zostają.
  $effect(() => void Object.assign(eziudp, { picked: pickedKey, wider }))
  /** Ile zwiniętych pól zawęża wyszukiwanie. */
  const extra = $derived([eziudp.query.organ, eziudp.query.zbior, eziudp.query.temat, eziudp.query.usluga].filter((v) => v.trim()).length)
  const picked = $derived(shown.find((d) => keyOf(d) === pickedKey) ?? (shown.length === 1 && !narrow ? shown[0] : null))
  const copy = (url: string) => navigator.clipboard.writeText(url).then(() => notify(T('Skopiowano adres.')))
  function clear() {
    Object.assign(eziudp.query, { teryt: '', organ: '', zbior: '', temat: '', usluga: '' })
    eziudp.results = []
    eziudp.searched = false
    eziudp.place = null
    filter = ''
    pickedKey = ''
  }

  const open = (url: string) => openExternal(url).catch((e: Error) => notify(e.message, 'error'))
  const hostOf = (url: string) => {
    try {
      return new URL(url).host
    } catch {
      return url
    }
  }
  const short = (url: string) => {
    try {
      const u = new URL(url)
      return u.host + u.pathname
    } catch {
      return url
    }
  }
</script>

{#snippet fields()}
    <div class="row">
      <input type="text" aria-label={T('Organ')} bind:value={eziudp.query.organ} placeholder={T('Organ, np. Starosta')} />
      <input type="text" aria-label={T('Nazwa zbioru')} bind:value={eziudp.query.zbior} placeholder={T('Nazwa zbioru, np. GESUT')} />
      <select aria-label={T('Temat INSPIRE')} bind:value={eziudp.query.temat}>
        <option value="">{T('każdy temat')}</option>
        {#each TEMATY as [v, l] (v)}<option value={v}>{v} {l}</option>{/each}
      </select>
      <select aria-label={T('Usługa')} bind:value={eziudp.query.usluga}>
        <option value="">{T('dowolna usługa')}</option>
        <option value="przegladania">{T('przeglądania (WMS, WMTS)')}</option>
        <option value="pobierania">{T('pobierania (WFS, ATOM)')}</option>
        <option value="wyszukiwania">{T('wyszukiwania (CSW)')}</option>
      </select>
    </div>
{/snippet}

{#snippet details(d: Dataset)}
          {#if !narrow}
            <h3>{d.zbior}</h3>
            <p class="sub">{d.organ}{d.obszar ? ` · ${d.obszar}` : ''}</p>
          {/if}
          {#if d.idiip}<code class="id">{d.idiip}</code>{/if}
          <div class="btns">
            {#if d.teryt}
              <button onclick={() => zoomTeryt(d.teryt)} disabled={!!zooming} title={T('Przybliż mapę do jednostki {0}', d.teryt)}>
                <Icon name="fit" size={14} /> {zooming === d.teryt ? T('Szukam…') : T('Na mapie')}
              </button>
            {/if}
            {#if d.idiip}<button onclick={() => open(cardUrl(d.idiip))} title={T('Karta zbioru w EZiUDP')}>{T('Karta EZiUDP')}</button>{/if}
          </div>
          {#each CATS as [cat, label] (cat)}
            {#if d[cat].length}
              <h4>{label} <small>({[...new Set(d[cat].map((s) => s.kind.toUpperCase()))].join(' / ')})</small></h4>
              {#each d[cat] as s (s.url)}
                <div class="service">
                  <span class="tag {s.kind}">{s.kind === 'other' ? T('inna') : s.kind.toUpperCase()}</span>
                  <span class="url" title={s.url}>{short(s.url)}</span>
                  <span class="acts">
                    {#if s.kind === 'wms' || s.kind === 'wmts' || s.kind === 'wfs'}
                      <button
                        class="add"
                        onclick={() => addServiceFromUrl(s.url, s.kind === 'wfs' ? 'wfs' : s.kind === 'wmts' ? 'wmts' : 'wms')}
                        title={T('Dodaj warstwę z {0}', s.url)}><Icon name="plus" size={14} /> {T('Dodaj')}</button
                      >
                    {/if}
                    {#if s.kind === 'wms'}<button onclick={() => open(geoportalPreview(s.url))} title={T('Podgląd usługi w Geoportalu krajowym')}>Geoportal</button>{/if}
                    {#if s.kind === 'wms' || s.kind === 'wfs'}
                      <button onclick={() => open(validatorUrl(s.url, s.kind === 'wfs' ? 'wfs' : 'wms', d.teryt, d.zbior))} title={T('Sprawdź usługę w walidatorze GUGiK')}>{T('Walidator')}</button>
                    {/if}
                    {#if s.kind === 'atom' || s.kind === 'csw' || s.kind === 'other'}<button onclick={() => open(s.url)} title={s.url}>{T('Otwórz')}</button>{/if}
                    <button class="ib" title={T('Kopiuj adres: {0}', hostOf(s.url))} aria-label={T('Kopiuj adres')} onclick={() => copy(s.url)}><Icon name="copy" size={14} /></button>
                  </span>
                </div>
              {/each}
            {/if}
          {/each}
          {#if !services(d).length}<p class="hint">{T('Brak adresów usług w ewidencji dla tego zbioru.')}</p>{/if}
{/snippet}

<div class="calc ez" class:slim={narrow} bind:clientWidth={width}>
  <form
    class="form"
    onsubmit={(e) => {
      e.preventDefault()
      run()
    }}
  >
    <div class="row">
      <input class="teryt" type="text" aria-label="TERYT" bind:value={eziudp.query.teryt} placeholder={T('TERYT, np. 1209 albo 120907_4')} spellcheck="false" />
      <select aria-label={T('Rodzaj jednostki')} bind:value={eziudp.query.rodzaj}>
        {#each RODZAJE as [v, l] (v)}<option value={v}>{l}</option>{/each}
      </select>
      <button class="primary" type="submit" disabled={eziudp.busy}><Icon name="search" size={16} /> {T('Szukaj')}</button>
      <button type="button" onclick={pickOnMap} aria-pressed={eziudp.picking} title={T('Wskaż miejsce na mapie')}>
        <Icon name="pin" size={16} />
        {eziudp.picking ? T('Kliknij na mapie…') : T('Z mapy')}
      </button>
      <button
        type="button"
        onclick={() => zoomTeryt(eziudp.query.teryt)}
        disabled={!eziudp.query.teryt.trim() || !!zooming}
        title={T('Przybliż mapę do jednostki o tym kodzie (granica z ULDK)')}
      >
        <Icon name="fit" size={16} />
        {zooming && zooming === eziudp.query.teryt.trim() ? T('Szukam…') : T('Przybliż')}
      </button>
      <button type="button" class="ib" title={T('Wyczyść pola i wyniki')} aria-label={T('Wyczyść')} onclick={clear}><Icon name="x" size={16} /></button>
    </div>
    <details class="more" bind:open={wider}>
      <summary>{T('Więcej parametrów wyszukiwania')}{#if extra}<span class="n" title={T('Tyle pól zawęża wyszukiwanie')}>{extra}</span>{/if}</summary>
      {@render fields()}
    </details>
    <div class="row">
      <button type="button" title={T('Usługi GUGiK, Krajowej Integracji i inne usługi centralne z katalogu programu')} onclick={() => (catalog.tab = 'catalog')}><Icon name="layers" size={16} /> {T('Usługi centralne')}</button>
    </div>
    {#if eziudp.place}
      {@const p = eziudp.place}
      <div class="chips" aria-label={T('Jednostki we wskazanym miejscu')}>
        <button type="button" class:on={eziudp.query.teryt === p.wojewodztwo} onclick={() => useTeryt(p.wojewodztwo)}>{T('województwo {0}', p.wojewodztwo)}</button>
        <button type="button" class:on={eziudp.query.teryt === p.powiat} onclick={() => useTeryt(p.powiat)}>{T('powiat {0}', p.powiat)}</button>
        <button type="button" class:on={eziudp.query.teryt === p.gmina.teryt} onclick={() => useTeryt(p.gmina.teryt)}>{T('gmina {0} {1}', p.gmina.name, p.gmina.teryt)}</button>
      </div>
    {/if}
    <details class="more">
      <summary>{T('Zestawy danych i praca bez sieci')}</summary>
      <div class="row">
        <select aria-label={T('Zestaw danych')} bind:value={setId}>{#each SETS as s (s.id)}<option value={s.id}>{s.name}</option>{/each}</select>
        <button type="button" onclick={loadSet} disabled={!eziudp.query.teryt.trim() || !!zooming}><Icon name="layers" size={16} /> {T('Wczytaj zestaw')}</button>
        <button type="button" onclick={storeOffline} disabled={saving} title={T('Cała lista EZiUDP (ok. 9 MB) do szukania bez sieci')}>
          <Icon name="download" size={16} />
          {saving ? T('Zapisywanie listy…') : saved ? T('Odśwież kopię (z {0})', dateText(saved)) : T('Zapisz listę na urządzeniu')}
        </button>
      </div>
      <p class="hint">{chosen.about}. {T('Podaj kod TERYT powiatu, gminy albo obrębu.')}</p>
    </details>
  </form>

  {#if eziudp.busy}<p class="hint" role="status">{T('Szukam w EZiUDP…')}</p>{/if}
  {#if eziudp.error}
    <p class="warn" role="alert">{eziudp.error} <button class="link" onclick={showNetLog}>{T('Debuger usług')}</button></p>
  {/if}
  {#if eziudp.offline}
    <p class="hint">{T('Wynik z kopii na urządzeniu z {0}, bo EZiUDP nie odpowiedział: {1}', dateText(eziudp.offline), eziudp.reason)}</p>
  {/if}

  {#if eziudp.searched && !eziudp.busy}
    <div class="cols">
      <section class="left" aria-label={T('Zbiory')}>
        <div class="head" class:few={eziudp.results.length <= 5}>
          <input type="search" bind:value={filter} placeholder={T('Filtruj: nazwa, organ, TERYT, identyfikator…')} aria-label={T('Zawęź wyniki')} />
          <select aria-label={T('Rodzaj usługi')} bind:value={kind}>{#each KINDS as [v, l] (v)}<option value={v}>{l}</option>{/each}</select>
          <select aria-label={T('Sortowanie')} bind:value={sort}>{#each SORTS as [v, l] (v)}<option value={v}>{l}</option>{/each}</select>
          <strong class="count">{T('Zbiory: {0}', shown.length === eziudp.results.length ? eziudp.results.length : `${shown.length} / ${eziudp.results.length}`)}</strong>
        </div>
        {#if eziudp.results.length === 0}<p class="hint">{T('Brak zbiorów dla tych warunków.')}</p>{/if}
        <ul class="list">
          {#each shown.slice(0, 300) as d (keyOf(d))}
            <li class:on={picked === d}>
              <button class="card" aria-pressed={picked === d} aria-expanded={narrow ? picked === d : undefined} onclick={(e) => pick(d, e)}>
                <span class="title">{d.zbior}</span>
                <span class="sub">{d.organ}{d.obszar ? ` · ${d.obszar}` : ''}</span>
                <span class="tags">
                  {#if d.teryt}<span class="tag teryt">TERYT {d.teryt}</span>{/if}
                  {#each counts(d) as [k, n] (k)}<span class="tag {k}">{k === 'other' ? T('inna') : k.toUpperCase()}{n > 1 ? ` ${n}` : ''}</span>{/each}
                  {#if !services(d).length}<span class="tag none">{T('bez usług')}</span>{/if}
                </span>
              </button>
              {#if narrow && picked === d}<section class="right" aria-label={T('Szczegóły zbioru')}>{@render details(d)}</section>{/if}
            </li>
          {/each}
        </ul>
        {#if shown.length > 300}<p class="hint">{T('Pokazano 300 z {0}; zawęź wyszukiwanie.', shown.length)}</p>{/if}
      </section>

      {#if !narrow}<section class="right" aria-label={T('Szczegóły zbioru')}>
        {#if picked}{@render details(picked)}
        {:else}
          <p class="hint">{T('Wybierz zbiór z listy, żeby zobaczyć jego usługi.')}</p>
        {/if}
      </section>{/if}
    </div>
  {/if}
</div>

<style>
  .ez {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    align-content: start;
    container-type: inline-size;
  }
  .form {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .row > input,
  .row > select {
    flex: 1 1 9rem;
    min-width: 0;
    width: auto;
  }
  .row > .teryt {
    flex: 2 1 9rem;
  }
  .row > button {
    flex: none;
  }
  .more summary {
    cursor: pointer;
    font-size: 0.82rem;
    color: var(--ink-soft);
  }
  .more .row {
    margin-top: 6px;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chips button {
    padding: 3px 10px;
    border-radius: 999px;
    font-size: 0.8rem;
  }
  .chips button.on {
    background: var(--select-bg);
    border-color: var(--accent);
  }
  .n {
    margin-left: 6px;
    padding: 0 6px;
    border-radius: 8px;
    background: var(--select-bg);
    font-size: 0.72rem;
  }
  .ez :is(input, select, .row > button) {
    padding: 6px 10px;
    border-radius: 10px;
    font-size: 0.82rem;
  }
  /* Wąski panel: kod i „Szukaj” w pierwszym wierszu, usługi pod wybranym zbiorem. */
  .slim .row > .teryt {
    flex: 1 1 7rem;
  }
  .slim .row > select[aria-label] {
    flex: 1 1 6.5rem;
  }
  .slim .row > .primary {
    order: -1;
  }
  .slim .row > .teryt {
    order: -2;
  }
  .slim .head input {
    flex-basis: 100%;
  }
  .slim .head select {
    flex: 1 1 6rem;
    min-width: 0;
  }
  .slim .head.few :is(input, select) {
    display: none;
  }
  .slim li.on .card {
    border-radius: 12px 12px 0 0;
  }
  .slim li .right {
    padding: 8px 10px;
    border-color: var(--accent);
    border-top: 0;
    border-radius: 0 0 12px 12px;
  }
  .slim .service .acts {
    grid-column: 1 / -1;
  }
  .cols {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 12px;
    min-height: 0;
  }
  @container (width < 600px) {
    .cols {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .left,
  .right {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
    align-content: start;
    min-width: 0;
  }
  .right {
    padding: 10px 12px;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
    background: var(--table-bg);
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .head input {
    flex: 1 1 10rem;
    min-width: 0;
  }
  .head select {
    width: auto;
    padding: 3px 6px;
    font-size: 0.8rem;
  }
  .count {
    white-space: nowrap;
    font-size: 0.82rem;
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 5px;
  }
  .card {
    display: grid;
    justify-items: start;
    gap: 3px;
    width: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
    padding: 7px 10px;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
    background: var(--table-bg);
    text-align: left;
    color: var(--ink);
  }
  li.on .card {
    border-color: var(--accent);
    background: var(--select-bg);
  }
  .title {
    font-weight: 600;
    font-size: 0.88rem;
  }
  .sub {
    margin: 0;
    font-weight: 400;
    font-size: 0.78rem;
    color: var(--ink-soft);
  }
  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .tag {
    padding: 1px 7px;
    border-radius: 999px;
    border: 1px solid var(--field-edge);
    font-size: 0.68rem;
    font-weight: 700;
    white-space: nowrap;
  }
  .tag.wms,
  .tag.wmts {
    color: #1d4ed8;
    border-color: #93c5fd;
  }
  .tag.wfs,
  .tag.atom {
    color: #047857;
    border-color: #6ee7b7;
  }
  .tag.csw {
    color: #7c3aed;
    border-color: #c4b5fd;
  }
  .tag.none,
  .tag.teryt {
    color: var(--ink-soft);
    font-weight: 500;
  }
  h3 {
    margin: 0;
    font-size: 0.95rem;
  }
  h4 {
    margin: 8px 0 0;
    padding-top: 8px;
    border-top: 1px solid var(--field-edge);
    font-size: 0.84rem;
  }
  h4 small {
    font-weight: 400;
    color: var(--ink-soft);
  }
  .id {
    font-size: 0.74rem;
    overflow-wrap: anywhere;
    color: var(--ink-soft);
  }
  .btns,
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .btns button,
  .acts button {
    padding: 3px 9px;
    font-size: 0.76rem;
    border-radius: 8px;
  }
  .acts .add {
    font-weight: 600;
  }
  .service {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 4px 8px;
    padding: 4px 0;
  }
  .service .acts {
    grid-column: 2;
  }
  .url {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.78rem;
  }
  .warn {
    margin: 0;
    padding: 8px 10px;
    border-left: 3px solid var(--danger);
    border-radius: 6px;
    background: color-mix(in srgb, var(--danger) 10%, transparent);
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    text-decoration: underline;
    cursor: pointer;
  }
</style>
