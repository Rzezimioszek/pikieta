<script lang="ts">
  // Kalibracja skanu: podgląd obrazu z punktami, lista punktów z odchyłkami i zapis w układzie mapy.
  import { LOCALE, T } from './i18n'
  import { onMount, untrack } from 'svelte'
  import Feature from 'ol/Feature'
  import OlMap from 'ol/Map'
  import View from 'ol/View'
  import { defaults as controls } from 'ol/control/defaults'
  import Point from 'ol/geom/Point'
  import Translate from 'ol/interaction/Translate'
  import TileLayer from 'ol/layer/Tile'
  import VectorLayer from 'ol/layer/Vector'
  import Projection from 'ol/proj/Projection'
  import ImageTile from 'ol/source/ImageTile'
  import VectorSource from 'ol/source/Vector'
  import { Circle, Fill, Icon as IconStyle, Stroke, Style, Text } from 'ol/style'
  import TileGrid from 'ol/tilegrid/TileGrid'
  import CrsPicker from './CrsPicker.svelte'
  import { grids } from './grid-engine'
  import Icon from './Icon.svelte'
  import { env, project } from './project.svelte'
  import { crsName, KNOWN_CRS } from './services'
  import { addScanPoint, calibrate, closePdf, currentPdf, kindName, KINDS, loadPoints, pickOnMap, pickScan, remember, run, savePoints, saveWorld, scan, scanMarks, setScanCrs, takeMap, takePage, targetOf, usable, type Calibration, type GeorefKind } from './scan.svelte'
  import { scanMap, type ScanPoint } from './scanmap.svelte'

  const f = (v: number, d = 2) => v.toLocaleString(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d })

  // --- Obliczenie ---

  const outcome = $derived.by((): { ok: Calibration | null } | { error: string } => {
    if (!env.core) return { ok: null }
    try {
      return { ok: calibrate() }
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) }
    }
  })
  const done = $derived('ok' in outcome ? outcome.ok : null)
  const least = $derived(KINDS.find(([k]) => k === scan.kind)![1])
  const ready = $derived(env.core ? usable().length : 0)
  const resultOf = (p: ScanPoint) => {
    const i = done?.used.indexOf(p) ?? -1
    return i < 0 ? null : done!.fit.punkty[i]
  }
  /** Punkt wyraźnie niezgodny z pozostałymi: ponad trzy razy dalej niż połowa punktów i ponad dwa piksele. */
  const worst = $derived.by(() => {
    const d = done?.fit.punkty.map((p) => p.bez ?? 0) ?? []
    if (d.length < 4) return null
    const top = Math.max(...d)
    const middle = [...d].sort((a, b) => a - b)[Math.floor((d.length - 1) / 2)]
    return top > 3 * middle && top > 2 * done!.fit.piksel ? done!.used[d.indexOf(top)] : null
  })
  $effect(() => {
    void [JSON.stringify(scan.points), scan.kind, scan.crs]
    untrack(remember)
  })

  const crsList = $derived((void [project.crs, scan.crs], KNOWN_CRS.filter((c) => !['EPSG:4326', 'EPSG:4258', 'EPSG:3857'].includes(c))))
  let crsOpen = $state(false)

  // --- PDF ---

  const pdf = $derived(currentPdf())
  let page = $state(1)
  const pageNow = $derived(pdf ? Math.min(Math.max(1, page || 1), pdf.doc.numPages) : 1)
  const pdfMaps = $derived(pdf?.maps[pageNow - 1] ?? [])
  let dpi = $state(300)
  let sheet = $state.raw<{ dpi: number; mm: [number, number] } | null>(null)
  $effect(() => {
    const [now, p, d] = [pdf, page, dpi]
    sheet = null
    if (!now) return
    let stale = false
    void import('./pdf').then((m) => m.pageDpi(now.doc, Math.min(Math.max(1, p || 1), now.doc.numPages), d)).then((s) => !stale && (sheet = s))
    return () => void (stale = true)
  })

  // --- Podgląd ---

  let box = $state<HTMLDivElement>()
  let map: OlMap | undefined
  let chosen = $state.raw<ScanPoint | null>(null)
  const source = new VectorSource<Feature<Point>>()
  const cross = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="33" height="33"><path d="M16.5 1v11M16.5 21v11M1 16.5h11M21 16.5h11" stroke="#fff" stroke-width="4"/><path d="M16.5 1v11M16.5 21v11M1 16.5h11M21 16.5h11" stroke="#d11149" stroke-width="2"/></svg>')}`
  const style = (n: number, on: boolean, ok: boolean) => [
    new Style({ image: new IconStyle({ src: cross, opacity: ok ? 1 : 0.5 }) }),
    ...(on ? [new Style({ image: new Circle({ radius: 19, stroke: new Stroke({ color: '#22d3ee', width: 3 }) }) })] : []),
    new Style({ text: new Text({ text: String(n), offsetX: 14, offsetY: -13, font: '600 13px sans-serif', fill: new Fill({ color: '#d11149' }), stroke: new Stroke({ color: '#fff', width: 4 }) }) }),
  ]

  $effect(() => {
    const info = scan.info
    if (!box || !scan.doc || !info) return
    const doc = scan.doc
    const extent = [0, -info.height, info.width, 0]
    const projection = new Projection({ code: 'SKAN', units: 'pixels', extent })
    const side = Math.max(info.width, info.height)
    const resolutions = Array.from({ length: Math.max(1, Math.ceil(Math.log2(side / 256)) + 3) }, (_, z) => side / 256 / 2 ** z)
    const dpr = window.devicePixelRatio > 1 ? 2 : 1
    const empty = document.createElement('canvas')
    empty.width = empty.height = 1
    const tiles = new ImageTile({
      projection,
      interpolate: false,
      tileGrid: new TileGrid({ extent, origin: [0, 0], resolutions, tileSize: 256 }),
      tileSize: 256 * dpr,
      transition: 0,
      loader: async (z, x, y) => {
        const s = 256 * resolutions[z]
        const img = await grids.tile(doc, 0, [x * s, -(y + 1) * s, (x + 1) * s, -y * s], 256 * dpr, 256 * dpr, {})
        return img ? createImageBitmap(img) : empty
      },
    })
    const points = new VectorLayer({ source })
    const pad = Math.max(info.width, info.height) * 0.3
    const m = new OlMap({
      target: box,
      controls: controls({ attribution: false, rotate: false }),
      layers: [new TileLayer({ source: tiles }), points],
      view: new View({ projection, center: [info.width / 2, -info.height / 2], extent: [-pad, -info.height - pad, info.width + pad, pad], constrainOnlyCenter: true, resolution: side / 300, minResolution: 1 / 16, showFullExtent: true, multiWorld: true }),
    })
    const move = new Translate({ layers: [points], hitTolerance: 8 })
    move.on('translateend', (e) => {
      const g = e.features.item(0) as Feature<Point> | undefined
      const p = g && scan.points[g.get('n') as number]
      if (!p) return
      const [x, y] = g.getGeometry()!.getCoordinates()
      p.col = Math.round(x * 100) / 100
      p.row = Math.round(-y * 100) / 100
      chosen = p
    })
    m.addInteraction(move)
    m.on('singleclick', (e) => {
      const hit = m.forEachFeatureAtPixel(e.pixel, (g) => g.get('n') as number, { hitTolerance: 8 })
      if (hit !== undefined) return void (chosen = scan.points[hit])
      const [x, y] = e.coordinate
      if (x < 0 || x > info.width || y > 0 || y < -info.height) return
      addScanPoint(x, -y)
      chosen = scan.points[scan.points.length - 1]
    })
    m.on('pointermove', (e) => void (box!.style.cursor = m.hasFeatureAtPixel(e.pixel, { hitTolerance: 8 }) ? 'grab' : 'crosshair'))
    m.getView().fit(extent, { padding: [12, 12, 12, 12], size: m.getSize() })
    const watch = new ResizeObserver(() => m.updateSize())
    watch.observe(box)
    map = m
    return () => {
      watch.disconnect()
      m.setTarget(undefined)
      map = undefined
    }
  })
  $effect(() => {
    source.clear(true)
    source.addFeatures(
      scan.points.map((p, i) => {
        const g = new Feature(new Point([p.col, -p.row]))
        g.set('n', i)
        g.setStyle(style(i + 1, p === chosen || p === scanMap.picking, p.use))
        return g
      }),
    )
  })
  const see = (p: ScanPoint) => {
    chosen = p
    map?.getView().animate({ center: [p.col, -p.row], resolution: Math.min(map.getView().getResolution() ?? 1, 1), duration: 200 })
  }
  const remove = (p: ScanPoint) => {
    if (scanMap.picking === p) scanMap.picking = null
    scan.points = scan.points.filter((x) => x !== p)
  }

  $effect(() => {
    const [marks, crs] = [scanMarks(), scan.crs]
    untrack(() => Object.assign(scanMap, { marks, crs }))
  })
  onMount(() => () => (scanMap.marks = null))
