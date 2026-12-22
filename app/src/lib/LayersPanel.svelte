<script lang="ts">
  // Panel warstw nad mapą: cztery pasma w kolejności rysowania (od wierzchu). Kolejność zmienia się
  // wewnątrz pasma; warstwy GML zawsze leżą nad nakładkami, bo rysuje je osobny moduł GPU.
  import Icon from './Icon.svelte'
  import {
    cannotRelease,
    gml,
    importGml,
    persistLayer,
    relinkLayer,
    releaseLayer,
    reloadLayer,
    removeLayer,
    sizeText,
    type GmlLayer,
  } from './gml.svelte'
  import {
    basemapChoices,
    catalog,
    moveGml,
    moveOverlay,
    removeOverlay,
    serviceOf,
    statusText,
    whyUnavailable,
    zoomToService,
    fitTo,
  } from './layers.svelte'
  import { env, notify, openSheet, project, showNetLog, ui } from './project.svelte'
  import { crsName, KNOWN_CRS, type WmsService } from './services'
  import { importRaster, moveRaster, persistRaster, rasters, removeRaster, type RasterLayer } from './raster.svelte'
  import { netLog } from './net.svelte'
  import { grouped, KIND_LABEL } from './services'

  let { onzoomgml }: { onzoomgml: (target: { layer: string }) => void } = $props()

  /** Listy od wierzchu (tablice są od spodu). */
  const gmlTop = $derived([...gml.layers].reverse())
  const overlaysTop = $derived([...ui.layers].reverse())
  const choices = $derived(basemapChoices())
  const userBase = $derived(choices.filter((s) => s.user))
  const baseStatus = $derived(ui.basemap === 'none' ? null : statusText(ui.basemap))

  function openGml(l: GmlLayer) {
    ui.active = { kind: 'gml', id: l.id }
    ui.tableTab = l.id
    if (env.phone) openSheet('doc')
  }

  const rastersTop = $derived([...rasters.layers].reverse())
  const rasterSub = (l: RasterLayer) =>
    `${l.size[0]} × ${l.size[1]} · komórka ${String(l.cell).replace('.', ',')} m${l.range.length ? ` · H ${l.range[0].toFixed(1)}–${l.range[1].toFixed(1)} m` : ''}`
  /** Siatka ASCII nie zapisuje układu: można go poprawić (GeoTIFF ma własny). */
  const PLANAR = $derived((void project.crs, KNOWN_CRS.filter((c) => c !== 'EPSG:4326' && c !== 'EPSG:3857')))

  /** Usługa, dla której właśnie ustalamy zasięg (opis usługi). */
  let zooming = $state('')
  async function zoomService(s: WmsService) {
    zooming = s.id
    try {
      if (!(await zoomToService(s))) notify(`Usługa „${s.label}” nie podaje zasięgu warstw.`, 'error')
    } catch (e) {
      notify(`Nie udało się odczytać zasięgu „${s.label}”: ${e instanceof Error ? e.message : String(e)}`, 'error')
    } finally {
      zooming = ''
    }
  }

  function gmlSub(l: GmlLayer) {
    if (l.released) return `zwolniona z pamięci${l.source ? ` · ${sizeText(l.source.size)}` : ''}`
    if (l.status === 'loading') return `${l.stage || 'wczytywanie'}…`
    if (l.conflict) return 'plik się zmienił · zmiany nie nałożone'
    if (l.status === 'error') return l.error || 'błąd wczytywania'
    const size = l.source ? ` · ${sizeText(l.source.size)}` : ''
    return `${l.count.toLocaleString('pl-PL')} obiektów${size}${l.issues.some((i) => i.severity === 'error') ? ' · błędy w pliku' : ''}`
  }
</script>

