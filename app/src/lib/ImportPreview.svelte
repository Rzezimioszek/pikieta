<script lang="ts">
  import { T } from './i18n'
  import { epsgOf, fmt, type Pt } from './core'
  import { crsArea, isPolish } from './crs'
  import { finishImport, importDraft } from './files.svelte'
  import { checkAxes, swap } from './importCheck'
  import { findPoint, project, ui } from './project.svelte'

  let { crsLabel }: { crsLabel: string } = $props()

  let dialog = $state<HTMLDialogElement>()
  let yx = $state(false)
  let replace = $state(true)

  const draft = $derived(importDraft.draft)
  const check = $derived(draft ? checkAxes(draft.points, epsgOf(project.crs), crsArea(project.crs)) : null)
  /** Kolejność wykryta przy otwarciu; użytkownik może ją zmienić. */
  let detected = $state<boolean | null>(null)

  $effect(() => {
    if (!dialog) return
    if (draft && !dialog.open) {
      detected = check?.guess ?? null
      yx = detected ?? ui.yx
      replace = true
      dialog.showModal()
    } else if (!draft && dialog.open) dialog.close()
  })

  const points = $derived(draft ? (yx ? draft.points.map(swap) : draft.points) : [])
  const inside = $derived(check ? (yx ? check.inside.yx : check.inside.xy) : 0)
  const share = $derived(check?.checked ? inside / check.checked : 0)
  const clash = $derived(
    points.flatMap((p) => {
      const old = findPoint(p.id)
      return old ? [{ p, d: Math.hypot(old.x - p.x, old.y - p.y) }] : []
    }),
  )
  const moved = $derived(clash.filter((c) => c.d >= 0.001))
  const PREVIEW = 8

  function rowState(p: Pt) {
    const old = findPoint(p.id)
    if (!old) return { text: T('nowy'), tone: 'ok' }
    const d = Math.hypot(old.x - p.x, old.y - p.y)
    if (d < 0.001) return { text: T('taki sam'), tone: 'muted' }
    return replace ? { text: T('zastąpi (Δ {0} m)', fmt(d, 3)), tone: 'error' } : { text: T('pominięty'), tone: 'muted' }
  }

  function confirm() {
    ui.yx = yx
    finishImport(points, replace)
  }
  const fc = (v: number) => fmt(v, project.precision.coord)
  const where = $derived(isPolish(project.crs) ? T('w Polsce') : T('w obszarze układu'))
</script>

