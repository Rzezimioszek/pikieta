<script lang="ts">
  // Pozycja z GPS: dokładność, zapis punktu z notatką i zdjęciem, prowadzenie do punktu, ślad i lista zapisów.
  import { LOCALE, T } from './i18n'
  import { onDestroy, onMount } from 'svelte'
  import PointField from './calcs/PointField.svelte'
  import { center, earlier, good, exportRecords, finishTrack, gps, guide, loadRecords, mean, removeRecord, reportRecords, saveRecord, shiftOf, shrink, SOLUTION, startGps, stopGps, type FieldRecord, type Mean, type Shift } from './gps.svelte'
  import Icon from './Icon.svelte'
  import { position } from './position.svelte'
  import { nextId, notify, project } from './project.svelte'
  import ReceiverPanel from './ReceiverPanel.svelte'
  import { heightsName, keepSettings, receiver, settings } from './receiver.svelte'
  import { zoomTo } from './workspace.svelte'

  const f = (v: number, d = 2) => v.toLocaleString(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d })
  const fix = $derived(position.fix)
  const precise = $derived(settings.from === 'receiver')
  const g = $derived(fix?.gnss)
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
  /** W czasie pomiaru nie było ani jednej epoki fixed. */
  let empty = $state(false)
  let camera = $state<HTMLInputElement>()
  const running = $derived(gps.measuring ? Math.min(1, (now - gps.measuring.start) / (gps.measuring.seconds * 1000)) : 0)

  function measure() {
    if (!fix) return
    taken = null
    empty = false
    if (seconds === 0) return void (taken = mean([fix]))
    gps.samples = good(fix) ? [$state.snapshot(fix)] : []
    gps.rejected = 0
    gps.measuring = { seconds, start: Date.now() }
  }
  $effect(() => {
    if (!gps.measuring || running < 1) return
    taken = mean(gps.samples)
    empty = !taken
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
  async function save(kind: 'point' | 'check' | 'average') {
    if (!taken || !(await saveRecord(taken, id, note, photo, kind))) return
    ;[id, note, photo, taken] = ['', '', null, null]
  }

  const shift = $derived(taken?.gnss ? shiftOf(taken, id) : null)
  const signed = (v: number) => (Math.abs(v) < 0.0005 ? f(0, 3) : `${v > 0 ? '+' : ''}${f(v, 3)}`)
  const shifts = (s: Shift) => `dX ${signed(s.dx)}  dY ${signed(s.dy)}${s.dh === null ? '' : `  dH ${signed(s.dh)}`} m`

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
  {#if !position.on && !receiver.on}
    <div class="actions start" role="radiogroup" aria-label={T('Skąd pozycja')}>
      <label class="chk"><input type="radio" name="gps-from" value="device" bind:group={settings.from} onchange={keepSettings} /> {T('To urządzenie')}</label>
      <label class="chk"><input type="radio" name="gps-from" value="receiver" bind:group={settings.from} onchange={keepSettings} /> {T('Odbiornik GNSS (RTK)')}</label>
    </div>
  {/if}
  <div class="actions start">
    {#if position.on}
      <button onclick={stopGps}>{precise ? T('Rozłącz odbiornik') : T('Wyłącz GPS')}</button>
      <button disabled={!fix} onclick={center}><Icon name="fit" size={16} /> {T('Pokaż na mapie')}</button>
      <label class="chk"><input type="checkbox" bind:checked={gps.follow} /> {T('mapa za mną')}</label>
    {:else if !precise}
      <button class="primary" onclick={() => startGps()}><Icon name="pin" size={16} /> {T('Włącz GPS')}</button>
    {/if}
  </div>
  <div class="actions start"><button title={T('Punkty, linie i wieloboki z atrybutami i zdjęciem do wybranej warstwy')} onclick={() => void import('./fieldwork.svelte').then((m) => m.startField())}><Icon name="pointAdd" size={16} /> {T('Zbieraj obiekty do warstwy')}</button></div>
  {#if gps.error}<p class="error" role="alert">{gps.error}</p>{/if}
  {#if precise}<ReceiverPanel />{/if}
  {#if !position.on}
    {#if !precise}<p class="hint">{T('Pokazuje, gdzie stoisz, i zapisuje punkty z notatką i zdjęciem. Dokładność zależy od urządzenia: telefon daje zwykle 3–10 m, a odbiornik RTK kilka centymetrów.')}</p>{/if}
  {:else if !fix}
    <p class="hint" role="status">{T('Czekam na pozycję…')}</p>
  {:else}
    {#if g}<p class="solution {g.solution}" role="status"><strong>{SOLUTION[g.solution]}</strong> {T('satelitów: {0}', g.sats)}{g.pdop === null ? '' : ` · PDOP ${f(g.pdop, 1)}`}{g.age === null ? '' : ` · ${T('poprawki sprzed {0} s', f(g.age, 0))}`}</p>{/if}
    <dl class="card result">
      <dt>X</dt><dd>{fix.x.toFixed(g ? 3 : 2)}</dd>
      <dt>Y</dt><dd>{fix.y.toFixed(g ? 3 : 2)}</dd>
      {#if g && settings.heights !== 'none'}<dt>H</dt><dd>{fix.h == null ? T('brak') : fix.h.toFixed(3)} <small>{heightsName()}</small></dd>{/if}
      <dt>{T('Dokładność')}</dt><dd class:poor={fix.acc > (g ? 0.1 : 10)}>± {f(fix.acc, g ? 3 : fix.acc < 1 ? 2 : 1)} m{g?.accH == null ? '' : `, H ± ${f(g.accH, 3)} m`}{g?.estimated ? ` (${T('szacunkowo')})` : ''}</dd>
      {#if age > 5}<dt></dt><dd class="poor">{T('ostatni pomiar {0} s temu', age)}</dd>{/if}
    </dl>

    <section class="card">
      <h3>{T('Zapis punktu')}</h3>
      {#if gps.measuring}
        <progress max="1" value={running} aria-label={T('Uśrednianie pomiarów')}></progress>
        <p class="hint">{T('Trzymaj urządzenie nieruchomo. Pomiarów: {0}', gps.samples.length)}{gps.rejected ? `, ${T('pominiętych bez fixed: {0}', gps.rejected)}` : ''}</p>
      {:else if taken}
        <p class="hint">X {taken.x.toFixed(taken.gnss ? 3 : 2)}  Y {taken.y.toFixed(taken.gnss ? 3 : 2)}{taken.h === null ? '' : `  H ${taken.h.toFixed(3)}`} · {T('pomiarów: {0}, rozrzut {1} m, dokładność ± {2} m', taken.n, f(taken.spread, taken.gnss ? 3 : 2), f(taken.acc, taken.gnss ? 3 : 1))}</p>
        <div class="row">
          <label class="field">{T('Numer')}<input bind:value={id} placeholder={nextId()} autocomplete="off" /></label>
          <label class="field wide">{T('Notatka')}<input bind:value={note} autocomplete="off" /></label>
        </div>
        {#if shift}<p class="hint">{T('Punkt {0} już jest w projekcie. Różnica: {1}', id.trim(), shifts(shift))}</p>{/if}
        {#if photo}<img src={preview} alt={T('Zdjęcie do zapisu')} />{/if}
        <div class="actions start">
          <button class="primary" onclick={() => save('point')}>{T('Zapisz punkt')}</button>
          {#if shift}<button onclick={() => save('check')}>{T('Zapisz jako kontrolę')}</button>{/if}
          {#if shift && earlier(id).length}<button onclick={() => save('average')}>{T('Uśrednij z poprzednim')}</button>{/if}
          <button onclick={() => camera?.click()}>{photo ? T('Inne zdjęcie') : T('Dodaj zdjęcie')}</button>
          <button onclick={() => (taken = null)}>{T('Odrzuć')}</button>
        </div>
      {:else}
        {#if empty}<p class="error" role="alert">{T('W tym czasie odbiornik nie miał rozwiązania fixed. Poczekaj na nie albo wyłącz „Mierz tylko z rozwiązaniem fixed”.')}</p>{/if}
        <div class="actions start">
          <button class="primary" disabled={!good(fix)} onclick={measure}>{T('Zmierz tutaj')}</button>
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
          <strong>{f(way.distance, g ? (way.distance < 10 ? 3 : 2) : way.distance < 100 ? 1 : 0)} m</strong>
          <span>{T('{0} m na {1}, {2} m na {3}', f(Math.abs(way.dx), g ? 3 : 1), way.dx >= 0 ? T('północ') : T('południe'), f(Math.abs(way.dy), g ? 3 : 1), way.dy >= 0 ? T('wschód') : T('zachód'))}</span>
          {#if way.dh !== null}<span>{way.dh >= 0 ? T('{0} m w górę', f(way.dh, 3)) : T('{0} m w dół', f(-way.dh, 3))}</span>{/if}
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
              <small>{when(r)} · {r.gnss ? `${SOLUTION[r.gnss.solution]} · ± ${f(r.acc, 3)}` : `± ${f(r.acc, 1)}`} m{r.crs === project.crs ? '' : ` · ${r.crs}`}{#if r.check}<br />{T('kontrola')}: {shifts(r.check)}{/if}</small>
            </button>
            <button class="ib" title={T('Usuń zapis {0}', r.point)} onclick={() => removeRecord(r)}><Icon name="trash" size={16} /></button>
          </li>
        {/each}
      </ul>
      <div class="actions start"><button onclick={exportRecords}><Icon name="download" size={16} /> {T('Zapisz wykaz i zdjęcia (ZIP)')}</button>{#if gps.records.some((r) => r.gnss)}<button onclick={reportRecords}>{T('Dziennik GNSS do raportu')}</button>{/if}</div>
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
  .solution {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 10px;
    padding: 8px 12px;
    border-left: 4px solid var(--danger);
    border-radius: 10px;
    background: var(--field-bg, transparent);
    font-size: 0.86rem;
  }
  .solution.fixed {
    border-color: var(--ok, #2e8b57);
  }
  .solution strong {
    font-size: 1.05rem;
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
