<script lang="ts">
  import { lang, LANGUAGES, setLanguage, T, type Lang } from './i18n'
  import { untrack } from 'svelte'
  import { rovingKeys } from './a11y'
  import { fadeIn, MOTION, segmented } from './motion'
  import { sheetPlace } from './pl/sheetplace.svelte'
  import Icon from './Icon.svelte'
  import { MARK, MARK_COLORS } from './mark'
  import { CALC_GROUPS, CALCS } from './calcs'
  import {
    dxfTextHeight,
    exportPoints,
    exportPointsDxf,
    exportReport,
    importPoints,
    printReport,
    projectFile,
  } from './files.svelte'
  import { openProjectFile, saveProjectFile } from './projectfile.svelte'
  import { newLayer } from './newlayer.svelte'
  import { accent } from './accent.svelte'
  import { allowGpu, gpu, softwareGpu } from './gpu.svelte'
  import { gdal, gdalInfo } from './gdal.svelte'
  import { postgis } from './postgis.svelte'
  import { engine } from './gml-engine'
  import { exportLayerDxf, exportPointsGml, gml, importGeodatabase, replaceLayers } from './gml.svelte'
  import type { IconName } from './icons'
  import { catalog } from './layers.svelte'
  import { measure } from './measure.svelte'
  import { packs } from './fieldpack/open.svelte'
  import { openPrints, webMap } from './print/open.svelte'
  import { printView } from './print.svelte'
  import { openTool } from './toolpick.svelte'
  import { close3d, toggle3d, view3d } from './view3d.svelte'
  import { copyViewLink } from './viewlink.svelte'
  import { nativeHttp, netLog } from './net.svelte'
  import { choosePortal, openExternal, pin, PORTALS } from './portals.svelte'
  import CrsChange from './CrsChange.svelte'
  import CrsPicker from './CrsPicker.svelte'
  import { gml2021 } from './gml2021/module.svelte'
  import { POLAND, setPoland } from './poland'
  import { CRS_LIST, ensureCrs, recentCrs } from './crs'
  import { history } from './history.svelte'
  import {
    UI_DEFAULTS,
    asks,
    closeBubble,
    docKey,
    env,
    layerDoc,
    notify,
    openTaskPicker,
    project,
    recentTypes,
    selection,
    showDownload,
    showEziudp,
    showLocate,
    showScan,
    showCompare,
    showSheets,
    showSection,
    showNotes,
    showOffline,
    showNetLog,
    showReport,
    startCalc,
    stepHistory,
    toggleLayersSide,
    ui,
    type Precision,
    type RibbonTab,
  } from './project.svelte'
  import type { XY } from './core'
  import type { Snippet } from 'svelte'
  import { editing } from './geomedit.svelte'
  import { context, contextTab, contextTabs, docked, editable, openContext, type ContextTab } from './ribbontabs.svelte'
  import { lookOf } from './toollook.svelte'

  interface Props {
    crsLabel: string
    onzoom: (points: XY[]) => void
    /** `reproject`: przeliczyć punkty, żeby zostały w tym samym miejscu, albo zostawić liczby. */
    onchangecrs: (code: string, reproject: boolean) => void
    /** Otwarte narzędzie albo obliczenie, na karcie panelu (poza telefonem). */
    tool?: Snippet
  }
  let { crsLabel, onzoom, onchangecrs, tool }: Props = $props()

  const recent = $derived(recentTypes(4))
  /** Warstwa GML do DXF: otwarta w panelu, a gdy jest jedna, ta jedna. */
  const dxfLayer = $derived(
    gml.layers.find((l) => layerDoc()?.kind === 'gml' && layerDoc()!.id === l.id && !l.released) ??
      (gml.layers.filter((l) => !l.released).length === 1 ? gml.layers.find((l) => !l.released) : undefined),
  )

  /** Układ wybrany na liście, czekający na decyzję, co zrobić z punktami. */
  let pendingCrs = $state<string | null>(null)
  const showLayers = () => toggleLayersSide()

  let crsPicker = $state(false)
  /** Polskie układy i ostatnio używane inne. */
  const crsOptions = $derived((void project.crs, [...CRS_LIST.filter((c) => POLAND || c.code === project.crs), ...recentCrs()]))

  function pickCrs(e: Event & { currentTarget: HTMLSelectElement }) {
    const code = e.currentTarget.value
    // Lista wraca do obecnego układu, dopóki zmiana się nie dokona.
    e.currentTarget.value = project.crs
    if (code === 'other') crsPicker = true
    else chooseCrs(code)
  }

  async function chooseCrs(code: string) {
    crsPicker = false
    if (code === project.crs) return
    try {
      await ensureCrs(code)
    } catch (e) {
      return notify(T('Nie zmieniono układu: {0}', e instanceof Error ? e.message : String(e)), 'error')
    }
    if (project.points.length) pendingCrs = code
    else onchangecrs(code, true)
  }

  const TAB_ICONS: Record<RibbonTab, IconName> = { project: 'folder', calc: 'calculator', map: 'map', tools: 'gear', net: 'globe' }
  const TABS: [RibbonTab, string][] = [
    ['project', T('Projekt')],
    ['calc', T('Obliczenia')],
    ['map', T('Mapa')],
    ['tools', T('Analiza')],
    ['net', T('Usługi sieciowe')],
  ]

  /** Na telefonie obliczenia mają własną kartę paska, więc nie powtarzają się w menu. */
  const tabs = $derived(env.phone ? TABS.filter(([id]) => id !== 'calc') : TABS)
  const fixed = $derived(env.phone && ui.ribbonTab === 'calc' ? 'project' : ui.ribbonTab)
  const tab = $derived(contextTab() ?? fixed)
  const editLayer = $derived(editable())
  const CONTEXT: Record<Exclude<ContextTab, 'tool'>, { icon: IconName; label: string }> = { edit: { icon: 'pencil', label: T('Edycja') }, notes: { icon: 'leader', label: T('Adnotacje') }, scene: { icon: 'cube', label: T('Widok 3D') } }
  const NOTES_HINT = T('Opisy ze strzałką, strzałki, obszary i wymiary na mapie')
  const contextOf = (id: ContextTab) => (id === 'tool' ? lookOf(docKey(ui.active)) : CONTEXT[id])
  /** Adnotacje: na telefonie okno, poza nim karta. */
  function openNotes() {
    if (env.phone) return showNotes()
    if (view3d.open) void close3d()
    openContext('notes')
  }
  // Okno adnotacji zapisane przez starszą wersję albo otwarte przed obrotem ekranu przechodzi na kartę.
  $effect(() => {
    if (env.phone || !ui.bubbles.includes('notes')) return
    untrack(() => {
      const open = ui.active?.kind === 'notes'
      closeBubble('notes')
      if (open) openNotes()
    })
  })
  // Otwarte narzędzie i początek rysowania otwierają swoją kartę; zwinięta wstążka po zakończeniu znów się zwija.
  let folded = false
  function raise(id: ContextTab) {
    folded ||= ui.ribbonCollapsed
    openContext(id)
  }
  const busy = $derived(!!editing.layer || docked())
  $effect(() => {
    void [asks.n, docKey(ui.active)]
    if (docked()) untrack(() => raise('tool'))
  })
  $effect(() => {
    if (editing.layer) untrack(() => editable() && raise('edit'))
    // Po rysowaniu wraca narzędzie, które było otwarte.
    else untrack(() => context.open === 'edit' && docked() && raise('tool'))
  })
  $effect(() => {
    if (busy) return
    untrack(() => {
      if (folded) ui.ribbonCollapsed = true
      folded = false
    })
  })
  const collapsed = $derived(ui.ribbonCollapsed && !env.phone)

  function togglePin() {
    pin.active = !pin.active
    if (pin.active) {
      ui.addByClick = false
      notify(T('Kliknij miejsce na mapie (przy StreetView przeciągnij w stronę patrzenia). Esc anuluje.'))
    }
  }

  async function copyPinLink() {
    try {
      await navigator.clipboard.writeText(pin.lastUrl)
      notify(T('Skopiowano adres.'))
    } catch {
      notify(T('Nie udało się skopiować do schowka.'), 'error')
    }
  }

  function pickTab(t: RibbonTab) {
    if (!env.phone && tab === t && !ui.ribbonCollapsed) ui.ribbonCollapsed = true
    else {
      context.open = null
      ui.ribbonTab = t
      if (!env.phone) ui.ribbonCollapsed = false
    }
  }

  $effect(() => {
    if (tab === 'project') void gdalInfo()
  })
  const MANUAL = `https://github.com/Rzezimioszek/pikieta/blob/main/docs/${lang === 'pl' ? 'podrecznik' : 'manual'}.md`

  const PRECISION: [keyof Precision, string, number][] = [
    ['coord', T('Współrzędne'), 4],
    ['length', T('Długości'), 4],
    ['angle', T('Kąty [g]'), 6],
    ['area', T('Pola [m²]'), 4],
  ]

  function newProject() {
    const n = project.points.length + project.calcs.length + project.report.length + gml.layers.length
    if (n && !confirm(T('Zacząć nowy projekt? Punkty, obliczenia, raport i warstwy zostaną usunięte.'))) return
    replaceLayers([])
    project.points = []
    project.calcs = []
    project.report = []
    project.layouts = []
    project.notes = []
    project.views = []
    selection.clear()
    ui.active = null
    ui.layerDoc = null
    ui.bubbles = []
    projectFile.name = ''
    localStorage.removeItem('pikieta.paczka')
    notify(T('Nowy projekt.'))
  }

  async function doOpen() {
    const pts = await openProjectFile()
    if (pts?.length) onzoom(pts)
  }

  function doImportGml() {
    void import('./addfile').then((m) => m.addFiles())
  }

  async function doImport() {
    const pts = await importPoints()
    if (pts.length) onzoom(pts)
  }

  // Szerokość panelu: jedna dla listy poleceń i otwartego narzędzia, żeby panel sam się nie poszerzał.
  const MIN_WIDTH = 230
  let box = $state<HTMLElement>()
  const maxWidth = () => Math.max(320, Math.round(window.innerWidth * 0.6))
  const width = $derived(ui.ribbonWidth)
  function resize(to: number) {
    ui.ribbonWidth = Math.round(Math.min(maxWidth(), Math.max(MIN_WIDTH, to)))
  }
  function dragWidth(e: PointerEvent) {
    e.preventDefault()
    const right = box!.getBoundingClientRect().right
    const move = (ev: PointerEvent) => resize(right - ev.clientX)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), { once: true })
  }
  /** Strzałki przesuwają granicę w swoją stronę: w lewo poszerza. */
  function widthKeys(e: KeyboardEvent) {
    const d = { ArrowLeft: 1, ArrowRight: -1 }[e.key]
    if (!d) return
    e.preventDefault()
    resize(width + 24 * d)
  }
