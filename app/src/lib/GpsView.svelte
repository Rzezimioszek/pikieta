<script lang="ts">
  // Pozycja z GPS: dokładność, zapis punktu z notatką i zdjęciem, prowadzenie do punktu, ślad i lista zapisów.
  import { LOCALE, T } from './i18n'
  import { onDestroy, onMount } from 'svelte'
  import PointField from './calcs/PointField.svelte'
  import { center, exportRecords, finishTrack, gps, guide, loadRecords, mean, removeRecord, saveRecord, shrink, startGps, stopGps, type FieldRecord, type Mean } from './gps.svelte'
  import Icon from './Icon.svelte'
  import { position } from './position.svelte'
  import { nextId, notify, project } from './project.svelte'
  import { zoomTo } from './workspace.svelte'

  const f = (v: number, d = 2) => v.toLocaleString(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d })
  const fix = $derived(position.fix)
  let now = $state(Date.now())
  const tick = setInterval(() => (now = Date.now()), 500)
  const age = $derived(fix ? Math.max(0, Math.round((now - fix.time) / 1000)) : 0)

  onMount(() => void loadRecords())
  onDestroy(() => {
    clearInterval(tick)
    urls.forEach((u) => URL.revokeObjectURL(u))
  })

  // --- Zapis punktu ---

  let seconds = $state(10)
  let id = $state('')
  let note = $state('')
  let photo = $state.raw<Blob | null>(null)
  let taken = $state.raw<Mean | null>(null)
  let camera = $state<HTMLInputElement>()
  const running = $derived(gps.measuring ? Math.min(1, (now - gps.measuring.start) / (gps.measuring.seconds * 1000)) : 0)

  function measure() {
    if (!fix) return
    taken = null
    if (seconds === 0) return void (taken = mean([fix]))
    gps.samples = [$state.snapshot(fix)]
    gps.measuring = { seconds, start: Date.now() }
  }
  $effect(() => {
    if (!gps.measuring || running < 1) return
    taken = mean(gps.samples)
    gps.measuring = null
  })
  async function pickPhoto() {
    const file = camera?.files?.[0]
    if (camera) camera.value = ''
    if (!file) return
    try {
      photo = await shrink(file)
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error')
    }
  }
  async function save() {
    if (!taken || !(await saveRecord(taken, id, note, photo))) return
    ;[id, note, photo, taken] = ['', '', null, null]
  }

  // --- Prowadzenie ---

  const way = $derived((void fix, gps.target.trim() ? guide(gps.target) : null))

  // --- Lista ---

  const urls = new Map<string, string>()
  const picture = (key: string, b: Blob) => {
    if (!urls.has(key)) urls.set(key, URL.createObjectURL(b))
    return urls.get(key)!
  }
  const preview = $derived(photo ? URL.createObjectURL(photo) : '')
  const when = (r: FieldRecord) => new Date(r.time).toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'short' })
</script>

