<script lang="ts">
  // Usługa WCS: wybór pokrycia i formatu, wycinek z widoku mapy albo prostokąta, zapis pliku rastrowego.
  import Icon from './Icon.svelte'
  import { saveBytes, type FileType } from './files.svelte'
  import { addRaster } from './raster.svelte'
  import { isTauri } from '@tauri-apps/api/core'
  import { bboxArea, bboxExtent, currentView, currentViewBbox, gugik } from './gugik.svelte'
  import { showNetLog } from './project.svelte'
  import {
    cellCount,
    coverageUrl,
    describeCoverage,
    extensionOf,
    fetchCoverage,
    toCoverageCrs,
    type CoverageInfo,
    type WcsService,
  } from './wcs'

  let { service }: { service: WcsService } = $props()

  /** Większe wycinki wymagają potwierdzenia (plik może mieć setki MB). */
  const WARN_CELLS = 16_000_000

  let coverage = $state('')
  let filter = $state('')
  let info = $state<CoverageInfo | null>(null)
  let infoError = $state('')
  let format = $state('')
  let area = $state<'view' | 'rect'>('view')
  let busy = $state(false)
  let status = $state('')
  let error = $state('')
  let ctrl: AbortController | null = null

  $effect(() => {
    coverage = service.coverages[0]?.id ?? ''
  })

  const listed = $derived(
    filter.trim()
      ? service.coverages.filter((c) => `${c.id} ${c.title}`.toLocaleLowerCase('pl').includes(filter.trim().toLocaleLowerCase('pl')))
      : service.coverages,
  )
  const formats = $derived([...new Set([...(info?.formats ?? []), ...service.formats])])

  // Opis wybranego pokrycia: układ, osie, komórka.
  $effect(() => {
    const id = coverage
    info = null
    infoError = ''
    if (!id) return
    describeCoverage(service.url, id).then(
      (i) => {
        if (id !== coverage) return
        info = i
        if (!format || !formats.includes(format)) format = formats.find((f) => /tiff/i.test(f)) ?? formats[0] ?? 'image/tiff'
      },
      (e: Error) => {
        if (id === coverage) infoError = e.message
      },
    )
  })

  /** Widok mapy nie jest reaktywny: „Odśwież” przelicza wycinek po przesunięciu mapy. */
  let tick = $state(0)
  /** Zasięg wycinka w układzie pokrycia. */
  const extent = $derived.by(() => {
    void tick
    if (!info?.crs) return null
    if (area === 'rect') return gugik.rect ? toCoverageCrs(bboxExtent(gugik.rect), 'EPSG:2180', info.crs) : null
    const v = currentView()
    return v ? toCoverageCrs(v.extent, v.crs, info.crs) : null
  })
  const cells = $derived(extent && info ? cellCount(extent, info.cell) : null)
  const areaKm2 = $derived.by(() => {
    void tick
    const b = area === 'rect' ? gugik.rect : currentViewBbox()
    return b ? bboxArea(b) : null
  })

  async function run() {
    tick++
    if (!info?.crs || !extent) return
    if (cells && cells > WARN_CELLS && !confirm(`Wycinek ma ok. ${Math.round(cells / 1e6)} mln komórek; plik może być bardzo duży. Pobrać?`)) return
    busy = true
    error = ''
    status = 'Pobieranie…'
    ctrl = new AbortController()
    try {
      const data = await fetchCoverage(coverageUrl(service.url, coverage, info, extent, format), `WCS: ${service.title}`, format, ctrl.signal)
      const ext = extensionOf(format)
      const type: FileType = { name: format, extensions: [ext], mime: format.split(';')[0] }
      status = `Pobrano ${(data.length / 1e6).toLocaleString('pl-PL', { maximumFractionDigits: 1 })} MB. Wybierz, gdzie zapisać plik…`
      const saved = await saveBytes(`${coverage.replace(/[^\w.-]+/g, '_')}.${ext}`, data, type)
      status = saved ? `Zapisano ${saved.split(/[\\/]/).pop()} (${info.crs}).` : 'Nie zapisano pliku.'
      // GeoTIFF i siatka ASCII z jednym kanałem trafiają też na mapę jako raster wysokościowy.
      if (saved && (ext === 'tif' || ext === 'asc') && addRaster(saved.split(/[\\/]/).pop() ?? saved, data, info.crs, isTauri() ? saved : undefined, true)) {
        status += ' Wczytano na mapę (panel Warstwy).'
      }
    } catch (e) {
      status = ''
      error = ctrl?.signal.aborted ? 'Anulowano.' : e instanceof Error ? e.message : String(e)
    } finally {
      busy = false
      ctrl = null
    }
  }

