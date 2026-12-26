<script lang="ts">
  // Widok 3D na miejscu mapy: teren z obrazem mapy, bryły, chmury, zaznaczanie, rysowanie i pomiar.
  import { transform } from 'ol/proj'
  import { onMount, tick, untrack } from 'svelte'
  import { LOCALE, T } from './i18n'
  import { featureKey, findLayer, gmlSelection, type GmlLayer } from './gml.svelte'
  import { drawn, editing, stopEditing, wantsZ } from './geomedit.svelte'
  import Icon from './Icon.svelte'
  import { env, notify, project, ui } from './project.svelte'
  import { saveBytes } from './files.svelte'
  import NorthButton from './NorthButton.svelte'
  import { context, openContext } from './ribbontabs.svelte'
  import SceneSettings from './SceneSettings.svelte'
  import { close3d, scene3d, view3d } from './view3d.svelte'
  import { showGmlFeature, workspace } from './workspace.svelte'
  import { onScenePick, placing, stopPlacing } from './placing.svelte'
  import { Builder } from './scene/scene.svelte'
  import { Stage, type Hit } from './scene/stage'
  import { sunDirection } from './scene/sun'
  import type { P3 } from './scene/terrain'

  let host = $state<HTMLDivElement>()
  let stage: Stage | undefined
  let builder: Builder | undefined
  let ready = $state(false)
  let failed = $state('')
  /** Telefon: ustawienia w panelu; poza nim są na karcie wstążki. */
  let panel = $state(false)
  let cursor = $state.raw<P3 | null>(null)
  /** Wierzchołki rysowanego obiektu albo pomiaru. */
  let line = $state.raw<P3[]>([])

  const target = $derived(editing.layer && editing.draw ? findLayer(editing.layer) : undefined)
  const drawing = $derived(!!target)
  const taking = $derived(drawing || view3d.tool === 'measure')

  onMount(() => {
    const tab = context.open
    try {
      stage = new Stage(host!)
    } catch {
      failed = T('Ta przeglądarka albo karta graficzna nie obsługuje WebGL 2, więc widoku 3D nie da się pokazać.')
      return
    }
    builder = new Builder(stage)
    if (!builder.takeView()) {
      failed = T('Mapa nie ma jeszcze widoku. Zamknij widok 3D i otwórz go ponownie.')
      return
    }
    const st = stage
    st.controls.listenToKeyEvents(host!)
    st.onrender = () => (view3d.turn = -st.heading())
    // Kamera zaczyna tam, gdzie mapa 2D: ten sam środek, skala i kierunek. Teren narasta dopiero w przelocie.
    const now = workspace.map!.viewState()
    const turn = workspace.map!.turnNow()
    builder.opening = {
      image: turn ? null : readable(workspace.map!.snapshot()),
      enter: async () => {
        st.asMap(now.center, now.resolution * host!.clientHeight, -turn)
        view3d.shown = true
        await tick()
        await st.view('side', true, false)
      },
    }
    scene3d.v = {
      takeView() {
        if (builder?.takeView()) refresh()
      },
      async png() {
        const b = await st.png()
        if (b) await saveBytes('widok-3d.png', new Uint8Array(await b.arrayBuffer()), { name: 'PNG', extensions: ['png'], mime: 'image/png' })
      },
      async glb() {
        try {
          const b = await st.glb()
          const name = await saveBytes('scena.glb', new Uint8Array(b), { name: T('Scena glTF'), extensions: ['glb'], mime: 'model/gltf-binary' })
          if (name) notify(T('Zapisano {0}.', name.split(/[\\/]/).pop()))
        } catch (e) {
          notify(T('Nie udało się zapisać: {0}', e instanceof Error ? e.message : String(e)), 'error')
        }
      },
      turnNorth: () => st.turnNorth(),
      lockTurn: (on) => st.lockTurn(on),
      async leave() {
        // Mapa pod sceną dostaje widok od razu, żeby kafle wczytały się w czasie przelotu.
        if (context.open === 'scene') context.open = tab
        const v = st.mapView()
        workspace.map?.setViewState(v.center, v.res, project.crs)
        workspace.map?.setTurn(-v.heading)
        await st.view('map')
      },
    }
    context.open = editing.layer ? 'edit' : 'scene'
    ready = true
    return () => {
      scene3d.v = null
      if (context.open === 'scene') context.open = tab
      builder?.destroy()
      stage?.destroy()
      Object.assign(view3d, { busy: '', tool: 'nav', shown: false })
    }
  })
  /** Płótno, które wolno odczytać: usługa bez zgody na odczyt nie dałaby go pokazać na terenie. */
  function readable(c: HTMLCanvasElement): HTMLCanvasElement | null {
    try {
      c.getContext('2d')!.getImageData(0, 0, 1, 1)
      return c
    } catch {
      return null
    }
  }

  // Podkład, usługi i punkty projektu trafiają na obraz terenu.
  $effect(() => {
    void [ui.basemap, JSON.stringify(ui.layers), project.points.length, ui.pointsVisible]
    untrack(() => view3d.mapRev++)
  })
  // Zmiana warstw, stylów, terenu albo zakresu: przebudowa tylko tego, co się zmieniło.
  const want = $derived(ready && view3d.asked >= 0 ? builder!.wants() : {})
  $effect(() => {
    void want
    if (ready) untrack(refresh)
  })
  function refresh() {
    const w = builder?.wants()
    if (w) builder!.update(w).catch((e) => notify(T('Widok 3D: {0}', e instanceof Error ? e.message : String(e)), 'error'))
  }
  $effect(() => stage?.setExaggeration(ready ? view3d.exaggeration : 1))
  $effect(() => {
    const [o] = [view3d.ground, view3d.built]
    if (ready) stage?.setGround(o)
  })
  // Słońce: cienie dla daty i godziny w środku sceny.
  const day = $derived.by(() => {
    if (!view3d.sun || !ready) return null
    void view3d.built
    const [y, mo, d] = view3d.date.split('-').map(Number)
    const at = builder?.middle()
    return at && y ? sunDirection(new Date(y, mo - 1, d, 0, view3d.minutes), at, { to: (c) => transform(c, project.crs, 'EPSG:4326'), from: (c) => transform(c, 'EPSG:4326', project.crs) }) : null
  })
  $effect(() => {
    stage?.setSun(ready && day ? day.dir : null)
    view3d.sunAt = day && { altitude: day.altitude, azimuth: day.azimuth }
  })
  $effect(() => {
    void [...gmlSelection]
    if (ready) untrack(() => builder!.mark())
  })
  $effect(() => {
    const closed = drawing ? editing.draw === 'Polygon' : false
    stage?.setSketch(line, closed)
  })
  // Koniec rysowania albo pomiaru czyści szkic.
  $effect(() => {
    if (!taking) line = []
  })

  // --- Kliknięcia ---

  let down: { x: number; y: number } | null = null
  let asked = false
  const lifted = (h: Hit): P3 => [h.at[0], h.at[1], h.at[2] + (drawing ? view3d.above : 0)]

  function move(e: PointerEvent) {
    if (asked || env.touch) return
    asked = true
    // Najwyżej jedno pytanie na klatkę.
    requestAnimationFrame(() => {
      asked = false
      cursor = stage?.pick(e.clientX, e.clientY, false)?.at ?? null
    })
  }
  function up(e: PointerEvent) {
    const d = down
    down = null
    if (!d || e.button !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return
    const hit = stage?.pick(e.clientX, e.clientY)
    if (!hit) return
    if (placing.pair) return onScenePick(hit)
    if (drawing) return add(lifted(hit))
    if (view3d.tool === 'measure') return void (line = [...line, hit.at])
    if (ui.mapTool === 'pan') return
    let found: { layer: GmlLayer; feature: number } | null = null
    if (hit.layer?.startsWith('g:') && hit.feature !== undefined) {
      const l = findLayer(hit.layer.slice(2))
      if (l) found = { layer: l, feature: hit.feature }
    } else found = builder!.under(hit.at)
    if (!(e.ctrlKey || e.shiftKey)) gmlSelection.clear()
    if (!found) return
    const key = featureKey(found.layer.id, found.feature)
    if (!gmlSelection.delete(key)) gmlSelection.add(key)
    if (ui.mapTool === 'info') showGmlFeature(key, false)
  }

  const same = (a: P3, b: P3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < Math.max(0.001, view3d.res / 20)
  function add(p: P3) {
    // Drugie kliknięcie dwukliku trafia w to samo miejsce.
    if (line.length && same(line[line.length - 1], p)) return
    line = [...line, p]
    if (editing.draw === 'Point') finish()
  }
  const need = $derived(editing.draw === 'Polygon' ? 3 : editing.draw === 'Point' ? 1 : 2)
  function finish() {
    if (!target || !editing.draw) return
    if (line.length < need) return notify(T('Za mało wierzchołków: linia potrzebuje dwóch, wielobok trzech.'), 'error')
    const c = line.map((p) => p.map((v) => Number(v.toFixed(3))))
    const kind = editing.draw
    const coordinates = kind === 'Point' ? c[0] : kind === 'LineString' ? c : [[...c, c[0]]]
    line = []
    drawn(JSON.stringify({ type: kind, coordinates }))
  }
  function key(e: KeyboardEvent) {
    if ('+=-_'.includes(e.key)) {
      stage?.zoom('+='.includes(e.key) ? 0.7 : 1.4)
      return e.preventDefault()
    }
    if (!taking) return
    if (e.key === 'Enter' && drawing) finish()
    else if (e.key === 'Backspace') line = line.slice(0, -1)
    else return
    e.preventDefault()
  }

  // --- Pomiar ---

  const m = (v: number, d = 2) => v.toLocaleString(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d })
  const measured = $derived.by(() => {
    if (view3d.tool !== 'measure' || line.length < 2) return null
    let [space, flat] = [0, 0]
    for (let i = 0; i + 1 < line.length; i++) {
      const [a, b] = [line[i], line[i + 1]]
      const d = Math.hypot(b[0] - a[0], b[1] - a[1])
      flat += d
      space += Math.hypot(d, b[2] - a[2])
    }
    const dh = line[line.length - 1][2] - line[0][2]
    return { space, flat, dh, slope: flat > 0 ? (dh / flat) * 100 : 0 }
  })

  const total = $derived(Object.values(view3d.counts).reduce((a, b) => a + b, 0))
</script>

<div class="scene" class:waiting={!view3d.shown && !failed} data-built={view3d.busy ? '' : view3d.built} data-objects={total}>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
  <div
    class="stage"
    class:taking
    bind:this={host}
    role="application"
    tabindex="0"
    aria-label={T('Widok 3D. Przeciąganie przesuwa, prawy przycisk obraca i pochyla, kółko przybliża; strzałki przesuwają, a z Shift obracają, plus i minus zmieniają odległość.')}
    onpointerdown={(e) => (down = { x: e.clientX, y: e.clientY })}
    onpointerup={up}
    onpointermove={move}
    onpointerleave={() => (cursor = null)}
    ondblclick={() => drawing && editing.draw !== 'Point' && finish()}
    onkeydown={key}
  ></div>

  {#if failed}<p class="note" role="alert">{failed}</p>{/if}

  <div class="bar" role="group" aria-label={T('Narzędzia widoku 3D')}>
    <button onclick={() => close3d()}><Icon name="map" size={18} /> {T('Mapa 2D')}</button>
    <button title={T('Widok z góry, północ na górze')} onclick={() => stage?.view('top')}><Icon name="fit" size={18} /> {T('Z góry')}</button>
    <button title={T('Widok z południa')} onclick={() => stage?.view('side')}><Icon name="mountain" size={18} /> {T('Z boku')}</button>
    <button aria-pressed={view3d.tool === 'measure'} class:on={view3d.tool === 'measure'} disabled={drawing} title={T('Długość w przestrzeni, w poziomie i różnica wysokości')} onclick={() => ((view3d.tool = view3d.tool === 'measure' ? 'nav' : 'measure'), (line = []))}><Icon name="ruler" size={18} /> {T('Pomiar')}</button>
    <button aria-expanded={env.phone ? panel : context.open === 'scene' && !ui.ribbonCollapsed} class:on={env.phone && panel} onclick={() => (env.phone ? (panel = !panel) : openContext('scene'))}><Icon name="sliders" size={18} /> {T('Ustawienia')}</button>
  </div>

  {#if panel && env.phone && view3d.shown}<div class="panel"><SceneSettings /></div>{/if}
  {#if view3d.shown && !env.phone}<NorthButton map={scene3d.v} turn={view3d.turn} />{/if}

  {#if drawing && target}
    <div class="status" role="status">
      <span>{editing.draw === 'Point' ? T('{0}: kliknij miejsce na powierzchni', target.name) : T('{0}: klikaj wierzchołki na powierzchni ({1}), Enter albo dwuklik kończy, Backspace cofa', target.name, line.length)}</span>
      {#if wantsZ(target)}<label>{T('nad powierzchnią [m]')} <input type="number" step="any" bind:value={view3d.above} /></label>{/if}
      {#if editing.draw !== 'Point'}<button class="primary" disabled={line.length < need} onclick={finish}>{T('Zakończ obiekt')}</button>{/if}
      <button onclick={stopEditing}>{T('Koniec rysowania')}</button>
    </div>
  {:else if placing.pair}
    <div class="status" role="status">
      <span>{T('Kliknij punkt warstwy {0}.', placing.layer?.name ?? '')}</span>
      <button onclick={stopPlacing}>{T('Anuluj')}</button>
    </div>
  {:else if view3d.tool === 'measure'}
    <div class="status" role="status">
      {#if measured}
        <strong>{T('w przestrzeni {0} m', m(measured.space))}</strong>
        <span>{T('w poziomie {0} m', m(measured.flat))}</span>
        <span>ΔH {m(measured.dh)} m</span>
        <span>{T('spadek {0}%', m(measured.slope, 1))}</span>
      {:else}<span>{T('Klikaj punkty na terenie i bryłach')}</span>{/if}
      <button onclick={() => (line = [])} disabled={!line.length}>{T('Wyczyść')}</button>
    </div>
  {/if}

  {#if view3d.busy}<div class="pill busy" role="status">{view3d.busy}</div>
  {:else if cursor && !env.touch}
    <div class="pill" aria-hidden="true"><span>X {cursor[1].toFixed(2)}</span><span>Y {cursor[0].toFixed(2)}</span><span>H {cursor[2].toFixed(2)}</span></div>
  {/if}
</div>

<style>
  .scene {
    position: absolute;
    inset: 0;
    z-index: 4;
    background: linear-gradient(#bfdbfe, #f1f5f9 70%);
    color: var(--ink);
  }
  /* Do pierwszej klatki widać mapę 2D: scena wczytuje się pod spodem. */
  .waiting {
    background: none;
    pointer-events: none;
  }
  .waiting > :global(:not(.busy)) {
    visibility: hidden;
  }
  .stage {
    position: absolute;
    inset: 0;
    touch-action: none;
  }
  .stage.taking {
    cursor: crosshair;
  }
  .stage:focus-visible {
    outline-offset: -3px;
    border-radius: 20px;
  }
  .stage :global(canvas) {
    display: block;
  }
  .bar,
  .panel,
  .status,
  .pill {
    border: 1px solid var(--glass-edge);
    background: var(--menu-bg);
    box-shadow: 0 6px 18px var(--glass-shadow);
  }
  .bar {
    position: absolute;
    top: 10px;
    left: 10px;
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
    max-width: calc(100% - 20px);
    padding: 3px;
    border-radius: 14px;
  }
  .bar button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 34px;
    padding: 4px 10px;
    border: none;
    border-radius: 11px;
    background: transparent;
    font-size: 0.85rem;
  }
  .bar button.on {
    background: var(--accent);
    color: var(--on-accent);
  }
  .panel {
    position: absolute;
    top: 62px;
    left: 10px;
    bottom: 56px;
    width: min(270px, calc(100% - 20px));
    height: fit-content;
    max-height: calc(100% - 118px);
    overflow: auto;
    padding: 12px;
    border-radius: 14px;
    font-size: 0.85rem;
  }
  .status {
    position: absolute;
    left: 50%;
    bottom: 52px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 6px 12px;
    max-width: calc(100% - 20px);
    padding: 8px 14px;
    transform: translateX(-50%);
    border-radius: 14px;
    font-size: 0.85rem;
  }
  .status input {
    width: 5rem;
  }
  .pill {
    position: absolute;
    left: 10px;
    bottom: 10px;
    display: flex;
    gap: 10px;
    padding: 6px 14px;
    border-radius: 999px;
    font-size: 0.78rem;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }
  .note {
    position: absolute;
    inset: 40% 10% auto;
    text-align: center;
  }
</style>
