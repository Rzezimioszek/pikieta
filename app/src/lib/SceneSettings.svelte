<script lang="ts">
  // Ustawienia widoku 3D: teren, światło i sposób pokazania warstw. Karta wstążki, a na telefonie panel nad sceną.
  import { engine } from './gml-engine'
  import { gml, type GmlLayer } from './gml.svelte'
  import { LOCALE, T } from './i18n'
  import Icon from './Icon.svelte'
  import { modeOf, surfaces } from './scene/modes'
  import { openTool } from './toolpick.svelte'
  import { keepView3d, scene3d, setLook, view3d, type Mode3d } from './view3d.svelte'

  const m = (v: number, d = 2) => v.toLocaleString(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d })
  const clock = $derived(`${Math.floor(view3d.minutes / 60)}:${String(view3d.minutes % 60).padStart(2, '0')}`)
  function toggleSun(on: boolean) {
    if (on && !view3d.date) {
      const n = new Date()
      view3d.date = [n.getFullYear(), String(n.getMonth() + 1).padStart(2, '0'), String(n.getDate()).padStart(2, '0')].join('-')
    }
    view3d.sun = on
  }

  const MODES: [Mode3d, string][] = [
    ['auto', T('automatycznie')],
    ['drape', T('na terenie')],
    ['own', T('wysokości z danych')],
    ['block', T('bryły z obrysów')],
    ['hide', T('ukryta w 3D')],
  ]
  const names: Record<string, string> = Object.fromEntries(MODES)
  const layers = $derived([...gml.layers].reverse().filter((l) => l.on && !l.released && l.status === 'ready' && l.index))
  const fields = (l: GmlLayer) => Promise.all((l.index?.classes ?? []).map((c) => engine.fields(l.doc, c))).then((f) => [...new Set(f.flatMap((x) => x.keys))])
</script>

