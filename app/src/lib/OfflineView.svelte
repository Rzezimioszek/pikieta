<script lang="ts">
  // Mapa offline: wycinek podkładu i usług zapisany do jednego pliku GeoTIFF, na wyjazd bez zasięgu.
  import { onMount } from 'svelte'
  import { epsgOf } from './crs'
  import { projectFile, saveBytes } from './files.svelte'
  import { LOCALE, T } from './i18n'
  import Icon from './Icon.svelte'
  import { engine } from './gml-engine'
  import { fitTo, overlayOn, serviceOf } from './layers.svelte'
  import { creditsOf } from './services'
  import { mapDraw } from './mapdraw.svelte'
  import { dropMap, keepMap, MapFile, storedBlob, storedMaps, TILE, type StoredMap } from './offline'
  import { env, notify, project, ui } from './project.svelte'
  import { addRaster, baseOf, rasters } from './raster.svelte'
  import { workspace } from './workspace.svelte'

  /** Najwięcej pikseli jednej mapy (1 km² co 5 cm) i kafli w boku bloku pobieranego naraz. */
  const MAX_PIXELS = 400_000_000
  const BLOCK = 4
  const CELLS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 25]

  let area = $state.raw<number[] | null>(null)
  let cell = $state(0.5)
  let files = $state(false)
  let job = $state.raw<AbortController | null>(null)
  let progress = $state('')
  let stored = $state.raw<StoredMap[]>([])
  let missing = $state.raw<string[]>([])
  /** Plik z dysku zapisuje się od razu na komputerze; na telefonie i w przeglądarce mapa zostaje w pamięci programu. */
  const toDisk = engine.native && !env.phone && !env.touch

  const base = $derived(ui.basemap === 'none' ? undefined : serviceOf(ui.basemap))
  const services = $derived([base, ...ui.layers.filter(overlayOn).map((l) => serviceOf(l.id))].filter((s) => !!s))
  /** Serwery, które w regulaminie zabraniają pobierania map na zapas. */
  const banned = $derived(services.filter((s) => /(^|\.)tile\.openstreetmap\.org$/i.test(hostOf(s.url))))
  const size = $derived(area && cell > 0 ? [Math.ceil((area[2] - area[0]) / cell), Math.ceil((area[3] - area[1]) / cell)] : null)
  const pixels = $derived(size ? size[0] * size[1] : 0)
  const blocks = $derived(size ? Math.ceil(size[0] / (TILE * BLOCK)) * Math.ceil(size[1] / (TILE * BLOCK)) : 0)

  function hostOf(url: string) {
    try {
      return new URL(url.replace(/\{[^}]*\}/g, '0'), location.href).hostname
    } catch {
      return ''
    }
  }
  function fromView() {
    area = workspace.map?.viewExtent().extent.slice() ?? null
  }
  function draw() {
    mapDraw.now = {
      kind: 'Polygon',
      shape: 'rectangle',
      text: T('Mapa offline: kliknij dwa przeciwległe narożniki obszaru'),
      ondraw: (json) => {
        const ring = (JSON.parse(json) as { coordinates: number[][][] }).coordinates[0]
        const [x, y] = [ring.map((p) => p[0]), ring.map((p) => p[1])]
        area = [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)]
      },
    }
  }
  const reload = () => storedMaps().then((l) => (stored = l), () => (stored = []))
  onMount(() => {
    fromView()
    const res = workspace.map?.viewNow().res ?? 0.5
    cell = CELLS.find((c) => c >= res * 0.7) ?? 25
    if (!toDisk) void reload()
    return () => {
      job?.abort()
      if (mapDraw.now) mapDraw.now = null
    }
  })
  // Zmiana układu projektu: dawny prostokąt nic już nie znaczy.
  let crs = project.crs
  $effect(() => {
    if (project.crs === crs) return
    crs = project.crs
    fromView()
  })

  async function run() {
    if (!area || !size || job) return
    const abort = new AbortController()
    job = abort
    missing = []
    try {
      const [w, h] = size
      const [e0, n1] = [area[0], area[3]]
      const name = `${(projectFile.name.replace(/\.pikieta$/, '') || T('mapa')).replace(/[\\/:*?"<>|]+/g, '_')}_offline.tif`
      let path: string | null = null
      if (toDisk) {
        const { save } = await import('@tauri-apps/plugin-dialog')
        path = await save({ defaultPath: name, filters: [{ name: 'GeoTIFF', extensions: ['tif'] }] })
        if (!path) return
        if (rasters.layers.some((l) => l.path === path)) return notify(T('Ten plik jest otwarty na mapie. Wybierz inną nazwę.'), 'error')
      }
      const { renderMap } = await import('./print/shot.svelte')
      const about = [...new Set(services.flatMap(creditsOf))].join(', ')
      const file = new MapFile(w, h, { cell, origin: [e0, n1], epsg: epsgOf(project.crs), about: `Pikieta, ${new Date().toISOString().slice(0, 10)}. ${about}` })
      const side = TILE * BLOCK
      const lost = new Set<string>()
      let done = 0
      for (let y = 0; y < h; y += side)
        for (let x = 0; x < w; x += side) {
          progress = T('fragment {0} z {1}', ++done, blocks)
          const [bw, bh] = [Math.min(side, Math.ceil((w - x) / TILE) * TILE), Math.min(side, Math.ceil((h - y) / TILE) * TILE)]
          const shot = () => renderMap({ center: [e0 + (x + bw / 2) * cell, n1 - (y + bh / 2) * cell], res: cell, w: bw, h: bh, ratio: 1, signal: abort.signal, online: !files })
          let r = await shot()
          // Serwery bywają chwilowo przeciążone: jedna powtórka fragmentu.
          if (r.missing.length) r = await shot()
          r.missing.forEach((m) => lost.add(m))
          await file.add(r.canvas, x / TILE, y / TILE)
          r.canvas.width = r.canvas.height = 0
        }
      if (abort.signal.aborted) return
      missing = [...lost]
      const bytes = file.finish()
      if (path) {
        const { writeFile } = await import('@tauri-apps/plugin-fs')
        await writeFile(path, bytes)
        await addRaster(baseOf(path), { path }, { quiet: true })
      } else {
        const blob = new Blob([bytes as BlobPart], { type: 'image/tiff' })
        const id = Math.random().toString(36).slice(2, 10)
        let kept = true
        try {
          await keepMap(id, name, blob)
        } catch {
          kept = false
          notify(T('W pamięci programu nie ma miejsca na tę mapę: po zamknięciu zniknie, więc zapisz ją do pliku.'), 'error')
        }
        const l = await addRaster(name, { blob }, { quiet: true, stored: kept ? id : undefined })
        await reload()
        if (!kept && l) unsaved = { name, bytes }
      }
      notify(T('Mapa offline jest na liście warstw ({0} MB). Usługi możesz teraz wyłączyć.', mb(bytes.length)))
    } catch (e) {
      if (!abort.signal.aborted) notify(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      job = null
      progress = ''
    }
  }
  let unsaved = $state.raw<{ name: string; bytes: Uint8Array } | null>(null)
  const mb = (n: number) => (n / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: 1 })
  const TIFF = { name: 'GeoTIFF', extensions: ['tif'], mime: 'image/tiff' }
  async function save(m: StoredMap) {
    const b = await storedBlob(m.id)
    const saved = b && (await saveBytes(m.name, new Uint8Array(await b.arrayBuffer()), TIFF))
    if (saved) notify(T('Zapisano {0}.', baseOf(saved)))
  }
  async function open(m: StoredMap) {
    const b = await storedBlob(m.id)
    const l = b && (await addRaster(m.name, { blob: b }, { quiet: true, stored: m.id }))
    if (l) fitTo(l.extent, l.crs)
  }
  async function drop(m: StoredMap) {
    if (!confirm(T('Usunąć mapę „{0}” z pamięci programu?', m.name))) return
    await dropMap(m.id)
    await reload()
  }
  const number = (v: number) => v.toLocaleString(LOCALE)