<section class="layers" aria-label="Warstwy mapy">
  <p class="lead">Od góry: rysowane na wierzchu. Kolejność zmienisz strzałkami w obrębie grupy.</p>

  <div class="bands">
    <section aria-labelledby="band-points">
      <h3 id="band-points">Punkty i szkic obliczenia</h3>
      <ul>
        <li>
          <label class="vis">
            <input type="checkbox" bind:checked={ui.pointsVisible} />
            <span class="name">Punkty projektu</span>
          </label>
          <span class="meta">{project.points.length} pkt</span>
        </li>
      </ul>
    </section>

    <section aria-labelledby="band-gml">
      <h3 id="band-gml">Warstwy z plików</h3>
      {#if gmlTop.length}
        <ul>
          {#each gmlTop as l, i (l.id)}
            <li class:active={ui.active?.kind === 'gml' && ui.active.id === l.id} class:released={l.released}>
              <input
                type="checkbox"
                aria-label={`Widoczna: ${l.name}`}
                title={l.released ? 'Warstwa zwolniona z pamięci: najpierw wczytaj ją do pamięci' : undefined}
                disabled={l.released}
                checked={l.visible && !l.released}
                onchange={() => {
                  l.visible = !l.visible
                  persistLayer(l)
                }}
              />
              <button class="txt" title="Pokaż tabelę i właściwości warstwy" onclick={() => openGml(l)}>
                <span class="name">{l.name}{l.dirty ? ' •' : ''}</span>
                <span class="sub" class:err={!l.released && (l.status === 'error' || !!l.conflict)}>{gmlSub(l)}</span>
              </button>
              <span class="tools">
                {#if l.released}
                  <button class="ib" title="Wczytaj do pamięci" aria-label={`Wczytaj do pamięci: ${l.name}`} onclick={() => reloadLayer(l)}>
                    <Icon name="reload" size={15} />
                  </button>
                {:else if l.status === 'error'}
                  <button class="ib" title="Wskaż plik warstwy" aria-label={`Wskaż plik: ${l.name}`} onclick={() => relinkLayer(l)}>
                    <Icon name="folder" size={15} />
                  </button>
                {:else}
                  {@const why = cannotRelease(l)}
                  <button
                    class="ib"
                    title={why ?? 'Zwolnij z pamięci: warstwa znika z mapy, zostaje na liście z ustawieniami i zmianami'}
                    aria-label={`Zwolnij z pamięci: ${l.name}`}
                    disabled={!!why}
                    onclick={() => releaseLayer(l)}
                  >
                    <Icon name="release" size={15} />
                  </button>
                {/if}
                <button class="ib" title="Przybliż do warstwy" aria-label={`Przybliż do: ${l.name}`} disabled={l.released || l.status !== 'ready'} onclick={() => onzoomgml({ layer: l.id })}>
                  <Icon name="fit" size={15} />
                </button>
                <button class="ib" title="Wyżej" aria-label={`Wyżej: ${l.name}`} disabled={i === 0} onclick={() => moveGml(l.id, 1)}>
                  <Icon name="chevronUp" size={15} />
                </button>
                <button class="ib" title="Niżej" aria-label={`Niżej: ${l.name}`} disabled={i === gmlTop.length - 1} onclick={() => moveGml(l.id, -1)}>
                  <Icon name="chevronDown" size={15} />
                </button>
                <button class="ib" title="Usuń warstwę" aria-label={`Usuń warstwę: ${l.name}`} onclick={() => removeLayer(l)}>
                  <Icon name="trash" size={15} />
                </button>
              </span>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="empty">Brak. Plik GML (np. z PZGiK) wczytasz poniżej.</p>
      {/if}
      <button class="add" onclick={() => importGml()}><Icon name="upload" size={15} /> Wczytaj warstwę z pliku</button>
    </section>

    <section aria-labelledby="band-over">
      <h3 id="band-over">Nakładki z usług</h3>
      {#if overlaysTop.length}
        <ul>
          {#each overlaysTop as o, i (o.id)}
            {@const s = serviceOf(o.id)}
            {@const st = statusText(o.id)}
            {#if s}
              <li class="over">
                <input type="checkbox" aria-label={`Widoczna: ${s.label}`} bind:checked={o.visible} disabled={!!whyUnavailable(s)} />
                <div class="txt">
                  <span class="name">
                    {#if s.color}<span class="swatch" style:background={s.color}></span>{/if}{s.label}
                  </span>
                  <span class="sub">{KIND_LABEL[s.kind ?? 'wms']}{s.user ? ' · dodana' : ''}</span>
                  {#if s.user && s.kind === 'wfs'}
                    <label class="sub crs" title="Kolejność osi w zapytaniu i odpowiedzi WFS; zmień, gdy obiekty lądują w złym miejscu albo ich nie ma">
                      Osie
                      <select
                        value={s.axis ?? 'auto'}
                        onchange={(e) => (s.axis = (e.currentTarget as HTMLSelectElement).value as 'auto' | 'en' | 'ne')}
                        aria-label={`Kolejność osi: ${s.label}`}
                      >
                        <option value="auto">automatycznie</option>
                        <option value="en">wschód, północ (X, Y w GIS)</option>
                        <option value="ne">północ, wschód (EPSG)</option>
                      </select>
                    </label>
                  {/if}
                  {#if st}<span class="sub" class:err={st.tone === 'error'} role={st.tone === 'error' ? 'status' : undefined}>{st.text}</span>{/if}
                  {#if st?.tone === 'error'}
                    <button
                      class="link"
                      onclick={() => {
                        netLog.service = s.label
                        showNetLog()
                      }}>Szczegóły w debugerze</button
                    >
                  {/if}
                </div>
                <span class="tools">
                  {#if (s.kind ?? 'wms') !== 'xyz'}
                    <button
                      class="ib"
                      title={zooming === s.id ? 'Odczytuję zasięg z opisu usługi…' : 'Przybliż do zasięgu warstwy'}
                      aria-label={`Przybliż do: ${s.label}`}
                      disabled={zooming === s.id}
                      onclick={() => zoomService(s)}
                    >
                      <Icon name="fit" size={15} />
                    </button>
                  {/if}
                  <button class="ib" title="Wyżej" aria-label={`Wyżej: ${s.label}`} disabled={i === 0} onclick={() => moveOverlay(o.id, 1)}>
                    <Icon name="chevronUp" size={15} />
                  </button>
                  <button class="ib" title="Niżej" aria-label={`Niżej: ${s.label}`} disabled={i === overlaysTop.length - 1} onclick={() => moveOverlay(o.id, -1)}>
                    <Icon name="chevronDown" size={15} />
                  </button>
                  <button class="ib" title="Usuń z mapy" aria-label={`Usuń z mapy: ${s.label}`} onclick={() => removeOverlay(o.id)}>
                    <Icon name="x" size={15} />
                  </button>
                </span>
                <label class="opacity">
                  <span>Krycie</span>
                  <input type="range" min="0.1" max="1" step="0.05" bind:value={o.opacity} aria-label={`Krycie: ${s.label}`} />
                  <output>{Math.round(o.opacity * 100)}%</output>
                </label>
              </li>
            {/if}
          {/each}
        </ul>
      {:else}
        <p class="empty">Brak. Działki, uzbrojenie, osnowa i inne dane z usług dodasz poniżej.</p>
      {/if}
      <div class="row">
        <button class="add" onclick={() => (catalog.tab = 'catalog')} aria-haspopup="dialog"><Icon name="plus" size={15} /> Dodaj z katalogu</button>
        <button class="add" onclick={() => (catalog.tab = 'url')} aria-haspopup="dialog"><Icon name="globe" size={15} /> Dodaj usługę z adresu</button>
      </div>
    </section>

    <section aria-labelledby="band-raster">
      <h3 id="band-raster">Rastry wysokościowe</h3>
      {#if rastersTop.length}
        <ul>
          {#each rastersTop as l, i (l.id)}
            <li class="over">
              <input
                type="checkbox"
                aria-label={`Widoczny: ${l.name}`}
                bind:checked={l.visible}
                onchange={persistRaster}
              />
              <div class="txt">
                <span class="name">{l.name}</span>
                <span class="sub">{rasterSub(l)}</span>
                <label class="sub crs">
                  Układ
                  <select bind:value={l.crs} onchange={persistRaster} aria-label={`Układ: ${l.name}`}>
                    {#each PLANAR as c (c)}<option value={c}>{crsName(c)}</option>{/each}
                  </select>
                </label>
              </div>
              <span class="tools">
                <button class="ib" title="Przybliż do rastra" aria-label={`Przybliż do: ${l.name}`} onclick={() => fitTo(l.extent, l.crs)}>
                  <Icon name="fit" size={15} />
                </button>
                <button class="ib" title="Wyżej" aria-label={`Wyżej: ${l.name}`} disabled={i === 0} onclick={() => moveRaster(l, 1)}>
                  <Icon name="chevronUp" size={15} />
                </button>
                <button class="ib" title="Niżej" aria-label={`Niżej: ${l.name}`} disabled={i === rastersTop.length - 1} onclick={() => moveRaster(l, -1)}>
                  <Icon name="chevronDown" size={15} />
                </button>
                <button class="ib" title="Usuń z mapy" aria-label={`Usuń z mapy: ${l.name}`} onclick={() => removeRaster(l)}>
                  <Icon name="x" size={15} />
                </button>
              </span>
              <label class="opacity">
                <span>Krycie</span>
                <input type="range" min="0.1" max="1" step="0.05" bind:value={l.opacity} onchange={persistRaster} aria-label={`Krycie: ${l.name}`} />
                <output>{Math.round(l.opacity * 100)}%</output>
              </label>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="empty">Brak. NMT pobierzesz w „Pobierz dane GUGiK” albo wczytasz z pliku (GeoTIFF, siatka ASCII).</p>
      {/if}
      <button class="add" onclick={importRaster}><Icon name="upload" size={15} /> Wczytaj NMT z pliku</button>
    </section>

    <section aria-labelledby="band-base">
      <h3 id="band-base">Podkład</h3>
      <select bind:value={ui.basemap} aria-labelledby="band-base">
        {#each grouped(choices.filter((s) => !s.user)) as [group, list] (group)}
          <optgroup label={group}>
            {#each list as b (b.id)}<option value={b.id} disabled={!!whyUnavailable(b)}>{b.label}</option>{/each}
          </optgroup>
        {/each}
        {#if userBase.length}
          <optgroup label="Dodane usługi">
            {#each userBase as b (b.id)}<option value={b.id} disabled={!!whyUnavailable(b)}>{b.label}</option>{/each}
          </optgroup>
        {/if}
        <option value="none">Bez podkładu</option>
      </select>
      {#if baseStatus}<p class="sub" class:err={baseStatus.tone === 'error'}>{baseStatus.text}</p>{/if}
    </section>
  </div>
</section>

<style>
  .layers {
    display: grid;
    grid-template-rows: auto 1fr;
    gap: 6px;
    min-height: 0;
    color: var(--ink);
    font-size: 0.85rem;
  }
  .lead {
    margin: 0;
    font-size: 0.78rem;
    color: var(--ink-soft);
  }
  .bands {
    display: grid;
    align-content: start;
    gap: 12px;
    min-height: 0;
    overflow-x: hidden;
    overflow-y: auto;
    margin: 0 -4px;
    padding: 2px 4px;
  }
  .bands > section {
    display: grid;
    min-width: 0;
    gap: 6px;
    padding-top: 10px;
    border-top: 1px solid var(--field-edge);
  }
  h3 {
    margin: 0;
    font-size: 0.72rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink-soft);
  }
  ul {
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    min-width: 0;
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 6px 6px 6px 8px;
    border-radius: 10px;
    border: 1px solid var(--field-edge);
    background: var(--field-bg);
  }
  li.active {
    border-color: var(--accent);
  }
  /* Zwolniona z pamięci: przygaszona nazwa, przerywana ramka. */
  li.released {
    border-style: dashed;
  }
  li.released .name {
    color: var(--ink-soft);
  }
  li > input[type='checkbox'],
  .vis input {
    flex: none;
    width: 16px;
    height: 16px;
    margin: 2px 0 0;
    accent-color: var(--accent);
  }
  .vis {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
  }
  .meta {
    color: var(--ink-soft);
    font-variant-numeric: tabular-nums;
  }
  .txt {
    flex: 1;
    display: grid;
    gap: 2px;
    min-width: 0;
    padding: 0;
    border: none;
    background: none;
    text-align: left;
    font-weight: 400;
    white-space: normal;
  }
  button.txt:hover:not(:disabled) {
    background: none;
    text-decoration: underline;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .swatch {
    flex: none;
    width: 10px;
    height: 10px;
    border-radius: 3px;
    border: 1px solid rgb(0 0 0 / 0.4);
  }
  .sub {
    margin: 0;
    font-size: 0.76rem;
    color: var(--ink-soft);
  }
  .sub.err {
    color: var(--danger);
  }
  .tools {
    display: flex;
    flex: none;
  }
  .tools .ib {
    width: 26px;
    height: 26px;
  }
  li.over {
    flex-wrap: wrap;
  }
  .opacity {
    flex-basis: 100%;
    min-width: 0;
    padding-left: 24px;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.74rem;
    color: var(--ink-soft);
  }
  .opacity input {
    flex: 1;
    width: auto;
    min-width: 40px;
    padding: 0;
    border: none;
    background: none;
    accent-color: var(--accent);
  }
  .opacity output {
    width: 3.2em;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .crs {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .crs select {
    width: auto;
    padding: 1px 4px;
    font-size: 0.76rem;
  }
  .empty {
    margin: 0;
    font-size: 0.8rem;
    color: var(--ink-soft);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .add {
    justify-self: start;
    padding: 5px 10px;
    border-radius: 10px;
    border-color: var(--control-edge);
    background: var(--surface);
    font-size: 0.8rem;
    white-space: normal;
    text-align: left;
  }
  select {
    font-size: 0.85rem;
  }
  .link {
    justify-self: start;
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font-size: 0.78rem;
    text-decoration: underline;
    cursor: pointer;
  }
  /* Telefon: przyciski warstwy pod nazwą, żeby jej nie ściskały. */
  :global(.phone) .bands > section > ul > li {
    flex-wrap: wrap;
  }
  :global(.phone) .bands > section > ul > li > .txt {
    flex-basis: calc(100% - 40px);
  }
  :global(.phone) .tools {
    flex-basis: 100%;
    justify-content: flex-end;
  }
</style>