<section class="set" aria-label={T('Ustawienia widoku 3D')}>
  <label>
    {T('Teren')}
    <select bind:value={view3d.terrain}>
      <option value="auto">{T('raster wysokościowy (NMT)')}</option>
      {#each surfaces() as l (l.id)}<option value={`g:${l.id}`}>{l.name}</option>{/each}
      <option value="flat">{T('płaszczyzna')}</option>
    </select>
  </label>
  {#if view3d.flat && view3d.terrain !== 'flat'}<p class="hint">{T('Brak danych wysokościowych w tym miejscu, teren jest płaszczyzną. Wczytaj NMT albo wybierz warstwę TIN.')}</p>{/if}
  <label>
    {T('Przewyższenie: {0}×', view3d.exaggeration.toLocaleString(LOCALE))}
    <input type="range" min="1" max="10" step="0.5" bind:value={view3d.exaggeration} onchange={keepView3d} />
  </label>
  <label>
    {T('Dokładność terenu')}
    <select bind:value={view3d.quality} onchange={keepView3d}>
      <option value="low">{T('mała')}</option>
      <option value="mid">{T('średnia')}</option>
      <option value="high">{T('duża')}</option>
    </select>
  </label>
  <label title={T('Mniejsze krycie odsłania obiekty pod ziemią, np. przewody')}>
    {T('Krycie terenu: {0}%', Math.round(view3d.ground * 100))}
    <input type="range" min="0.1" max="1" step="0.1" bind:value={view3d.ground} />
  </label>
  <label class="check"><input type="checkbox" bind:checked={view3d.image} /> {T('Mapa na terenie')}</label>
  <label class="check"><input type="checkbox" checked={view3d.sun} onchange={(e) => toggleSun(e.currentTarget.checked)} /> {T('Słońce i cienie')}</label>
  {#if view3d.sun}
    <div class="sun">
      <input type="date" aria-label={T('Data')} bind:value={view3d.date} />
      <label>
        {T('Godzina: {0}', clock)}
        <input type="range" min="0" max="1435" step="5" bind:value={view3d.minutes} />
      </label>
      {#if view3d.sunAt}
        <p class="hint">{view3d.sunAt.altitude > 0 ? T('Słońce {0}° nad horyzontem, azymut {1}°. Czas tego urządzenia.', m(view3d.sunAt.altitude, 1), m(view3d.sunAt.azimuth, 0)) : T('Słońce jest pod horyzontem.')}</p>
        {#if view3d.exaggeration !== 1}<p class="hint warn">{T('Przewyższenie zmienia długość cieni. Do analizy ustaw 1×.')}</p>{/if}
      {/if}
    </div>
  {/if}
  <h3>{T('Warstwy')}</h3>
  {#each layers as l (l.id)}
    {@const look = view3d.looks[l.id]}
    {@const mode = modeOf(l)}
    <fieldset>
      <legend>{l.name}</legend>
      <select aria-label={T('Sposób pokazania: {0}', l.name)} value={look?.mode ?? 'auto'} onchange={(e) => setLook(l.id, { mode: e.currentTarget.value as Mode3d })}>
        {#each MODES.filter(([k]) => k !== 'own' || l.index?.z) as [k, label] (k)}<option value={k}>{k === 'auto' ? `${label} (${names[(look?.mode ?? 'auto') === 'auto' ? mode : l.index?.z ? 'own' : 'drape']})` : label}</option>{/each}
      </select>
      {#if mode === 'block'}
        <label>
          {T('Wysokość z pola')}
          <select value={look?.field ?? ''} onchange={(e) => setLook(l.id, { field: e.currentTarget.value })}>
            <option value="">{T('stała')}</option>
            {#await fields(l) then list}{#each list as f (f)}<option value={f} selected={f === look?.field}>{f}</option>{/each}{/await}
          </select>
        </label>
        {#if !look?.field}<label>{T('Wysokość [m]')} <input type="number" step="any" value={look?.height ?? 6} onchange={(e) => setLook(l.id, { height: Number(e.currentTarget.value) || 0 })} /></label>{/if}
      {/if}
      {#if mode === 'own' || mode === 'block'}
        <label>{T('Przesuń w górę [m]')} <input type="number" step="any" value={look?.offset ?? 0} onchange={(e) => setLook(l.id, { offset: Number(e.currentTarget.value) || 0 })} /></label>
      {/if}
    </fieldset>
  {:else}<p class="hint">{T('Nie ma widocznych warstw z plików.')}</p>{/each}
  <div class="row">
    <button class="mini" title={T('Scena obejmie obszar widoczny na mapie 2D')} onclick={() => scene3d.v?.takeView()}><Icon name="reload" size={14} /> {T('Obszar z mapy')}</button>
    <button class="mini" title={T('Zapisz w obiektach wysokości z rastra albo z warstwy 3D')} onclick={() => openTool('wysokosci')}><Icon name="mountain" size={14} /> {T('Nadaj wysokości…')}</button>
    <button class="mini" onclick={() => scene3d.v?.png()}><Icon name="save" size={14} /> PNG</button>
    <button class="mini" title={T('Teren i bryły do programów 3D')} onclick={() => scene3d.v?.glb()}><Icon name="save" size={14} /> GLB</button>
  </div>
</section>

<style>
  .set {
    display: grid;
    gap: 10px;
    align-content: start;
    font-size: 0.8rem;
  }
  h3 {
    margin: 4px 0 0;
    font-size: 0.8rem;
    color: var(--ink-soft);
  }
  label {
    display: grid;
    gap: 3px;
    min-width: 0;
  }
  select,
  input {
    width: 100%;
    min-width: 0;
    padding: 5px 8px;
    font-size: 0.8rem;
  }
  input[type='range'] {
    padding: 0;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .check input {
    width: auto;
  }
  fieldset {
    display: grid;
    gap: 6px;
    min-width: 0;
    margin: 0;
    padding: 6px 10px 10px;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
  }
  legend {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sun {
    display: grid;
    gap: 6px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .mini {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .hint {
    margin: 0;
    font-size: 0.76rem;
    color: var(--ink-soft);
  }
</style>