<div class="calc gps">
  <div class="actions start">
    {#if position.on}
      <button onclick={stopGps}>{T('Wyłącz GPS')}</button>
      <button disabled={!fix} onclick={center}><Icon name="fit" size={16} /> {T('Pokaż na mapie')}</button>
      <label class="chk"><input type="checkbox" bind:checked={gps.follow} /> {T('mapa za mną')}</label>
    {:else}
      <button class="primary" onclick={startGps}><Icon name="pin" size={16} /> {T('Włącz GPS')}</button>
    {/if}
  </div>
  {#if gps.error}<p class="error" role="alert">{gps.error}</p>{/if}
  {#if !position.on}
    <p class="hint">{T('Pokazuje, gdzie stoisz, i zapisuje punkty z notatką i zdjęciem. Dokładność zależy od urządzenia: telefon daje zwykle 3–10 m, a zewnętrzny odbiornik RTK podłączony do systemu nawet kilka centymetrów.')}</p>
  {:else if !fix}
    <p class="hint" role="status">{T('Czekam na pozycję…')}</p>
  {:else}
    <dl class="card result">
      <dt>X</dt><dd>{fix.x.toFixed(2)}</dd>
      <dt>Y</dt><dd>{fix.y.toFixed(2)}</dd>
      <dt>{T('Dokładność')}</dt><dd class:poor={fix.acc > 10}>± {f(fix.acc, fix.acc < 1 ? 2 : 1)} m</dd>
      {#if age > 5}<dt></dt><dd class="poor">{T('ostatni pomiar {0} s temu', age)}</dd>{/if}
    </dl>

    <section class="card">
      <h3>{T('Zapis punktu')}</h3>
      {#if gps.measuring}
        <progress max="1" value={running} aria-label={T('Uśrednianie pomiarów')}></progress>
        <p class="hint">{T('Trzymaj urządzenie nieruchomo. Pomiarów: {0}', gps.samples.length)}</p>
      {:else if taken}
        <p class="hint">X {taken.x.toFixed(2)}  Y {taken.y.toFixed(2)} · {T('pomiarów: {0}, rozrzut {1} m, dokładność ± {2} m', taken.n, f(taken.spread), f(taken.acc, 1))}</p>
        <div class="row">
          <label class="field">{T('Numer')}<input bind:value={id} placeholder={nextId()} autocomplete="off" /></label>
          <label class="field wide">{T('Notatka')}<input bind:value={note} autocomplete="off" /></label>
        </div>
        {#if photo}<img src={preview} alt={T('Zdjęcie do zapisu')} />{/if}
        <div class="actions start">
          <button class="primary" onclick={save}>{T('Zapisz punkt')}</button>
          <button onclick={() => camera?.click()}>{photo ? T('Inne zdjęcie') : T('Dodaj zdjęcie')}</button>
          <button onclick={() => (taken = null)}>{T('Odrzuć')}</button>
        </div>
      {:else}
        <div class="actions start">
          <button class="primary" onclick={measure}>{T('Zmierz tutaj')}</button>
          <label class="chk">{T('uśredniaj')}
            <select bind:value={seconds}><option value={0}>{T('bez')}</option>{#each [5, 10, 30, 60] as s (s)}<option value={s}>{s} s</option>{/each}</select>
          </label>
        </div>
      {/if}
      <input class="sr-only" type="file" accept="image/*" capture="environment" aria-label={T('Plik zdjęcia')} bind:this={camera} onchange={pickPhoto} />
    </section>

    <section class="card">
      <h3>{T('Prowadź do punktu')}</h3>
      <PointField label={T('Punkt projektu')} bind:value={gps.target} />
      {#if way}
        <p class="way">
          {#if way.turn !== null}<span class="arrow" style:transform={`rotate(${way.turn}deg)`} aria-hidden="true">↑</span>{/if}
          <strong>{f(way.distance, way.distance < 100 ? 1 : 0)} m</strong>
          <span>{T('{0} m na {1}, {2} m na {3}', f(Math.abs(way.dx), 1), way.dx >= 0 ? T('północ') : T('południe'), f(Math.abs(way.dy), 1), way.dy >= 0 ? T('wschód') : T('zachód'))}</span>
        </p>
        {#if way.distance < fix.acc}<p class="hint">{T('Jesteś w granicach dokładności GPS.')}</p>{/if}
      {/if}
    </section>

    <div class="actions start">
      {#if gps.track}
        <button onclick={finishTrack}>{T('Zakończ ślad ({0} pkt)', gps.track.length)}</button>
      {:else}
        <button onclick={() => (gps.track = [$state.snapshot(fix)])}>{T('Zapisuj ślad')}</button>
      {/if}
    </div>
  {/if}

  {#if gps.records.length}
    <section>
      <h3>{T('Zapisy terenowe ({0})', gps.records.length)}</h3>
      <ul>
        {#each gps.records as r (r.id)}
          <li>
            {#if r.photo}<a href={picture(r.id, r.photo)} target="_blank" rel="noopener"><img src={picture(r.id, r.photo)} alt={T('Zdjęcie punktu {0}', r.point)} /></a>{/if}
            <button class="what" onclick={() => r.crs === project.crs && zoomTo([r])}>
              <strong>{r.point}</strong> {r.note}
              <small>{when(r)} · ± {f(r.acc, 1)} m{r.crs === project.crs ? '' : ` · ${r.crs}`}</small>
            </button>
            <button class="ib" title={T('Usuń zapis {0}', r.point)} onclick={() => removeRecord(r)}><Icon name="trash" size={16} /></button>
          </li>
        {/each}
      </ul>
      <div class="actions start"><button onclick={exportRecords}><Icon name="download" size={16} /> {T('Zapisz wykaz i zdjęcia (ZIP)')}</button></div>
      <p class="hint">{T('Zapisy leżą tylko w pamięci tego urządzenia. Po powrocie zapisz je do pliku.')}</p>
    </section>
  {/if}
</div>

<style>
  .gps {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
    padding: 0;
  }
  .gps p {
    margin: 0;
  }
  section {
    display: grid;
    gap: 8px;
  }
  section.card {
    padding: 12px;
  }
  h3 {
    margin: 0;
    font-size: 0.9rem;
  }
  .chk {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.84rem;
  }
  .chk input {
    width: 18px;
    height: 18px;
    margin: 0;
    accent-color: var(--accent);
  }
  .chk select {
    width: auto;
    padding: 6px 8px;
  }
  .poor {
    color: var(--danger);
  }
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
    gap: 8px;
  }
  progress {
    width: 100%;
  }
  section > img {
    max-width: 100%;
    max-height: 220px;
    border-radius: 12px;
  }
  .way {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
  }
  .way strong {
    font-size: 1.4rem;
    font-variant-numeric: tabular-nums;
  }
  .arrow {
    display: inline-grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: var(--accent);
    color: var(--on-accent);
    font-size: 1.5rem;
    transition: transform var(--motion-base) var(--ease-out);
  }
  ul {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
  }
  li > button:first-child {
    grid-column: 1 / 3;
  }
  li img {
    width: 52px;
    height: 52px;
    border-radius: 10px;
    object-fit: cover;
  }
  .what {
    min-width: 0;
    text-align: left;
    overflow-wrap: anywhere;
  }
  .what small {
    display: block;
    color: var(--ink-soft);
    font-size: 0.74rem;
  }
</style>
