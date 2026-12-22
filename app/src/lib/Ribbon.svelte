<script lang="ts">
  import { rovingKeys } from './a11y'
  import Icon from './Icon.svelte'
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
  import { exportLayerDxf, exportPointsGml, gml, importGml, replaceLayers } from './gml.svelte'
  import type { IconName } from './icons'
  import { catalog } from './layers.svelte'
  import { measure } from './measure.svelte'
  import { printView } from './print.svelte'
  import { copyViewLink } from './viewlink.svelte'
  import { nativeHttp, netLog } from './net.svelte'
  import { choosePortal, pin, PORTALS } from './portals.svelte'
  import CrsChange from './CrsChange.svelte'
  import CrsPicker from './CrsPicker.svelte'
  import { CRS_LIST, ensureCrs, recentCrs } from './crs'
  import { history } from './history.svelte'
  import {
    env,
    notify,
    openTaskPicker,
    project,
    recentTypes,
    selection,
    showDownload,
    showEziudp,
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

  interface Props {
    crsLabel: string
    onzoom: (points: XY[]) => void
    /** `reproject`: przeliczyć punkty, żeby zostały w tym samym miejscu, albo zostawić liczby. */
    onchangecrs: (code: string, reproject: boolean) => void
  }
  let { crsLabel, onzoom, onchangecrs }: Props = $props()

  const recent = $derived(recentTypes(4))
  /** Warstwa GML do DXF: otwarta w panelu, a gdy jest jedna, ta jedna. */
  const dxfLayer = $derived(
    gml.layers.find((l) => ui.active?.kind === 'gml' && ui.active.id === l.id && !l.released) ??
      (gml.layers.filter((l) => !l.released).length === 1 ? gml.layers.find((l) => !l.released) : undefined),
  )

  /** Układ wybrany na liście, czekający na decyzję, co zrobić z punktami. */
  let pendingCrs = $state<string | null>(null)
  const showLayers = () => toggleLayersSide()

  let crsPicker = $state(false)
  /** Polskie układy i ostatnio używane inne. */
  const crsOptions = $derived((void project.crs, [...CRS_LIST, ...recentCrs()]))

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
      return notify(`Nie zmieniono układu: ${e instanceof Error ? e.message : String(e)}`, 'error')
    }
    if (project.points.length) pendingCrs = code
    else onchangecrs(code, true)
  }

  const TABS: [RibbonTab, string][] = [
    ['project', 'Projekt'],
    ['calc', 'Obliczenia'],
    ['map', 'Mapa'],
    ['net', 'Usługi sieciowe'],
  ]

  /** Na telefonie obliczenia mają własną kartę paska, więc nie powtarzają się w menu. */
  const tabs = $derived(env.phone ? TABS.filter(([id]) => id !== 'calc') : TABS)
  const tab = $derived(env.phone && ui.ribbonTab === 'calc' ? 'project' : ui.ribbonTab)
  const collapsed = $derived(ui.ribbonCollapsed && !env.phone)

  function togglePin() {
    pin.active = !pin.active
    if (pin.active) {
      ui.addByClick = false
      if (ui.view === 'calc') ui.view = 'split'
      notify('Kliknij miejsce na mapie (przy StreetView przeciągnij w stronę patrzenia). Esc anuluje.')
    }
  }

  async function copyPinLink() {
    try {
      await navigator.clipboard.writeText(pin.lastUrl)
      notify('Skopiowano adres.')
    } catch {
      notify('Nie udało się skopiować do schowka.', 'error')
    }
  }

  function pickTab(t: RibbonTab) {
    if (!env.phone && ui.ribbonTab === t && !ui.ribbonCollapsed) ui.ribbonCollapsed = true
    else {
      ui.ribbonTab = t
      if (!env.phone) ui.ribbonCollapsed = false
    }
  }

  const PRECISION: [keyof Precision, string, number][] = [
    ['coord', 'Współrzędne', 4],
    ['length', 'Długości', 4],
    ['angle', 'Kąty [g]', 6],
    ['area', 'Pola [m²]', 4],
  ]

  function newProject() {
    const n = project.points.length + project.calcs.length + project.report.length + gml.layers.length
    if (n && !confirm('Zacząć nowy projekt? Punkty, obliczenia, raport i warstwy zostaną usunięte.')) return
    replaceLayers([])
    project.points = []
    project.calcs = []
    project.report = []
    selection.clear()
    ui.active = null
    projectFile.name = ''
    notify('Nowy projekt.')
  }

  async function doOpen() {
    const pts = await openProjectFile()
    if (pts?.length) onzoom(pts)
  }

  function doImportGml() {
    importGml()
  }

  async function doImport() {
    const pts = await importPoints()
    if (pts.length) onzoom(pts)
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

<header class="ribbon surface" class:collapsed>
  <div class="strip">
    <button class="burger" title="Panel boczny: historia obliczeń i warstwy" aria-label="Panel boczny" aria-pressed={ui.sidebar} onclick={() => (ui.sidebar = !ui.sidebar)}>
      <Icon name="menu" />
    </button>
    <h1 class="brand">Pikieta</h1>
    <button class="burger" title={history.undo ? `Cofnij: ${history.undo} (Ctrl+Z)` : 'Nie ma czego cofnąć (Ctrl+Z)'} aria-label="Cofnij" disabled={!history.undo || history.busy} onclick={() => stepHistory('undo')}>
      <Icon name="undo" />
    </button>
    <button class="burger" title={history.redo ? `Ponów: ${history.redo} (Ctrl+Y)` : 'Nie ma czego ponowić (Ctrl+Y)'} aria-label="Ponów" disabled={!history.redo || history.busy} onclick={() => stepHistory('redo')}>
      <Icon name="redo" />
    </button>
    <div class="tabs" role="tablist" aria-label="Wstążka" use:rovingKeys>
      {#each tabs as [id, label] (id)}
        <button
          role="tab"
          id="ribbon-tab-{id}"
          aria-selected={tab === id}
          aria-controls={collapsed ? undefined : 'ribbon-panel'}
          tabindex={tab === id ? 0 : -1}
          class:on={tab === id && !collapsed} onclick={() => pickTab(id)}>
          {label}
        </button>
      {/each}
    </div>
    <span class="crs" title="Układ współrzędnych projektu"><Icon name="globe" size={14} /> {crsLabel}</span>
    <button
      class="fold"
      title={ui.ribbonCollapsed ? 'Rozwiń wstążkę' : 'Zwiń wstążkę'}
      aria-expanded={!ui.ribbonCollapsed}
      onclick={() => (ui.ribbonCollapsed = !ui.ribbonCollapsed)}
    >
      <Icon name={ui.ribbonCollapsed ? 'chevronDown' : 'chevronUp'} />
    </button>
  </div>

  {#if !collapsed}
    <div class="body" id="ribbon-panel" role="tabpanel" aria-labelledby="ribbon-tab-{tab}">
      {#if tab === 'project'}
        <div class="group">
          <div class="btns">
            {@render big('file', 'Nowy', newProject, { title: 'Nowy projekt' })}
            {@render big('folder', 'Otwórz', doOpen, { title: 'Otwórz projekt z pliku (Ctrl+O)' })}
            {@render big('save', 'Zapisz', saveProjectFile, { title: 'Zapisz projekt do pliku (Ctrl+S)' })}
          </div>
          <span class="cap">Projekt{projectFile.name ? `: ${projectFile.name}` : ''}</span>
        </div>
        <div class="group">
          <div class="btns">
            {@render big('upload', 'Wczytaj', doImport, { title: 'Wczytaj wykaz współrzędnych (TXT, CSV, Excel, ODS) z podglądem' })}
            {@render big('download', 'Zapisz', exportPoints, {
              title: 'Zapisz wykaz współrzędnych (TXT)',
              disabled: project.points.length === 0,
            })}
            <label class="stack">
              <span>Kolumny</span>
              <select bind:value={ui.yx} aria-label="Kolejność kolumn w pliku">
                <option value={false}>Nr X Y</option>
                <option value={true}>Nr Y X</option>
              </select>
            </label>
          </div>
          <span class="cap">Wykaz współrzędnych</span>
        </div>
        <div class="group">
          <div class="btns">
            {@render big('layers', 'Wczytaj warstwę', doImportGml, { title: 'Wczytaj warstwę: GML (np. EGiB), DXF, Shapefile, GeoJSON, KML/KMZ, GPX, CSV z WKT (także w ZIP)' })}
            {@render big('download', 'Punkty do GML', exportPointsGml, {
              title: 'Zapisz punkty projektu jako GML 3.2',
              disabled: project.points.length === 0,
            })}
          </div>
          <span class="cap">GML</span>
        </div>
        <div class="group">
          <div class="btns">
            {@render big('download', 'Punkty', exportPointsDxf, {
              title: 'Punkty projektu jako DXF: znak, numer, wysokość i kod na osobnych warstwach (AutoCAD, QGIS, C-Geo)',
              disabled: project.points.length === 0,
            })}
            {@render big('download', 'Warstwa GML', () => dxfLayer && exportLayerDxf(dxfLayer, dxfTextHeight(), ui.dxfScale || 500), {
              title: dxfLayer
                ? `Warstwa ${dxfLayer.name} jako DXF (klasy na osobnych warstwach)`
                : 'Otwórz warstwę (panel Warstwy), żeby zapisać ją jako DXF',
              disabled: !dxfLayer,
            })}
            <label class="stack">
              <span>Opisy</span>
              <select bind:value={ui.dxfScale} aria-label="Skala opisów w DXF" title="Wysokość tekstu 2 mm na papierze w tej skali">
                {#each [250, 500, 1000, 2000, 5000] as s (s)}<option value={s}>1:{s}</option>{/each}
              </select>
            </label>
          </div>
          <span class="cap">DXF</span>
        </div>
        <div class="group">
          <div class="btns">
            {@render big('report', 'Pokaż', showReport, { title: 'Pokaż raport obliczeń' })}
            {@render big('download', 'TXT', () => exportReport(crsLabel, 'txt'), {
              title: 'Zapisz raport jako tekst',
              disabled: project.report.length === 0,
            })}
            {@render big('download', 'HTML', () => exportReport(crsLabel, 'html'), {
              title: 'Zapisz raport jako stronę HTML',
              disabled: project.report.length === 0,
            })}
            {@render big('printer', 'Drukuj', () => printReport(crsLabel), {
              title: 'Drukuj raport albo zapisz jako PDF',
              disabled: project.report.length === 0,
            })}
          </div>
          <span class="cap">Raport</span>
        </div>
        <div class="group">
          <div class="btns precision">
            {#each PRECISION as [key, label, max] (key)}
              <label class="stack">
                <span>{label}</span>
                <select bind:value={project.precision[key]} aria-label={`Miejsca po przecinku: ${label}`}>
                  {#each Array.from({ length: max + 1 }, (_, i) => i) as d (d)}
                    <option value={d}>{d === 0 ? '1' : `0.${'0'.repeat(d - 1)}1`}</option>
                  {/each}
                </select>
              </label>
            {/each}
          </div>
          <span class="cap">Miejsca po przecinku (zaokrąglanie do parzystej)</span>
        </div>
      {:else if tab === 'calc'}
        <div class="group">
          <div class="btns">
            {@render big('plus', 'Nowe obliczenie', () => openTaskPicker(), { title: 'Okno wyboru zadania (Ctrl+K)' })}
          </div>
          <span class="cap">Wszystkie zadania</span>
        </div>
        <div class="group">
          <div class="btns">
            {#each CALC_GROUPS as g (g.label)}
              {@render big(CALCS[g.types[0]].icon, g.label, () => openTaskPicker(g.label), {
                title: `${g.label}: ${g.types.map((t) => CALCS[t].label).join(', ')}`,
              })}
            {/each}
          </div>
          <span class="cap">Grupy zadań</span>
        </div>
        {#if recent.length}
          <div class="group">
            <div class="btns">
              {#each recent as t (t)}
                {@render big(CALCS[t].icon, CALCS[t].label, () => startCalc(t), { title: `Nowe: ${CALCS[t].label}. ${CALCS[t].hint}` })}
              {/each}
            </div>
            <span class="cap">Ostatnio używane</span>
          </div>
        {/if}
      {:else if tab === 'map'}
        <div class="group">
          <div class="btns">
            <label class="stack wide">
              <span>Układ współrzędnych</span>
              <select value={project.crs} onchange={pickCrs}>
                {#each crsOptions as c (c.code)}<option value={c.code}>{c.label}</option>{/each}
                <option value="other">Inny układ…</option>
              </select>
            </label>
          </div>
          <span class="cap">Mapa</span>
        </div>
        <div class="group">
          <div class="btns">
            {@render big('layers', 'Warstwy', showLayers, {
              on: ui.sidebar && ui.side === 'layers',
              title: 'Panel warstw: podkład, nakładki, GML i punkty, ich kolejność i widoczność',
            })}
            {@render big('plus', 'Z katalogu', () => (catalog.tab = 'catalog'), {
              title: 'Dodaj nakładkę z katalogu usług GUGiK i innych instytucji',
            })}
            {@render big('globe', 'Z adresu', () => (catalog.tab = 'url'), {
              title: 'Dodaj usługę WMS, WMTS, WFS, OGC API Features albo kafle XYZ po adresie',
            })}
          </div>
          <span class="cap">Warstwy</span>
        </div>
        <div class="group">
          <div class="btns">
            {@render big('pointAdd', 'Dodawaj', () => (ui.addByClick = !ui.addByClick), {
              on: ui.addByClick,
              title: 'Dodawaj punkty kliknięciem na mapie',
            })}
            {@render big('fit', 'Wszystkie', () => onzoom(project.points), {
              title: 'Pokaż wszystkie punkty',
              disabled: project.points.length === 0,
            })}
            {@render big('selectAll', 'Zaznaczone', () => onzoom(project.points.filter((p) => selection.has(p.id))), {
              title: 'Przybliż do zaznaczonych punktów',
              disabled: selection.size === 0,
            })}
          </div>
          <span class="cap">Punkty</span>
        </div>
        <div class="group">
          <div class="btns">
            {@render big('ruler', 'Odległość', () => (measure.kind = measure.kind === 'line' ? null : 'line'), {
              on: measure.kind === 'line',
              title: 'Zmierz długość łamanej na mapie (w układzie i na elipsoidzie), bez zakładania punktów',
            })}
            {@render big('area', 'Powierzchnia', () => (measure.kind = measure.kind === 'area' ? null : 'area'), {
              on: measure.kind === 'area',
              title: 'Zmierz powierzchnię i obwód wieloboku na mapie',
            })}
          </div>
          <span class="cap">Pomiar</span>
        </div>
        <div class="group">
          <div class="btns">
            {@render big('printer', 'Drukuj', () => printView(), {
              title: 'Drukuj widok mapy (A4 poziomo, z nagłówkiem i podziałką); w oknie drukowania można zapisać PDF',
            })}
            {@render big('link', 'Odnośnik', () => copyViewLink(), {
              title: 'Kopiuj odnośnik do tego widoku: położenie, podkład i nakładki (bez danych projektu)',
            })}
          </div>
          <span class="cap">Widok</span>
        </div>
      {:else if tab === 'net'}
        <div class="group">
          <div class="btns">
            {@render big('plus', 'Z katalogu', () => (catalog.tab = 'catalog'), {
              title: 'Dodaj nakładkę z katalogu usług GUGiK i innych instytucji',
            })}
            {@render big('globe', 'Z adresu', () => (catalog.tab = 'url'), {
              title: 'Dodaj usługę WMS, WMTS, WFS, OGC API Features albo kafle XYZ po adresie',
            })}
          </div>
          <span class="cap">Dodaj usługę</span>
        </div>
        <div class="group">
          <div class="btns">
            {@render big('search', 'EZiUDP', showEziudp, {
              on: ui.active?.kind === 'eziudp',
              title: 'Usługi WMS i WFS powiatów i gmin z ewidencji zbiorów i usług danych przestrzennych',
            })}
            {@render big('download', 'Pobierz dane', showDownload, {
              on: ui.active?.kind === 'download',
              title: 'Działki, budynki, transakcje RCN i granice z usług GUGiK do pliku GML',
            })}
          </div>
          <span class="cap">GUGiK</span>
        </div>
        <div class="group">
          <div class="btns">
            {@render big('pulse', netLog.errors ? `Debuger (${netLog.errors})` : 'Debuger', showNetLog, {
              on: ui.active?.kind === 'net',
              title: 'Zapytania do usług: adresy, odpowiedzi, czasy i wyjaśnienie błędów',
            })}
          </div>
          <span class="cap">{nativeHttp ? 'Diagnostyka' : 'Diagnostyka (przeglądarka: CORS)'}</span>
        </div>
        <div class="group">
          <div class="btns">
            <label class="stack wide">
              <span>Portal</span>
              <select value={pin.portal} onchange={(e) => choosePortal(e.currentTarget.value)}>
                {#each PORTALS as p (p.id)}<option value={p.id}>{p.name}{p.angle ? ' (kierunek)' : ''}</option>{/each}
              </select>
            </label>
            {@render big('pin', 'Wskaż', togglePin, {
              on: pin.active,
              title: 'Kliknij miejsce na mapie, żeby otworzyć je w portalu; przy StreetView przeciągnij w stronę patrzenia. Esc anuluje.',
            })}
            {@render big('copy', 'Kopiuj link', copyPinLink, {
              disabled: !pin.lastUrl,
              title: 'Kopiuj adres ostatnio otwartego miejsca',
            })}
          </div>
          <span class="cap">Pokaż w portalu</span>
        </div>
      {/if}
    </div>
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
    margin: 0;
    font-weight: 750;
    font-size: 1.05rem;
    letter-spacing: -0.01em;
    margin-right: 6px;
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
  :global(.phone) .tabs {
    flex: 1;
  }
  :global(.phone) .tabs button {
    flex: 1;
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
</style>
