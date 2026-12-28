<script lang="ts">
  // Usługa WCS: wybór pokrycia i formatu, wycinek z widoku mapy albo prostokąta, zapis pliku rastrowego.
  import { LOCALE, T } from './i18n'
  import Icon from './Icon.svelte'
  import Transfer from './Transfer.svelte'
  import { Transfer as Progress } from './progress.svelte'
  import { saveBytes, type FileType } from './files.svelte'
  import { addRaster } from './raster.svelte'
  import { isTauri } from '@tauri-apps/api/core'
  import { bboxArea, bboxExtent, currentView, currentViewBbox, gugik } from './pl/gugik.svelte'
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

  const transfer = new Progress()
  async function run() {
    tick++
    if (!info?.crs || !extent) return
    if (cells && cells > WARN_CELLS && !confirm(T('Wycinek ma ok. {0} mln komórek; plik może być bardzo duży. Pobrać?', Math.round(cells / 1e6)))) return
    busy = true
    error = ''
    status = T('Pobieranie…')
    ctrl = new AbortController()
    transfer.start()
    try {
      const data = await fetchCoverage(coverageUrl(service.url, coverage, info, extent, format), `WCS: ${service.title}`, format, ctrl.signal, transfer.receive)
      transfer.stop()
      const ext = extensionOf(format)
      const type: FileType = { name: format, extensions: [ext], mime: format.split(';')[0] }
      status = T('Pobrano {0} MB. Wybierz, gdzie zapisać plik…', (data.length / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: 1 }))
      const saved = await saveBytes(`${coverage.replace(/[^\w.-]+/g, '_')}.${ext}`, data, type)
      status = saved ? T('Zapisano {0} ({1}).', saved.split(/[\\/]/).pop(), info.crs) : T('Nie zapisano pliku.')
      // GeoTIFF i siatka ASCII z jednym kanałem trafiają też na mapę jako raster wysokościowy.
      if (saved && (ext === 'tif' || ext === 'asc') && (await addRaster(saved.split(/[\\/]/).pop() ?? saved, isTauri() ? { path: saved } : { blob: new Blob([data as BlobPart]) }, { crs: info.crs, quiet: true }))) {
        status += ' ' + T('Wczytano na mapę (panel Warstwy).')
      }
    } catch (e) {
      status = ''
      error = ctrl?.signal.aborted ? T('Anulowano.') : e instanceof Error ? e.message : String(e)
    } finally {
      busy = false
      transfer.stop()
      ctrl = null
    }
  }

</script>

<section class="wcs" aria-labelledby="wcs-title">
  <h3 id="wcs-title">{service.title} <small>{T('WCS · {0} pokryć', service.coverages.length)}</small></h3>
  {#if service.coverages.length > 8}
    <input type="search" bind:value={filter} placeholder={T('Filtruj pokrycia')} aria-label={T('Filtruj pokrycia')} />
  {/if}
  <label class="field">
    <span>{T('Pokrycie')}</span>
    <select bind:value={coverage} disabled={busy}>
      {#each listed as c (c.id)}<option value={c.id}>{c.title}{c.title !== c.id ? ` (${c.id})` : ''}</option>{/each}
    </select>
  </label>
  {#if infoError}
    <p class="error" role="alert">{T('Nie udało się odczytać opisu pokrycia: {0}', infoError)} <button class="link" onclick={showNetLog}>{T('Debuger usług')}</button></p>
  {:else if !info}
    <p class="hint">{T('Odczytuję opis pokrycia…')}</p>
  {:else if !info.crs}
    <p class="error">{T('Pokrycie jest w układzie spoza obsługiwanych (PL-2000, PL-1992, WGS 84, Web Mercator); nie umiem wyciąć obszaru.')}</p>
  {:else}
    <p class="hint">
      {T('Układ {0}{1}, osie {2} i {3}.', info.crs, info.cell ? T(', komórka {0} jedn.', info.cell.toLocaleString(LOCALE)) : '', info.east, info.north)}
    </p>
    <div class="row">
      <label class="field grow">
        <span>Format</span>
        <select bind:value={format} disabled={busy}>
          {#each formats as f (f)}<option value={f}>{f}</option>{/each}
        </select>
      </label>
      <label class="field grow">
        <span>{T('Obszar')}</span>
        <select bind:value={area} disabled={busy}>
          <option value="view">{T('Widok mapy')}</option>
          <option value="rect" disabled={!gugik.rect}>{T('Prostokąt z „Pobierz dane”{0}', gugik.rect ? ` (${bboxArea(gugik.rect).toFixed(2)} km²)` : ' ' + T('(nie narysowany)'))}</option>
        </select>
      </label>
    </div>
    {#if extent}
      <p class="hint">
        {T('Wycinek ok. {0} km²{1}.', (areaKm2 ?? 0).toLocaleString(LOCALE, { maximumFractionDigits: 2 }), cells
          ? T(', ok. {0} mln komórek', (cells / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: 1 }))
          : '')} <button class="link" onclick={() => tick++}>{T('Odśwież')}</button> {T('GeoTIFF i siatka ASCII trafią od razu na mapę.')}
      </p>
    {/if}
    <div class="row">
      <button class="primary" onclick={run} disabled={busy || !extent}><Icon name="download" /> {busy ? T('Pobieranie…') : T('Pobierz i zapisz plik')}</button>
      {#if busy}<button onclick={() => ctrl?.abort()}>{T('Anuluj')}</button>{/if}
    </div>
  {/if}
  <Transfer {transfer} />
  {#if status}<p class="hint" role="status">{status}</p>{/if}
  {#if error}<p class="error" role="alert">{error} <button class="link" onclick={showNetLog}>{T('Debuger usług')}</button></p>{/if}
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
