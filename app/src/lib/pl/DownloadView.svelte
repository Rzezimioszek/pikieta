<script lang="ts">
    import { limit } from '../limits'
  import { coreText, LOCALE, T, decimal } from '../i18n'
  import { nextJob } from '../jobs'
  import Icon from '../Icon.svelte'
  import Transfer from '../Transfer.svelte'
  import { addLayer, EXPORT_FORMATS, gml, gmlSelection, growLayer, openGpkg, removeLayer, type GmlLayer } from '../gml.svelte'
  import { tick } from 'svelte'
  import { fitTo } from '../layers.svelte'
  import { engine } from '../gml-engine'
  import { saveBytes, saveText, type FileType } from '../files.svelte'
  import { cellCount, extensionOf, fetchCoverage } from '../wcs'
  import { addRaster } from '../raster.svelte'
  import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
  import {
    bboxArea,
    currentViewBbox,
    areaExtent,
    COUNTRY,
    DATASETS,
    datasetYears,
    download,
    findUnit,
    gugik,
    MAX_FEATURES,
    packageInfo,
    packageOf,
    packagesFor,
    preview,
    selectionBbox,
    type Package,
    type Progress,
    sheetsOf,
    suggestedName,
    TERYT_HINT,
    type Area,
  } from './gugik.svelte'
  import { nativeHttp } from '../net.svelte'
  import { openExternal } from '../portals.svelte'
  import { notify, openLayerDoc, project, showNetLog, ui } from '../project.svelte'
  import { epsgOf, isPolish } from '../crs'

  /** Największy wycinek modelu wysokościowego (komórek), ok. 4 × 4 km przy 1 m, a na komputerze 8 × 8 km. */
  const MAX_CELLS = limit(16_000_000, 64_000_000)

  /** Model wysokościowy z WCS: plik rastrowy zapisany na dysk i wczytany na mapę. */
  async function runWcs(area: Area, signal: AbortSignal) {
    const w = ds.wcs!
    const ext = areaExtent(area)
    if (!ext) throw new Error(T('Wybierz jednostkę, widok mapy albo prostokąt.'))
    const cells = cellCount(ext, w.cell) ?? 0
    if (cells > MAX_CELLS) {
      throw new Error(
        T('Obszar ma ok. {0} mln komórek; najwyżej {1} mln (np. {2} × {3} km). Zmniejsz obszar.', (cells / 1e6).toFixed(0), MAX_CELLS / 1e6, Math.round(Math.sqrt(MAX_CELLS) * w.cell / 1000), Math.round(Math.sqrt(MAX_CELLS) * w.cell / 1000)),
      )
    }
    const url = coverageFor(ds.url, w.coverage, ext, w.format)
    gugik.progress = T('Pobieranie {0}: ok. {1} mln komórek…', ds.label, (cells / 1e6).toLocaleString(LOCALE, { maximumSignificantDigits: 2 }))
    const data = await fetchCoverage(url, `GUGiK: ${ds.label}`, w.format, signal, gugik.transfer.receive)
    const ext2 = extensionOf(w.format)
    const where = area.kind === 'unit' ? area.unit.teryt : new Date().toISOString().slice(0, 10)
    const type: FileType = { name: ext2 === 'tif' ? 'GeoTIFF' : T('Siatka ASCII'), extensions: [ext2], mime: w.format }
    gugik.transfer.stop()
    gugik.progress = T('Pobrano {0} MB. Wybierz, gdzie zapisać plik…', (data.length / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: 1 }))
    const saved = await saveBytes(`${ds.id}_${where}.${ext2}`, data, type)
    gugik.progress = saved ? T('Zapisano {0} (układ PL-1992, EPSG:2180).', saved.split(/[\\/]/).pop()) : T('Nie zapisano pliku.')
    // Na mapę od razu (cieniowanie, wysokości punktów); w desktopie z plikiem, który wróci po ponownym uruchomieniu.
    if (saved && (await addRaster(saved.split(/[\\/]/).pop() ?? saved, isTauri() ? { path: saved } : { blob: new Blob([data as BlobPart]) }, { crs: 'EPSG:2180' }))) {
      gugik.progress += ' ' + T('Wczytano jako raster wysokościowy (panel Warstwy).')
    }
  }

  /** GetCoverage z osiami x (wschód) i y (północ) w EPSG:2180, jak w usługach GUGiK. */
  function coverageFor(url: string, id: string, ext: number[], format: string) {
    const u = new URL(url)
    for (const [k, v] of Object.entries({ SERVICE: 'WCS', VERSION: '2.0.1', REQUEST: 'GetCoverage', COVERAGEID: id, FORMAT: format })) u.searchParams.set(k, v)
    const r = (v: number) => String(Math.round(v))
    u.searchParams.append('SUBSET', `x(${r(ext[0])},${r(ext[2])})`)
    u.searchParams.append('SUBSET', `y(${r(ext[1])},${r(ext[3])})`)
    return u.toString()
  }

  const TXT_FILE: FileType = { name: T('Lista adresów'), extensions: ['txt'], mime: 'text/plain' }

  const GML_FILE: FileType = { name: T('Plik GML'), extensions: ['gml'], mime: 'application/gml+xml' }
  /** Wynik pobierania: warstwa w programie albo plik. GeoPackage z warstwy GML zapisuje tylko wersja na komputer. */
  const OUTPUTS = $derived(
    (
      [
        ['temp', T('warstwa w programie, bez pliku (najszybciej)')],
        ['gpkg', 'GeoPackage'],
        ['fgb', 'FlatGeobuf'],
        ['parquet', 'GeoParquet'],
        ['geojson', T('GeoJSON (WGS 84)')],
        ['shp', T('Shapefile w ZIP')],
        ['gml', T('GML z usługi, bez zmian')],
      ] as [typeof gugik.output, string][]
    ).filter(([k]) => k !== 'gpkg' || nativeHttp),
  )
  $effect(() => {
    if (!OUTPUTS.some(([k]) => k === gugik.output)) gugik.output = 'temp'
  })
  /** Zapis wyniku w wybranym formacie; na komputerze warstwa wraca z zapisanego pliku. */
  async function finish(name: string, gml: string, count: number) {
    const out = gugik.output
    const base = name.replace(/\.gml$/, '')
    if (out === 'temp') {
      gugik.progress = T('Pobrano {0} obiektów do warstwy w programie (bez pliku). Zapiszesz ją z panelu warstwy.', count.toLocaleString(LOCALE))
      return void (await addLayer(base, { text: gml }))
    }
    if (out === 'gml') {
      if (!nativeHttp) {
        const saved = (await saveText(name, gml, GML_FILE)) ?? name
        gugik.progress = T('Pobrano {0} obiektów.', count.toLocaleString(LOCALE))
        return void (await addLayer(saved, { text: gml }))
      }
      const { save } = await import('@tauri-apps/plugin-dialog')
      const { writeTextFile } = await import('@tauri-apps/plugin-fs')
      const path = await save({ defaultPath: name, filters: [{ name: T('Plik GML'), extensions: ['gml'] }] })
      if (!path) return void (gugik.progress = T('Nie zapisano pliku.'))
      await writeTextFile(path, gml)
      const file = path.split(/[\\/]/).pop() ?? path
      gugik.progress = T('Zapisano {0} ({1} obiektów).', file, count.toLocaleString(LOCALE))
      return void (await addLayer(file, { path }))
    }
    // Inny format: GML trafia do silnika jako warstwa, a z niej powstaje plik.
    const layer = await addLayer(base, { text: gml }, undefined, false)
    if (!layer) return
    const f = EXPORT_FORMATS.find(([k]) => k === out)!
    gugik.progress = T('Zamiana na {0}…', f[1])
    const { bytes, notes } = await engine.exportAs(layer.doc, out, epsgOf(project.crs), [], base)
    const saved = await saveBytes(`${base}.${f[2]}`, bytes, { name: f[1], extensions: [f[2]], mime: 'application/octet-stream' })
    if (!saved) {
      gugik.progress = T('Nie zapisano pliku; dane zostały w warstwie w programie.')
      return void showLayer(layer)
    }
    const file = saved.split(/[\\/]/).pop() ?? saved
    gugik.progress = [T('Zapisano {0} ({1} obiektów).', file, count.toLocaleString(LOCALE)), ...notes.map((n) => `${n}.`)].join(' ')
    if (isTauri()) {
      removeLayer(layer, false)
      await addLayer(file, { path: saved })
    } else showLayer(layer)
  }
  function showLayer(layer: GmlLayer) {
    layer.visible = true
    openLayerDoc('gml', layer.id)
  }
  const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path
  /** Okno zapisu przed pobraniem: dane idą od razu do wskazanego pliku. */
  async function pickPath(suggested: string, type: string, ext: string): Promise<string | null> {
    const { save } = await import('@tauri-apps/plugin-dialog')
    const path = await save({ defaultPath: suggested, filters: [{ name: type, extensions: [ext] }] })
    if (!path) return null
    if (gml.layers.some((l) => 'path' in l.origin && l.origin.path === path && !l.released))
      throw new Error(T('Plik {0} jest wczytany jako warstwa. Wybierz inną nazwę albo usuń warstwę.', fileName(path)))
    return path
  }

  /** Paczka opendata: na komputerze prosto na dysk (mają do kilkunastu GB), a w przeglądarce i na telefonie pobiera ją przeglądarka. */
  async function runPackage(p: Package, signal: AbortSignal) {
    if (!engine.native) {
      await openExternal(p.url)
      return void (gugik.progress = T('Przeglądarka pobiera {0}.', p.label))
    }
    const name = decodeURIComponent(p.url.split(/[=/]/).pop() ?? 'paczka.zip').replace(p.gpkg ? /\.zip$/ : /$^/, '')
    const ext = name.split('.').pop() ?? 'zip'
    const path = await pickPath(name, ext === 'gpkg' ? 'GeoPackage' : ext === 'parquet' ? 'GeoParquet' : T('Archiwum ZIP'), ext)
    if (!path) return void (gugik.progress = T('Nie zapisano pliku.'))
    gugik.progress = T('Pobieranie {0}…', p.label)
    gugik.transfer.start()
    const job = nextJob()
    const progress = new Channel<[number, number, string]>()
    progress.onmessage = ([done, total, stage]) => {
      if (stage) {
        gugik.transfer.stop()
        gugik.progress = T('Rozpakowywanie {0}: {1}%', fileName(path), total ? Math.round((100 * done) / total) : 0)
      } else {
        gugik.transfer.got = done
        gugik.transfer.total = total || null
      }
    }
    const cancel = () => void invoke('engine_cancel', { job })
    signal.addEventListener('abort', cancel)
    let size = 0
    try {
      size = await invoke<number>('download_file', { url: p.url, out: path, unpack: p.gpkg ? 'gpkg' : null, job, progress })
    } catch (e) {
      throw e instanceof Error ? e : new Error(coreText(String(e)))
    } finally {
      signal.removeEventListener('abort', cancel)
    }
    gugik.transfer.stop()
    gugik.progress = T('Zapisano {0} ({1}).', fileName(path), sizeOf(size))
    if (p.gpkg) await openGpkg(fileName(path), { path })
    else if (size > 500e6) gugik.progress += ' ' + T('Pikieta czyta ten format w całości do pamięci, więc tak duży plik otwórz w QGIS.')
    else gugik.progress += ' ' + T('Wczytasz go przyciskiem „Z pliku” albo przeciągając na okno programu.')
  }

  /**
   * Pobieranie prosto do GeoPackage: obiekty są zapisywane porcjami i od razu widać je na mapie, więc nie ma limitu,
   * a po przerwaniu zostaje to, co już przyszło.
   */
  async function runToFile(path: string, area: Area, signal: AbortSignal, epsg: number) {
    const file = fileName(path)
    const table = file.replace(/\.gpkg$/i, '')
    let layer = null as GmlLayer | null
    /** Obiekty w pliku i w warstwie; liczby obiektów kolejnych obrysów podglądu. */
    let [saved, shown] = [0, 0]
    let counts: number[] = []
    let growing: Promise<void> | null = null
    const grow = async () => {
      const upTo = saved
      if (!layer) layer = await addLayer(file, { path }, undefined, false, undefined, false)
      else if (!(await growLayer(layer))) return
      if (!layer) return
      // Obrysy tego, co jest już w warstwie, nie są potrzebne.
      let n = 0
      for (let sum = shown; n < counts.length && sum + counts[n] <= upTo; n++) sum += counts[n]
      shown = upTo
      counts = counts.slice(n)
      preview.list = preview.list.slice(n)
    }
    const sink = async (text: string, count: number) => {
      const meta = { path, table, epsg, first: saved === 0 }
      try {
        await invoke('gpkg_part', new TextEncoder().encode(text), { headers: { meta: encodeURIComponent(JSON.stringify(meta)) } })
      } catch (e) {
        throw new Error(coreText(String(e)))
      }
      saved += count
      // Warstwę czyta się od nowa coraz rzadziej, bo trwa to coraz dłużej.
      if (!growing && saved - shown >= Math.min(30_000, Math.max(5000, shown / 4)))
        growing = grow()
          .catch(() => {})
          .finally(() => (growing = null))
    }
    let failed: unknown = null
    try {
      await download(ds, area, onProgress, signal, {
        epsg,
        geomOnly: gugik.geomOnly,
        sink,
        onoutline: (o, count) => {
          counts.push(count)
          preview.list = [...preview.list, o]
        },
      })
    } catch (e) {
      failed = e
    }
    await growing
    gugik.transfer.stop()
    if (saved > shown) await grow()
    const n = saved.toLocaleString(LOCALE)
    if (layer) showLayer(layer)
    if (failed) {
      if (saved) notify(T('Pobieranie nie dobiegło końca. W pliku {0} zostało {1} obiektów.', file, n), 'error')
      throw failed
    }
    gugik.progress = saved ? T('Zapisano {0} ({1} obiektów).', file, n) : T('Usługa nie zwróciła żadnych obiektów dla tego obszaru{0}.', '')
    if (saved > shown) gugik.progress += ' ' + T('Warstwa ma Twoje zmiany, więc nie pokazuje wszystkich. Zapisz je i wczytaj plik ponownie.')
  }

  const onProgress = (p: Progress) => {
    gugik.progress = p.text
    gugik.transfer.items = p.tiles ?? { done: p.features, of: p.of ?? null }
  }
  const groups = [...new Set(DATASETS.map((d) => d.group))]
  const ds = $derived(DATASETS.find((d) => d.id === gugik.dataset) ?? DATASETS[0])
  /** Wynik zapisywany na bieżąco do pliku na dysku. */
  const streams = $derived(engine.native && gugik.output === 'gpkg' && !ds.sheets && !ds.wcs && !ds.pkg)
  const country = $derived(packageOf(ds, COUNTRY))
  /** Główny przycisk pobiera gotową paczkę, a nie obiekty z usługi. */
  const asPackage = $derived(!!ds.pkg || gugik.areaKind === 'country')
  const chosen = $derived(gugik.areaKind === 'country' ? country : ds.pkg && gugik.areaKind === 'unit' ? ds.pkg(gugik.teryt.trim()) : null)
  /** Obszar, którego nowy rodzaj danych nie ma, zmienia się na taki, który ma. */
  function fitArea() {
    if (gugik.areaKind === 'country' && !country) gugik.areaKind = 'unit'
    if (ds.pkg && !ds.pkg('1208') && country) gugik.areaKind = 'country'
  }
  /** Duży zasięg bez TERYT obciąża usługę: ostrzegamy powyżej tej powierzchni. */
  const VIEW_WARN_KM2 = 25

  let viewArea = $state<number | null>(null)

  function refreshView() {
    const b = currentViewBbox()
    viewArea = b ? bboxArea(b) : null
  }
  $effect(() => {
    if (gugik.areaKind === 'view') refreshView()
  })

  // Lata skorowidza: z opisu usługi (w tle), wybór zostaje, jeśli rok jest na nowej liście.
  let years = $state<number[]>([])
  let yearsLoading = $state(false)
  $effect(() => {
    const d = ds
    years = []
    if (!d.years) return
    yearsLoading = true
    datasetYears(d).then((list) => {
      if (d !== ds) return
      years = list
      yearsLoading = false
      if (gugik.year === null || (gugik.year !== 0 && !list.includes(gugik.year))) gugik.year = 0
    })
  })

  const voivOk = (t: string) => /^\d{2}/.test(t.trim())
  // Gotowe paczki opendata dla jednostki (powiat, województwo): rozmiar i data dociągane w tle.
  let packages = $state<Package[]>([])
  $effect(() => {
    const list = chosen ? [chosen] : gugik.areaKind === 'unit' && !ds.pkg && voivOk(gugik.teryt) ? packagesFor(ds, gugik.teryt) : []
    packages = list
    const key = list.map((p) => p.url).join()
    for (const p of list)
      packageInfo(p).then((info) => {
        if (packages.map((x) => x.url).join() === key) packages = packages.map((x) => (x.url === info.url ? info : x))
      })
  })
  const sizeOf = (b: number) => (b >= 1e9 ? `${(b / 1e9).toLocaleString(LOCALE, { maximumFractionDigits: 1 })} GB` : `${Math.round(b / 1e6)} MB`)
  const about = (p: Package) => [p.label, p.size && sizeOf(p.size), p.modified && dateOf(p.modified)].filter(Boolean).join(' · ')
  const dateOf = (d: string) => new Date(d).toLocaleDateString(LOCALE)

  /** Mały widok ma tysięczne części km²: dwie cyfry znaczące zamiast „0.00”. */
  const areaText = (km2: number) => (km2 < 1 ? km2.toLocaleString(LOCALE, { maximumSignificantDigits: 2 }) : Math.round(km2).toLocaleString(LOCALE))
  const rectArea = $derived(gugik.rect ? bboxArea(gugik.rect) : null)
  /** Usługa oddaje ok. 1000 obiektów na sekundę, a paczka powiatu to kilkadziesiąt MB. */
  const bigArea = $derived(((gugik.areaKind === 'view' ? viewArea : gugik.areaKind === 'rect' ? rectArea : 0) ?? 0) > 200)
  function fromSelection() {
    const b = selectionBbox()
    if (!b) return notify(T('Zaznaczone obiekty nie mają geometrii.'), 'error')
    gugik.drawing = false
    gugik.rect = b
  }

  function drawRect() {
    gugik.drawing = !gugik.drawing
  }

  const sheetsMb = $derived(gugik.sheets.reduce((s, x) => s + (x.mb ?? 0), 0))
  const mbText = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toLocaleString(LOCALE, { maximumFractionDigits: 1 })} GB` : `${Math.round(mb).toLocaleString(LOCALE)} MB`)
  const fileOf = (url: string) => decodeURIComponent(url.split('/').pop() ?? url)
  const openSheet = (url: string) => openExternal(url).catch((e: Error) => notify(e.message, 'error'))
  async function copySheets() {
    try {
      await navigator.clipboard.writeText(gugik.sheets.map((s) => s.url).join('\n'))
      notify(T('Skopiowano {0} adresów plików.', gugik.sheets.length))
    } catch (e) {
      notify(T('Nie udało się skopiować: {0}', e instanceof Error ? e.message : String(e)), 'error')
    }
  }
  const saveSheets = () => saveText('arkusze.txt', gugik.sheets.map((s) => s.url).join('\n') + '\n', TXT_FILE)

  const ids = $derived(gugik.ids.split(/[\n;,]+/).map((s) => s.trim()).filter(Boolean))

  const whyDisabled = $derived.by(() => {
    if (!nativeHttp && !ds.cors) return T('Ta usługa GUGiK nie zezwala na pobieranie ze stron internetowych (brak CORS). Działa w aplikacji na komputer.')
    if (gugik.busy) return T('Trwa pobieranie.')
    if (ds.pkg && gugik.areaKind !== 'unit' && gugik.areaKind !== 'country') return T('Paczkę wybiera się kodem TERYT albo dla całej Polski: zaznacz „Jednostka” lub „Cała Polska”.')
    if (gugik.areaKind === 'country' && !country) return T('Tych danych nie ma w jednej paczce dla całej Polski. Wybierz inny obszar.')
    if (gugik.areaKind === 'unit' && !gugik.teryt.trim()) return T('Wpisz kod TERYT jednostki.')
    if (ds.pkg && !chosen) return T('Nie ma takiej paczki dla tego kodu. Zakres podaje nazwa zbioru: powiat to 4 cyfry, województwo 2 cyfry.')
    if (gugik.areaKind === 'ids' && !ds.idField) return T('Ten rodzaj danych nie ma identyfikatorów; wybierz jednostkę albo widok mapy.')
    if (gugik.areaKind === 'ids' && ids.length === 0) return T('Wklej identyfikatory, po jednym w wierszu.')
    if (gugik.areaKind === 'rect' && !gugik.rect) return T('Narysuj prostokąt na mapie.')
    if (ds.years && yearsLoading) return T('Wczytuję listę lat…')
    return null
  })

  /** Jedno pobieranie naraz: postęp, przerwanie i komunikat o błędzie. */
  async function work(job: (signal: AbortSignal) => Promise<void>) {
    gugik.error = ''
    gugik.busy = true
    gugik.progress = T('Przygotowanie zapytania…')
    const ctrl = new AbortController()
    gugik.cancel = () => ctrl.abort()
    try {
      await job(ctrl.signal)
    } catch (e) {
      if (ctrl.signal.aborted) {
        gugik.progress = T('Anulowano.')
      } else {
        gugik.error = e instanceof Error ? e.message : String(e)
        gugik.progress = ''
      }
    } finally {
      preview.list = []
      gugik.busy = false
      gugik.transfer.stop()
      gugik.cancel = null
    }
  }
  const run = () => work(asPackage ? (signal) => runPackage(chosen!, signal) : runService)

  async function runService(signal: AbortSignal) {
    gugik.transfer.start()
    let area: Area
    if (gugik.areaKind === 'unit') {
      gugik.progress = T('Szukam granicy jednostki (ULDK)…')
      const unit = await findUnit(gugik.teryt, signal)
      gugik.progress = T('{0} {1} ({2}): pobieranie…', unit.kind, unit.name, unit.teryt)
      area = { kind: 'unit', unit, strict: gugik.strict }
    } else if (gugik.areaKind === 'ids') {
      area = { kind: 'ids', ids }
    } else {
      const kind = gugik.areaKind === 'view' ? 'view' : 'rect'
      const bbox = kind === 'view' ? currentViewBbox() : gugik.rect
      if (!bbox) throw new Error(T('Mapa nie jest gotowa.'))
      const km2 = Math.round(bboxArea(bbox))
      const ask = kind === 'view' ? T('Widok mapy ma ok. {0} km². Pobieranie może potrwać długo. Kontynuować?', km2) : T('Prostokąt ma ok. {0} km². Pobieranie może potrwać długo. Kontynuować?', km2)
      if (bboxArea(bbox) > VIEW_WARN_KM2 && !confirm(ask)) return void (gugik.progress = '')
      area = { kind, bbox }
    }
    gugik.sheets = []
    if (ds.wcs) return runWcs(area, signal)
    const epsg = isPolish(project.crs) ? epsgOf(project.crs) : 2180
    let path: string | null = null
    if (streams) {
      path = await pickPath(suggestedName(ds, area).replace(/\.gml$/, '.gpkg'), 'GeoPackage', 'gpkg')
      if (!path) return void (gugik.progress = T('Nie zapisano pliku.'))
      // Czas i szybkość bez okna wyboru pliku.
      gugik.transfer.start()
    }
    // Obiekty pojawiają się na mapie w trakcie, więc od razu widać miejsce, z którego przychodzą.
    if (area.kind === 'unit') fitTo(areaExtent(area)!, 'EPSG:2180')
    if (path) return runToFile(path, area, signal, epsg)
    // Rok 0: od najnowszego wstecz, do pierwszego rocznika z obiektami w obszarze.
    const tryYears: (number | null)[] = !ds.years ? [null] : gugik.year ? [gugik.year] : years
    let year: number | null = null
    let result = { gml: '', count: 0, truncated: false }
    for (const y of tryYears) {
      year = y
      if (tryYears.length > 1) gugik.progress = T('Szukam arkuszy z roku {0}…', y)
      result = await download(ds, area, onProgress, signal, {
        epsg,
        year,
        geomOnly: gugik.geomOnly && !ds.sheets,
        onoutline: (o) => (preview.list = [...preview.list, o]),
      })
      if (result.count) break
    }
    gugik.transfer.stop()
    if (ds.sheets) gugik.sheets = sheetsOf(result.gml)
    if (tryYears.length > 1 && year) notify(T('Najnowsze arkusze w obszarze: rok {0}.', year))
    if (result.count === 0) {
      gugik.progress =
        tryYears.length > 1
          ? T('Żaden rocznik nie ma arkuszy w tym obszarze.')
          : T('Usługa nie zwróciła żadnych obiektów dla tego obszaru{0}.', year ? ' ' + T('(rok {0}; spróbuj innego albo „najnowszy z arkuszami”)', year) : '')
      return
    }
    if (result.truncated) {
      const n = MAX_FEATURES.toLocaleString(LOCALE)
      notify(engine.native ? T('Pobrano pierwsze {0} obiektów. Wynik GeoPackage nie ma tego limitu.', n) : T('Pobrano pierwsze {0} obiektów; zawęź obszar, żeby pobrać resztę.', n), 'error')
    }
    await finish(suggestedName(ds, area, year), result.gml, result.count)
  }
</script>

<div class="calc download">
  {#if !nativeHttp}
    <p class="warn" role="status">
      {T('Wersja przeglądarkowa: działają działki i budynki EGiB, transakcje RCN, skorowidze LIDAR oraz adresy, granice i nazwy z OGC API GUGiK. Pozostałe usługi GUGiK nie zezwalają na pobieranie ze stron internetowych (brak nagłówka CORS); są dostępne w aplikacji Pikieta na komputer.')}
    </p>
  {/if}

  <label class="field">
    <span>{T('Dane')}</span>
    <select bind:value={gugik.dataset} disabled={gugik.busy} onchange={() => tick().then(fitArea)}>
      {#each groups as g (g)}
        <optgroup label={g}>
          {#each DATASETS.filter((d) => d.group === g) as d (d.id)}<option value={d.id}>{d.label}</option>{/each}
        </optgroup>
      {/each}
    </select>
  </label>
  {#if ds.years}
    <label class="field">
      <span>{T('Rok')}</span>
      <select bind:value={gugik.year} disabled={gugik.busy || yearsLoading}>
        <option value={0}>{yearsLoading ? T('wczytywanie lat…') : T('najnowszy z arkuszami w obszarze')}</option>
        {#each years as y (y)}<option value={y}>{y}</option>{/each}
      </select>
    </label>
  {/if}
  {#if ds.ogc && ds.layer.startsWith('Granica')}
    <p class="hint">
      {T('Granice z OGC API GUGiK działają też w przeglądarce, ale serwer odpowiada na nie wolno (obręby nawet kilka minut). W aplikacji na komputer szybciej pobierzesz je z grupy PRG (WFS).')}
    </p>
  {/if}
  {#if ds.sheets}
    <p class="hint">
      {T('Skorowidz to siatka arkuszy z adresami plików ({0}). Po pobraniu arkusze są na mapie jako warstwa, a pliki otworzysz z listy poniżej.', ds.label)}
    </p>
  {/if}

  <fieldset disabled={gugik.busy}>
    <legend>{T('Obszar')}</legend>
    <label class="radio" class:off={!country}>
      <input type="radio" bind:group={gugik.areaKind} value="country" disabled={!country} /> {T('Cała Polska (gotowa paczka)')}
    </label>
    {#if gugik.areaKind === 'country' && country}
      <div class="sub"><p class="hint">{about(packages[0] ?? country)}</p></div>
    {/if}
    <label class="radio"><input type="radio" bind:group={gugik.areaKind} value="unit" /> {T('Jednostka (kod TERYT)')}</label>
    {#if gugik.areaKind === 'unit'}
      <div class="sub">
        <input
          type="text"
          bind:value={gugik.teryt}
          placeholder={T('np. 120907_4.0001')}
          aria-label={T('Kod TERYT')}
          spellcheck="false"
          onkeydown={(e) => e.key === 'Enter' && !whyDisabled && run()}
        />
        <p class="hint">{TERYT_HINT}.</p>
        {#if ds.idField}
          <label class="check">
            <input type="checkbox" bind:checked={gugik.strict} />
            {T('Tylko obiekty z tej jednostki (identyfikator zaczyna się od kodu TERYT); bez tego także z sąsiednich w prostokącie otaczającym')}
          </label>
        {:else}
          <p class="hint">{T('Te dane pobierane są z prostokąta otaczającego jednostkę, więc obejmą też fragmenty sąsiednich.')}</p>
        {/if}
        {#if chosen}
          <p class="hint">{about(packages[0] ?? chosen)}</p>
        {:else if packages.length}
          <div class="packages">
            <p class="hint">{engine.native ? T('Gotowe paczki całego powiatu albo województwa (GeoPackage od razu się wczyta):') : T('Gotowe paczki całego powiatu albo województwa:')}</p>
            {#each packages as p (p.url)}
              <button type="button" onclick={() => work((signal) => runPackage(p, signal))} title={p.url}><Icon name="download" size={14} /> {about(p)}</button>
            {/each}
          </div>
        {/if}
      </div>
    {/if}
    <label class="radio"><input type="radio" bind:group={gugik.areaKind} value="view" /> {T('Bieżący widok mapy')}</label>
    {#if gugik.areaKind === 'view'}
      <div class="sub">
        <p class="hint">
          {viewArea === null ? T('Mapa nie jest gotowa.') : T('Widok ma ok. {0} km².', areaText(viewArea))}
          <button class="link" onclick={refreshView}>{T('Odśwież')}</button>
        </p>
      </div>
    {/if}
    <label class="radio"><input type="radio" bind:group={gugik.areaKind} value="rect" /> {T('Prostokąt na mapie')}</label>
    {#if gugik.areaKind === 'rect'}
      <div class="sub">
        <div class="row">
          <button type="button" onclick={drawRect} aria-pressed={gugik.drawing}>
            <Icon name="pin" size={15} />
            {gugik.drawing ? T('Przeciągnij po mapie…') : gugik.rect ? T('Narysuj ponownie') : T('Narysuj na mapie')}
          </button>
          {#if gmlSelection.size}
            <button type="button" onclick={fromSelection} title={T('Prostokąt otaczający obiekty zaznaczone na warstwach GML')}>
              <Icon name="layers" size={15} /> {T('Z zaznaczonych obiektów ({0})', gmlSelection.size)}
            </button>
          {/if}
          {#if gugik.rect && !gugik.drawing}
            <span class="hint">{T('ok. {0} km²', areaText(rectArea!))}</span>
          {/if}
        </div>
      </div>
    {/if}
    <label class="radio" class:off={!ds.idField}>
      <input type="radio" bind:group={gugik.areaKind} value="ids" disabled={!ds.idField} /> {T('Lista identyfikatorów')}
    </label>
    {#if gugik.areaKind === 'ids'}
      <div class="sub">
        <textarea
          bind:value={gugik.ids}
          rows="5"
          spellcheck="false"
          aria-label={T('Identyfikatory')}
          placeholder={'120907_4.0001.374/3\n120907_4.0001.375*'}
        ></textarea>
        <p class="hint">
          {T('Po jednym w wierszu; „*” zastępuje dowolny ciąg. Wyszukiwanie bez obszaru jest wolne (nawet minuta na 50 identyfikatorów). Rozpoznano: {0}.', ids.length)}
        </p>
      </div>
    {/if}
  </fieldset>

  {#if ds.wcs}
    <p class="hint">
      {T('Model wysokościowy trafia do pliku {0} w układzie PL-1992 (komórka {1} m) i od razu na mapę jako raster wysokościowy. Najwyżej {2} mln komórek naraz.', ds.wcs.format.includes('tiff') ? 'GeoTIFF' : T('siatki ASCII (.asc)'), decimal(ds.wcs.cell), MAX_CELLS / 1e6)}
    </p>
  {:else if asPackage}
    <p class="hint">{T('Gotowy plik z serwera opendata GUGiK. Pobiera się szybciej niż te same obiekty z usługi.')}</p>
  {:else if !ds.sheets}
    <label class="field">
      <span>{T('Wynik')}</span>
      <select aria-label={T('Format wyniku')} bind:value={gugik.output} disabled={gugik.busy}>{#each OUTPUTS as [k, l] (k)}<option value={k}>{l}</option>{/each}</select>
    </label>
    <label class="check">
      <input type="checkbox" bind:checked={gugik.geomOnly} disabled={gugik.busy} />
      {T('Tylko geometria i identyfikator (szybciej, mniejszy plik)')}
    </label>
  {/if}

  <div class="actions start">
    <button class="primary" onclick={run} disabled={!!whyDisabled} title={whyDisabled ?? ''}>
      <Icon name="download" /> {asPackage ? T('Pobierz paczkę') : ds.wcs ? T('Pobierz i zapisz plik') : gugik.output === 'temp' ? T('Pobierz do warstwy') : T('Pobierz i zapisz')}
    </button>
    {#if gugik.busy}<button onclick={() => gugik.cancel?.()}>{T('Anuluj')}</button>{/if}
  </div>
  {#if whyDisabled && !gugik.busy}<p class="hint">{whyDisabled}</p>{/if}
  {#if gugik.progress}<p class="status" role="status">{gugik.progress}</p>{/if}
  <Transfer transfer={gugik.transfer} />
  {#if gugik.error}
    <p class="warn" role="alert">
      {gugik.error}
      <button class="link" onclick={showNetLog}>{T('Otwórz debuger usług')}</button>
    </p>
  {/if}
  {#if gugik.sheets.length}
    <section class="sheets" aria-label={T('Pliki arkuszy')}>
      <div class="row between">
        <strong>{T('Arkusze: {0}{1}', gugik.sheets.length, sheetsMb ? ' ' + T('· razem {0}', mbText(sheetsMb)) : '')}</strong>
        <span class="row">
          <button onclick={copySheets} title={T('Adresy plików do menedżera pobierania albo wget')}><Icon name="copy" size={14} /> {T('Kopiuj adresy')}</button>
          <button onclick={saveSheets}><Icon name="download" size={14} /> {T('Lista .txt')}</button>
        </span>
      </div>
      <ul>
        {#each gugik.sheets.slice(0, 300) as s (s.url)}
          <li>
            <span class="g">{s.godlo || fileOf(s.url)}</span>
            <span class="m">{[s.year, s.mb !== null ? mbText(s.mb) : ''].filter(Boolean).join(' · ')}</span>
            <button onclick={() => openSheet(s.url)} title={s.url}>{T('Pobierz')}</button>
          </li>
        {/each}
      </ul>
      {#if gugik.sheets.length > 300}<p class="hint">{T('Pokazano 300 z {0}; całą listę zapiszesz do pliku.', gugik.sheets.length)}</p>{/if}
      <p class="hint">{T('„Pobierz” otwiera plik w przeglądarce systemowej, która zapisze go w folderze pobranych.')}</p>
    </section>
  {/if}

  {#if !ds.wcs && !asPackage}
    <p class="hint">
      {#if streams}
        {T('Bez limitu liczby obiektów: zapisują się do pliku na bieżąco, a po anulowaniu zostaje to, co już przyszło.')}
      {:else}
        {T('Najwyżej {0} obiektów naraz.', MAX_FEATURES.toLocaleString(LOCALE))}{engine.native && !ds.sheets ? ' ' + T('Wynik GeoPackage nie ma limitu.') : ''}
      {/if}
    </p>
    {#if country && bigArea}<p class="hint">{T('Dla tak dużego obszaru szybsza jest gotowa paczka: zaznacz „Jednostka” i wpisz kod powiatu albo województwa, albo wybierz „Cała Polska”.')}</p>{/if}
  {/if}
</div>

<style>
  .download {
    display: grid;
    gap: 10px;
    align-content: start;
  }
  .field {
    display: grid;
    gap: 3px;
    font-size: 0.85rem;
  }
  fieldset {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 8px 12px 10px;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
  }
  legend {
    font-size: 0.85rem;
    padding: 0 4px;
  }
  .radio,
  .check {
    display: flex;
    gap: 8px;
    align-items: baseline;
    font-size: 0.9rem;
  }
  .check {
    font-size: 0.82rem;
  }
  .off {
    opacity: 0.55;
  }
  .sub {
    display: grid;
    gap: 6px;
    padding-left: 24px;
  }
  .sub .hint {
    margin: 0;
  }
  textarea {
    font: 0.85rem/1.4 ui-monospace, Consolas, monospace;
    resize: vertical;
  }
  .status {
    margin: 0;
    font-size: 0.9rem;
  }
  .warn {
    margin: 0;
    padding: 8px 10px;
    border-left: 3px solid var(--danger);
    border-radius: 6px;
    background: color-mix(in srgb, var(--danger) 10%, transparent);
  }
  .row {
    display: flex;
    gap: 6px;
    align-items: center;
    flex-wrap: wrap;
  }
  .between {
    justify-content: space-between;
  }
  .row button,
  .sheets button {
    padding: 3px 9px;
    font-size: 0.8rem;
    border-radius: 8px;
  }
  .packages {
    display: grid;
    gap: 4px;
    justify-items: start;
  }
  .packages button {
    padding: 3px 9px;
    font-size: 0.8rem;
    border-radius: 8px;
    text-align: left;
    white-space: normal;
  }
  .sheets {
    display: grid;
    gap: 6px;
  }
  .sheets ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 3px;
    max-height: 40vh;
    overflow: auto;
  }
  .sheets li {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 8px;
    border: 1px solid var(--field-edge);
    border-radius: 8px;
    font-size: 0.82rem;
  }
  .sheets .g {
    flex: 1;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .sheets .m {
    color: var(--ink-soft);
    white-space: nowrap;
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
