<script lang="ts">
  // Obróbka chmury punktów: klasyfikacja gruntu, szum, wysokość nad gruntem i porównanie dwóch pomiarów.
  // Wynik jest nowym plikiem LAZ na mapie.
  import { LOCALE, T } from './i18n'
  import { grids, type CloudInfo } from './grid-engine'
  import { notify } from './project.svelte'
  import { addRaster, baseOf, cloudStyle, rasters, setRasterStyle, show, type RasterLayer } from './raster.svelte'

  let { layer }: { layer: RasterLayer } = $props()
  const info = $derived(layer.info as CloudInfo)

  type Op = 'ground' | 'noise' | 'above' | 'change'
  const OPS: [Op, string][] = [
    ['ground', T('Klasyfikacja gruntu')],
    ['noise', T('Usunięcie szumu')],
    ['above', T('Wysokość nad gruntem')],
    ['change', T('Porównanie z drugim pomiarem')],
  ]
  let op = $state<Op>('ground')
  const others = $derived(rasters.layers.filter((l) => l !== layer && l.info.kind === 'cloud'))
  let a = $state({
    method: 'smrf',
    cell: '1',
    slope: '15',
    window: '18',
    threshold: '0.5',
    keep: false,
    noise: 'statistical',
    near: '8',
    multiplier: '3',
    radius: '1',
    remove: false,
    other: '',
    vertical: false,
    width: '',
    normal: '',
    depth: '5',
    register: '0',
    step: '0',
    onlyGround: false,
  })
  const other = $derived(others.find((l) => l.id === a.other) ?? others[0])
  const num = (v: string | number) => Number(String(v).replace(',', '.')) || undefined
  /** Walec obejmujący ok. 20 punktów (tak samo liczy silnik, gdy pole jest puste). */
  const auto = $derived(2 * Math.sqrt(20 / Math.max(info.density, 1e-3) / Math.PI))
  const f = (v: number) => v.toLocaleString(LOCALE, { maximumFractionDigits: 2 })

  let busy = $state(false)
  let error = $state('')

  function parameters(): object {
    switch (op) {
      case 'ground':
        return { method: a.method, cell: num(a.cell), slope: (num(a.slope) ?? 0) / 100 || undefined, window: num(a.window), threshold: num(a.threshold), keep: a.keep }
      case 'noise':
        return a.noise === 'radius' ? { method: 'radius', radius: num(a.radius), near: num(a.near), remove: a.remove } : { near: num(a.near), multiplier: num(a.multiplier), remove: a.remove }
      case 'above':
        return {}
      case 'change':
        return { vertical: a.vertical, width: num(a.width), normal: num(a.normal), depth: num(a.depth), register: num(a.register) ?? 0, step: num(a.step) ?? 0, ground: a.onlyGround }
    }
  }
  const SUFFIX: Record<Op, string> = { ground: 'grunt', noise: 'bez_szumu', above: 'nad_gruntem', change: 'zmiana' }

  async function run() {
    busy = true
    error = ''
    const name = `${layer.name.replace(/\.\w+$/, '')}_${SUFFIX[op]}.laz`
    const title = OPS.find(([k]) => k === op)![1]
    try {
      let out: string | undefined
      if (grids.native) {
        const { save } = await import('@tauri-apps/plugin-dialog')
        const path = await save({ defaultPath: name, filters: [{ name: 'LAZ', extensions: ['laz'] }] })
        if (!path) return
        out = path
      }
      const r = op === 'change' ? await grids.processMany([layer.doc, other.doc], op, parameters(), out) : await grids.process(layer.doc, op, parameters(), out)
      const l = await addRaster(out ? baseOf(out) : name, out ? { path: out } : { blob: new Blob([r.bytes as BlobPart]) }, { quiet: true, crs: layer.crs })
      if (!l) return
      const i = l.info as CloudInfo
      const style = cloudStyle(i)
      if (op === 'ground' || op === 'noise') setRasterStyle(l, { ...style, by: 'class' })
      if (op === 'above' && i.above) setRasterStyle(l, { ...style, by: 'above', range: [i.above], colors: ABOVE })
      notify(T('{0}: {1}. Warstwa {2}.', title, r.notes.join(', '), l.name))
      show(l)
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      busy = false
    }
  }
  const ABOVE = ['#a6611a', '#dfc27d', '#80cdc1', '#1b9e77', '#014636']
</script>

