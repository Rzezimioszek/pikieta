<script lang="ts">
  // Zbieranie obiektów w terenie: krzyż na mapie i karta z warstwą, wierzchołkami, a po zapisaniu obiektu z jego formularzem.
  import { LOCALE, T } from './i18n'
  import { field, keepDraft } from './field.svelte'
  import { areaOf, crosses, lengthOf, NEEDS, type FieldKindOf, type Vertex } from './fieldgeom'
  import { loading, addVertex, attachPhoto, clsOf, discardMade, dropVertex, finishField, kindsOf, makeLayer, pickLayer, targets } from './fieldwork.svelte'
  import { broken } from './forms'
  import FieldForm from './FieldForm.svelte'
  import { engine } from './gml-engine'
  import { findLayer } from './gml.svelte'
  import { center, good, gps, mean, startGps, stopGps } from './gps.svelte'
  import Icon from './Icon.svelte'
  import type { MapHandle } from './mapapi'
  // Wczytane od razu: w terenie bez zasięgu nie dałoby się ich już pobrać.
  import './PhotoBox.svelte'
  import './GmlView.svelte'
  import './GmlTable.svelte'
  import { position, type Fix } from './position.svelte'
  import { env, notify, project, showGps } from './project.svelte'
  import { settings } from './receiver.svelte'

  let { map, view }: { map: MapHandle | undefined; view: object | null } = $props()

  const KINDS: Record<FieldKindOf, string> = { Point: T('punkt'), LineString: T('linia'), Polygon: T('wielobok') }
  const list = $derived(targets())
  const layer = $derived(field.layer ? findLayer(field.layer) : undefined)
  const ready = $derived(!!layer && list.includes(layer))
  const kinds = $derived(layer ? kindsOf(layer) : [])
  const f = (v: number, d = 1) => v.toLocaleString(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d })

  // Moduł formatów (ok. 7 MB) przeglądarka pobiera teraz, a nie przy pierwszym zapisie poza zasięgiem.
  let prepared = $state<boolean | null>(null)
  engine.warm().then(
    () => (prepared = true),
    () => (prepared = false),
  )

  // --- Karta zasłania dół mapy ---

  let height = $state(0)
  $effect(() => document.documentElement.style.setProperty('--edit-bar', env.landscape ? '0px' : `${height + 6}px`))
  $effect(() => () => document.documentElement.style.removeProperty('--edit-bar'))

  // --- Nowa warstwa ---

  let making = $state(false)
  let name = $state(T('Teren'))
  let kind = $state<FieldKindOf>('Point')
  const waiting = $derived(!making && loading(layer))
  const fresh = $derived(making || !(ready || waiting))
  async function create() {
    if (!name.trim()) return
    await makeLayer(name.trim(), kind)
    making = false
  }

  // --- Skąd wierzchołki ---

  let mine = false
  const receiver = $derived(settings.from === 'receiver')
  $effect(() => {
    if (field.from !== 'gps' || position.on || receiver || gps.error) return
    mine = true
    void startGps(true)
  })
  // Pozycję włączoną tylko do zbierania wyłączamy razem z nim: GPS szybko zużywa baterię.
  $effect(() => () => {
    if (mine && !gps.track) stopGps()
  })
  function use(from: 'gps' | 'cross') {
    field.from = from
    gps.error = ''
    // Mapa idąca za pozycją wyrywałaby się spod krzyża.
    gps.follow = from === 'gps'
    if (from === 'gps') center()
    keepDraft()
  }
  $effect(() => {
    if (field.from === 'cross') gps.follow = false
    return () => (gps.follow = true)
  })

  const fix = $derived(position.fix)
  let cross = $state<HTMLElement>()
  /** Miejsce pod krzyżem; `view` zmienia się po każdym zatrzymaniu mapy. */
  const under = () => {
    const b = cross?.getBoundingClientRect()
    return b && map ? map.pointAt(b.left + b.width / 2, b.top + b.height / 2) : null
  }
  const live = $derived.by(() => {
    void view
    void height
    return field.from === 'gps' ? fix : under()
  })

  // --- Pomiar z uśrednianiem ---

  let seconds = $state(0)
  let samples = $state.raw<Fix[] | null>(null)
  let began = $state(0)
  let now = $state(0)
  $effect(() => {
    const p = position.fix
    if (samples && p && good(p) && p.time !== samples.at(-1)?.time) samples = [...samples, $state.snapshot(p)]
  })
  $effect(() => {
    if (!samples) return
    const t = setInterval(() => {
      now = Date.now()
      if (now - began < seconds * 1000) return
      const m = mean(samples ?? [])
      samples = null
      if (m) void put({ x: m.x, y: m.y, h: m.h, acc: m.acc })
      else notify(T('W tym czasie nie było dobrego pomiaru. Spróbuj jeszcze raz.'), 'error')
    }, 200)
    return () => clearInterval(t)
  })
  function here() {
    if (field.from === 'cross') {
      const p = under()
      if (p) void put({ x: p.x, y: p.y, h: null, acc: null })
      return
    }
    if (!fix || !good(fix)) return
    if (!seconds) return void put({ x: fix.x, y: fix.y, h: fix.h ?? null, acc: fix.acc })
    began = now = Date.now()
    samples = [$state.snapshot(fix)]
  }
  let busy = $state(false)
  async function put(v: Vertex) {
    // Ten sam punkt dwa razy daje bok o zerowej długości.
    const last = field.at.at(-1)
    if (last && Math.hypot(last.x - v.x, last.y - v.y) < 0.001) return notify(T('To samo miejsce co poprzedni wierzchołek.'), 'error')
    addVertex(v)
    if (field.kind === 'Point' && !(await finish())) dropVertex()
  }
  async function finish(): Promise<boolean> {
    if (busy) return false
    if (field.kind === 'Polygon' && crosses(field.at) && !confirm(T('Boki wieloboku się przecinają. Zapisać go mimo to?'))) return false
    busy = true
    try {
      return await finishField()
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error')
      return false
    } finally {
      busy = false
    }
  }
  const size = $derived.by(() => {
    const at = live && field.at.length ? [...field.at, live] : field.at
    if (at.length < 2) return ''
    const last = live && field.at.length ? T('od ostatniego {0} m', f(lengthOf(at.slice(-2), false))) : ''
    const all = field.kind === 'Polygon' && at.length > 2 ? T('pole {0} m²', f(areaOf(at), 0)) : T('razem {0} m', f(lengthOf(at, false)))
    return [last, all].filter(Boolean).join(' · ')
  })

  // --- Formularz zapisanego obiektu ---

  let attrs = $state.raw<[string, string, boolean][]>([])
  $effect(() => {
    const [l, n] = [layer, field.made]
    if (!l || n === null) return void (attrs = [])
    void l.attrRev
    void l.index
    let stale = false
    engine.properties(l.doc, n).then(
      (p) => !stale && (attrs = p),
      // Obiekt cofnięty w trakcie wypełniania: wracamy do zbierania.
      () => !stale && (field.made = null),
    )
    return () => (stale = true)
  })
  let pending: Promise<unknown> = Promise.resolve()
  let lacks = $state<string[]>([])
  $effect(() => {
    void field.made
    lacks = []
  })
  async function done(force: boolean) {
    await pending
    if (!layer || field.made === null) return
    const rules = layer.forms[clsOf(layer)] ?? {}
    const now = new Map((await engine.properties(layer.doc, field.made)).map(([k, v]) => [k, v]))
    lacks = Object.entries(rules).filter(([k, r]) => broken(r, now.get(k) ?? '')).map(([k, r]) => r.label ?? k)
    if (!lacks.length || force) field.made = null
  }
  let camera = $state<HTMLInputElement>()
  async function photo() {
    const file = camera?.files?.[0]
    if (camera) camera.value = ''
    if (!file || !layer || field.made === null) return
    busy = true
    try {
      await attachPhoto(layer, field.made, file)
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      busy = false
    }
  }
