<script lang="ts">
  // Ile obiektów ma usługa i wczytanie jej w całości: na mapę albo (na komputerze) do pliku.
  import { engine } from './gml-engine'
  import { addLayer, gml } from './gml.svelte'
  import { LOCALE, T } from './i18n'
  import { fileNameOf, layerStatus, serviceExtent } from './layers.svelte'
  import { notify, project, type OverlayEntry } from './project.svelte'
  import type { WmsService } from './services'
  import { countObjects, loadWhole } from './wholeservice'
  import WfsPaging from './WfsPaging.svelte'

  let { entry, service }: { entry: OverlayEntry; service: WmsService } = $props()

  const num = (n: number) => n.toLocaleString(LOCALE)
  /** Od tylu obiektów na komputerze wygodniejszy jest plik. */
  const FILE_BETTER = 300_000

  let total = $state<number | null | undefined>(entry.whole?.total)
  let checking = $state(false)
  const FORMATS = [
    ['gpkg', 'GeoPackage'],
    ['fgb', 'FlatGeobuf'],
    ['parquet', 'GeoParquet'],
  ] as const
  let format = $state<(typeof FORMATS)[number][0]>('gpkg')
  let saving = $state<{ n: number; ctrl: AbortController } | null>(null)
  /** Usługa z warunkami ustawionymi w tabeli. */
  const asked = $derived<WmsService>({ ...service, ...(entry.where?.length ? { where: entry.where } : {}) })

  async function check(): Promise<number | null> {
    checking = true
    total = await countObjects($state.snapshot(asked) as WmsService)
    checking = false
    return total
  }

  async function whole(on: boolean) {
    if (!on) return void delete entry.whole
    await loadWhole(entry, service, total ?? (await check()))
  }

  async function toFile() {
    const { save } = await import('@tauri-apps/plugin-dialog')
    const name = (service.layers || service.label).replace(/^.*:/, '').replace(/[^\p{L}\p{N}_-]+/gu, '_')
    let path = await save({ defaultPath: `${name}.${format}`, filters: [{ name: FORMATS.find((f) => f[0] === format)![1], extensions: [format] }] })
    if (!path) return
    // Zapis rozpoznaje format po końcówce, a okno wyboru nie zawsze ją dopisuje.
    if (!path.toLowerCase().endsWith(`.${format}`)) path += `.${format}`
    const file = fileNameOf(path)
    if (gml.layers.some((l) => 'path' in l.origin && l.origin.path === path && !l.released)) return notify(T('Plik {0} jest wczytany jako warstwa. Wybierz inną nazwę albo usuń warstwę.', file), 'error')
    const ctrl = new AbortController()
    saving = { n: 0, ctrl }
    let n = 0
    try {
      const { serviceToFile } = await import('./servicefile')
      const { areaIn } = await import('./servicearea')
      const bbox = await serviceExtent(service).catch(() => undefined)
      n = await serviceToFile($state.snapshot(asked) as WmsService, project.crs, (crs) => areaIn(bbox, crs), path, file.replace(/\.[^.]+$/, ''), total ?? undefined, (k) => saving && (saving.n = k), ctrl.signal)
      notify(ctrl.signal.aborted ? T('Pobieranie nie dobiegło końca. W pliku {0} zostało {1} obiektów.', file, num(n)) : T('Zapisano {0} ({1} obiektów).', file, num(n)))
    } catch (e) {
      n = (e as { saved?: number }).saved ?? 0
      notify(`${service.label}: ${e instanceof Error ? e.message : String(e)}${n ? ` ${T('Pobieranie nie dobiegło końca. W pliku {0} zostało {1} obiektów.', file, num(n))}` : ''}`, 'error')
    }
    saving = null
    if (n) await addLayer(file, { path })
  }
</script>

<div class="load">
  <label title={T('Bez zaznaczenia program pobiera to, co widać na mapie, i zostawia pobrane obiekty')}>
    <input type="checkbox" checked={!!entry.whole} disabled={checking} onchange={async (e) => { const el = e.currentTarget; await whole(el.checked); el.checked = !!entry.whole }} />
    {T('Wczytaj całą usługę, nie tylko widok')}
  </label>
  {#if service.user}<WfsPaging kind={service.kind!} bind:paging={() => service.paging !== false, (v) => (service.paging = v ? undefined : false)} bind:page={() => service.page ?? 1000, (v) => (service.page = v)} bind:limit={() => service.limit, (v) => (service.limit = v)} bind:timeout={() => service.timeout, (v) => (service.timeout = v)} />{/if}
  <div class="row">
    <span role="status">
      {#if checking}{T('Pytam serwer o liczbę obiektów…')}
      {:else if total}{T('W usłudze: {0} obiektów', num(total))}
      {:else if total === null}{T('Serwer nie podaje liczby obiektów.')}
      {/if}
    </span>
    {#if !checking && total === undefined}<button onclick={check}>{T('Sprawdź liczbę obiektów')}</button>{/if}
  </div>
  {#if engine.native}
    {#if saving}
      <div class="row"><span role="status">{total ? T('Zapisano {0} z {1} obiektów…', num(saving.n), num(total)) : T('Zapisano {0} obiektów…', num(saving.n))}</span><button onclick={() => saving?.ctrl.abort()}>{T('Anuluj')}</button></div>
    {:else}
      <div class="row">
        <button onclick={toFile} title={T('Bez limitu liczby obiektów: zapisują się do pliku na bieżąco, a po anulowaniu zostaje to, co już przyszło.')}>{T('Pobierz całą do pliku')}</button>
        <select bind:value={format} aria-label={T('Format pliku')} title={T('FlatGeobuf i GeoParquet powstają na końcu z pliku roboczego, więc przy milionach obiektów potrzebują więcej pamięci niż GeoPackage')}>
          {#each FORMATS as [k, label] (k)}<option value={k}>{label}</option>{/each}
        </select>
      </div>
      {#if total && total > FILE_BETTER}<span class="hint">{T('Przy tylu obiektach plik działa szybciej niż wczytanie na mapę.')}</span>{/if}
    {/if}
  {/if}
  {#if layerStatus[entry.id]?.state === 'error' && entry.whole}<button onclick={() => (entry.whole = { ...entry.whole!, again: (entry.whole!.again ?? 0) + 1 })}>{T('Spróbuj dalej')}</button>{/if}
</div>

<style>
  .load {
    display: grid;
    justify-items: start;
    gap: 6px;
    font-size: 0.8rem;
  }
  label,
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .hint,
  [role='status'] {
    color: var(--ink-soft);
  }
  button {
    padding: 4px 9px;
    font-size: 0.8rem;
  }
</style>
