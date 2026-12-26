<script lang="ts">
  // Godła arkuszy: szukanie po godle (lista, nazwy plików), siatka sekcji dla obszaru i godła wskazanego miejsca.
  import { copyText } from '../copy'
  import { gmlSelection } from '../gml.svelte'
  import { T } from '../i18n'
  import Icon from '../Icon.svelte'
  import { fitTo } from '../layers.svelte'
  import { project } from '../project.svelte'
  import { searchState } from '../search.svelte'
  import { workspace } from '../workspace.svelte'
  import { GRID_NAME, guessZone, scaleText, sheetHit, sheetLayer, sheetsHere, sheetsOver } from './sheetlayer'
  import { findSheets, SHEET_SCALES, SHEET_ZONES, type Sheet, type SheetGrid } from './sheets'
  import { sheetPlace } from './sheetplace.svelte'

  const LIMIT = 5000
  const GRIDS: SheetGrid[] = ['2000', '1992', '1965']

  let text = $state('')
  const found = $derived(findSheets(text))
  let picker = $state<HTMLInputElement>()
  let busy = $state(false)
  let error = $state('')

  async function work(f: () => Promise<unknown>) {
    busy = true
    error = ''
    try {
      await f()
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      busy = false
    }
  }
  const show = (name: string) =>
    work(async () => {
      const h = await sheetHit(name)
      if (!h) return
      searchState.hit = h
      fitTo(h.extent, h.crs!)
    })
  /** Same nazwy plików: treść nie jest potrzebna. */
  function addNames(list: FileList | null | undefined) {
    const names = [...(list ?? [])].map((f) => f.name)
    if (names.length) text = [text.trim(), ...names].filter(Boolean).join('\n')
  }

  let grid = $state<SheetGrid>('2000')
  let scale = $state(1000)
  let area = $state<'view' | 'selection'>('view')
  let zone = $state(0)
  $effect(() => {
    if (!SHEET_SCALES[grid].includes(scale)) scale = SHEET_SCALES[grid].at(-1)!
    if (!SHEET_ZONES[grid].some(([z]) => z === zone)) zone = 0
  })
  const extentNow = () => (area === 'selection' ? workspace.map?.gmlExtent([...gmlSelection]) : workspace.map?.viewExtent().extent)
  const build = () =>
    work(async () => {
      const ext = extentNow()
      if (!ext) throw new Error(T('Zaznacz obiekty warstwy z pliku albo wybierz widok mapy.'))
      const z = zone || guessZone(grid, [(ext[0] + ext[2]) / 2, (ext[1] + ext[3]) / 2])
      const sheets = await sheetsOver(grid, scale, ext, z, LIMIT)
      if (sheets.length > LIMIT) throw new Error(T('Ponad {0} arkuszy. Przybliż mapę albo wybierz mniejszą skalę.', LIMIT))
      if (!sheets.length) throw new Error(T('W tym miejscu nie ma arkuszy tego układu.'))
      await sheetLayer(sheets, `${T('Sekcje')} ${GRID_NAME[grid]} 1-${scale}`)
    })

  /** Godła miejsca wskazanego w menu mapy albo środka widoku. */
  const at = $derived(sheetPlace.at ?? (workspace.map ? workspace.map.viewState().center : null))
  const here = $derived(at && project.crs ? Promise.all(GRIDS.map(async (g): Promise<[SheetGrid, Sheet[]]> => [g, await sheetsHere(g, at)])) : null)
</script>