</script>

<div class="fieldwork">
  <div class="sight">
    {#if field.from === 'cross' && field.made === null && ready && !fresh}<span class="cross" bind:this={cross} aria-hidden="true"></span>{/if}
  </div>
  <section class="cardbar" aria-label={T('Zbieranie obiektów w terenie')} bind:offsetHeight={height}>
    {#if prepared === null}<p class="hint" role="status">{T('Pobieram to, co będzie potrzebne bez zasięgu…')}</p>
    {:else if prepared === false}<p class="error" role="alert">{T('Nie udało się pobrać modułu formatów. Połącz się z siecią i otwórz zbieranie jeszcze raz.')}</p>{/if}
    {#if field.made !== null && layer}
      <header>
        <strong>{T('Nowy obiekt')}: {layer.name}</strong>
      </header>
      <div class="scroll"><FieldForm {layer} feature={field.made} cls={clsOf(layer)} {attrs} onput={(p) => (pending = Promise.all([pending, p]))} /></div>
      {#if lacks.length}<p class="error" role="alert">{T('Do poprawy: {0}', lacks.join(', '))}</p>{/if}
      <div class="btns">
        <button disabled={busy} onclick={() => camera?.click()}><Icon name="camera" size={18} /> {T('Zdjęcie')}</button>
        <button onclick={() => void discardMade()}><Icon name="trash" size={18} /> {T('Usuń')}</button>
        {#if lacks.length}<button onclick={() => void done(true)}>{T('Zostaw z brakami')}</button>{/if}
        <button class="primary" disabled={busy} onclick={() => void done(false)}><Icon name="check" size={18} /> {T('Gotowe')}</button>
      </div>
      <input class="sr-only" type="file" accept="image/*" capture="environment" aria-label={T('Plik zdjęcia')} bind:this={camera} onchange={photo} />
    {:else if waiting}
      <p class="hint" role="status">{T('Czekam na wczytanie warstwy {0}…', layer?.name ?? '')}</p>
      {#if field.at.length}<p class="hint">{T('Wierzchołków: {0}', field.at.length)}</p>{/if}
      <div class="btns">
        <button onclick={() => (field.on = false)}>{T('Zamknij')}</button>
        <button onclick={() => (making = true)}>{T('Nowa warstwa')}</button>
      </div>
    {:else if fresh}
      <header>
        <strong>{T('Nowa warstwa na obiekty z terenu')}</strong>
      </header>
      <div class="row">
        <label>{T('Nazwa')}<input bind:value={name} autocomplete="off" /></label>
        <label>{T('Rodzaj')}<select bind:value={kind}>{#each Object.entries(KINDS) as [k, t] (k)}<option value={k}>{t}</option>{/each}</select></label>
      </div>
      <p class="hint">{T('Ma pola na opis, zdjęcie, czas i dokładność. Własne pola i zasady ustawisz w zwykłej nowej warstwie.')}</p>
      <div class="btns">
        <button onclick={() => (making && (ready || loading(layer)) ? (making = false) : (field.on = false))}>{T('Anuluj')}</button>
        <button class="primary" disabled={!name.trim()} onclick={create}>{T('Utwórz')}</button>
      </div>
    {:else if layer}
      <div class="row">
        <label>{T('Warstwa')}
          <select value={field.layer} onchange={(e) => (e.currentTarget.value ? pickLayer(e.currentTarget.value) : (making = true))}>
            {#each list as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
            <option value="">{T('Nowa warstwa…')}</option>
          </select>
        </label>
        {#if kinds.length > 1}
          <label>{T('Rodzaj')}<select bind:value={field.kind} disabled={field.at.length > 0} onchange={keepDraft}>{#each kinds as k (k)}<option value={k}>{KINDS[k]}</option>{/each}</select></label>
        {/if}
      </div>
      <div class="from" role="group" aria-label={T('Skąd wierzchołki')}>
        <button aria-pressed={field.from === 'gps'} onclick={() => use('gps')}><Icon name="pin" size={16} /> {T('Moja pozycja')}</button>
        <button aria-pressed={field.from === 'cross'} onclick={() => use('cross')}><Icon name="plus" size={16} /> {T('Krzyż na mapie')}</button>
      </div>
      {#if field.from === 'gps'}
        {#if gps.error}<p class="error" role="alert">{gps.error} <button class="link" onclick={() => (gps.error = '')}>{T('Spróbuj ponownie')}</button></p>
        {:else if receiver && !position.on}<p class="hint">{T('Odbiornik GNSS nie jest połączony.')} <button class="link" onclick={() => ((field.on = false), showGps())}>{T('Połącz w oknie GPS')}</button></p>
        {:else if !fix}<p class="hint" role="status">{T('Czekam na pozycję…')}</p>
        {:else}
          <p class="state">
            <span class:poor={fix.acc > (fix.gnss ? 0.1 : 10)}>± {f(fix.acc, fix.gnss ? 3 : 1)} m{fix.gnss ? ` · ${fix.gnss.solution}` : ''}</span>
            <label>{T('uśredniaj')} <select bind:value={seconds} disabled={!!samples}><option value={0}>{T('bez')}</option>{#each [5, 10, 30] as s (s)}<option value={s}>{s} s</option>{/each}</select></label>
          </p>
        {/if}
      {/if}
      {#if field.from === 'cross' && live}<p class="state">X {live.x.toFixed(2)}  Y {live.y.toFixed(2)}</p>{/if}
      {#if field.at.length}<p class="hint" role="status">{T('Wierzchołków: {0}', field.at.length)}{size ? ` · ${size}` : ''}</p>{/if}
      {#if samples}<progress max="1" value={Math.min(1, (now - began) / (seconds * 1000))} aria-label={T('Uśrednianie pomiarów')}></progress>{/if}
      <div class="btns">
        <button onclick={() => (field.on = false)}>{T('Zamknij')}</button>
        {#if field.at.length}
          <button disabled={!!samples} onclick={dropVertex}><Icon name="undo" size={18} /> {T('Cofnij')}</button>
          <button disabled={!!samples || busy || field.at.length < NEEDS[field.kind]} onclick={() => void finish()}><Icon name="check" size={18} /> {T('Zakończ obiekt')}</button>
        {/if}
        <button class="primary" disabled={!!samples || busy || (field.from === 'gps' && (!fix || !good(fix)))} onclick={here}><Icon name="pointAdd" size={18} /> {field.kind === 'Point' ? T('Postaw punkt') : T('Dodaj wierzchołek')}</button>
      </div>
      {#if field.crs !== project.crs}<p class="error">{T('Układ projektu się zmienił: zamknij zbieranie i otwórz je ponownie.')}</p>{/if}
    {/if}
  </section>
</div>

<style>
  .fieldwork {
    position: absolute;
    inset: 0 0 var(--cover-bottom, 0px) var(--cover-left, 0px);
    z-index: 4;
    display: flex;
    flex-direction: column;
    align-items: center;
    pointer-events: none;
  }
  .sight {
    flex: 1;
    display: grid;
    place-items: center;
    min-height: 0;
    padding-top: 56px;
  }
  .cross {
    position: relative;
    width: 44px;
    height: 44px;
  }
  /* Biała obwódka: krzyż widać i na ortofotomapie, i na jasnej mapie. */
  .cross::before,
  .cross::after {
    content: '';
    position: absolute;
    background: #d3132b;
    box-shadow: 0 0 0 1.5px #fff;
  }
  .cross::before {
    left: 21px;
    top: 0;
    width: 2px;
    height: 44px;
  }
  .cross::after {
    top: 21px;
    left: 0;
    height: 2px;
    width: 44px;
  }
  .cardbar {
    pointer-events: auto;
    display: grid;
    gap: 8px;
    width: min(460px, calc(100% - 16px));
    max-height: 62%;
    margin-bottom: 8px;
    padding: 10px 12px;
    border-radius: 16px;
    border: 1px solid var(--accent);
    background: var(--menu-bg);
    box-shadow: 0 6px 18px var(--glass-shadow);
    font-size: 0.86rem;
  }
  .scroll {
    min-height: 0;
    overflow: auto;
  }
  p {
    margin: 0;
  }
  .row {
    display: grid;
    grid-auto-flow: column;
    grid-template-columns: minmax(0, 2fr);
    grid-auto-columns: minmax(0, 1fr);
    gap: 8px;
  }
  .row label {
    display: grid;
    gap: 3px;
    color: var(--ink-soft);
    font-size: 0.76rem;
  }
  .row :is(input, select) {
    min-width: 0;
    min-height: 40px;
  }
  .from,
  .btns {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .from button,
  .btns button {
    flex: 1 1 auto;
    min-height: 44px;
    gap: 5px;
    padding: 6px 9px;
  }
  .from button[aria-pressed='true'] {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 16%, transparent);
  }
  .state {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .state .poor {
    color: var(--danger);
  }
  .state select {
    width: auto;
  }
  progress {
    width: 100%;
  }
  .link {
    display: inline;
    padding: 4px;
    border: 0;
    background: none;
    color: var(--accent);
    text-decoration: underline;
  }
  /* Telefon poziomo: karta z boku, bo na dole zasłoniłaby prawie całą mapę. */
  @media (orientation: landscape) and (max-height: 520px) {
    .fieldwork {
      flex-direction: row;
      align-items: flex-end;
    }
    .sight {
      height: 100%;
    }
    .cardbar {
      width: min(360px, 48%);
      max-height: calc(100% - 64px);
      gap: 6px;
      padding: 6px 10px;
      margin-right: 8px;
      overflow: auto;
    }
    .row :is(input, select),
    .from button,
    .btns button {
      min-height: 38px;
    }
    .btns button {
      padding: 4px 6px;
    }
  }
</style>
