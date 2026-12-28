<script lang="ts">
  // Właściwości rastra albo chmury punktów: opis, styl i operacje z wynikiem w nowej warstwie.
  import { coreText, LOCALE, T } from './i18n'
  import { crsLabel, epsgOf } from './crs'
  import { engine } from './gml-engine'
  import { addLayer, findLayer, gml, gmlSelection, mapView } from './gml.svelte'
  import { grids } from './grid-engine'
  import Icon from './Icon.svelte'
  import { fitTo } from './layers.svelte'
  import PlaceEdit from './PlaceEdit.svelte'
  import { notify, project } from './project.svelte'
  import {
    addRaster,
    freeRaster,
    baseOf,
    cloudStyle,
    describe,
    rasters,
    removeRaster,
    setHeights,
    setRasterCrs,
    setRasterClear,
    setRasterMasks,
    setRasterStyle,
    showTerrain,
    type ClearColor,
    type CloudStyle,
    type RasterLayer,
    type RasterMask,
    type RasterMode,
    type RasterStyle,
  } from './raster.svelte'
  import { DEFAULT_TOL, maskFromSelection, rasterTools, startMaskDrawing } from './rastertools.svelte'
  import { crsName, KNOWN_CRS } from './services'
  import { cutTiles, gridOf, makeGrid, selectedTiles, shrinkTiles, tileCount, tiling, MAX_TILES } from './rastertiles.svelte'
  import { RAMPS } from './style'

  let { layer }: { layer: RasterLayer } = $props()

  const info = $derived(layer.info)
  const rs = $derived(layer.style as RasterStyle)
  const cs = $derived(layer.style as CloudStyle)
  // svelte-ignore state_referenced_locally
  let showPlace = $state(layer.info.kind === 'cloud' && layer.info.local)
  const PLANAR = $derived((void project.crs, KNOWN_CRS.filter((c) => !['EPSG:4326', 'EPSG:4258', 'EPSG:3857'].includes(c))))
  const f = (v: number, d = 2) => v.toLocaleString(LOCALE, { maximumFractionDigits: d })

  // --- Obrys widocznych pikseli ---

  let outlining = $state('')
  let outCell = $state('')
  let outMin = $state('')
  const outlineDefaults = $derived.by(() => {
    if (info.kind !== 'raster') return { cell: 1, min: 1 }
    const cell = Math.max(info.cell[0], info.cell[1], Math.sqrt(((info.extent[2] - info.extent[0]) * (info.extent[3] - info.extent[1])) / 16_000_000))
    return { cell, min: 50 * cell * cell }
  })
  async function makeOutline() {
    const num = (t: string, or: number) => (t.trim() === '' ? or : Number(t.replace(',', '.')))
    const [cell, min] = [num(outCell, outlineDefaults.cell), num(outMin, outlineDefaults.min)]
    if (!(cell > 0) || !(min >= 0)) return notify(T('Podaj dodatnią dokładność i nieujemną wielkość plamki.'), 'error')
    outlining = T('liczę…')
    try {
      const { outlineRaster } = await import('./rasteroutline')
      await outlineRaster(layer, cell, min, (k) => (outlining = T('liczę… {0}%', Math.round(k * 100))))
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      outlining = ''
    }
  }

  // --- Styl ---

  const TERRAIN = ['#468c5a', '#82ad66', '#c3c97e', '#d4b77a', '#ba8d62', '#fafafa']
  const PALETTES: Record<string, string[]> = { terrain: TERRAIN, ...RAMPS }
  const paletteOf = (c: string[] | undefined) => Object.keys(PALETTES).find((k) => PALETTES[k].join() === (c ?? TERRAIN).join()) ?? 'terrain'

  const MODES = $derived.by((): [RasterMode, string][] => {
    if (info.kind !== 'raster') return []
    return [
      ...(info.bands.length >= 3 ? [['rgb', T('Kolory z trzech kanałów')] as [RasterMode, string]] : []),
      ...(info.palette ? [['palette', T('Paleta z pliku')] as [RasterMode, string]] : []),
      ['relief', T('Rzeźba w kolorach')],
      ['shade', T('Cieniowanie')],
      ['ramp', T('Paleta ciągła')],
    ]
  })

  async function stretch(band: number): Promise<[number, number]> {
    const s = await grids.stats(layer.doc, band)
    return [s.low, s.high]
  }
  async function setMode(mode: RasterMode) {
    try {
      if (mode === 'rgb') {
        const bands = rs.bands.length >= 3 ? rs.bands : [1, 2, 3]
        const byte = info.kind === 'raster' && info.bands[0].type === 'uint8'
        const range = byte ? bands.map((): [number, number] => [0, 255]) : await Promise.all(bands.map(stretch))
        return setRasterStyle(layer, { ...rs, mode, bands, range })
      }
      const band = rs.bands[0] ?? 1
      setRasterStyle(layer, { ...rs, mode, bands: [band], range: mode === 'palette' ? undefined : [await stretch(band)] })
    } catch (e) {
      fail(e)
    }
  }
  async function setBand(k: number, band: number) {
    const bands = [...rs.bands]
    bands[k] = band
    const range = [...(rs.range ?? [])]
    try {
      if (rs.mode !== 'palette' && !(rs.mode === 'rgb' && info.kind === 'raster' && info.bands[0].type === 'uint8')) range[k] = await stretch(band)
      setRasterStyle(layer, { ...rs, bands, range })
    } catch (e) {
      fail(e)
    }
  }
  function setRange(k: number, side: 0 | 1, text: string) {
    const v = Number(text.replace(/\s/g, '').replace(',', '.'))
    if (!Number.isFinite(v)) return
    const range = ((layer.style as RasterStyle | CloudStyle).range ?? [[0, 1]]).map((r): [number, number] => [...r])
    range[k][side] = v
    setRasterStyle(layer, { ...layer.style, range } as RasterStyle | CloudStyle)
  }
  const fail = (e: unknown) => notify(e instanceof Error ? e.message : String(e), 'error')

  // --- Przezroczystość i maski ---

  const HIDE: [RasterMask['hide'], string][] = [
    ['outside', T('ukrywa wszystko poza wielobokami')],
    ['inside', T('ukrywa wnętrze wieloboków')],
  ]
  function setClear(i: number, change: Partial<ClearColor>) {
    setRasterClear(layer, layer.clear.map((c, k) => (k === i ? { ...c, ...change } : c)))
  }
  function addClear(color: string) {
    if (!layer.clear.some((c) => c.color === color)) setRasterClear(layer, [...layer.clear, { color, tol: DEFAULT_TOL }])
  }
  function setMask(id: string, change: Partial<RasterMask>) {
    setRasterMasks(layer, layer.masks.map((m) => (m.id === id ? { ...m, ...change } : m)))
  }
  function pickColor() {
    rasterTools.drawMask = null
    rasterTools.pickColor = rasterTools.pickColor === layer ? null : layer
  }

  // --- Chmura punktów ---

  const CLASS_NAMES: Record<number, string> = {
    0: T('nieklasyfikowane'),
    1: T('nieprzypisane'),
    2: T('grunt'),
    3: T('niska roślinność'),
    4: T('średnia roślinność'),
    5: T('wysoka roślinność'),
    6: T('budynki'),
    7: T('szum'),
    9: T('woda'),
    10: T('tory'),
    11: T('drogi'),
    13: T('przewód odgromowy'),
    14: T('przewody'),
    15: T('słupy'),
    17: T('mosty'),
    18: T('szum wysoki'),
  }
  function toggleClass(c: number) {
    if (info.kind !== 'cloud') return
    const all = info.classes.map(([k]) => k)
    const on = new Set(cs.classes.length ? cs.classes : all)
    if (!on.delete(c)) on.add(c)
    // Pusta lista znaczy „wszystkie”, więc nie da się odznaczyć ostatniej klasy.
    if (on.size) setRasterStyle(layer, { ...cs, classes: on.size === all.length ? [] : [...on].sort((a, b) => a - b) })
  }
  function setBy(by: CloudStyle['by']) {
    if (info.kind !== 'cloud') return
    const range = { height: info.heights, intensity: info.intensities, above: info.above, change: info.change, class: null, rgb: null }[by]
    setRasterStyle(layer, { ...cs, by, range: range ? [range] : undefined, colors: by === 'height' || by === 'above' ? RAMPS.viridis : by === 'change' ? RAMPS.diverging : undefined })
  }

  // --- Operacje ---

  type Op = 'dsm' | 'ortho' | 'dtm' | 'save' | 'slope' | 'aspect' | 'hillshade' | 'tri' | 'tpi' | 'roughness' | 'contour' | 'warp' | 'clip' | 'calc' | 'mosaic'
  const OPS = $derived.by((): [Op, string][] =>
    info.kind === 'model'
      ? [
          ['dsm', T('Model wysokościowy z góry')],
          ['ortho', T('Ortofotomapa z modelu')],
        ]
      : info.kind === 'cloud'
      ? [
          ['dtm', T('Model wysokościowy z punktów')],
          ['save', T('Zapis chmury do LAZ')],
        ]
      : [
          ['slope', T('Spadki')],
          ['aspect', T('Ekspozycja')],
          ['hillshade', T('Cieniowanie do pliku')],
          ['tri', T('Wskaźnik nierówności (TRI)')],
          ['tpi', T('Położenie względem otoczenia (TPI)')],
          ['roughness', T('Szorstkość')],
          ['contour', T('Warstwice')],
          ['clip', T('Przycięcie')],
          ['warp', T('Przeliczenie układu')],
          ['calc', T('Kalkulator rastrów')],
          ['mosaic', T('Połączenie rastrów')],
        ],
  )
  let picked = $state<Op | ''>('')
  const niceCell = (v: number) => [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5].find((c) => c >= v) ?? 10
  const op = $derived(OPS.some(([k]) => k === picked) ? (picked as Op) : OPS[0][0])
  // svelte-ignore state_referenced_locally
  let args = $state({
    percent: false,
    exaggeration: 1,
    interval: 1,
    area: 'view' as 'view' | 'object',
    epsg: epsgOf(project.crs),
    cell: '',
    resampling: 'bilinear',
    expr: 'A',
    others: [] as string[],
    dtmCell: 1,
    // Okrągła komórka, która daje ok. 2000 kolumn.
    modelCell: niceCell(Math.max(layer.extent[2] - layer.extent[0], layer.extent[3] - layer.extent[1]) / 2000),
    method: 'tin',
    ground: layer.info.kind === 'cloud' && layer.info.classes.some(([c]) => c === 2),
  })
  let busy = $state(false)
  let error = $state('')

  const siblings = $derived(rasters.layers.filter((l) => l.info.kind === 'raster' && l !== layer))
  /** Rastry kalkulatora w kolejności liter. */
  const inputs = $derived([layer, ...siblings.filter((l) => args.others.includes(l.id))])
  const letter = (i: number) => String.fromCharCode(65 + i)
  const oneObject = $derived(gmlSelection.size === 1 ? [...gmlSelection][0].split(':') : null)

  async function parameters(): Promise<object> {
    const num = (v: string | number) => Number(String(v).replace(',', '.'))
    switch (op) {
      case 'slope':
        return { percent: args.percent }
      case 'hillshade':
        return { exaggeration: num(args.exaggeration) }
      case 'contour':
        return { interval: num(args.interval) }
      case 'warp':
        return { epsg: args.epsg, cell: num(args.cell) || undefined, resampling: args.resampling }
      case 'calc':
        return { expr: args.expr }
      case 'dsm':
      case 'ortho':
        return { cell: num(args.modelCell) }
      case 'dtm':
        return { cell: num(args.dtmCell), method: args.method, classes: args.ground ? [2] : cs.classes }
      case 'clip': {
        const epsg = epsgOf(project.crs)
        if (args.area === 'object') {
          const l = oneObject && findLayer(oneObject[0])
          if (!l) throw new Error(T('Zaznacz jeden wielobok warstwy.'))
          return { epsg, polygon: JSON.parse(await engine.geometry(l.doc, Number(oneObject[1]), epsg)) }
        }
        const v = mapView.get?.()
        if (!v) throw new Error(T('Mapa nie jest gotowa.'))
        return { epsg, bbox: v.extent }
      }
    }
    return {}
  }

  async function run() {
    busy = true
    error = ''
    const title = OPS.find(([k]) => k === op)![1]
    const base = `${layer.name.replace(/\.\w+$/, '')}_${op === 'dtm' && info.kind === 'cloud' && args.method === 'max' && !(args.ground && info.classes.length) ? 'dsm' : op}`
    try {
      if (op === 'save') return await saveCloud()
      const a = await parameters()
      const vector = op === 'contour'
      let out: string | undefined
      if (grids.native && !vector) {
        const { save } = await import('@tauri-apps/plugin-dialog')
        const path = await save({ defaultPath: freeRaster(`${base}.tif`), filters: [{ name: 'GeoTIFF', extensions: ['tif'] }] })
        if (!path) return
        out = path
      }
      const r =
        op === 'calc' || op === 'mosaic'
          ? await grids.processMany(inputs.map((l) => l.doc), op, a, out)
          : await grids.process(layer.doc, op === 'dtm' ? 'grid' : op, a, out)
      if (vector) await addLayer(`${base}.fgb`, { files: [{ name: `${base}.fgb`, file: new Blob([r.bytes as BlobPart]) }] })
      else {
        const l = await addRaster(out ? baseOf(out) : `${base}.tif`, out ? { path: out } : { blob: new Blob([r.bytes as BlobPart]) }, { quiet: true })
        if (l) await showTerrain(l, op)
        if (l) notify(T('{0}: gotowe, warstwa {1}.', title, l.name))
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      busy = false
    }
  }
  /** Cała chmura w obecnym położeniu i układzie warstwy. */
  async function saveCloud() {
    const name = `${layer.name.replace(/\.\w+$/, '')}_${epsgOf(layer.crs)}.laz`
    if (grids.native) {
      const { save } = await import('@tauri-apps/plugin-dialog')
      const path = await save({ defaultPath: name, filters: [{ name: 'LAZ', extensions: ['laz'] }] })
      if (!path) return
      await grids.process(layer.doc, 'save', {}, path)
      return notify(T('Zapisano {0}.', baseOf(path)))
    }
    const { saveBytes } = await import('./files.svelte')
    const saved = await saveBytes(name, (await grids.process(layer.doc, 'save', {})).bytes, { name: 'LAZ', extensions: ['laz'], mime: 'application/octet-stream' })
    if (saved) notify(T('Zapisano {0}.', saved))
  }
  /** Zamiana formatu: EVR na GeoTIFF (te same kafle) albo raster na EVR (w barwach obecnego stylu). */
  let converting = $state(false)
  // svelte-ignore state_referenced_locally
  const picture = (layer.style as RasterStyle).mode === 'rgb' && layer.info.kind === 'raster' && !layer.info.alpha
  /** Kafle MBTiles: najdokładniejszy poziom (pusty: jak w rastrze) i format obrazu. */
  let tiles = $state({ zoom: '', jpeg: picture })
  async function convertTo(ext: 'tif' | 'evr' | 'mbtiles') {
    const name = `${layer.name.replace(/\.\w+$/, '')}.${ext}`
    const filter = ext === 'tif' ? { name: 'GeoTIFF', extensions: ['tif'] } : ext === 'evr' ? { name: T('Ortofotomapa EWMAPY (EVR)'), extensions: ['evr'] } : { name: T('Kafle MBTiles'), extensions: ['mbtiles'] }
    const common = { style: $state.snapshot(layer.style), name: layer.name.replace(/\.\w+$/, '') }
    const args = ext === 'evr' ? { ...common, time: Math.floor(Date.now() / 1000) } : ext === 'mbtiles' ? { ...common, jpeg: tiles.jpeg, ...(tiles.zoom ? { zoom: Number(tiles.zoom) } : {}) } : {}
    converting = true
    try {
      if (grids.native) {
        const { save } = await import('@tauri-apps/plugin-dialog')
        const path = await save({ defaultPath: name, filters: [filter] })
        if (!path) return
        if (path === layer.path) throw new Error(T('Wybierz inną nazwę: wynik nadpisałby plik źródłowy.'))
        await grids.process(layer.doc, ext, args, path)
        notify(T('Zapisano {0}.', baseOf(path)))
        return void (await addRaster(baseOf(path), { path }, { quiet: true }))
      }
      const r = await grids.process(layer.doc, ext, args)
      const { saveBytes } = await import('./files.svelte')
      const saved = await saveBytes(name, r.bytes, { ...filter, mime: ext === 'tif' ? 'image/tiff' : 'application/octet-stream' })
      if (saved) notify(T('Zapisano {0}.', saved))
    } catch (e) {
      fail(e)
    } finally {
      converting = false
    }
  }
  // --- Cięcie na kafle ---
  // svelte-ignore state_referenced_locally
  let tileSide = $state(niceTile(Math.max(layer.extent[2] - layer.extent[0], layer.extent[3] - layer.extent[1]) / 4))
  let shrinkSide = $state(0)
  function niceTile(v: number) {
    return [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((c) => c >= v) ?? 10000
  }
  const grid = $derived(gridOf(layer))
  const tilesNow = $derived(tileCount(layer, Number(tileSide)))
  const pickedTiles = $derived(grid ? selectedTiles(grid) : [])

  /** Zdjęcie w kolorach albo obraz w stylu, który da się zapisać jako ortofotomapę. */
  const toEvr = $derived(info.kind === 'raster' && info.format !== 'EVR')

  /** Zapis wyniku z przeglądarki do pliku. */
  async function download() {
    if (!('blob' in layer.source)) return
    const { saveBytes } = await import('./files.svelte')
    const name = await saveBytes(layer.name, new Uint8Array(await layer.source.blob.arrayBuffer()), { name: 'GeoTIFF', extensions: [layer.name.split('.').pop() ?? 'tif'], mime: 'image/tiff' })
    if (name) notify(T('Zapisano {0}.', name))
  }
</script>

<div class="calc raster">
  <div class="actions start">
    <button onclick={() => fitTo(layer.extent, layer.crs)}><Icon name="fit" /> {T('Pokaż')}</button>
    {#if 'blob' in layer.source}<button onclick={download}><Icon name="download" /> {T('Zapisz plik')}</button>{/if}
    <button onclick={() => removeRaster(layer)}><Icon name="trash" /> {T('Usuń')}</button>
  </div>

  <dl class="card result">
    <dt>{T('Układ współrzędnych')}</dt>
    <dd>
      {#if info.assumed}
        <select aria-label={T('Układ: {0}', layer.name)} value={layer.crs} onchange={(e) => setRasterCrs(layer, e.currentTarget.value)}>
          {#each PLANAR as c (c)}<option value={c}>{crsName(c)}</option>{/each}
        </select>
      {:else}{crsLabel(layer.crs) === layer.crs ? (info.crs ?? layer.crs) : crsLabel(layer.crs)}{/if}
    </dd>
    {#if info.assumed}<dt></dt><dd class="muted">{T('plik nie podaje układu')}</dd>{/if}
    {#if info.kind === 'raster'}
      <dt>{T('Rozmiar')}</dt><dd>{f(info.width)} × {f(info.height)}</dd>
      <dt>{T('Komórka')}</dt><dd>{f(info.cell[0], 6)} × {f(info.cell[1], 6)}</dd>
      <dt>{T('Kanały')}</dt><dd>{info.bands.length} ({info.bands[0].type})</dd>
      <dt>{T('Brak danych')}</dt><dd>{info.bands[0].nodata ?? '—'}</dd>
      <dt>{T('Poziomy piramidy')}</dt><dd class:muted={!info.overviews}>{info.overviews || T('brak: z daleka duży plik rysuje się wolniej')}</dd>
    {:else if info.kind === 'model'}
      <dt>{T('Opis')}</dt><dd>{describe(layer)}</dd>
      {#each info.notes as n (n)}<dt></dt><dd class="muted">{coreText(n)}</dd>{/each}
    {:else}
      <dt>{T('Opis')}</dt><dd>{describe(layer)}</dd>
      {#if info.sampled}<dt></dt><dd class="muted">{T('na mapie próbka punktów; operacje liczą się z całego pliku')}</dd>{/if}
    {/if}
    <dt>{T('Format')}</dt><dd>{info.format}</dd>
    {#if layer.numeric}
      <dt>{T('Wartości')}</dt>
      <dd><label class="chk" title={T('Odznacz dla spadków, gęstości i innych wyników: wtedy raster nie podaje wysokości punktów, profilu ani terenu w 3D')}><input type="checkbox" checked={!layer.plain} onchange={(e) => setHeights(layer, e.currentTarget.checked)} /> {T('to wysokości terenu')}</label></dd>
    {/if}
  </dl>

  <section>
    <h3>{info.kind === 'model' ? T('Położenie') : T('Styl')}</h3>
    {#if info.kind === 'raster'}
      <div class="opts">
        <label>{T('Rodzaj')}<select value={rs.mode} onchange={(e) => setMode(e.currentTarget.value as RasterMode)}>{#each MODES as [k, n] (k)}<option value={k}>{n}</option>{/each}</select></label>
        {#each rs.mode === 'rgb' ? [T('Czerwony'), T('Zielony'), T('Niebieski')] : [T('Kanał')] as n, k (n)}
          {#if info.bands.length > 1}
            <label>{n}<select value={rs.bands[k]} onchange={(e) => setBand(k, +e.currentTarget.value)}>{#each info.bands as b, i (i)}<option value={i + 1}>{b.name || i + 1}</option>{/each}</select></label>
          {/if}
        {/each}
      </div>
      {#if rs.mode === 'ramp' || rs.mode === 'relief'}
        <div class="opts">
          <label>{T('Paleta')}<select value={paletteOf(rs.colors)} onchange={(e) => setRasterStyle(layer, { ...rs, colors: PALETTES[e.currentTarget.value] })}>{#each Object.keys(PALETTES) as p (p)}<option value={p}>{p}</option>{/each}</select></label>
          <span class="ramp" aria-hidden="true" style:background={`linear-gradient(to right, ${(rs.colors ?? TERRAIN).join(', ')})`}></span>
          <label>{T('od')}<input class="num" inputmode="decimal" value={+(rs.range?.[0]?.[0] ?? 0).toPrecision(7)} onchange={(e) => setRange(0, 0, e.currentTarget.value)} /></label>
          <label>{T('do')}<input class="num" inputmode="decimal" value={+(rs.range?.[0]?.[1] ?? 1).toPrecision(7)} onchange={(e) => setRange(0, 1, e.currentTarget.value)} /></label>
        </div>
      {/if}
      {#if rs.mode === 'shade' || rs.mode === 'relief'}
        <div class="opts">
          <label>{T('Przewyższenie')}<input type="number" min="0.1" max="50" step="0.5" value={rs.exaggeration ?? 3} onchange={(e) => setRasterStyle(layer, { ...rs, exaggeration: +e.currentTarget.value || 3 })} /></label>
          <label>{T('Azymut światła [°]')}<input type="number" min="0" max="360" step="15" value={rs.azimuth ?? 315} onchange={(e) => setRasterStyle(layer, { ...rs, azimuth: +e.currentTarget.value })} /></label>
        </div>
      {/if}
    {:else if info.kind === 'model'}
      <PlaceEdit {layer} />
    {:else}
      <div class="opts">
        <label>{T('Kolor')}
          <select value={cs.by} onchange={(e) => setBy(e.currentTarget.value as CloudStyle['by'])}>
            {#if info.classes.length}<option value="class">{T('klasa')}</option>{/if}
            <option value="height">{T('wysokość')}</option>
            {#if info.intensities}<option value="intensity">{T('intensywność odbicia')}</option>{/if}
            {#if info.above}<option value="above">{T('wysokość nad gruntem')}</option>{/if}
            {#if info.change}<option value="change">{T('zmiana między pomiarami')}</option>{/if}
            {#if info.rgb}<option value="rgb">{T('kolor ze zdjęć')}</option>{/if}
          </select>
        </label>
        <label>{T('Wielkość punktu')}<input type="number" min="1" max="12" value={cs.size} onchange={(e) => setRasterStyle(layer, { ...cs, size: Math.min(12, Math.max(1, +e.currentTarget.value || 2)) })} /></label>
        <button class="mini" onclick={() => info.kind === 'cloud' && setRasterStyle(layer, cloudStyle(info))}>{T('Domyślny')}</button>
      </div>
      {#if (cs.by === 'above' || cs.by === 'change') && cs.range}
        <div class="opts">
          <label>{T('od')}<input class="num" inputmode="decimal" value={+cs.range[0][0].toFixed(3)} onchange={(e) => setRange(0, 0, e.currentTarget.value)} /></label>
          <span class="ramp" aria-hidden="true" style:background={`linear-gradient(to right, ${(cs.colors ?? RAMPS.viridis).join(', ')})`}></span>
          <label>{T('do')}<input class="num" inputmode="decimal" value={+cs.range[0][1].toFixed(3)} onchange={(e) => setRange(0, 1, e.currentTarget.value)} /> m</label>
        </div>
        {#if cs.by === 'change'}<p class="hint">{T('Dodatnia zmiana: powierzchnia wyżej albo dalej na zewnątrz niż w starszym pomiarze. Szare: poniżej progu dokładności.')}</p>{/if}
      {/if}
      <ul class="classes">
        {#each info.classes as [c, count] (c)}
          <li>
            <label><input type="checkbox" checked={!cs.classes.length || cs.classes.includes(c)} onchange={() => toggleClass(c)} /> <span>{c} {CLASS_NAMES[c] ?? ''}</span></label>
            <span class="n">{f(count, 0)}</span>
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  {#if info.kind === 'raster'}
    <section class="fx">
      <h3>{T('Kolory przezroczyste')}</h3>
      {#each layer.clear as c, i (i)}
        <div class="opts">
          <input type="color" class="swatch" aria-label={T('Kolor przezroczysty {0}', i + 1)} value={c.color} onchange={(e) => setClear(i, { color: e.currentTarget.value })} />
          <code>{c.color}</code>
          <label>{T('Tolerancja')}<input type="number" min="0" max="255" value={c.tol} onchange={(e) => setClear(i, { tol: Math.max(0, Math.min(255, Math.round(+e.currentTarget.value || 0))) })} /></label>
          <button class="mini" title={T('Usuń kolor {0}', c.color)} onclick={() => setRasterClear(layer, layer.clear.filter((_, k) => k !== i))}><Icon name="trash" /></button>
        </div>
      {/each}
      <div class="actions start">
        <button aria-pressed={rasterTools.pickColor === layer} onclick={pickColor}>{rasterTools.pickColor === layer ? T('Kliknij na rastrze…') : T('Wskaż kolor na mapie')}</button>
        <button onclick={() => addClear('#ffffff')}>{T('Biały')}</button>
        <button onclick={() => addClear('#000000')}>{T('Czarny')}</button>
      </div>
      <h3>{T('Maski')}</h3>
      {#each layer.masks as m (m.id)}
        <div class="opts">
          <label class="chk"><input type="checkbox" checked={m.on} onchange={(e) => setMask(m.id, { on: e.currentTarget.checked })} /> {m.name}</label>
          <select aria-label={T('Działanie maski {0}', m.name)} value={m.hide} onchange={(e) => setMask(m.id, { hide: e.currentTarget.value as RasterMask['hide'] })}>{#each HIDE as [k, n] (k)}<option value={k}>{n}</option>{/each}</select>
          <button class="mini" title={T('Usuń maskę {0}', m.name)} onclick={() => setRasterMasks(layer, layer.masks.filter((x) => x.id !== m.id))}><Icon name="trash" /></button>
        </div>
      {/each}
      <div class="opts">
        <label>{T('Nowa maska')}<select bind:value={rasterTools.hide}>{#each HIDE as [k, n] (k)}<option value={k}>{n}</option>{/each}</select></label>
      </div>
      <div class="actions start">
        <button disabled={!gmlSelection.size} title={T('Wieloboki zaznaczone na mapie w dowolnych warstwach')} onclick={() => maskFromSelection(layer)}>{T('Z zaznaczonych wieloboków')}</button>
        <button aria-pressed={rasterTools.drawMask === layer} onclick={() => startMaskDrawing(layer, 'polygon')}>{T('Narysuj wielobok')}</button>
        <button onclick={() => startMaskDrawing(layer, 'box')}>{T('Narysuj prostokąt')}</button>
      </div>
      <p class="hint">{T('Kolory i maski działają na mapie i na wydruku; operacje liczą się z całego rastra.')}</p>
      <h3>{T('Obrys widocznych pikseli')}</h3>
      <p class="hint">{T('Wielobok z pikseli, które nie są przezroczyste (kolory, maski, brak danych), jako nowa warstwa do zapisu w innym formacie.')}</p>
      <div class="opts">
        <label>{T('Dokładność [m]')}<input class="num" inputmode="decimal" placeholder={f(outlineDefaults.cell, 3)} bind:value={outCell} /></label>
        <label title={T('Mniejsze przezroczyste plamki w środku wypełniają się, a mniejsze samotne wyspy pikseli znikają')}>{T('Pomijaj plamki mniejsze niż [m²]')}<input class="num" inputmode="decimal" placeholder={f(outlineDefaults.min, 2)} bind:value={outMin} /></label>
      </div>
      <div class="actions start">
        <button disabled={!!outlining} onclick={makeOutline}><Icon name="area" /> {outlining || T('Utwórz warstwę z obrysem')}</button>
      </div>
    </section>
  {/if}

  {#if info.kind === 'cloud'}
    <details bind:open={showPlace}>
      <summary>{T('Położenie')}</summary>
      <section><PlaceEdit {layer} /></section>
    </details>
    <section>
      <h3>{T('Obróbka punktów')}</h3>
      {#await import('./CloudTools.svelte') then { default: CloudTools }}<CloudTools {layer} />{/await}
    </section>
  {/if}

  {#if info.kind === 'raster'}
    <section>
      <h3>{T('Zapis w innym formacie')}</h3>
      <div class="actions start">
        {#if info.format === 'EVR'}
          <button disabled={converting} onclick={() => convertTo('tif')}><Icon name="download" /> {converting ? T('zapisuję…') : T('Zapisz jako GeoTIFF')}</button>
        {:else if toEvr}
          <button disabled={converting} onclick={() => convertTo('evr')}><Icon name="download" /> {converting ? T('zapisuję…') : T('Zapisz jako EVR')}</button>
        {/if}
      </div>
      <div class="actions start">
        <button disabled={converting} onclick={() => convertTo('mbtiles')}><Icon name="download" /> {converting ? T('zapisuję…') : T('Zapisz jako MBTiles')}</button>
        <label class="mb">{T('Poziom')}
          <select bind:value={tiles.zoom}><option value="">{T('jak w rastrze')}</option>{#each { length: 14 } as _, i (i)}<option value={String(i + 9)}>{i + 9}</option>{/each}</select>
        </label>
        <label class="mb">{T('Obraz')}
          <select bind:value={tiles.jpeg}><option value={true}>{T('JPEG (mniejszy)')}</option><option value={false}>{T('PNG (przezroczysty)')}</option></select>
        </label>
      </div>
      <p class="hint">{T('MBTiles otworzysz w telefonie (np. Locus Map, QField) i w QGIS. Obraz jest w barwach obecnego stylu i w układzie Web Mercator.')}</p>
      <p class="hint">
        {info.format === 'EVR'
          ? T('GeoTIFF dostaje te same kafle JPEG i poziomy piramidy (bez utraty jakości), układ współrzędnych i maskę przezroczystości. Wtedy działają też operacje.')
          : T('EVR (ortofotomapa EWMAPY) zapisuje obraz w barwach obecnego stylu, z piramidą poziomów. Format nie przechowuje układu współrzędnych ani wartości kanałów.')}
      </p>
    </section>
  {/if}

  {#if info.kind === 'raster'}
    <section>
      <h3>{T('Cięcie na kafle')}</h3>
      {#if info.format === 'EVR'}
        <p class="hint">{T('Ortofotomapę EVR zapisz najpierw jako GeoTIFF; ten da się pociąć.')}</p>
      {:else}
        <div class="opts">
          <label>{T('Bok kafla [m]')}<input type="number" min="0.01" step="any" bind:value={tileSide} /></label>
          <span class="muted" class:error={tilesNow > MAX_TILES}>{T('{0} kafli', tilesNow.toLocaleString(LOCALE))}</span>
          <button onclick={() => makeGrid(layer, Number(tileSide))}>{grid ? T('Nowa siatka') : T('Pokaż siatkę')}</button>
        </div>
        {#if grid}
          <p class="hint">{T('Siatka jest warstwą {0}: zbędne kafle zaznacz na mapie albo w tabeli i usuń; zaznaczone możesz zmniejszyć (zostają kwadratami, od lewego górnego rogu).', grid.name)}</p>
          <div class="opts">
            <label>{T('Nowy bok zaznaczonych [m]')}<input type="number" min="0.01" step="any" bind:value={shrinkSide} /></label>
            <button disabled={!pickedTiles.length || !(shrinkSide > 0)} onclick={() => shrinkTiles(grid, Number(shrinkSide))}>{T('Zmniejsz ({0})', pickedTiles.length)}</button>
          </div>
          <div class="actions start">
            <button class="primary" disabled={!!tiling.busy} onclick={() => cutTiles(layer, grid)}>
              <Icon name="download" /> {tiling.busy ? `${tiling.busy} ${tiling.done}/${tiling.total}` : T('Tnij ({0} kafli)', grid.classes.reduce((s, [, n]) => s + n, 0))}
            </button>
          </div>
        {/if}
      {/if}
    </section>
  {/if}

  {#if info.kind === 'raster' && info.format === 'EVR'}
    <p class="hint">{T('Ortofotomapa EWMAPY (EVR): do oglądania i wysokości kolorów w punktach. Układu plik nie zapisuje; program rozpoznał go po współrzędnych, a zmienisz go wyżej. Do operacji zapisz ją jako GeoTIFF.')}</p>
  {:else}
  <section>
    <h3>{T('Operacje')}</h3>
    <div class="opts">
      <label>{T('Operacja')}<select value={op} onchange={(e) => ((picked = e.currentTarget.value as Op), (error = ''))}>{#each OPS as [k, n] (k)}<option value={k}>{n}</option>{/each}</select></label>
      {#if op === 'slope'}
        <label class="chk"><input type="checkbox" bind:checked={args.percent} /> {T('w procentach zamiast w stopniach')}</label>
      {:else if op === 'hillshade'}
        <label>{T('Przewyższenie')}<input type="number" min="0.1" step="0.5" bind:value={args.exaggeration} /></label>
      {:else if op === 'contour'}
        <label>{T('Odstęp [m]')}<input type="number" min="0.01" step="0.5" bind:value={args.interval} /></label>
      {:else if op === 'clip'}
        <label>{T('Obszar')}<select bind:value={args.area}><option value="view">{T('widok mapy')}</option><option value="object" disabled={!oneObject || !gml.layers.length}>{T('zaznaczony wielobok')}</option></select></label>
      {:else if op === 'warp'}
        <label>{T('Układ')}<select bind:value={args.epsg}>{#each PLANAR as c (c)}<option value={epsgOf(c)}>{crsName(c)}</option>{/each}</select></label>
        <label>{T('Komórka [m]')}<input class="num" inputmode="decimal" placeholder={T('bez zmian')} bind:value={args.cell} /></label>
        <label>{T('Metoda')}<select bind:value={args.resampling}><option value="bilinear">{T('dwuliniowa')}</option><option value="nearest">{T('najbliższa komórka')}</option><option value="cubic">{T('sześcienna')}</option><option value="average">{T('średnia')}</option></select></label>
      {:else if op === 'dsm' || op === 'ortho'}
        <label>{T('Komórka [m]')}<input type="number" min="0.001" step="any" bind:value={args.modelCell} /></label>
      {:else if op === 'dtm'}
        <label>{T('Komórka [m]')}<input type="number" min="0.05" step="0.5" bind:value={args.dtmCell} /></label>
        <label>{T('Metoda')}<select bind:value={args.method}><option value="tin">{T('siatka trójkątów')}</option><option value="mean">{T('średnia w komórce')}</option><option value="min">{T('najniższy punkt')}</option><option value="max">{T('najwyższy punkt')}</option></select></label>
        {#if info.kind === 'cloud' && info.classes.length}<label class="chk"><input type="checkbox" bind:checked={args.ground} /> {T('tylko grunt (klasa 2)')}</label>{/if}
      {/if}
    </div>
    {#if op === 'calc' || op === 'mosaic'}
      {#if siblings.length}
        <div class="others" role="group" aria-label={T('Pozostałe rastry')}>
          {#each siblings as l (l.id)}<label class="chk"><input type="checkbox" value={l.id} bind:group={args.others} /> {l.name}</label>{/each}
        </div>
      {/if}
      {#if op === 'calc'}
        <p class="hint">{inputs.map((l, i) => `${letter(i)} = ${l.name}`).join(', ')}</p>
        <label class="wide">{T('Wyrażenie')}<input bind:value={args.expr} spellcheck="false" placeholder={T('np. A - B albo where(A > 100, 1, 0)')} /></label>
        <p class="hint">{T('Liczy się pierwszy kanał każdego rastra na wspólnym obszarze. Rastry muszą mieć ten sam układ i komórkę.')}</p>
      {/if}
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <div class="actions start">
      <button class="primary" disabled={busy || (op === 'mosaic' && inputs.length < 2)} onclick={run}>{busy ? T('liczę…') : T('Wykonaj')}</button>
    </div>
  </section>
  {/if}
  <p class="hint">{T('Krycie i kolejność ustawisz w panelu Warstwy.')}</p>
</div>

<style>
  .mb {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.84rem;
  }
  .mb select {
    width: auto;
    padding: 6px 8px;
  }
  details section {
    padding-top: 8px;
  }
  summary {
    cursor: pointer;
    font-size: 0.86rem;
    font-weight: 600;
  }
  .raster section {
    display: grid;
    gap: 8px;
  }
  h3 {
    margin: 0;
    font-size: 0.86rem;
  }
  .opts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    font-size: 0.8rem;
  }
  .opts label,
  .wide {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    font-size: 0.8rem;
  }
  .opts select,
  .opts input,
  dd select {
    width: auto;
    min-width: 0;
    max-width: 100%;
    padding: 3px 6px;
    font-size: 0.8rem;
  }
  .opts input[type='number'] {
    width: 64px;
  }
  .num {
    width: 84px !important;
  }
  .wide input {
    flex: 1;
    font-family: ui-monospace, Consolas, monospace;
    font-size: 0.8rem;
  }
  .swatch {
    width: 34px !important;
    height: 24px;
    padding: 1px !important;
  }
  code {
    font-size: 0.78rem;
  }
  .ramp {
    width: 90px;
    height: 14px;
    border-radius: 4px;
    border: 1px solid var(--field-edge);
  }
  .chk input {
    width: 15px !important;
    height: 15px;
    margin: 0;
    accent-color: var(--accent);
  }
  .others {
    display: grid;
    gap: 4px;
    font-size: 0.8rem;
  }
  .others label {
    display: flex;
    gap: 6px;
  }
  .classes {
    display: grid;
    gap: 3px;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 0.8rem;
  }
  .classes li {
    display: flex;
    justify-content: space-between;
  }
  .classes label {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .classes input {
    width: 15px;
    height: 15px;
    margin: 0;
    accent-color: var(--accent);
  }
  .muted {
    color: var(--ink-soft);
  }
  .muted.error {
    color: var(--danger);
  }
  .n {
    color: var(--ink-soft);
    font-variant-numeric: tabular-nums;
  }
</style>