<div class="calc">
  <h3>{T('Znajdź po godle')}</h3>
  <textarea
    rows="4"
    bind:value={text}
    aria-label={T('Godła arkuszy')}
    placeholder={'N-34-139-A-c-1\n7.123.11.13\n242.431.132'}
    ondragover={(e) => e.preventDefault()}
    ondrop={(e) => {
      if (!e.dataTransfer?.files.length) return
      e.preventDefault()
      e.stopPropagation()
      addNames(e.dataTransfer.files)
    }}></textarea>
  <p class="sub">{T('Jedno godło albo cała lista, także tekst, odnośniki i nazwy plików, w których są godła. Pliki możesz upuścić na pole: czytane są tylko nazwy.')}</p>
  <div class="actions">
    <button onclick={() => picker?.click()}>{T('Nazwy z plików…')}</button>
    <button class="primary" disabled={!found.length || busy} onclick={() => work(() => sheetLayer(found, T('Arkusze z listy')))}>{T('Utwórz warstwę ({0})', found.length)}</button>
    <input bind:this={picker} type="file" multiple hidden onchange={(e) => (addNames(e.currentTarget.files), (e.currentTarget.value = ''))} />
  </div>
  {#if found.length}
    <ul class="found">
      {#each found.slice(0, 100) as s (s.grid + s.name)}
        <li><button class="link" title={T('Pokaż na mapie')} onclick={() => show(s.name)}>{s.name}</button> <span class="sub">{GRID_NAME[s.grid]}, {scaleText(s.scale)}</span></li>
      {/each}
      {#if found.length > 100}<li class="sub">{T('…i {0} kolejnych.', found.length - 100)}</li>{/if}
    </ul>
  {:else if text.trim()}
    <p class="sub" role="status">{T('Nie ma tu godła, które program rozpoznaje.')}</p>
  {/if}

  <h3>{T('Siatka arkuszy dla obszaru')}</h3>
  <div class="row">
    <label>{T('Układ')}
      <select bind:value={grid}>{#each GRIDS as g (g)}<option value={g}>{GRID_NAME[g]}</option>{/each}</select>
    </label>
    <label>{T('Skala')}
      <select bind:value={scale}>{#each SHEET_SCALES[grid] as s (s)}<option value={s}>{scaleText(s)}</option>{/each}</select>
    </label>
    {#if SHEET_ZONES[grid].length}
      <label>{T('Strefa')}
        <select bind:value={zone}><option value={0}>{T('według położenia')}</option>{#each SHEET_ZONES[grid] as [z] (z)}<option value={z}>{z}</option>{/each}</select>
      </label>
    {/if}
    <label>{T('Obszar')}
      <select bind:value={area}><option value="view">{T('widok mapy')}</option><option value="selection">{T('zaznaczone obiekty')}</option></select>
    </label>
  </div>
  <div class="actions"><button class="primary" disabled={busy} onclick={build}>{T('Utwórz siatkę')}</button></div>
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <h3>{sheetPlace.at ? T('Arkusze wskazanego miejsca') : T('Arkusze w środku mapy')}</h3>
  {#if here}
    {#await here then list}
      {#each list as [g, sheets] (g)}
        <details open={g === '2000'}>
          <summary>{GRID_NAME[g]}{SHEET_ZONES[g].length && sheets.length ? `, ${T('strefa {0}', sheets[0].name[0])}` : ''}</summary>
          <ul class="found">
            {#each sheets as s (s.name)}
              <li>
                <span class="sub">{scaleText(s.scale)}</span>
                <button class="link" title={T('Pokaż na mapie')} onclick={() => show(s.name)}>{s.name}</button>
                <button class="ib" title={T('Kopiuj')} aria-label={T('Kopiuj {0}', s.name)} onclick={() => copyText(s.name)}><Icon name="copy" size={14} /></button>
              </li>
            {/each}
          </ul>
        </details>
      {/each}
    {:catch e}
      <p class="error" role="alert">{e.message}</p>
    {/await}
  {/if}
  <p class="sub">{T('Strefa układu 1965 jest podpowiadana z położenia; przy granicy stref wybierz ją ręcznie w siatce.')}</p>
</div>

<style>
  .calc {
    display: grid;
    gap: 8px;
  }
  h3 {
    margin: 8px 0 0;
    font-size: 0.9rem;
  }
  textarea {
    width: 100%;
    resize: vertical;
    font-family: ui-monospace, monospace;
    font-size: 0.82rem;
  }
  .sub {
    margin: 0;
    font-size: 0.78rem;
    color: var(--ink-soft);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .row {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
    gap: 8px;
  }
  label {
    display: grid;
    gap: 3px;
    font-size: 0.78rem;
    color: var(--ink-soft);
  }
  .found {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 260px;
    overflow: auto;
    font-size: 0.84rem;
  }
  li {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 26px;
  }
  .link {
    padding: 2px 0;
    border: none;
    background: none;
    color: var(--accent);
    font-variant-numeric: tabular-nums;
    text-align: left;
  }
  .ib {
    display: grid;
    place-items: center;
    padding: 4px;
    border: none;
    background: none;
  }
  summary {
    cursor: pointer;
    font-size: 0.85rem;
    font-weight: 600;
  }
  .error {
    margin: 0;
  }
</style>