</script>

<div class="calc offline">
  <section>
    <h3>{T('Obszar')}</h3>
    <div class="row">
      <button disabled={!!job} onclick={fromView}><Icon name="fit" size={16} /> {T('Widok z ekranu')}</button>
      <button disabled={!!job} aria-pressed={!!mapDraw.now} onclick={draw}><Icon name="rectangle" size={16} /> {T('Narysuj prostokąt')}</button>
    </div>
    {#if area}<p class="hint">{T('{0} × {1} m', number(Math.round(area[2] - area[0])), number(Math.round(area[3] - area[1])))}</p>{/if}
    <label>{T('Piksel w terenie [m]')}
      <select bind:value={cell} disabled={!!job}>{#each CELLS as c (c)}<option value={c}>{number(c)}</option>{/each}</select>
    </label>
    {#if size}<p class="hint">{T('Obraz {0} × {1} pikseli, fragmentów do pobrania: {2}', number(size[0]), number(size[1]), number(blocks))}</p>{/if}
  </section>
  <section>
    <h3>{T('Co trafi do pliku')}</h3>
    <ul>
      {#each services as s (s.id)}<li>{s.label}</li>{:else}<li class="hint">{T('Żadna usługa nie jest włączona.')}</li>{/each}
    </ul>
    <label class="chk"><input type="checkbox" bind:checked={files} disabled={!!job} /> {T('także warstwy z plików, punkty i adnotacje')}</label>
  </section>
  {#if banned.length}<p class="error" role="alert">{T('Regulamin serwera OpenStreetMap zabrania pobierania map na zapas. Wybierz inny podkład.')}</p>{/if}
  {#if pixels > MAX_PIXELS}<p class="error" role="alert">{T('To za duży obraz: najwyżej {0} mln pikseli. Zmniejsz obszar albo wybierz większy piksel.', MAX_PIXELS / 1e6)}</p>{/if}
  {#if job}
    <div class="row"><span role="status">{progress || T('przygotowuję…')}</span><button onclick={() => job?.abort()}>{T('Przerwij')}</button></div>
  {:else}
    <button class="primary" disabled={!size || pixels > MAX_PIXELS || !!banned.length || (!services.length && !files)} onclick={run}><Icon name="download" size={16} /> {T('Pobierz mapę')}</button>
  {/if}
  {#each missing as m (m)}<p class="error">{T('Brakuje na mapie: {0}', m)}</p>{/each}
  {#if unsaved}<button onclick={async () => (await saveBytes(unsaved!.name, unsaved!.bytes, TIFF)) && (unsaved = null)}><Icon name="save" size={16} /> {T('Zapisz do pliku')}</button>{/if}
  {#if stored.length}
    <section>
      <h3>{T('Mapy w pamięci programu')}</h3>
      {#each stored as m (m.id)}
        <div class="kept">
          <span><strong>{m.name}</strong><small>{new Date(m.date).toLocaleDateString(LOCALE)}, {mb(m.size)} MB</small></span>
          {#if !rasters.layers.some((l) => l.stored === m.id)}<button onclick={() => open(m)}>{T('Na mapę')}</button>{/if}
          <button title={T('Zapisz do pliku')} aria-label={T('Zapisz do pliku')} onclick={() => save(m)}><Icon name="save" size={16} /></button>
          <button title={T('Usuń z pamięci')} aria-label={T('Usuń z pamięci')} onclick={() => drop(m)}><Icon name="trash" size={16} /></button>
        </div>
      {/each}
    </section>
  {/if}
</div>

<style>
  .offline {
    display: grid;
    gap: 12px;
  }
  section {
    display: grid;
    gap: 8px;
  }
  .row,
  .kept {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .kept span {
    flex: 1;
    min-width: 120px;
    overflow-wrap: anywhere;
  }
  small {
    display: block;
    color: var(--ink-soft);
  }
  p,
  ul {
    margin: 0;
  }
  ul {
    padding-left: 18px;
  }
  .chk {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .chk input {
    width: auto;
  }
  .error {
    color: var(--danger);
  }
</style>
