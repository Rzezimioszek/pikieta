<script lang="ts">
  // Czy na komputerze jest GDAL, co otwiera i skąd go wziąć. Pikieta go nie zawiera.
  import { onMount } from 'svelte'
  import { gdal, recheckGdal } from './gdal.svelte'
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import { openExternal } from './portals.svelte'
  import { notify } from './project.svelte'

  let dialog = $state<HTMLDialogElement>()
  let busy = $state(false)

  async function check() {
    busy = true
    await recheckGdal()
    busy = false
  }
  onMount(() => {
    dialog?.showModal()
    void check()
  })
  const site = (url: string) => openExternal(url).catch((e: Error) => notify(e.message, 'error'))
</script>

<dialog bind:this={dialog} class="surface" aria-labelledby="gdal-title" onclose={() => (gdal.open = false)}>
  <h2 id="gdal-title"><Icon name="info" /> {T('GDAL na tym komputerze')}</h2>
  <div role="status">
    {#if gdal.info}
      <p><strong>{T('Znaleziony: GDAL {0}', gdal.info.version)}</strong></p>
      <p class="path">{gdal.info.folder}</p>
      <p>{gdal.info.postgres ? T('Obsługuje bazy PostGIS.') : T('Nie obsługuje baz PostGIS: brakuje sterownika PostgreSQL. Ma go GDAL z instalacji QGIS.')}</p>
    {:else if gdal.info === null}
      <p><strong>{T('Nie znaleziono GDAL')}</strong></p>
      <p>{T('GDAL nie jest częścią Pikiety i wymaga osobnej instalacji. Najprościej zainstalować QGIS, który go zawiera. Oba programy są bezpłatne.')}</p>
      <p>{T('Na Linuksie wystarczy pakiet gdal-bin (Ubuntu, Debian, Pop!_OS).')}</p>
      <p>{T('Po instalacji kliknij „Sprawdź ponownie”. Jeśli to nie pomoże, uruchom Pikietę jeszcze raz.')}</p>
    {:else}
      <p>{T('Sprawdzanie…')}</p>
    {/if}
  </div>
  <p class="hint">{T('GDAL otwiera geobazy Esri (.gdb), DGN, OSM, S-57, JPEG 2000, NetCDF, GRIB i inne formaty oraz łączy z bazami PostGIS. Wszystko inne działa w Pikiecie bez niego.')}</p>
  <div class="actions">
    {#if gdal.info === null}<button onclick={() => site('https://qgis.org/download/')}><Icon name="download" /> {T('Strona pobierania QGIS')}</button>{/if}
    <button disabled={busy} onclick={check}><Icon name="reload" /> {busy ? T('Sprawdzanie…') : T('Sprawdź ponownie')}</button>
    <button class="primary" onclick={() => dialog?.close()}>{T('Zamknij')}</button>
  </div>
</dialog>

<style>
  dialog {
    width: min(500px, calc(100vw - 32px));
    margin: auto;
    padding: 16px 18px;
    border: 1px solid var(--field-edge);
    border-radius: 18px;
    background: var(--menu-bg);
    color: var(--ink);
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 10px;
    font-size: 1.05rem;
  }
  p {
    margin: 0 0 8px;
    font-size: 0.9rem;
  }
  .path {
    overflow-wrap: anywhere;
    color: var(--ink-soft);
    font-size: 0.82rem;
    user-select: text;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 12px;
  }
</style>