</script>

<div class="calc scan">
  {#if scan.busy}<p class="hint" role="status">{scan.busy}</p>{/if}
  {#if pdf}
    <section class="card pdf">
      <strong>{pdf.name}</strong>
      <div class="opts">
        {#if pdf.doc.numPages > 1}<label>{T('Strona (z {0})', pdf.doc.numPages)}<input type="number" min="1" max={pdf.doc.numPages} bind:value={page} /></label>{/if}
        <label>{T('Rozdzielczość [DPI]')}<select bind:value={dpi}>{#each [150, 200, 300, 400, 600] as d (d)}<option value={d}>{d}</option>{/each}</select></label>
      </div>
      {#if sheet}<p class="hint">{T('Strona {0} × {1} mm', f(sheet.mm[0], 0), f(sheet.mm[1], 0))}{sheet.dpi < dpi ? T('; tak duża zmieści się w pamięci przy najwyżej {0} DPI', sheet.dpi) : ''}</p>{/if}
      {#each pdfMaps as m, i (i)}
        <p class="hint">{T('Ta strona ma zapisane położenie mapy{0}.', m.name ? ` „${m.name}”` : '')}{m.datum ? ' ' + T('Układ odniesienia: {0}. Położenie może być przesunięte nawet o ponad 100 m.', m.datum) : ''}</p>
        <div class="actions start"><button class="primary" disabled={!sheet || !!scan.busy} onclick={() => sheet && takeMap(pageNow, sheet.dpi, m)}>{T('Wczytaj na mapę')}</button></div>
      {/each}
      <div class="actions start">
        <button class:primary={!pdfMaps.length} disabled={!sheet || !!scan.busy} onclick={() => sheet && takePage(Math.min(Math.max(1, page || 1), pdf.doc.numPages), sheet.dpi)}>{T('Otwórz stronę')}</button>
        <button onclick={closePdf}>{T('Anuluj')}</button>
      </div>
    </section>
  {/if}
  <div class="actions start">
    <button class:primary={!scan.doc} disabled={!!scan.busy} onclick={pickScan}><Icon name="folder" size={16} /> {scan.doc ? T('Inny skan') : T('Wybierz skan')}</button>
    {#if scan.doc}
      <button onclick={loadPoints} title={T('Plik .points z georeferencera QGIS')}><Icon name="upload" size={16} /> {T('Wczytaj punkty')}</button>
      <button onclick={savePoints} disabled={!scan.points.length} title={T('Zapis w formacie .points, który czyta też QGIS')}><Icon name="download" size={16} /> {T('Zapisz punkty')}</button>
    {/if}
  </div>
  {#if !scan.doc}
    <p class="hint">{T('PNG, JPEG, TIFF albo PDF: mapa zasadnicza, szkic, wyrys, zdjęcie dokumentu. Klikasz na skanie krzyże siatki albo punkty osnowy, podajesz ich współrzędne, a program ustawia skan na mapie i podaje odchyłki.')}</p>
  {:else if scan.info}
    <p class="name"><strong>{scan.name}</strong> <span class="muted">{scan.info.width} × {scan.info.height} px</span></p>
    <div class="view" bind:this={box} role="application" aria-label={T('Skan: kliknięcie dodaje punkt, przeciągnięcie krzyżyka go przesuwa')}></div>
    <p class="hint">{T('Kliknij na skanie krzyż siatki albo punkt osnowy, a potem to samo miejsce na mapie albo wpisz jego współrzędne X Y lub numer punktu projektu.')}</p>

    <div class="opts">
      <label>{T('Układ skanu')}
        <select value={scan.crs} onchange={(e) => (e.currentTarget.value === '' ? ((crsOpen = true), (e.currentTarget.value = scan.crs)) : setScanCrs(e.currentTarget.value))}>
          {#each crsList as c (c)}<option value={c}>{crsName(c)}</option>{/each}
          <option value="">{T('Inny układ (np. 1965)…')}</option>
        </select>
      </label>
      <label>{T('Przekształcenie')}
        <select bind:value={scan.kind}>{#each KINDS as [k, n] (k)}<option value={k as GeorefKind}>{kindName(k)}, {T('od {0} pkt', n)}</option>{/each}</select>
      </label>
    </div>

    {#if scan.points.length}
      <ol class="points" aria-label={T('Punkty kalibracji')}>
        {#each scan.points as p, i (p)}
          {@const r = resultOf(p)}
          {@const bad = p.target.trim() !== '' && env.core && !targetOf(p.target)}
          <li class:bad={p === worst} class:on={p === chosen}>
            <input type="checkbox" aria-label={T('Użyj punktu {0}', i + 1)} bind:checked={p.use} />
            <button class="no" title={T('Pokaż na skanie')} onclick={() => see(p)}>{i + 1}</button>
            <input class="to" aria-label={T('Punkt {0}: X Y albo numer', i + 1)} placeholder={T('X Y albo numer')} bind:value={p.target} class:wrong={bad} autocomplete="off" spellcheck="false" list="point-ids" onfocus={() => (chosen = p)} />
            <button class="ib" class:on={scanMap.picking === p} aria-pressed={scanMap.picking === p} title={T('Wskaż to miejsce na mapie')} onclick={() => (scanMap.picking === p ? (scanMap.picking = null) : pickOnMap(p))}><Icon name="pin" size={16} /></button>
            <button class="ib" title={T('Usuń punkt {0}', i + 1)} onclick={() => remove(p)}><Icon name="trash" size={16} /></button>
            <small>
              {#if bad}{T('Wpisz X i Y (północ, wschód) albo numer punktu projektu.')}
              {:else if r}ΔX {f(r.v[1])}  ΔY {f(r.v[0])} m{r.bez === null ? '' : ` · ${T('{0} m od kalibracji bez tego punktu', f(r.bez))}`}
              {:else}{T('na skanie: {0}, {1}', f(p.col, 1), f(p.row, 1))}{/if}
            </small>
          </li>
        {/each}
      </ol>
    {/if}

    {#if 'error' in outcome}
      <p class="error" role="alert">{outcome.error}</p>
    {:else if done}
      <dl class="card result">
        <dt>{T('Błąd średni')}</dt>
        <dd>{done.fit.m0 === null ? T('brak: to przekształcenie nie ma nadliczbowych punktów') : `${f(done.fit.m0, 3)} m (${f(done.fit.m0 / done.fit.piksel, 1)} px)`}</dd>
        <dt>{T('Piksel skanu')}</dt><dd>{f(done.fit.piksel, 4)} m</dd>
        <dt>{T('Obrót')}</dt><dd>{f(done.fit.obrot, 3)} g</dd>
        {#if worst}<dt>{T('Najbardziej odstaje')}</dt><dd>{T('punkt {0}: {1} m od kalibracji na pozostałe', scan.points.indexOf(worst) + 1, f(resultOf(worst)?.bez ?? 0))}</dd>{/if}
      </dl>
      {#if done.fit.odbicie}<p class="error" role="alert">{T('Skan wychodzi w lustrzanym odbiciu. Sprawdź, czy X (północ) i Y (wschód) nie są zamienione.')}</p>{/if}
    {:else}
      <p class="hint">{T('Punkty ze współrzędnymi: {0}, potrzeba co najmniej {1}.', ready, least)}</p>
    {/if}

    <div class="opts">
      <label title={T('Puste: jak na skanie')}>{T('Piksel wyniku [m]')}<input class="num" inputmode="decimal" bind:value={scan.cell} placeholder={done ? done.fit.piksel.toPrecision(3) : ''} /></label>
      <label class="chk"><input type="checkbox" bind:checked={scan.sharp} /> {T('bez wygładzania (skan czarno-biały)')}</label>
    </div>
    <div class="actions start">
      <button class="primary" disabled={!done || !!scan.busy} onclick={() => done && run(done)}>{T('Kalibruj i dodaj do mapy')}</button>
      {#if done?.fit.liniowe}<button onclick={() => saveWorld(done.fit.liniowe!)} title={T('Skan bez zmian, a obok plik z położeniem (JGW, PGW, TFW)')}>{T('Zapisz plik WLD')}</button>{/if}
    </div>
  {/if}
</div>
<CrsPicker
  open={crsOpen}
  title={T('Układ współrzędnych skanu')}
  onpick={(c) => {
    crsOpen = false
    setScanCrs(c)
  }}
  onclose={() => (crsOpen = false)}
/>

<style>
  .scan {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    padding: 0;
  }
  .scan p {
    margin: 0;
  }
  .name {
    overflow-wrap: anywhere;
  }
  .muted {
    color: var(--ink-soft);
    font-size: 0.8rem;
  }
  .pdf {
    display: grid;
    gap: 8px;
    padding: 12px;
  }
  .view {
    position: relative;
    height: clamp(260px, 46vh, 640px);
    overflow: hidden;
    border: 1px solid var(--field-edge);
    border-radius: 14px;
    background: var(--field-bg);
    cursor: crosshair;
  }
  .view :global(.ol-viewport) {
    touch-action: none;
  }
  .view :global(.ol-zoom) {
    position: absolute;
    top: 8px;
    left: 8px;
    display: grid;
    gap: 2px;
  }
  .view :global(.ol-zoom button) {
    width: 30px;
    height: 30px;
    padding: 0;
    border: 1px solid var(--field-edge);
    border-radius: 9px;
    background: var(--menu-bg);
    color: var(--ink);
  }
  .opts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
  }
  .opts label {
    max-width: 100%;
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-size: 0.82rem;
  }
  .opts select,
  .opts input {
    width: auto;
    min-width: 0;
    max-width: 100%;
    padding: 4px 6px;
    font-size: 0.82rem;
  }
  .opts input[type='number'],
  .opts .num {
    width: 84px;
  }
  .opts .chk input,
  .points input[type='checkbox'] {
    width: 15px;
    height: 15px;
    margin: 0;
    accent-color: var(--accent);
  }
  .points {
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .points li {
    display: grid;
    grid-template-columns: auto 30px minmax(0, 1fr) auto auto;
    align-items: center;
    gap: 2px 6px;
    padding: 3px 6px;
    border-left: 3px solid transparent;
    border-radius: 8px;
  }
  .points li.on {
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }
  .points li.bad {
    border-left-color: var(--danger);
  }
  .no {
    padding: 4px 0;
    border-radius: 8px;
    font-size: 0.82rem;
    font-weight: 650;
  }
  .to {
    min-width: 0;
    padding: 5px 8px;
    font-size: 0.84rem;
    font-variant-numeric: tabular-nums;
  }
  .wrong {
    border-color: var(--danger);
  }
  .points small {
    grid-column: 3 / -1;
    font-size: 0.72rem;
    font-variant-numeric: tabular-nums;
    color: var(--ink-soft);
  }
</style>