</script>

<section class="wcs" aria-labelledby="wcs-title">
  <h3 id="wcs-title">{service.title} <small>WCS · {service.coverages.length} pokryć</small></h3>
  {#if service.coverages.length > 8}
    <input type="search" bind:value={filter} placeholder="Filtruj pokrycia" aria-label="Filtruj pokrycia" />
  {/if}
  <label class="field">
    <span>Pokrycie</span>
    <select bind:value={coverage} disabled={busy}>
      {#each listed as c (c.id)}<option value={c.id}>{c.title}{c.title !== c.id ? ` (${c.id})` : ''}</option>{/each}
    </select>
  </label>
  {#if infoError}
    <p class="error" role="alert">Nie udało się odczytać opisu pokrycia: {infoError} <button class="link" onclick={showNetLog}>Debuger usług</button></p>
  {:else if !info}
    <p class="hint">Odczytuję opis pokrycia…</p>
  {:else if !info.crs}
    <p class="error">Pokrycie jest w układzie spoza obsługiwanych (PL-2000, PL-1992, WGS 84, Web Mercator); nie umiem wyciąć obszaru.</p>
  {:else}
    <p class="hint">
      Układ {info.crs}{info.cell ? `, komórka ${info.cell.toLocaleString('pl-PL')} jedn.` : ''}, osie {info.east} i {info.north}.
    </p>
    <div class="row">
      <label class="field grow">
        <span>Format</span>
        <select bind:value={format} disabled={busy}>
          {#each formats as f (f)}<option value={f}>{f}</option>{/each}
        </select>
      </label>
      <label class="field grow">
        <span>Obszar</span>
        <select bind:value={area} disabled={busy}>
          <option value="view">Widok mapy</option>
          <option value="rect" disabled={!gugik.rect}>Prostokąt z „Pobierz dane”{gugik.rect ? ` (${bboxArea(gugik.rect).toFixed(2)} km²)` : ' (nie narysowany)'}</option>
        </select>
      </label>
    </div>
    {#if extent}
      <p class="hint">
        Wycinek ok. {(areaKm2 ?? 0).toLocaleString('pl-PL', { maximumFractionDigits: 2 })} km²{cells
          ? `, ok. ${(cells / 1e6).toLocaleString('pl-PL', { maximumFractionDigits: 1 })} mln komórek`
          : ''}. <button class="link" onclick={() => tick++}>Odśwież</button> Pikieta nie wyświetla rastrów; plik otworzysz np. w QGIS.
      </p>
    {/if}
    <div class="row">
      <button class="primary" onclick={run} disabled={busy || !extent}><Icon name="download" /> {busy ? 'Pobieranie…' : 'Pobierz i zapisz plik'}</button>
      {#if busy}<button onclick={() => ctrl?.abort()}>Anuluj</button>{/if}
    </div>
  {/if}
  {#if status}<p class="hint" role="status">{status}</p>{/if}
  {#if error}<p class="error" role="alert">{error} <button class="link" onclick={showNetLog}>Debuger usług</button></p>{/if}
</section>

<style>
  .wcs {
    display: grid;
    gap: 8px;
  }
  h3 {
    margin: 0;
    font-size: 1rem;
  }
  h3 small {
    color: var(--ink-soft);
    font-weight: 400;
  }
  .field {
    display: grid;
    gap: 3px;
    font-size: 0.85rem;
  }
  .row {
    display: flex;
    gap: 8px;
    align-items: end;
    flex-wrap: wrap;
  }
  .grow {
    flex: 1;
    min-width: 10rem;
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
