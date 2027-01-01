<script lang="ts">
  // Okno dodawania warstw: katalog usług (GUGiK i inne instytucje oraz usługi dodane wcześniej)
  // albo nowa usługa po adresie: WMS, WMTS, WFS, OGC API Features, kafle XYZ, kanał ATOM, katalog CSW;
  // w trybie Auto wszystkie rodzaje są sprawdzane naraz (jak w Power OGC).
  import { addRasterUrl } from './raster.svelte'
  import { LOCALE, T } from './i18n'
  import { rovingKeys } from './a11y'
  import Icon from './Icon.svelte'
  import {
    addOverlay,
    addService,
    groupServices,
    catalog,
    isOverlay,
    nextColor,
    removeOverlay,
    removeService,
    whyUnavailable,
  } from './layers.svelte'
  import { forgetTexts, offerStats, type OfferStats } from './ogc'
  import ServiceInfo from './ServiceInfo.svelte'
  import ServiceLogin from './ServiceLogin.svelte'
  import MyServices from './MyServices.svelte'
  import LayerInfo from './LayerInfo.svelte'
  import { saveAddress, savedAs } from './addresses.svelte'
  import { AUTO_LABEL, probe, probeAuto, ProbeError, type AutoFound, type AutoKind, type AutoResult, type Offer, type Probe } from './ogc'
  import { fetchAtom, probeCsw, type AtomFeed } from './sources'
  import JoinedOffers from './JoinedOffers.svelte'
  import { joinable, joinOffers } from './joinoffers'
  import { draftService, pageOf } from './servicedraft'
  import AtomView from './AtomView.svelte'
  import CswView from './CswView.svelte'
  import WcsView from './WcsView.svelte'
  import WfsPaging from './WfsPaging.svelte'
  import { probeWcs, type WcsService } from './wcs'
  import { showNetLog } from './project.svelte'
  import { project, ui } from './project.svelte'
  import { POLAND } from './poland'
  import { crsName, grouped, isRaster, KIND_LABEL, OVERLAYS, requestCrs, type WmsService } from './services'

  let dialog = $state<HTMLDialogElement>()
  $effect(() => {
    if (!dialog) return
    if (catalog.tab && !dialog.open) dialog.showModal()
    else if (!catalog.tab && dialog.open) dialog.close()
  })
  const close = () => (catalog.tab = null)

  // --- Katalog ---
  let query = $state('')
  /** Usługa z adresu otwarta z wykazu GUGiK: przycisk powrotu. */
  let listed = $state(false)
  /** Nazwa usługi z wykazu. */
  let called = ''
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
    if (confirm(T('Usunąć usługę „{0}” z listy dodanych na tym urządzeniu?', s.label))) removeService(s.id)
  }

  // --- Usługa z adresu ---
  type Mode = 'auto' | AutoKind
  const KINDS: Mode[] = ['auto', 'wms', 'wmts', 'wfs', 'wcs', 'oapif', 'oapim', 'xyz', 'mvt', 'atom', 'csw']
  const MODE_LABEL = (k: Mode) => (k === 'auto' ? T('Auto (rozpoznaj)') : AUTO_LABEL[k])
  const EXAMPLES: Record<Mode, string> = {
    auto: T('https://… (dowolna usługa: WMS, WMTS, WFS, WCS, OGC API, ATOM, CSW albo plik GeoTIFF, COPC)'),
    wcs: 'https://mapy.geoportal.gov.pl/wss/service/PZGIK/NMT/GRID1/WCS/DigitalTerrainModelFormatTIFF',
    wms: 'https://mapy.geoportal.gov.pl/wss/service/PZGIK/PRG/WMS/AdministrativeBoundaries',
    wmts: 'https://mapy.geoportal.gov.pl/wss/service/PZGIK/ORTO/WMTS/StandardResolution',
    wfs: 'https://sdi.gdos.gov.pl/wfs',
    oapif: 'https://serwer.pl/ogc/features',
    oapim: 'https://demo.pygeoapi.io/master (strona startowa albo kolekcja)',
    xyz: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    mvt: 'https://tiles.openfreemap.org/planet (TileJSON, OGC API Tiles albo …/{z}/{x}/{y}.pbf)',
    atom: 'https://mpzp.igeomap.pl/atom/',
    csw: 'https://mapy.geoportal.gov.pl/wss/service/CSW/guest/CSWStartup',
  }
  let url = $state('')
  let kind = $state<Mode>('auto')
  /** Tryb Auto: wszystkie znalezione źródła i rodzaje bez odpowiedzi. */
  let found = $state<AutoFound[]>([])
  let failed = $state<AutoResult['failed']>([])
  /** Serwer zażądał logowania. */
  let locked = $state(false)
  let shown = $state<AutoKind | 'all' | null>(null)
  /** Usługi, których warstwy tworzą wspólną listę: co najmniej dwie, z jakąś warstwą w obu. */
  const joined = $derived.by(() => {
    const list = found.flatMap((f) => ('probe' in f && joinable(f.probe) ? [f.probe] : []))
    return list.length > 1 && joinOffers(list).some((j) => j.items.length > 1) ? list : []
  })
  let atom = $state<AtomFeed | null>(null)
  let csw = $state<{ url: string; title: string } | null>(null)
  let wcs = $state<WcsService | null>(null)
  let kindTouched = $state(false)
  let busy = $state(false)
  let error = $state('')
  let result = $state<Probe | null>(null)
  let picked = $state<string[]>([])
  let filter = $state('')
  let name = $state('')
  let color = $state('#e11d48')
  /** WFS i OGC API: wszystkie obiekty zamiast tych w widoku mapy, stronicowanie i rozmiar strony. */
  let everything = $state(false)
  let paging = $state(true)
  let pageSize = $state(1000)
  let limit = $state<number>()
  let timeout = $state<number>()
  /** WMS: każda zaznaczona warstwa jako osobna nakładka zamiast jednej wspólnej. */
  let apart = $state(false)
  /** WMS bez dostępu do opisu (CORS): nazwy warstw wpisane ręcznie. */
  let manual = $state('')
  let manualMode = $state(false)


  // Adres podany z zewnątrz (np. z EZiUDP): wpisz i od razu sprawdź usługę.
  $effect(() => {
    const p = catalog.prefill
    if (!p || catalog.tab !== 'url') return
    catalog.prefill = null
    called = p.name ?? ''
    url = p.url
    kind = p.kind
    kindTouched = true
    const about = !!p.about
    void check().then(() => (view = about && shown ? 'about' : 'layers'))
  })

  /** Pod adresem: warstwy do dodania albo opis usługi. */
  let view = $state<'layers' | 'about'>('layers')

  /** Warstwa z rozwiniętymi szczegółami. */
  let opened = $state<string | null>(null)

  function reset() {
    view = 'layers'
    opened = null
    found = []
    failed = []
    shown = null
    atom = null
    csw = null
    wcs = null
    result = null
    picked = []
    error = ''
    locked = false
    manualMode = false
    manual = ''
    filter = ''
  }

  async function check() {
    reset()
    forgetTexts()
    busy = true
    try {
      // Plik rastra albo COPC: czytany z adresu po kawałku, bez usługi.
      if (/\.(tiff?|copc\.laz|laz|las|e57|ply|glb)([?#]|$)/i.test(url)) {
        if (await addRasterUrl(url.trim())) catalog.tab = null
        return
      }
      if (kind === 'auto') {
        const r = await probeAuto(url)
        found = r.found
        failed = r.failed
        if (!r.found.length) {
          locked = r.failed.some((f) => f.status === 401)
          const why = (['cors', 'mixed', 'down'] as const).find((x) => r.failed.some((f) => f.reason === x))
          error = locked
            ? T('Usługa wymaga zalogowania (HTTP 401).')
            : why
              ? r.failed.find((f) => f.reason === why)!.error
              : T('Pod tym adresem nie odpowiada żadna usługa (WMS, WMTS, WFS, WCS, OGC API, ATOM, CSW). Szczegóły każdej próby w debugerze usług.')
          manualMode = true
        } else if (joined.length) showAll()
        else show(r.found[0])
      } else if (kind === 'atom') show({ kind, feed: await fetchAtom(url.trim()) })
      else if (kind === 'csw') show({ kind, title: await probeCsw(url), url: url.trim() })
      else if (kind === 'wcs') show({ kind, service: await probeWcs(url) })
      else show({ kind, probe: await probe(kind, url) })
    } catch (e) {
      error = e instanceof ProbeError ? e.message : T('Nie udało się odczytać opisu usługi: {0}', (e as Error).message)
      locked = e instanceof ProbeError && e.status === 401
      if (kind === 'wms') manualMode = true
    } finally {
      busy = false
    }
  }

  /** Pokazuje jedno ze znalezionych źródeł. */
  /** Liczba obiektów i pól warstw WFS i OGC API (doczytywana w tle, po 4 naraz, do 40 warstw). */
  let stats = $state<Record<string, OfferStats | 'loading'>>({})
  async function loadStats(r: Probe) {
    stats = {}
    if (r.kind !== 'wfs' && r.kind !== 'oapif') return
    const list = r.offers.slice(0, 40)
    for (let i = 0; i < list.length; i += 4) {
      await Promise.all(
        list.slice(i, i + 4).map(async (o) => {
          stats[o.name] = 'loading'
          try {
            const s = await offerStats(r, o)
            if (result === r) stats[o.name] = s
          } catch {
            if (result === r) stats[o.name] = {}
          }
        }),
      )
      if (result !== r) return
    }
  }
  const statText = (s: OfferStats | 'loading' | undefined) =>
    s === 'loading'
      ? T('liczę…')
      : s
        ? [s.count !== undefined ? T('{0} obiektów', s.count.toLocaleString(LOCALE)) : '', s.fields !== undefined ? T('{0} pól', s.fields) : ''].filter(Boolean).join(' · ')
        : ''

  function showAll() {
    shown = 'all'
    view = 'layers'
    opened = null
    result = atom = csw = wcs = null
    picked = []
    error = ''
    name = called
  }

  function show(f: AutoFound) {
    shown = f.kind
    opened = null
    result = null
    atom = null
    csw = null
    wcs = null
    picked = []
    error = ''
    if (f.kind === 'atom') atom = f.feed
    else if (f.kind === 'csw') csw = { url: f.url, title: f.title }
    else if (f.kind === 'wcs') wcs = f.service
    else {
      const r = f.probe
      result = r
      // Nazwa z wykazu mówi więcej niż tytuł z opisu usługi (często „WMS”).
      name = r.kind === 'xyz' ? r.title : r.kind === 'wms' || r.offers.length === 1 ? called : ''
      color = nextColor()
      if (r.offers.length === 1) picked = [r.offers[0].name]
      everything = false
      setPaging(r)
      loadStats(result)
      if (r.kind === 'xyz') error = whyUnavailable(draft([]))
    }
  }

  function setPaging(r: Probe) {
    paging = r.paging !== false
    pageSize = pageOf(r)
  }
  const features = $derived(result?.kind === 'wfs' || result?.kind === 'oapif')

  /** Inna wersja WFS ma własny opis: układy, formaty i limity. */
  async function useVersion(v: string) {
    const was = result!
    busy = true
    error = ''
    try {
      const r = await probe('wfs', was.url, v)
      if (result !== was) return
      if (r.version !== v) error = T('Serwer nie odpowiedział w wersji {0}, tylko w {1}.', v, r.version ?? '?')
      const versions = [...new Set([...(was.versions ?? []), ...(r.versions ?? [])])].sort().reverse()
      const next = { ...r, versions }
      found = found.map((f) => (f.kind === 'wfs' ? { kind: 'wfs', probe: next } : f))
      result = next
      picked = picked.filter((n) => r.offers.some((o) => o.name === n))
      setPaging(r)
      loadStats(result)
    } catch (e) {
      error = T('Nie udało się odczytać opisu usługi: {0}', (e as Error).message)
    } finally {
      busy = false
    }
  }

  /** Pokazywane źródło: adres i tytuł do karty „O usłudze” i do zapisu. */
  const source = $derived.by(() => {
    if (shown === 'all') return { url: url.trim(), title: joined[0]?.title ?? '', count: joinOffers(joined).length }
    if (result) return { url: result.url, title: result.title, count: result.offers.length }
    if (wcs) return { url: wcs.url, title: wcs.title, count: wcs.coverages.length }
    if (atom) return { url: url.trim(), title: atom.title, count: atom.entries.length }
    if (csw) return { url: csw.url, title: csw.title, count: 0 }
    return null
  })
  /** Adres zapisuje się razem z rodzajem, z którym go sprawdzono. */
  const saved = $derived(savedAs(url, kind))
  function keepAddress() {
    if (source) saveAddress({ url, kind, name: called || source.title })
  }

  const foundText = (f: AutoFound) =>
    f.kind === 'atom'
      ? T('{0} wpisów', f.feed.entries.length)
      : f.kind === 'csw'
        ? T('wyszukiwanie')
        : f.kind === 'wcs'
          ? T('{0} pokryć', f.service.coverages.length)
        : T('{0} warstw', f.probe.offers.length)

  /** Odnośnik z katalogu CSW: ten sam formularz z nowym adresem. */
  function openFromCatalog(u: string, k: Mode) {
    url = u
    kind = k
    kindTouched = true
    check()
  }

  const offers = $derived(
    result?.offers.filter((o) => !filter.trim() || fold(`${o.name} ${o.title}`).includes(fold(filter.trim()))) ?? [],
  )
  const raster = $derived(result ? isRaster(result.kind) : false)

  /** Jak warstwa będzie pokazana w układzie mapy. */
  function fitText(o: Offer): { text: string; ok: boolean } {
    const s = draft([o])
    const crs = requestCrs(s, project.crs)
    if (!crs) return { text: whyUnavailable(s), ok: false }
    if (crs === project.crs) return { text: T('w układzie mapy'), ok: true }
    return { text: T('przeliczana z układu {0}', crsName(crs)), ok: true }
  }

  /** Definicja usługi dla wybranych warstw (WMS: jedna warstwa z kilku nazw). */
  const draft = (list: Offer[]): WmsService => draftService(result!, list, { name, color, page: pageSize, paging, limit, timeout })

  const chosen = $derived(result ? result.offers.filter((o) => picked.includes(o.name)) : [])
  const canAdd = $derived(
    !!result && (result.kind === 'xyz' ? !whyUnavailable(draft([])) : result.kind === 'mvt' || chosen.length > 0) && !busy,
  )

  /** Składowe, o które według opisu usługi nie można pytać, od razu pomija kliknięcie narzędziem „Atrybuty”. */
  function keep(id: string) {
    const mute = chosen.filter((o) => o.mute).map((o) => o.name)
    const entry = ui.layers.find((l) => l.id === id)
    if (entry && chosen.length > 1 && mute.length) entry.parts = { mute }
  }

  function add(as: 'overlay' | 'basemap') {
    if (!result) return
    const r = result
    if (r.kind === 'wms' && apart && as === 'overlay' && chosen.length > 1) {
      const ids = chosen.map((o) => addService({ ...draft([o]), label: o.title }, as).id)
      groupServices(ids, name.trim() || r.title)
    } else if (r.kind === 'wms' || r.kind === 'xyz' || r.kind === 'mvt') keep(addService(draft(chosen), as).id)
    else for (const o of chosen) {
      const s = addService({ ...draft([o]), label: chosen.length === 1 && name.trim() ? name.trim() : o.title, color: isRaster(r.kind) ? undefined : (chosen.length > 1 ? nextColor() : color) }, as)
      if (features && everything) wholeLater(s, stats[o.name])
    }
    finish()
  }

  /** Włącza wczytywanie całości; liczba obiektów z okna, a gdy jej jeszcze nie ma, z serwera. */
  async function wholeLater(s: WmsService, known: OfferStats | 'loading' | undefined) {
    const { countObjects, loadWhole } = await import('./wholeservice')
    const n = typeof known === 'object' && known.count !== undefined ? known.count : await countObjects(s)
    const entry = ui.layers.find((l) => l.id === s.id)
    if (entry) await loadWhole(entry, s, n)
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
      error = T('To nie jest poprawny adres (np. https://…).')
      return
    }
    addService(
      {
        kind: 'wms',
        group: T('Dodane usługi'),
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
    listed = false
    url = ''
    kind = 'auto'
    kindTouched = false
    name = ''
    reset()
    close()
  }
</script>

<dialog bind:this={dialog} class="cat surface" aria-labelledby="cat-title" onclose={() => catalog.tab && close()}>
  {#if catalog.tab}
    <header>
      <h2 id="cat-title">{T('Dodaj warstwę')}</h2>
      <button class="ib" aria-label={T('Zamknij')} title={T('Zamknij')} onclick={close}><Icon name="x" size={16} /></button>
    </header>
    <div class="tabs" role="tablist" aria-label={T('Źródło warstwy')} use:rovingKeys>
      <button role="tab" aria-selected={catalog.tab === 'catalog'} tabindex={catalog.tab === 'catalog' ? 0 : -1} onclick={() => (catalog.tab = 'catalog')}>
        {T('Katalog usług')}
      </button>
      {#if POLAND}
        <button role="tab" aria-selected={catalog.tab === 'gugik'} tabindex={catalog.tab === 'gugik' ? 0 : -1} onclick={() => (catalog.tab = 'gugik')}>
          {T('Wykaz GUGiK')}
        </button>
      {/if}
      <button role="tab" aria-selected={catalog.tab === 'url'} tabindex={catalog.tab === 'url' ? 0 : -1} onclick={() => (catalog.tab = 'url')}>
        {T('Usługa z adresu')}
      </button>
      <button role="tab" aria-selected={catalog.tab === 'mine'} tabindex={catalog.tab === 'mine' ? 0 : -1} onclick={() => (catalog.tab = 'mine')}>
        {T('Moje usługi')}{ui.addresses.length ? ` (${ui.addresses.length})` : ''}
      </button>
    </div>

    <div class="body" role="tabpanel">
      {#if catalog.tab === 'catalog'}
        <label class="search">
          <Icon name="search" size={16} />
          <input placeholder={T('Szukaj, np. działki, osnowa, plany')} aria-label={T('Szukaj w katalogu')} bind:value={query} />
        </label>
        {#if mine.length}
          <p class="group">{T('Dodane przez Ciebie')}</p>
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
              <button class="ib" title={T('Usuń z listy')} aria-label={T('Usuń z listy: {0}', s.label)} onclick={() => forget(s)}>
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
        {#if !groups.length && !mine.length}<p class="hint">{T('Nic nie pasuje do „{0}”.', query)}</p>{/if}
        <p class="hint">{T('Część usług pokazuje treść dopiero po przybliżeniu mapy.')}</p>
        {#if POLAND}
          <button class="more" onclick={() => (catalog.tab = 'gugik')}><Icon name="globe" size={15} /> {T('Szukaj w pełnym wykazie usług GUGiK (ponad 400)')}</button>
        {/if}
      {:else if catalog.tab === 'gugik'}
        {#await import('./pl/RegisterView.svelte')}
          <p class="hint">{T('Wczytywanie…')}</p>
        {:then { default: RegisterView }}
          <RegisterView bind:query onopen={(s) => ((listed = true), (catalog.prefill = { url: s.url, kind: s.kind, name: s.name }), (catalog.tab = 'url'))} />
        {/await}
      {:else if catalog.tab === 'mine'}
        <MyServices onopen={(a) => ((listed = false), (catalog.prefill = { url: a.url, kind: a.kind as Mode, name: a.name }), (catalog.tab = 'url'))} />
      {:else}
        {#if listed}<button class="more" onclick={() => (catalog.tab = 'gugik')}><Icon name="chevronLeft" size={15} /> {T('Wróć do wykazu GUGiK')}</button>{/if}
        <form
          class="probe"
          onsubmit={(e) => {
            e.preventDefault()
            check()
          }}
        >
          <label class="field">
            <span>{T('Adres usługi')}</span>
            <input type="url" bind:value={url} placeholder={EXAMPLES[kind]} required oninput={() => ((called = ''), reset())} />
          </label>
          <label class="field">
            <span>{T('Rodzaj')}</span>
            <select
              bind:value={kind}
              onchange={() => {
                kindTouched = true
                reset()
              }}
            >
              {#each KINDS as k (k)}<option value={k}>{MODE_LABEL(k)}</option>{/each}
            </select>
          </label>
          <button class="primary" type="submit" disabled={busy || !url.trim()}>{busy ? T('Sprawdzanie…') : T('Sprawdź usługę')}</button>
        </form>
        <p class="hint">
          {T('Wklej adres usługi bez parametrów albo z nimi (np. skopiowany z Geoportalu). Rodzaj rozpoznaję z adresu; zmień go, jeśli się pomylę. Tryb Auto sprawdza naraz wszystkie rodzaje usług. Dla kafli XYZ adres zawiera {0}, {1} i {2}.', '{z}', '{x}', '{y}')}
        </p>

        {#if error}<p class="error" role="alert">{error}</p>{/if}
        {#if /^https?:\/\/[^/]/.test(url.trim())}{#key locked}<ServiceLogin url={url.trim()} needed={locked} onchange={check} />{/key}{/if}

        {#if found.length > 1 || (found.length && failed.length && kind === 'auto')}
          <div class="pills" role="group" aria-label={T('Znalezione źródła')}>
            {#if joined.length}
              <button class="pill" class:on={shown === 'all'} aria-pressed={shown === 'all'} title={T('Warstwy tych usług na jednej liście')} onclick={showAll}>{T('Razem')} <small>{joined.map((p) => KIND_LABEL[p.kind]).join(' + ')}</small></button>
            {/if}
            {#each found as f (f.kind)}
              <button class="pill" class:on={shown === f.kind} aria-pressed={shown === f.kind} onclick={() => show(f)}>
                {AUTO_LABEL[f.kind]} <small>{foundText(f)}</small>
              </button>
            {/each}
            {#if failed.length}
              <button class="pill off" title={failed.map((x) => `${AUTO_LABEL[x.kind]}: ${x.error}`).join('\n')} onclick={showNetLog}>
                {T('Bez odpowiedzi: {0}', failed.map((x) => AUTO_LABEL[x.kind]).join(', '))}
              </button>
            {/if}
          </div>
        {/if}

        {#if source && shown}
          <div class="views">
            <div class="pills" role="group" aria-label={T('Widok usługi')}>
              <button class="pill" class:on={view === 'layers'} aria-pressed={view === 'layers'} onclick={() => (view = 'layers')}>{T('Co dodać')}{source.count ? ` (${source.count})` : ''}</button>
              {#if shown !== 'all'}<button class="pill" class:on={view === 'about'} aria-pressed={view === 'about'} onclick={() => (view = 'about')}>{T('O usłudze')}</button>{/if}
            </div>
            <button class="keep" disabled={!!saved} title={saved ? T('Zapisana jako {0}', saved.name) : T('Zapisz adres na liście „Moje usługi”, bez dodawania warstwy')} onclick={keepAddress}><Icon name={saved ? 'check' : 'save'} size={15} /> {saved ? T('Adres zapisany') : T('Zapisz adres')}</button>
          </div>
          {#if view === 'about' && shown !== 'all'}{#key `${shown} ${source.url}`}<ServiceInfo kind={shown} url={source.url} title={source.title} maxZoom={result?.maxZoom} layers={source.count} />{/key}{/if}
        {/if}

        {#if view === 'layers'}
        {#if shown === 'all' && joined.length}{#key joined}<JoinedOffers probes={joined} bind:name ondone={finish} />{/key}{/if}
        {#if atom}<AtomView feed={atom} />{/if}
        {#if wcs}{#key wcs.url}<WcsView service={wcs} />{/key}{/if}
        {#if csw}{#key csw.url}<CswView url={csw.url} title={csw.title} onopen={openFromCatalog} />{/key}{/if}

        {#if manualMode}
          <fieldset>
            <legend>{T('Warstwy wpisane ręcznie')}</legend>
            <p class="hint">
              {T('Bez opisu usługi nie wiem, w jakich układach działa. Obraz zostanie pobrany w układzie mapy; jeśli usługa go nie obsługuje, warstwa pokaże błąd.')}
            </p>
            <label class="field">
              <span>{T('Nazwy warstw WMS (po przecinku)')}</span>
              <input bind:value={manual} placeholder={T('np. dzialki,budynki')} />
            </label>
            <label class="field"><span>{T('Nazwa na liście')}</span><input bind:value={name} /></label>
            <div class="actions"><button class="primary" disabled={!manual.trim()} onclick={addManual}>{T('Dodaj jako nakładkę')}</button></div>
          </fieldset>
        {/if}

        {#if result}
          <section class="found" aria-labelledby="found-title">
            <h3 id="found-title">{result.title} <small>{KIND_LABEL[result.kind]}</small></h3>
            {#if result.offers.length}
              {#if result.offers.length > 8}
                <input class="filter" placeholder={T('Filtruj warstwy')} aria-label={T('Filtruj warstwy')} bind:value={filter} />
              {/if}
              <div class="offers" class:tall={opened} role="group" aria-label={T('Warstwy usługi')}>
                {#each offers as o (o.name)}
                  {@const fit = fitText(o)}
                  <div class="line">
                  <label class="offer" class:off={!fit.ok}>
                    <input type="checkbox" value={o.name} bind:group={picked} disabled={!fit.ok} />
                    <span>
                      <span class="t">{o.title}</span>
                      <small>{o.name !== o.title ? `${o.name} · ` : ''}<span class:why={!fit.ok}>{fit.text}</span>{statText(stats[o.name]) ? ` · ${statText(stats[o.name])}` : ''}{o.crs.length ? ' ' + T('· układy: {0}', o.crs.map((c) => c.replace('EPSG:', '')).join(', ')) : ''}</small>
                    </span>
                  </label>
                  <button class="ib" aria-expanded={opened === o.name} title={T('Szczegóły warstwy')} aria-label={T('Szczegóły warstwy {0}', o.title)} onclick={() => (opened = opened === o.name ? null : o.name)}><Icon name={opened === o.name ? 'chevronUp' : 'info'} size={15} /></button>
                  {#if opened === o.name}<LayerInfo source={result} offer={o} service={draft([o])} onzoom={close} />{/if}
                  </div>
                {/each}
              </div>
              {#if result.kind === 'wms' && result.offers.length > 1}
                <div class="how" role="radiogroup" aria-label={T('Sposób dodania')}>
                  <label title={T('Mniej zapytań do serwera; składowe wyłączysz i ostylujesz na liście warstw')}><input type="radio" name="how" checked={!apart} onchange={() => (apart = false)} /> {T('Jedna nakładka z listą warstw')}</label>
                  <label title={T('Osobne krycie i kolejność każdej warstwy; trafią do wspólnej grupy')}><input type="radio" name="how" checked={apart} onchange={() => (apart = true)} /> {T('Każda warstwa osobno')}</label>
                </div>
              {/if}
              <p class="hint">
                {result.kind === 'wms'
                  ? T('Składowe jednej nakładki wyłączysz, ostylujesz i rozdzielisz później na liście warstw.')
                  : result.kind === 'mvt'
                    ? T('Zaznaczone warstwy kafli trafią na mapę jako jedna nakładka; bez zaznaczenia wszystkie.')
                    : T('Każda zaznaczona warstwa będzie osobną nakładką.')}
              </p>
            {/if}
            <div class="opts">
              <label class="field"><span>{T('Nazwa na liście')}</span><input bind:value={name} placeholder={chosen.length === 1 ? chosen[0].title : result.title} /></label>
              {#if !raster && !result.tileStyle}
                <label class="field color"><span>{T('Kolor obiektów')}</span><input type="color" bind:value={color} /></label>
              {/if}
            </div>
            {#if result.kind === 'mvt'}
              <p class="hint">
                {result.tileStyle ? T('Mapa będzie wyglądać jak u źródła. W ustawieniach warstwy wyłączysz styl albo samo tło.') : T('Kafle wektorowe są przeliczane do układu mapy i rysowane jednym kolorem. Aby zobaczyć je z wyglądem autora, podaj adres stylu (style.json).')}
              </p>
              {#if result.tileStyle?.notes.length}
                <details class="hint">
                  <summary>{T('Czego nie odtworzono ({0})', result.tileStyle.notes.length)}</summary>
                  <ul>{#each result.tileStyle.notes as n (n)}<li>{n}</li>{/each}</ul>
                </details>
              {/if}
            {:else if features}
              <fieldset class="fetch">
                <legend>{T('Pobieranie obiektów')}</legend>
                <div class="how" role="radiogroup" aria-label={T('Zakres pobierania')}>
                  <label title={T('Obiekty są pobierane po przybliżeniu mapy (ok. 1:150 000) i zostają po jej przesunięciu')}><input type="radio" name="range" checked={!everything} onchange={() => (everything = false)} /> {T('Tylko w zasięgu mapy')}</label>
                  <label title={T('Od razu cała warstwa, niezależnie od widoku i skali')}><input type="radio" name="range" checked={everything} onchange={() => (everything = true)} /> {T('Wszystkie obiekty')}</label>
                </div>
                <WfsPaging kind={result.kind} bind:paging bind:page={pageSize} bind:limit bind:timeout most={result.most} />
                {#if result.kind === 'wfs' && result.version}
                  <label class="version">
                    {T('Wersja WFS')}
                    <select value={result.version} disabled={busy} onchange={(e) => useVersion(e.currentTarget.value)}>
                      {#each result.versions?.length ? result.versions : [result.version] as v, i (v)}<option value={v}>{v}{i === 0 && (result.versions?.length ?? 0) > 1 ? ` (${T('najnowsza')})` : ''}</option>{/each}
                    </select>
                  </label>
                {/if}
              </fieldset>
            {/if}
            <div class="actions">
              {#if raster}<button disabled={!canAdd} onclick={() => add('basemap')}>{T('Ustaw jako podkład')}</button>{/if}
              <button class="primary" disabled={!canAdd} onclick={() => add('overlay')}>
                {T('Dodaj jako nakładkę{0}', chosen.length > 1 && (result.kind !== 'wms' || apart) && result.kind !== 'mvt' ? ` (${chosen.length})` : '')}
              </button>
            </div>
          </section>
        {/if}
        {/if}
        <p class="hint">{T('Dodane usługi są zapisywane na tym urządzeniu i widoczne w katalogu w grupie „Dodane przez Ciebie”.')}</p>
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
  .fetch {
    display: grid;
    gap: 8px;
  }
  .version {
    white-space: nowrap;
    justify-self: start;
    display: flex;
    align-items: center;
    gap: 8px;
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
    flex-wrap: wrap;
    gap: 0 4px;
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
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    gap: 8px;
    min-height: 0;
    overflow-y: auto;
    padding: 12px 18px 16px;
  }
  .pill.off {
    white-space: normal;
    text-align: left;
  }
  .how {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 16px;
  }
  .how label {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .how input {
    width: 15px;
    height: 15px;
    margin: 0;
    accent-color: var(--accent);
  }
  .views {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .keep {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border-radius: 10px;
    font-size: 0.8rem;
  }
  .more {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    justify-self: start;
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
  .offers.tall {
    max-height: 480px;
  }
  .line {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    border-bottom: 1px solid var(--field-edge);
  }
  .line > :global(.info) {
    grid-column: 1 / -1;
  }
  .line:last-child {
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
  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .pill {
    padding: 4px 12px;
    border-radius: 999px;
    font-size: 0.82rem;
  }
  .pill.on {
    background: var(--select-bg);
    border-color: var(--accent);
  }
  .pill.off {
    opacity: 0.7;
    font-size: 0.78rem;
  }
  .pill small {
    opacity: 0.75;
  }
</style>
