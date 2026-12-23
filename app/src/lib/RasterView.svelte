<script lang="ts">
  // Właściwości rastra albo chmury punktów: opis, styl i operacje z wynikiem w nowej warstwie.
  import { coreText, LOCALE, T } from './i18n'
  import { crsLabel, epsgOf } from './crs'
  import { engine } from './gml-engine'
  import { addLayer, findLayer, gml, gmlSelection, mapView } from './gml.svelte'
  import { grids, type Place } from './grid-engine'
  import Icon from './Icon.svelte'
  import { fitTo } from './layers.svelte'
  import { notify, project } from './project.svelte'
  import {
    addRaster,
    baseOf,
    cloudStyle,
    describe,
    rasters,
    removeRaster,
    setPlace,
    setRasterCrs,
    setRasterStyle,
    showTerrain,
    type CloudStyle,
    type RasterLayer,
    type RasterMode,
    type RasterStyle,
  } from './raster.svelte'
  import { crsName, KNOWN_CRS } from './services'
  import { RAMPS } from './style'

  let { layer }: { layer: RasterLayer } = $props()

  const info = $derived(layer.info)
  const rs = $derived(layer.style as RasterStyle)
  const cs = $derived(layer.style as CloudStyle)
  const place = $derived(layer.style as Place)
  function move(axis: 0 | 1 | 2, text: string) {
    const v = Number(text.replace(/\s/g, '').replace(',', '.'))
    if (text.trim() === '' || !Number.isFinite(v)) return
    const at: Place['at'] = [...place.at]
    at[axis] = v
    setPlace(layer, { ...place, at })
  }
  function toMiddle() {
    const v = mapView.get?.()
    if (!v) return
    const e = layer.extent
    // Widok mapy jest w układzie projektu, więc działa wprost tylko dla modelu w tym samym układzie.
    if (layer.crs !== project.crs) return notify(T('Najpierw ustaw układ modelu taki jak układ projektu.'), 'error')
    const by = [0, 1].map((k) => (v.extent[k] + v.extent[k + 2] - e[k] - e[k + 2]) / 2)
    setPlace(layer, { ...place, at: [+(place.at[0] + by[0]).toFixed(3), +(place.at[1] + by[1]).toFixed(3), place.at[2]] })
  }
  const PLANAR = $derived((void project.crs, KNOWN_CRS.filter((c) => c !== 'EPSG:4326' && c !== 'EPSG:3857')))
  const f = (v: number, d = 2) => v.toLocaleString(LOCALE, { maximumFractionDigits: d })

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
    const range = by === 'height' ? info.heights : by === 'intensity' ? info.intensities : null
    setRasterStyle(layer, { ...cs, by, range: range ? [range] : undefined, colors: by === 'height' ? (cs.colors ?? RAMPS.viridis) : undefined })
  }

  // --- Operacje ---

  type Op = 'dsm' | 'ortho' | 'dtm' | 'slope' | 'aspect' | 'hillshade' | 'tri' | 'tpi' | 'roughness' | 'contour' | 'warp' | 'clip' | 'calc' | 'mosaic'
  const OPS = $derived.by((): [Op, string][] =>
    info.kind === 'model'
      ? [
          ['dsm', T('Model wysokościowy z góry')],
          ['ortho', T('Ortofotomapa z modelu')],
        ]
      : info.kind === 'cloud'
      ? [['dtm', T('Model wysokościowy z punktów')]]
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
    const base = `${layer.name.replace(/\.\w+$/, '')}_${op}`
    try {
      const a = await parameters()
      const vector = op === 'contour'
      let out: string | undefined
      if (grids.native && !vector) {
        const { save } = await import('@tauri-apps/plugin-dialog')
        const path = await save({ defaultPath: `${base}.tif`, filters: [{ name: 'GeoTIFF', extensions: ['tif'] }] })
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
      <div class="opts">
        <label>X <input class="xy" inputmode="decimal" value={place.at[1]} onchange={(e) => move(1, e.currentTarget.value)} /></label>
        <label>Y <input class="xy" inputmode="decimal" value={place.at[0]} onchange={(e) => move(0, e.currentTarget.value)} /></label>
        <label>H <input class="num" inputmode="decimal" value={place.at[2]} onchange={(e) => move(2, e.currentTarget.value)} /></label>
        <label>{T('Obrót [g]')}<input type="number" step="any" value={place.turn} onchange={(e) => setPlace(layer, { ...place, turn: +e.currentTarget.value || 0 })} /></label>
        <label>{T('Skala')}<input type="number" step="any" min="0" value={place.scale} onchange={(e) => setPlace(layer, { ...place, scale: +e.currentTarget.value || 1 })} /></label>
        <label>{T('Oś w górę')}<select value={place.yUp ? 'y' : 'z'} onchange={(e) => setPlace(layer, { ...place, yUp: e.currentTarget.value === 'y' })}><option value="z">Z</option><option value="y">Y</option></select></label>
        <button class="mini" onclick={toMiddle}>{T('Na środek mapy')}</button>
        <button class="mini" onclick={() => layer.filePlace && setPlace(layer, layer.filePlace)}>{T('Jak w pliku')}</button>
      </div>
      <p class="hint">{T('Współrzędne początku układu modelu. Model z georeferencją ma tu zera albo przesunięcie z pliku obok.')}</p>
    {:else}
      <div class="opts">
        <label>{T('Kolor')}
          <select value={cs.by} onchange={(e) => setBy(e.currentTarget.value as CloudStyle['by'])}>
            {#if info.classes.length}<option value="class">{T('klasa')}</option>{/if}
            <option value="height">{T('wysokość')}</option>
            {#if info.intensities}<option value="intensity">{T('intensywność odbicia')}</option>{/if}
            {#if info.rgb}<option value="rgb">{T('kolor ze zdjęć')}</option>{/if}
          </select>
        </label>
        <label>{T('Wielkość punktu')}<input type="number" min="1" max="12" value={cs.size} onchange={(e) => setRasterStyle(layer, { ...cs, size: Math.min(12, Math.max(1, +e.currentTarget.value || 2)) })} /></label>
        <button class="mini" onclick={() => info.kind === 'cloud' && setRasterStyle(layer, cloudStyle(info))}>{T('Domyślny')}</button>
      </div>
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
  <p class="hint">{T('Krycie i kolejność ustawisz w panelu Warstwy.')}</p>
</div>

<style>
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
  .xy {
    width: 110px !important;
  }
  .wide input {
    flex: 1;
    font-family: ui-monospace, Consolas, monospace;
    font-size: 0.8rem;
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
  .n {
    color: var(--ink-soft);
    font-variant-numeric: tabular-nums;
  }
</style>