<dialog bind:this={dialog} class="preview surface" aria-labelledby="import-title" onclose={() => draft && finishImport(null, false)}>
  {#if draft && check}
    <header>
      <h2 id="import-title">{T('Import punktów: {0}', draft.name)}</h2>
    </header>

    <div class="body">
      <fieldset>
        <legend>{T('Kolejność kolumn w pliku')}</legend>
        <label><input type="radio" name="yx" value={false} bind:group={yx} /> {T('Nr X Y (H kod): najpierw północ, jak w geodezji')}</label>
        <label><input type="radio" name="yx" value={true} bind:group={yx} /> {T('Nr Y X (H kod): najpierw wschód, jak w GIS')}</label>
      </fieldset>

      {#if check.checked}
        {#if share >= 0.9}
          <p class="ok">
            {T('W układzie projektu ({0}) {1} {2}.', crsLabel, inside === check.checked ? T('wszystkie punkty leżą') : T('{0} z {1} sprawdzonych punktów leży', inside, check.checked), where)}
            {#if detected !== null && detected !== ui.yx && yx === detected}
              {T('Kolejność kolumn wykryta automatycznie: {0}.', yx ? T('Nr Y X') : T('Nr X Y'))}
            {/if}
          </p>
        {:else}
          <div class="warn" role="status">
            <p>
              {T('Przy tej kolejności {0} sprawdzonych punktów {1} {2} w układzie projektu ({3}).', inside ? T('tylko {0} z {1}', inside, check.checked) : T('żaden z'), inside === 1 ? T('leży') : T('leżą'), where, crsLabel)}
            </p>
            {#if (yx ? check.inside.xy : check.inside.yx) > inside}
              <p>{T('Przy drugiej kolejności kolumn {0} leży {1} punktów: kolumny są pewnie zamienione.', where, yx ? check.inside.xy : check.inside.yx)}</p>
            {/if}
            {#if yx ? check.otherZone.yx : check.otherZone.xy}
              <p>{T('Współrzędne Y wyglądają na strefę {0} układu 2000. Zmień układ projektu na karcie Mapa przed importem albo przelicz punkty później.', yx ? check.otherZone.yx : check.otherZone.xy)}</p>
            {:else if !inside && !(yx ? check.inside.xy : check.inside.yx)}
              <p>{T('Punkty mogą być w innym układzie (np. lokalnym). Można je wczytać i przeliczyć transformacją.')}</p>
            {/if}
          </div>
        {/if}
      {/if}

      <div class="scroll">
      <table>
        <caption class="sr-only">{T('Pierwsze punkty z pliku')}</caption>
        <thead>
          <tr><th>{T('Nr')}</th><th class="r">{T('X (północ)')}</th><th class="r">{T('Y (wschód)')}</th><th class="r">H</th><th>{T('Kod')}</th><th>{T('Stan')}</th></tr>
        </thead>
        <tbody>
          {#each points.slice(0, PREVIEW) as p, i (i)}
            {@const s = rowState(p)}
            <tr>
              <td>{p.id}</td>
              <td class="r">{fc(p.x)}</td>
              <td class="r">{fc(p.y)}</td>
              <td class="r">{p.h === null ? '' : fc(p.h)}</td>
              <td>{p.code}</td>
              <td class={s.tone}>{s.text}</td>
            </tr>
          {/each}
        </tbody>
      </table>
      </div>
      {#if points.length > PREVIEW}<p class="hint">{T('…i {0} kolejnych.', points.length - PREVIEW)}</p>{/if}

      {#if clash.length}
        <fieldset>
          <legend>
            {T('Numery już w projekcie: {0}{1}', clash.length, moved.length ? T(', w tym {0} o innych współrzędnych', moved.length) : '')}
          </legend>
          <label><input type="radio" name="replace" value={true} bind:group={replace} /> {T('Zastąp współrzędne w projekcie')}</label>
          <label><input type="radio" name="replace" value={false} bind:group={replace} /> {T('Pomiń te punkty')}</label>
          {#if moved.length}
            <p class="hint">
              {moved.slice(0, 6).map((c) => `${c.p.id} (Δ ${fmt(c.d, 3)} m)`).join(', ')}{moved.length > 6 ? '…' : ''}
            </p>
          {/if}
        </fieldset>
      {/if}

      {#if draft.errors.length}
        <details>
          <summary>{T('Pominięte wiersze: {0}', draft.errors.length)}</summary>
          <ul>
            {#each draft.errors.slice(0, 50) as e, i (i)}<li>{e}</li>{/each}
          </ul>
          {#if draft.errors.length > 50}<p class="hint">{T('…i {0} kolejnych.', draft.errors.length - 50)}</p>{/if}
        </details>
      {/if}
      {#if !points.length}<p class="error" role="alert">{T('W pliku nie ma żadnego poprawnego wiersza z punktem.')}</p>{/if}
    </div>

    <footer>
      <button onclick={() => finishImport(null, false)}>{T('Anuluj')}</button>
      <button class="primary" disabled={!points.length} onclick={confirm}>
        {T('Wczytaj {0} pkt', replace ? points.length : points.length - clash.length)}
      </button>
    </footer>
  {/if}
</dialog>

<style>
  .preview {
    width: min(760px, calc(100vw - 32px));
    max-height: min(86vh, 800px);
    margin: auto;
    position: fixed;
    padding: 0;
    color: var(--ink);
    background: var(--menu-bg);
  }
  .preview[open] {
    display: grid;
    grid-template-rows: auto 1fr auto;
  }
  .preview::backdrop {
    background: rgb(0 0 0 / 0.45);
  }
  header {
    padding: 16px 18px 6px;
  }
  h2 {
    margin: 0;
    font-size: 1.05rem;
    overflow-wrap: anywhere;
  }
  .body {
    display: grid;
    align-content: start;
    gap: 12px;
    min-height: 0;
    overflow: auto;
    padding: 6px 18px 12px;
    font-size: 0.86rem;
  }
  fieldset {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 8px 12px 10px;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
  }
  legend {
    padding: 0 4px;
    font-weight: 600;
  }
  label {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  label input {
    flex: none;
    width: auto;
    margin: 0;
    padding: 0;
    box-shadow: none;
  }
  .ok {
    margin: 0;
    color: var(--ok);
  }
  .warn {
    padding: 8px 12px;
    border-radius: 12px;
    border: 1px solid var(--danger);
    color: var(--danger);
  }
  .warn p {
    margin: 0 0 4px;
  }
  .scroll {
    overflow-x: auto;
  }
  table {
    border-collapse: collapse;
    width: 100%;
    font-variant-numeric: tabular-nums;
  }
  th,
  td {
    padding: 4px 8px;
    border-bottom: 1px solid var(--field-edge);
    text-align: left;
    white-space: nowrap;
  }
  th {
    font-size: 0.75rem;
    color: var(--ink-soft);
  }
  .r {
    text-align: right;
  }
  td.ok {
    color: var(--ok);
  }
  td.muted {
    color: var(--ink-soft);
  }
  td.error {
    color: var(--danger);
  }
  .hint {
    margin: 0;
  }
  details ul {
    margin: 6px 0 0;
    padding-left: 18px;
    font-family: ui-monospace, monospace;
    font-size: 0.78rem;
  }
  footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 12px 18px 16px;
    border-top: 1px solid var(--field-edge);
  }
  @media (max-width: 600px) {
    .preview {
      width: 100vw;
      max-width: 100vw;
      height: 100dvh;
      max-height: 100dvh;
      border-radius: 0;
    }
    .body {
      overflow-x: auto;
    }
  }
</style>