<div class="opts">
  <select aria-label={T('Obróbka punktów')} bind:value={op}>{#each OPS as [k, n] (k)}<option value={k}>{n}</option>{/each}</select>
</div>
{#if op === 'ground'}
  <div class="opts">
    <label>{T('Metoda')}<select bind:value={a.method}><option value="smrf">SMRF</option><option value="csf">{T('symulacja tkaniny (CSF)')}</option></select></label>
    <label title={T('Bok oczka, w którym szuka się najniższego punktu')}>{T('Komórka [m]')}<input inputmode="decimal" bind:value={a.cell} /></label>
    {#if a.method === 'smrf'}
      <label title={T('Większy spadek terenu niż ten uznaje się za ścianę budynku')}>{T('Spadek terenu [%]')}<input inputmode="decimal" bind:value={a.slope} /></label>
      <label title={T('Szerokość największego budynku albo innego obiektu do usunięcia')}>{T('Największy obiekt [m]')}<input inputmode="decimal" bind:value={a.window} /></label>
    {/if}
    <label title={T('Punkt bliżej powierzchni terenu niż ten próg jest gruntem')}>{T('Próg [m]')}<input inputmode="decimal" bind:value={a.threshold} /></label>
    <label class="chk"><input type="checkbox" bind:checked={a.keep} /> {T('zostaw pozostałe klasy')}</label>
  </div>
  <p class="hint">{T('Punkty gruntu dostają klasę 2, pozostałe klasę 1. W terenie górskim zwiększ spadek, w mieście największy obiekt. Szum usuń przed klasyfikacją.')}</p>
{:else if op === 'noise'}
  <div class="opts">
    <label>{T('Metoda')}<select bind:value={a.noise}><option value="statistical">{T('odległość od sąsiadów')}</option><option value="radius">{T('liczba punktów w promieniu')}</option></select></label>
    {#if a.noise === 'radius'}<label>{T('Promień [m]')}<input inputmode="decimal" bind:value={a.radius} /></label>{/if}
    <label title={a.noise === 'radius' ? T('Punkt z najwyżej tyloma sąsiadami w promieniu to szum') : T('Liczba najbliższych punktów, do których mierzy się odległość')}>{T('Sąsiadów')}<input inputmode="numeric" bind:value={a.near} /></label>
    {#if a.noise === 'statistical'}<label title={T('Ile odchyleń standardowych ponad średnią odległość; mniej: więcej punktów uznanych za szum')}>{T('Krotność')}<input inputmode="decimal" bind:value={a.multiplier} /></label>{/if}
    <label class="chk"><input type="checkbox" bind:checked={a.remove} /> {T('usuń punkty z pliku')}</label>
  </div>
  <p class="hint">{T('Bez usuwania punkty szumu dostają klasę 7, którą wyłączysz na liście klas.')}</p>
{:else if op === 'above'}
  <p class="hint">{T('Każdy punkt dostaje wysokość nad powierzchnią z punktów klasy 2 (grunt). Pokazuje ona wysokość drzew, budynków i przewodów bez wpływu terenu.')}</p>
{:else}
  {#if others.length}
    <div class="opts">
      <label>{T('Nowszy pomiar')}<select value={other?.id} onchange={(e) => (a.other = e.currentTarget.value)}>{#each others as l (l.id)}<option value={l.id}>{l.name}</option>{/each}</select></label>
      <label>{T('Kierunek')}<select value={a.vertical ? 'v' : 'n'} onchange={(e) => (a.vertical = e.currentTarget.value === 'v')}><option value="n">{T('prostopadle do powierzchni')}</option><option value="v">{T('pionowo')}</option></select></label>
      <label title={T('Punkty w walcu tej średnicy uśrednia się w obu chmurach')}>{T('Średnica [m]')}<input inputmode="decimal" bind:value={a.width} placeholder={f(auto)} /></label>
      {#if !a.vertical}<label title={T('Z tylu metrów wokół punktu liczy się kierunek powierzchni')}>{T('Otoczenie [m]')}<input inputmode="decimal" bind:value={a.normal} placeholder={f(2 * (num(a.width) ?? auto))} /></label>{/if}
      <label>{T('Największa zmiana [m]')}<input inputmode="decimal" bind:value={a.depth} /></label>
      <label title={T('Dokładność wzajemnego ustawienia chmur; mniejszych zmian nie da się stwierdzić')}>{T('Błąd wpasowania [m]')}<input inputmode="decimal" bind:value={a.register} /></label>
      <label title={T('0: każdy punkt starszej chmury')}>{T('Odstęp punktów wyniku [m]')}<input inputmode="decimal" bind:value={a.step} /></label>
      <label class="chk"><input type="checkbox" bind:checked={a.onlyGround} /> {T('tylko grunt')}</label>
    </div>
    <p class="hint">{T('Ta warstwa jest starszym pomiarem. Metoda M3C2: w każdym punkcie odległość między powierzchniami i próg, od którego zmiana jest istotna (95%). Zmiany poniżej progu są szare. Do hałd i osiadania wybierz kierunek pionowy.')}</p>
  {:else}
    <p class="hint">{T('Wczytaj drugą chmurę punktów (nowszy pomiar) w tym samym układzie.')}</p>
  {/if}
{/if}
{#if error}<p class="error" role="alert">{error}</p>{/if}
<div class="actions start">
  <button class="primary" disabled={busy || (op === 'change' && !other)} onclick={run}>{busy ? T('liczę…') : T('Wykonaj obróbkę')}</button>
</div>

<style>
  .opts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
  }
  .opts label {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    font-size: 0.8rem;
  }
  .opts select,
  .opts input {
    width: auto;
    min-width: 0;
    max-width: 100%;
    padding: 3px 6px;
    font-size: 0.8rem;
  }
  .opts input:not([type='checkbox']) {
    width: 60px;
  }
  .chk input {
    width: 15px;
    height: 15px;
    margin: 0;
    accent-color: var(--accent);
  }
  p {
    margin: 0;
  }
</style>