</script>

{#snippet big(icon: IconName, label: string, action: () => void, opts: { on?: boolean; disabled?: boolean; title?: string } = {})}
  <button
    class="big"
    class:on={opts.on}
    aria-pressed={opts.on}
    disabled={opts.disabled}
    title={opts.title ?? label}
    onclick={action}
  >
    <Icon name={icon} size={22} />
    <span>{label}</span>
  </button>
{/snippet}

{#snippet ribbonGroup(cap: string, items: Snippet)}
  <div class="group">
    <div class="btns">{@render items()}</div>
    <span class="cap">{cap}</span>
  </div>
{/snippet}

<header class="ribbon surface" class:collapsed class:docked={tab === 'tool'} bind:this={box} style:--ribbon-width={`${width}px`}>
  {#if !env.phone && !collapsed}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="grip"
      role="separator"
      tabindex="0"
      aria-orientation="vertical"
      aria-label={T('Szerokość prawego panelu')}
      title={T('Przeciągnij, żeby zmienić szerokość. Dwuklik przywraca domyślną.')}
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={maxWidth()}
      aria-valuenow={width}
      onpointerdown={dragWidth}
      ondblclick={() => resize(UI_DEFAULTS.ribbonWidth)}
      onkeydown={widthKeys}
    ></div>
  {/if}
  <div class="strip">
    <button class="burger" title={T('Panel boczny: historia obliczeń i warstwy')} aria-label={T('Panel boczny')} aria-pressed={ui.sidebar} onclick={() => (ui.sidebar = !ui.sidebar)}>
      <Icon name="menu" />
    </button>
    <h1 class="brand">
      <svg viewBox="0 0 512 512" aria-hidden="true">
        <rect width="512" height="512" rx="112" fill={MARK_COLORS.tile} />
        <path fill={MARK_COLORS.pole} fill-rule="evenodd" d={MARK.pole} />
        <circle cx={MARK.prism[0]} cy={MARK.prism[1]} r={MARK.prism[2]} fill={MARK_COLORS.prism} />
      </svg>
      Pikieta
    </h1>
    <button class="burger" title={history.undo ? T('Cofnij: {0} (Ctrl+Z)', history.undo) : T('Nie ma czego cofnąć (Ctrl+Z)')} aria-label={T('Cofnij')} disabled={!history.undo || history.busy} onclick={() => stepHistory('undo')}>
      <Icon name="undo" />
    </button>
    <button class="burger" title={history.redo ? T('Ponów: {0} (Ctrl+Y)', history.redo) : T('Nie ma czego ponowić (Ctrl+Y)')} aria-label={T('Ponów')} disabled={!history.redo || history.busy} onclick={() => stepHistory('redo')}>
      <Icon name="redo" />
    </button>
    <div class="tabs" class:segmented={!env.phone} role="tablist" aria-label={T('Wstążka')} use:rovingKeys use:segmented>
      {#each tabs as [id, label] (id)}
        <button
          role="tab"
          id="ribbon-tab-{id}"
          aria-label={label}
          title={label}
          aria-selected={tab === id}
          aria-controls={collapsed ? undefined : 'ribbon-panel'}
          tabindex={tab === id ? 0 : -1}
          class:on={tab === id && !collapsed} onclick={() => pickTab(id)}>
          <Icon name={TAB_ICONS[id]} size={19} /><span>{env.phone ? label : id === 'net' ? T('Usługi') : id === 'calc' ? T('Oblicz') : label}</span>
        </button>
      {/each}
      {#each contextTabs() as id (id)}
        {@const c = contextOf(id)}
        <button
          role="tab"
          id="ribbon-tab-{id}"
          aria-label={c.label}
          title={id === 'edit' && editLayer ? T('Rysowanie i zmiana obiektów warstwy {0}', editLayer.name) : id === 'scene' ? T('Teren, warstwy i światło w widoku 3D') : id === 'tool' ? c.label : NOTES_HINT}
          aria-selected={tab === id}
          aria-controls={collapsed ? undefined : 'ribbon-panel'}
          tabindex={tab === id ? 0 : -1}
          class="context"
          class:on={tab === id && !collapsed}
          onclick={() => (tab === id && !collapsed ? (ui.ribbonCollapsed = true) : openContext(id))}>
          <Icon name={c.icon} size={19} /><span>{c.label}</span>
        </button>
      {/each}
    </div>
    <label class="crs" title={T('Układ współrzędnych projektu: kliknij, żeby zmienić')}>
      <Icon name="globe" size={14} />
      <select aria-label={T('Układ współrzędnych projektu')} value={project.crs} onchange={pickCrs}>
        {#each crsOptions as c (c.code)}<option value={c.code}>{c.label}</option>{/each}
        <option value="other">{T('Inny układ…')}</option>
      </select>
    </label>
    <select class="lang" aria-label="Język / Language" title="Język / Language" value={lang} onchange={(e) => setLanguage(e.currentTarget.value as Lang)}>
      {#each LANGUAGES as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
    </select>
    <div class="flags">
      <label class="pl" title={T('Polskie usługi, portale, katalog i układy. Zmiana wczytuje program od nowa.')}>
        <input type="checkbox" checked={POLAND} onchange={(e) => setPoland(e.currentTarget.checked)} /> {T('Polska')}
      </label>
      {#if POLAND}
        <label class="pl" title={T('Kontrola plików EGiB, GESUT i BDOT500 według schematów z 2021 r. Karta Kontrola we właściwościach warstwy GML.')}>
          <input type="checkbox" bind:checked={gml2021.on} /> {T('GML 2021')}
        </label>
      {/if}
    </div>
    <button
      class="fold"
      title={ui.ribbonCollapsed ? T('Rozwiń wstążkę') : T('Zwiń wstążkę')}
      aria-expanded={!ui.ribbonCollapsed}
      onclick={() => (ui.ribbonCollapsed = !ui.ribbonCollapsed)}
    >
      <Icon name={ui.ribbonCollapsed ? 'chevronLeft' : 'chevronRight'} />
    </button>
  </div>

  {#if !collapsed && tab === 'tool'}
    <div class="dock" id="ribbon-panel" role="tabpanel" aria-labelledby="ribbon-tab-tool">
      <div class="dockin" in:fadeIn={{ duration: MOTION.fast }}>{@render tool?.()}</div>
    </div>
  {:else if !collapsed}
    {#key tab}
    <div class="body" id="ribbon-panel" role="tabpanel" aria-labelledby="ribbon-tab-{tab}" in:fadeIn={{ duration: MOTION.fast }}>
      {#if tab === 'edit' && editLayer}
        {#await import('./EditTools.svelte') then { default: EditTools }}{#key editLayer.id}<EditTools layer={editLayer} {big} group={ribbonGroup} />{/key}{/await}
      {:else if tab === 'scene'}
        {#await import('./SceneSettings.svelte') then { default: SceneSettings }}<SceneSettings />{/await}
      {:else if tab === 'notes'}
        {#await import('./NotesView.svelte') then { default: NotesView }}<NotesView {big} group={ribbonGroup} />{/await}
      {:else if tab === 'project'}
        <div class="group">
          <div class="btns">
            {@render big('file', T('Nowy'), newProject, { title: T('Nowy projekt') })}
            {@render big('folder', T('Otwórz'), doOpen, { title: T('Otwórz projekt z pliku (Ctrl+O)') })}
            {@render big('save', T('Zapisz'), saveProjectFile, { title: T('Zapisz projekt do pliku (Ctrl+S)') })}
            {@render big('pin', T('Paczka w teren'), () => (packs.open = true), { title: T('Jeden plik z projektem, danymi, mapą offline i zdjęciami na telefon; potem lista zmian do przyjęcia') })}
          </div>
          <span class="cap">{T('Projekt{0}', projectFile.name ? `: ${projectFile.name}` : '')}</span>
        </div>
        <div class="group">
          <div class="btns">
            {@render big('upload', T('Wczytaj'), doImport, { title: T('Wczytaj wykaz współrzędnych (TXT, CSV, Excel, ODS) z podglądem') })}
            {@render big('download', T('Zapisz'), exportPoints, {
              title: T('Zapisz wykaz współrzędnych (TXT)'),
              disabled: project.points.length === 0,
            })}
            <label class="stack">
              <span>{T('Kolumny')}</span>
              <select bind:value={ui.yx} aria-label={T('Kolejność kolumn w pliku')}>
                <option value={false}>{T('Nr X Y')}</option>
                <option value={true}>{T('Nr Y X')}</option>
              </select>
            </label>
          </div>
          <span class="cap">{T('Wykaz współrzędnych')}</span>
        </div>
        <div class="group">
          <div class="btns">
            {@render big('layers', T('Wczytaj warstwę'), doImportGml, { title: T('Wczytaj plik dowolnego obsługiwanego formatu: warstwy (GML, DXF, DWG, Shapefile, GeoJSON, KML, GPX, CSV z WKT, ZIP), rastry, chmury punktów i modele 3D') })}
            {@render big('map', T('Skan'), showScan, {
              on: ui.active?.kind === 'scan',
              title: T('Kalibracja skanu: stara mapa, szkic, zdjęcie albo PDF wpasowane na punkty o znanych współrzędnych'),
            })}
            {@render big('camera', T('Zdjęcia'), () => void import('./photos.svelte').then((m) => m.pickPhotos()), { title: T('Zdjęcia z telefonu albo drona jako punkty w miejscach zapisanych w pliku (EXIF)') })}
            {#if engine.native}
              {@render big('folder', T('Geobaza'), importGeodatabase, { title: T('Otwórz geobazę Esri (katalog .gdb) przez GDAL zainstalowany w systemie') })}
              {@render big('info', gdal.info ? `GDAL ${gdal.info.version}` : gdal.info === null ? T('Brak GDAL') : 'GDAL', () => (gdal.open = true), {
                on: gdal.open,
                title: T('Czy na tym komputerze jest GDAL, który otwiera geobazy, DGN i inne formaty'),
              })}
            {/if}
            {@render big('download', T('Punkty do GML'), exportPointsGml, {
              title: T('Zapisz punkty projektu jako GML 3.2'),
              disabled: project.points.length === 0,
            })}
          </div>
          <span class="cap">{T('Warstwy')}</span>
        </div>
        <div class="group">
          <div class="btns">
            {@render big('download', T('Punkty'), exportPointsDxf, {
              title: T('Punkty projektu jako DXF: znak, numer, wysokość i kod na osobnych warstwach (AutoCAD, QGIS, C-Geo)'),
              disabled: project.points.length === 0,
            })}
            {@render big('download', T('Warstwa GML'), () => dxfLayer && exportLayerDxf(dxfLayer, dxfTextHeight(), ui.dxfScale || 500), {
              title: dxfLayer
                ? T('Warstwa {0} jako DXF (klasy na osobnych warstwach)', dxfLayer.name)
                : T('Otwórz warstwę (panel Warstwy), żeby zapisać ją jako DXF'),
              disabled: !dxfLayer,
            })}
            <label class="stack">
              <span>{T('Opisy')}</span>
              <select bind:value={ui.dxfScale} aria-label={T('Skala opisów w DXF')} title={T('Wysokość tekstu 2 mm na papierze w tej skali')}>
                {#each [250, 500, 1000, 2000, 5000] as s (s)}<option value={s}>1:{s}</option>{/each}
              </select>
            </label>
          </div>
          <span class="cap">DXF</span>
        </div>
        <div class="group">
          <div class="btns">
            {@render big('report', T('Pokaż'), showReport, { title: T('Pokaż raport obliczeń') })}
            {@render big('download', 'TXT', () => exportReport(crsLabel, 'txt'), {
              title: T('Zapisz raport jako tekst'),
              disabled: project.report.length === 0,
            })}
            {@render big('download', 'HTML', () => exportReport(crsLabel, 'html'), {
              title: T('Zapisz raport jako stronę HTML'),
              disabled: project.report.length === 0,
            })}
            {@render big('printer', T('Drukuj'), () => printReport(crsLabel), {
              title: T('Drukuj raport albo zapisz jako PDF'),
              disabled: project.report.length === 0,
            })}
          </div>
          <span class="cap">{T('Raport')}</span>
        </div>
        <div class="group">
          <div class="btns precision">
            {#each PRECISION as [key, label, max] (key)}
              <label class="stack">
                <span>{label}</span>
                <select bind:value={project.precision[key]} aria-label={T('Miejsca po przecinku: {0}', label)}>
                  {#each Array.from({ length: max + 1 }, (_, i) => i) as d (d)}
                    <option value={d}>{d === 0 ? '1' : `0.${'0'.repeat(d - 1)}1`}</option>
                  {/each}
                </select>
              </label>
            {/each}
          </div>
          <span class="cap">{T('Miejsca po przecinku (zaokrąglanie do parzystej)')}</span>
        </div>
        <div class="group">
          <div class="btns precision">
            <label class="stack">
              <span>{T('Animacje')}</span>
              <select bind:value={ui.motion} aria-label={T('Animacje i efekty')}>
                <option value="full">{T('płynne')}</option>
                <option value="lite">{T('płynne, bez rozmycia tła')}</option>
                <option value="off">{T('wyłączone')}</option>
              </select>
            </label>
            <label class="stack" title={gpu.name ?? T('Brak WebGL2: karta graficzna lub przeglądarka nie obsługuje przyspieszenia.')}>
              <span>{T('Karta graficzna')}</span>
              <select value={gpu.allowed ? 'on' : 'off'} disabled={!gpu.name} onchange={(e) => allowGpu(e.currentTarget.value === 'on')} aria-label={T('Karta graficzna')}>
                <option value="on">{T('używaj')}</option>
                <option value="off">{T('oszczędzaj')}</option>
              </select>
              {#if gpu.name}<small>{softwareGpu ? T('Karta niedostępna: rysuje procesor') : gpu.name}</small>{/if}
            </label>
            {#if accent.system}
              <label class="stack">
                <span>{T('Kolor programu')}</span>
                <select bind:value={ui.accent} aria-label={T('Kolor programu')}>
                  <option value="system">{T('jak w Windows')}</option>
                  <option value="own">{T('Pikiety')}</option>
                </select>
              </label>
            {/if}
          </div>
          <span class="cap">{T('Wygląd')}</span>
        </div>
        <div class="group">
          <div class="btns">
            {@render big('info', T('Podręcznik'), () => openExternal(MANUAL).catch((e: Error) => notify(e.message, 'error')), { title: T('Podręcznik użytkownika w przeglądarce') })}
          </div>
          <span class="cap">{T('Pomoc')}</span>
        </div>
      {:else if tab === 'calc'}
        <div class="group">
          <div class="btns">
            {@render big('plus', T('Nowe obliczenie'), () => openTaskPicker(), { title: T('Okno wyboru zadania (Ctrl+K)') })}
          </div>
          <span class="cap">{T('Wszystkie zadania')}</span>
        </div>
        <div class="group">
          <div class="btns">
            {#each CALC_GROUPS as g (g.label)}
              {@render big(CALCS[g.types[0]].icon, g.label, () => openTaskPicker(g.label), {
                title: `${g.label}: ${g.types.map((t) => CALCS[t].label).join(', ')}`,
              })}
            {/each}
          </div>
          <span class="cap">{T('Grupy zadań')}</span>
        </div>
        {#if recent.length}
          <div class="group">
            <div class="btns">
              {#each recent as t (t)}
                {@render big(CALCS[t].icon, CALCS[t].label, () => startCalc(t), { title: T('Nowe: {0}. {1}', CALCS[t].label, CALCS[t].hint) })}
              {/each}
            </div>
            <span class="cap">{T('Ostatnio używane')}</span>
          </div>
        {/if}
      {:else if tab === 'map'}
        <div class="group">
          <div class="btns">
            <label class="stack wide">
              <span>{T('Układ współrzędnych')}</span>
              <select value={project.crs} onchange={pickCrs}>
                {#each crsOptions as c (c.code)}<option value={c.code}>{c.label}</option>{/each}
                <option value="other">{T('Inny układ…')}</option>
              </select>
            </label>
          </div>
          <span class="cap">{T('Mapa')}</span>
        </div>
        <div class="group">
          <div class="btns">
            {@render big('layers', T('Warstwy'), showLayers, {
              on: ui.sidebar && ui.side === 'layers',
              title: T('Panel warstw: podkład, nakładki, GML i punkty, ich kolejność i widoczność'),
            })}
            {@render big('plus', T('Z katalogu'), () => (catalog.tab = 'catalog'), {
              title: POLAND ? T('Dodaj nakładkę z katalogu usług GUGiK i innych instytucji') : T('Dodaj nakładkę z katalogu usług'),
            })}
            {@render big('globe', T('Z adresu'), () => (catalog.tab = 'url'), {
              title: T('Dodaj usługę WMS, WMTS, WFS, OGC API Features albo kafle XYZ po adresie'),
            })}
            {@render big('pencil', T('Nowa'), () => (newLayer.open = true), { title: T('Nowa, pusta warstwa do rysowania') })}
            {@render big('pointAdd', T('W terenie'), () => void import('./fieldwork.svelte').then((m) => m.startField()), { title: T('Zbieranie punktów, linii i wieloboków z GPS albo krzyżem na środku mapy, z formularzem i zdjęciem') })}
          </div>
          <span class="cap">{T('Warstwy')}</span>
        </div>
        <div class="group">
          <div class="btns">
            {@render big('pointAdd', T('Dodawaj'), () => (ui.addByClick = !ui.addByClick), {
              on: ui.addByClick,
              title: T('Dodawaj punkty kliknięciem na mapie'),
            })}
            {@render big('fit', T('Wszystkie'), () => onzoom(project.points), {
              title: T('Pokaż wszystkie punkty'),
              disabled: project.points.length === 0,
            })}
            {@render big('selectAll', T('Zaznaczone'), () => onzoom(project.points.filter((p) => selection.has(p.id))), {
              title: T('Przybliż do zaznaczonych punktów'),
              disabled: selection.size === 0,
            })}
          </div>
          <span class="cap">{T('Punkty')}</span>
        </div>
        <div class="group">
          <div class="btns">
            {@render big('ruler', T('Odległość'), () => (measure.kind = measure.kind === 'line' ? null : 'line'), {
              on: measure.kind === 'line',
              title: T('Zmierz długość łamanej na mapie (w układzie i na elipsoidzie), bez zakładania punktów'),
            })}
            {@render big('area', T('Powierzchnia'), () => (measure.kind = measure.kind === 'area' ? null : 'area'), {
              on: measure.kind === 'area',
              title: T('Zmierz powierzchnię i obwód wieloboku na mapie'),
            })}
          </div>
          <span class="cap">{T('Pomiar')}</span>
        </div>
        <div class="group">
          <div class="btns">
            {#if !env.phone}
              {@render big('table', T('Tabela'), () => (ui.tableMode = ui.tableMode === 'hidden' ? 'half' : 'hidden'), { on: ui.tableMode !== 'hidden', title: T('Pokaż albo ukryj tabelę atrybutów pod mapą') })}
            {/if}
            {@render big('cube', T('Widok 3D'), toggle3d, { on: view3d.open, title: T('Teren, bryły, chmury punktów i warstwy w trzech wymiarach') })}
            {@render big('mountain', T('Przekrój'), showSection, { on: ui.active?.kind === 'section', title: T('Przekrój pionowy wzdłuż linii: teren, chmury punktów, przewody z rzędnymi, budynki i działki') })}
            {@render big('split', T('Porównanie'), showCompare, { on: ui.active?.kind === 'compare', title: T('Dwie mapy obok siebie, rozdzielone przesuwaną linią: inny podkład, inna data albo zapisany widok') })}
            {@render big('leader', T('Adnotacje'), openNotes, { on: ui.active?.kind === 'notes', title: NOTES_HINT })}
            {@render big('printer', T('Wydruki'), openPrints, {
              title: T('Arkusze do druku i PDF: mapa w skali, siatka, legenda, tabelka, seria arkuszy'),
            })}
            {@render big('globe', T('Mapa HTML'), () => (webMap.open = true), { title: T('Widoczne warstwy w jednym pliku, który otwiera każda przeglądarka, bez programu i serwera') })}
            {@render big('map', T('Szybki druk'), () => printView(), {
              title: T('Drukuj widok mapy (A4 poziomo, z nagłówkiem i podziałką); w oknie drukowania można zapisać PDF'),
            })}
            {@render big('link', T('Odnośnik'), () => copyViewLink(), {
              title: T('Kopiuj odnośnik do tego widoku: położenie, podkład i nakładki (bez danych projektu)'),
            })}
          </div>
          <span class="cap">{T('Widok')}</span>
        </div>
      {:else if tab === 'tools'}
        {#await import('./ToolList.svelte') then { default: ToolList }}<ToolList onpick={openTool} />{/await}
      {:else if tab === 'net'}
        <div class="group">
          <div class="btns">
            {@render big('plus', T('Z katalogu'), () => (catalog.tab = 'catalog'), {
              title: POLAND ? T('Dodaj nakładkę z katalogu usług GUGiK i innych instytucji') : T('Dodaj nakładkę z katalogu usług'),
            })}
            {@render big('globe', T('Z adresu'), () => (catalog.tab = 'url'), {
              title: T('Dodaj usługę WMS, WMTS, WFS, OGC API Features albo kafle XYZ po adresie'),
            })}
            {@render big('save', T('Mapa offline'), showOffline, { on: ui.active?.kind === 'offline', title: T('Zapisz wycinek podkładu i usług do jednego pliku, na wyjazd bez zasięgu') })}
            {@render big('table', 'PostGIS', () => (postgis.open = true), {
              disabled: !engine.native,
              title: engine.native ? T('Tabele z bazy PostgreSQL z rozszerzeniem PostGIS: wczytywanie, zapis zmian i nowe tabele') : T('Bazę PostGIS otworzysz w wersji na komputer.'),
            })}
          </div>
          <span class="cap">{T('Dodaj usługę')}</span>
        </div>
        {#if POLAND}
        <div class="group">
          <div class="btns">
            {@render big('search', 'EZiUDP', showEziudp, {
              on: ui.active?.kind === 'eziudp',
              title: T('Usługi WMS i WFS powiatów i gmin z ewidencji zbiorów i usług danych przestrzennych'),
            })}
            {@render big('pin', T('Lokalizator'), showLocate, {
              on: ui.active?.kind === 'locate',
              title: T('Adres, działka, budynek, obręb, gmina, powiat albo „co tu jest?” w miejscu na mapie'),
            })}
            {@render big('table', T('Adresy z tabeli'), () => void import('./pl/addressjob.svelte').then((m) => m.openTable()), {
              title: T('Zamień wykaz adresów (CSV, Excel, ODS) na punkty na mapie przez lokalizator GUGiK'),
            })}
            {@render big('grid', T('Arkusze'), () => ((sheetPlace.at = null), showSheets()), {
              on: ui.active?.kind === 'sheets',
              title: T('Znajdź arkusz mapy po godle albo utwórz siatkę sekcji 1992, 2000 lub 1965'),
            })}
            {@render big('download', T('Pobierz dane'), showDownload, {
              on: ui.active?.kind === 'download',
              title: T('Działki, budynki, transakcje RCN i granice z usług GUGiK do pliku GML'),
            })}
          </div>
          <span class="cap">GUGiK</span>
        </div>
        {/if}
        <div class="group">
          <div class="btns">
            {@render big('pulse', netLog.errors ? T('Debuger ({0})', netLog.errors) : T('Debuger'), showNetLog, {
              on: ui.active?.kind === 'net',
              title: T('Zapytania do usług: adresy, odpowiedzi, czasy i wyjaśnienie błędów'),
            })}
          </div>
          <span class="cap">{nativeHttp ? T('Diagnostyka') : T('Diagnostyka (przeglądarka: CORS)')}</span>
        </div>
        <div class="group">
          <div class="btns">
            <label class="stack wide">
              <span>Portal</span>
              <select value={pin.portal} onchange={(e) => choosePortal(e.currentTarget.value)}>
                {#each PORTALS as p (p.id)}<option value={p.id}>{p.name}{p.angle ? ` ${T('(kierunek)')}` : ''}</option>{/each}
              </select>
            </label>
            {@render big('pin', T('Wskaż'), togglePin, {
              on: pin.active,
              title: T('Kliknij miejsce na mapie, żeby otworzyć je w portalu; przy StreetView przeciągnij w stronę patrzenia. Esc anuluje.'),
            })}
            {@render big('copy', T('Kopiuj link'), copyPinLink, {
              disabled: !pin.lastUrl,
              title: T('Kopiuj adres ostatnio otwartego miejsca'),
            })}
          </div>
          <span class="cap">{T('Pokaż w portalu')}</span>
        </div>
      {/if}
    </div>
    {/key}
  {/if}
</header>

<CrsPicker open={crsPicker} onpick={chooseCrs} onclose={() => (crsPicker = false)} />
<CrsChange
  target={pendingCrs}
  onchoose={(reproject) => {
    const code = pendingCrs!
    pendingCrs = null
    onchangecrs(code, reproject)
  }}
  oncancel={() => (pendingCrs = null)}
/>

<style>
  .ribbon {
    display: grid;
    min-width: 0;
    padding: 6px 8px 8px;
  }
  .collapsed {
    padding-bottom: 6px;
  }
  .strip {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .burger,
  .fold {
    display: grid;
    place-items: center;
    width: 34px;
    height: 32px;
    padding: 0;
    border: none;
    background: transparent;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 7px;
    margin: 0;
    font-weight: 750;
    font-size: 1.05rem;
    letter-spacing: -0.01em;
    margin-right: 6px;
  }
  .brand svg {
    flex: none;
    width: 22px;
    height: 22px;
  }
  .tabs {
    display: flex;
    gap: 2px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .tabs button {
    flex: none;
    padding: 6px 14px;
    /* Przezroczysta ramka, żeby aktywna karta nie przesuwała sąsiednich. */
    border: 1px solid transparent;
    border-radius: 10px;
    background: transparent;
    color: var(--ink-soft);
    font-size: 0.88rem;
  }
  .tabs button.on {
    background: var(--field-bg);
    color: var(--ink);
    border-color: var(--accent);
  }
  .crs {
    display: flex;
    align-items: center;
    gap: 5px;
    margin-left: auto;
    padding: 4px 10px;
    border-radius: 999px;
    border: 1px solid var(--field-edge);
    background: var(--field-bg);
    font-size: 0.74rem;
    color: var(--ink-soft);
    white-space: nowrap;
    cursor: pointer;
  }
  .crs:hover {
    border-color: var(--accent);
  }
  .crs select {
    min-width: 0;
    max-width: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-overflow: ellipsis;
    cursor: pointer;
  }
  .body {
    display: flex;
    align-items: stretch;
    gap: 4px;
    margin-top: 6px;
    padding: 6px 4px 0;
    border-top: 1px solid var(--field-edge);
    overflow-x: auto;
    scrollbar-width: thin;
  }
  .group {
    display: grid;
    grid-template-rows: 1fr auto;
    justify-items: center;
    gap: 2px;
    padding: 0 10px;
    border-right: 1px solid var(--field-edge);
  }
  .group:last-child {
    border-right: none;
  }
  .btns {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .cap {
    font-size: 0.68rem;
    color: var(--ink-soft);
    white-space: nowrap;
  }
  .big {
    display: grid;
    justify-items: center;
    gap: 3px;
    min-width: 64px;
    padding: 6px 8px;
    border: none;
    border-radius: 12px;
    background: transparent;
    font-size: 0.74rem;
    font-weight: 550;
  }
  .big span {
    max-width: 92px;
    line-height: 1.15;
    text-align: center;
  }
  .big :global(svg) {
    color: var(--accent);
  }
  .big.on {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
  }
  .stack {
    display: grid;
    gap: 3px;
    padding: 0 6px;
    font-size: 0.7rem;
    color: var(--ink-soft);
  }
  .stack select {
    padding: 5px 8px;
    border-radius: 10px;
    font-size: 0.82rem;
    color: var(--ink);
  }
  .stack.wide select {
    min-width: 210px;
  }
  /* Komputer: pionowa wstążka z prawej strony okna. */
  :global(html:not(.phone)) .ribbon {
    flex: none;
    grid-template: auto auto minmax(0, 1fr) auto auto / auto 1fr auto auto auto;
    gap: 6px 2px;
    position: relative;
    width: min(var(--ribbon-width), 60vw);
    min-height: 0;
    padding: 8px;
  }
  :global(html:not(.phone)) .strip {
    display: contents;
  }
  :global(html:not(.phone)) .brand {
    align-self: center;
    margin: 0;
  }
  :global(html:not(.phone)) .tabs {
    --thumb-r: 10px;
    grid-row: 2;
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: repeat(10, minmax(0, 1fr));
    padding: 3px;
    border-radius: 14px;
    border: 1px solid var(--field-edge);
    background: var(--field-bg);
  }
  :global(html:not(.phone)) .tabs button {
    display: grid;
    justify-items: center;
    gap: 2px;
    min-width: 0;
    padding: 6px 0 4px;
    font-size: 0.62rem;
    font-weight: 600;
  }
  :global(html:not(.phone)) .tabs button {
    grid-column: span 2;
  }
  /* Karty zależne od tego, co jest otwarte: własny wiersz pod stałymi; dwie dzielą go na pół. */
  :global(html:not(.phone)) .tabs button.context {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    margin-top: 2px;
    font-size: 0.74rem;
    color: var(--accent);
  }
  :global(html:not(.phone)) .tabs button span {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  :global(html:not(.phone)) .tabs button.on {
    border-color: transparent;
    background: var(--surface);
    box-shadow: 0 1px 3px rgb(15 23 42 / 0.15);
  }
  :global(html:not(.phone)) .tabs button.on :global(svg) {
    color: var(--accent);
  }
  :global(html:not(.phone)) .body {
    grid-row: 3;
    grid-column: 1 / -1;
    flex-direction: column;
    gap: 12px;
    margin: 0;
    padding: 6px 2px 8px;
    border: none;
    overflow: hidden auto;
  }
  :global(html:not(.phone)) .group {
    grid-template-rows: auto auto;
    justify-items: stretch;
    gap: 4px;
    padding: 0;
    border: none;
  }
  :global(html:not(.phone)) .cap {
    order: -1;
    overflow: hidden;
    text-overflow: ellipsis;
    padding: 0 4px;
    font-size: 0.7rem;
    font-weight: 650;
    letter-spacing: 0.03em;
  }
  :global(html:not(.phone)) .btns {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(76px, 1fr));
    gap: 4px;
    align-items: stretch;
  }
  :global(html:not(.phone)) .big {
    align-content: center;
    min-width: 0;
    min-height: 60px;
    padding: 6px 2px;
    background: var(--field-bg);
    font-size: 0.66rem;
    letter-spacing: -0.02em;
    white-space: normal;
    hyphens: auto;
    overflow-wrap: anywhere;
  }
  :global(html:not(.phone)) .big.on {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
  }
  :global(html:not(.phone)) .stack {
    grid-column: 1 / -1;
    padding: 0 2px;
  }
  :global(html:not(.phone)) .stack.wide select {
    min-width: 0;
  }
  :global(html:not(.phone)) .crs {
    grid-row: 4;
    grid-column: 1 / -1;
    justify-content: center;
    margin: 0;
  }
  :global(html:not(.phone)) .lang {
    grid-row: 5;
    grid-column: 1 / 3;
  }
  :global(html:not(.phone)) .flags {
    grid-row: 5;
    grid-column: 3 / -1;
    justify-self: end;
    padding-right: 4px;
  }
  .grip {
    position: absolute;
    top: 0;
    bottom: 0;
    left: -8px;
    width: 8px;
    cursor: col-resize;
    touch-action: none;
  }
  .grip::after {
    content: '';
    position: absolute;
    inset: 0;
    margin: auto;
    width: 4px;
    height: 44px;
    border-radius: 2px;
    background: var(--field-edge);
  }
  .grip:is(:hover, :focus-visible)::after {
    background: var(--accent);
  }
  .dock,
  .dockin {
    display: grid;
    grid-template: minmax(0, 1fr) / minmax(0, 1fr);
    min-width: 0;
    min-height: 0;
  }
  .dock {
    grid-row: 3;
    grid-column: 1 / -1;
  }
  .dock :global(.tool) {
    border: none;
    border-radius: 12px;
    background: none;
    box-shadow: none;
    backdrop-filter: none;
  }
  .dock :global(.tool > header) {
    gap: 6px;
    padding: 4px 2px 8px 6px;
  }
  .dock :global(.tool > .body) {
    padding: 10px 4px;
  }
  /* Zwinięta: wąski pasek z samymi ikonami. */
  :global(html:not(.phone)) .ribbon.collapsed {
    grid-template: auto auto auto 1fr auto / 1fr;
    width: 58px;
  }
  :global(html:not(.phone)) .ribbon.collapsed :is(.brand, .crs, .lang, .flags) {
    display: none;
  }
  :global(html:not(.phone)) .ribbon.collapsed :is(.burger, .fold) {
    justify-self: center;
  }
  :global(html:not(.phone)) .ribbon.collapsed .fold {
    order: -1;
  }
  :global(html:not(.phone)) .ribbon.collapsed .tabs {
    grid-area: auto;
    grid-template-columns: 1fr;
    align-content: start;
  }
  :global(html:not(.phone)) .tabs button.context:has(~ .context),
  :global(html:not(.phone)) .tabs .context ~ .context {
    grid-column: span 5;
  }
  :global(html:not(.phone)) .ribbon.collapsed .tabs button {
    grid-column: 1;
    padding: 9px 0;
  }
  :global(html:not(.phone)) .ribbon.collapsed .tabs span {
    display: none;
  }
  /* Menu telefonu: te same polecenia jako siatka przewijana w pionie, z nazwą grupy nad nią. */
  :global(.phone) .ribbon {
    grid-template-rows: auto minmax(0, 1fr);
    padding: 0;
    border: none;
    border-radius: 0;
    box-shadow: none;
  }
  :global(.phone) :is(.burger, .brand, .crs, .fold) {
    display: none;
  }
  :global(.phone) .strip {
    padding: 0 12px 8px;
  }
  :global(.phone) .tabs button :global(svg) {
    display: none;
  }
  :global(.phone) .tabs {
    flex: 1;
  }
  :global(.phone) .tabs button {
    /* Szersza czcionka: karty się przewijają, zamiast nachodzić na siebie. */
    display: block;
    flex: 1 0 auto;
    min-height: 42px;
    padding: 6px;
  }
  :global(.phone) .body {
    flex-direction: column;
    gap: 14px;
    margin: 0;
    padding: 12px 14px 20px;
    overflow: hidden auto;
  }
  :global(.phone) .group {
    grid-template-rows: auto auto;
    justify-items: stretch;
    gap: 6px;
    padding: 0;
    border: none;
  }
  :global(.phone) .cap {
    order: -1;
    font-size: 0.76rem;
    font-weight: 650;
    white-space: normal;
  }
  :global(.phone) .btns {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(98px, 1fr));
    gap: 8px;
    align-items: stretch;
  }
  :global(.phone) .big {
    align-content: center;
    min-height: 68px;
    border: 1px solid var(--field-edge);
    background: var(--field-bg);
    font-size: 0.8rem;
    white-space: normal;
  }
  :global(.phone) .big.on {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 22%, transparent);
  }
  :global(.phone) .stack {
    align-content: center;
    padding: 0;
    font-size: 0.76rem;
  }
  :global(.phone) .stack.wide {
    grid-column: 1 / -1;
  }
  .flags {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .pl {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 0.78rem;
    white-space: nowrap;
  }
  .pl input {
    width: 15px;
    height: 15px;
    margin: 0;
    accent-color: var(--accent);
  }
  .lang {
    width: auto;
    padding: 3px 6px;
    font-size: 0.78rem;
  }
</style>
