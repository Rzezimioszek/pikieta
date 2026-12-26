<script lang="ts">
  // Widok 3D na miejscu mapy: teren z obrazem mapy, bryły, chmury, zaznaczanie, rysowanie i pomiar.
  import { transform } from 'ol/proj'
  import { onMount, tick, untrack } from 'svelte'
  import { LOCALE, T } from './i18n'
  import { featureKey, findLayer, gmlSelection, type GmlLayer } from './gml.svelte'
  import { cad, drawn, editing, editTools, pickShape, stopEditing, takesMixed, wantsZ } from './geomedit.svelte'
  import Icon from './Icon.svelte'
  import { env, notify, project, ui } from './project.svelte'
  import { saveBytes } from './files.svelte'
  import NorthButton from './NorthButton.svelte'
  import { context, openContext } from './ribbontabs.svelte'
  import SceneSettings from './SceneSettings.svelte'
  import { close3d, scene3d, view3d } from './view3d.svelte'
  import { showGmlFeature, workspace } from './workspace.svelte'
  import { onScenePick, placing, stopPlacing } from './placing.svelte'
  import { MODES, shapesOf, SNAP_NAMES } from './editlists'
  import { finishShape } from './mapmenu'
  import { Pen } from './scene/pen.svelte'
  import { Shaper } from './scene/shaper.svelte'
  import { Builder } from './scene/scene.svelte'
  import { modeOf } from './scene/modes'
  import { block } from './scene/solid'
  import { Stage } from './scene/stage'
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
  let pen = $state.raw<Pen>()
  let shaper = $state.raw<Shaper>()
  /** Wierzchołki rysowanego obiektu albo pomiaru. */
  const line = $derived(pen?.line ?? [])

  const target = $derived(editing.layer && editing.draw ? findLayer(editing.layer) : undefined)
  const drawing = $derived(!!target)
  /** Wielobok może być bryłą: warstwa stoi jako bryły z wysokością w polu albo sama ma wysokości (poza Shapefile). */
  const solid = $derived.by((): { field: string } | null => {
    if (!target || editing.draw !== 'Polygon' || target.isGml) return null
    const field = view3d.looks[target.id]?.field ?? ''
    if (modeOf(target) === 'block') return field ? { field } : null
    return wantsZ(target) && takesMixed(target) ? { field: '' } : null
  })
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
    pen = new Pen(st, builder, env.touch || env.phone, (kind, c, rise) => {
      const coordinates = kind === 'Point' ? c[0] : kind === 'LineString' ? c : [[...c, c[0]]]
      const flat = { type: kind, coordinates }
      if (rise === null || !solid) return void drawn(JSON.stringify(flat))
      if (solid.field) return void drawn(JSON.stringify(flat), [[solid.field, String(rise)]])
      const low = Math.min(...c.map((p) => p[2]))
      const faces = block([[...c, c[0]]], low, low + rise).map((s) => (s.t === 'polygon' ? s.rings : []))
      void drawn(JSON.stringify({ type: 'MultiPolygon', coordinates: faces }))
    })
    shaper = new Shaper(st, builder, pen, env.touch || env.phone)
    // Zmiany wskazywane na płaskiej mapie nie mają odpowiednika w 3D.
    cad.op = null
    st.controls.listenToKeyEvents(host!)
    // Chwila spokoju, a nie każde zatrzymanie: w trakcie kilku krótkich ruchów scena się nie przenosi.
    let rest = 0
    st.onrest = () => {
      clearTimeout(rest)
      rest = window.setTimeout(() => view3d.shown && builder?.follow(), 350)
    }
    st.onrender = () => {
      view3d.turn = -st.heading()
      // Szkic też rysuje klatkę: celownik pyta tylko po ruchu kamery.
      const now = [...st.camera.position.toArray(), ...st.camera.quaternion.toArray()].join()
      if (now !== seen && centred && taking) aim()
      if (now !== seen && shaper?.active) lever()
      seen = now
    }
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
      draw: pen,
      async leave() {
        // Geometria poprawiana w 3D ma wysokości, a mapa 2D edytuje sam rzut.
        if (editing.start) stopEditing()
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
  // Początek i koniec rysowania albo pomiaru czyszczą szkic.
  $effect(() => {
    const kind = drawing ? editing.draw : null
    void taking
    untrack(() => {
      if (!pen) return
      pen.kind = kind
      pen.reset()
      if (centred && taking) aim()
    })
  })
  $effect(() => {
    const on = !!solid && view3d.solid
    untrack(() => pen && (pen.solid = on))
  })
  $effect(() => {
    void [view3d.rise, view3d.plane, view3d.level, view3d.above, cad.shape, editTools.snap, ui.snaps.length]
    untrack(() => taking && pen?.next && pen.refresh())
  })
  // Poprawiany obiekt: uchwyty od nowa po każdej jego zmianie, także po cofnięciu i przebudowie terenu.
  $effect(() => {
    void [editing.layer, editing.feature, editing.start, editing.draw, view3d.built]
    untrack(() => void shaper?.load().catch((e) => notify(T('Tej geometrii nie można edytować: {0}', e instanceof Error ? e.message : String(e)), 'error')))
  })
  $effect(() => {
    void editTools.mode
    untrack(() => shaper?.draw())
  })
  // Płaszczyzny pracy mają sens tylko tam, gdzie zapisuje się wysokość.
  $effect(() => {
    if (!target || !wantsZ(target)) view3d.plane = 'surface'
  })

  // --- Kliknięcia ---

  /** Uchwyt wysokości trzyma stałą odległość na ekranie, więc rusza się z kamerą. */
  let levered = false
  function lever() {
    if (levered) return
    levered = true
    requestAnimationFrame(() => {
      levered = false
      shaper?.draw()
    })
  }
  /** Uchwyt ma pierwszeństwo przed przesuwaniem sceny: zdarzenie nie dochodzi do sterowania kamerą. */
  function grab(e: PointerEvent) {
    if (e.button !== 0 || !e.isPrimary || !shaper?.on || !shaper.down(e.clientX, e.clientY, e.altKey)) return
    e.stopPropagation()
    host?.focus()
    const move = (ev: PointerEvent) => ev.pointerId === e.pointerId && shaper?.move(ev.clientX, ev.clientY)
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      shaper?.up()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }

  let down: { x: number; y: number } | null = null
  let asked = false
  let held = false
  let seen = ''
  /** Ekran dotykowy nie ma kursora: wierzchołek celuje się środkiem ekranu, przesuwając pod nim scenę. */
  const centred = env.touch || env.phone
  function aim() {
    if (asked) return
    asked = true
    requestAnimationFrame(() => {
      asked = false
      if (taking) pen?.move(null)
    })
  }

  function move(e: PointerEvent) {
    // W czasie obracania i przesuwania szkic stoi: liczyłby się od nowa w każdej klatce ruchu kamery.
    held = e.buttons !== 0
    if (asked || centred || held) return
    asked = true
    // Najwyżej jedno pytanie na klatkę.
    requestAnimationFrame(() => {
      asked = false
      if (held) return
      if (taking) {
        pen?.move([e.clientX, e.clientY])
        cursor = pen?.next?.at ?? null
      } else cursor = stage?.pick(e.clientX, e.clientY)?.at ?? null
    })
  }
  function up(e: PointerEvent) {
    const d = down
    down = null
    if (!d || e.button !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return
    if (!placing.pair && taking && pen) {
      pen.move([e.clientX, e.clientY])
      pen.add()
      return
    }
    const hit = stage?.pick(e.clientX, e.clientY)
    if (!hit) return
    if (placing.pair) return onScenePick(hit)
    if (ui.mapTool === 'pan' || shaper?.on) return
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

  function key(e: KeyboardEvent) {
    if ('+=-_'.includes(e.key)) {
      stage?.zoom('+='.includes(e.key) ? 0.7 : 1.4)
      return e.preventDefault()
    }
    if (!taking) return
    if (e.key === 'Enter' && drawing) finishShape()
    else if (e.key === 'Backspace') pen?.undoVertex()
    else return
    // Pasek wartości na karcie „Edycja” słucha tych samych klawiszy w całym oknie.
    e.stopPropagation()
    e.preventDefault()
  }

  /** Na komputerze wartość wpisuje się od razu; na dotyku klawiatura zasłoniłaby scenę. */
  const focusNow = (e: HTMLInputElement) => void (!centred && e.focus())

  // --- Opis przy kursorze ---

  const shapes = $derived(target ? shapesOf(target, cad.base, !editing.cls) : [])
  const label = $derived.by(() => {
    const n = taking ? pen?.next : null
    if (!n?.px) return null
    if (pen?.base) return { x: n.px[0], y: n.px[1], text: [T('wysokość {0} m', m(n.dh ?? 0)), ...(n.snap ? [SNAP_NAMES[n.snap]] : [])].join(' · ') }
    const { distance: d, azimuth: az } = n.live
    const dh = n.dh ?? 0
    const parts = [
      ...(d === null ? [] : [`${m(d, project.precision.length)} m`]),
      ...(az === null || (d ?? 0) < 1e-3 ? [] : [`${m(az, project.precision.angle)} g`]),
      ...(n.dh === null ? [`H ${m(n.at[2])}`] : [`ΔH ${dh > 0 ? '+' : ''}${m(dh)}`]),
      ...(n.snap ? [SNAP_NAMES[n.snap]] : []),
    ]
    return { x: n.px[0], y: n.px[1], text: parts.join(' · ') }
  })
  const levelHint = $derived(!pen?.next ? '' : view3d.plane === 'level' ? pen.next.at[2].toFixed(2) : (pen.next.dh ?? 0).toFixed(2))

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
    onpointerdowncapture={grab}
    onpointerdown={(e) => (down = { x: e.clientX, y: e.clientY })}
    onpointerup={up}
    onpointermove={move}
    onpointerleave={() => ((cursor = null), !centred && taking && line.length === 0 && pen?.reset())}
    ondblclick={() => drawing && pen?.open && line.length >= pen.need && pen.finishDrawing()}
    onkeydown={key}
  ></div>

  {#if failed}<p class="note" role="alert">{failed}</p>{/if}

  <div class="bar" role="group" aria-label={T('Narzędzia widoku 3D')}>
    <button onclick={() => close3d()}><Icon name="map" size={18} /> {T('Mapa 2D')}</button>
    <button title={T('Widok z góry, północ na górze')} onclick={() => stage?.view('top')}><Icon name="fit" size={18} /> {T('Z góry')}</button>
    <button title={T('Widok z południa')} onclick={() => stage?.view('side')}><Icon name="mountain" size={18} /> {T('Z boku')}</button>
    <button aria-pressed={view3d.tool === 'measure'} class:on={view3d.tool === 'measure'} disabled={drawing} title={T('Długość w przestrzeni, w poziomie i różnica wysokości')} onclick={() => (view3d.tool = view3d.tool === 'measure' ? 'nav' : 'measure')}><Icon name="ruler" size={18} /> {T('Pomiar')}</button>
    <button aria-expanded={env.phone ? panel : context.open === 'scene' && !ui.ribbonCollapsed} class:on={env.phone && panel} onclick={() => (env.phone ? (panel = !panel) : openContext('scene'))}><Icon name="sliders" size={18} /> {T('Ustawienia')}</button>
  </div>

  {#if panel && env.phone && view3d.shown}<div class="panel"><SceneSettings /></div>{/if}
  {#if view3d.shown && !env.phone}<NorthButton map={scene3d.v} turn={view3d.turn} />{/if}

  {#if taking && centred && !placing.pair}<div class="cross" class:snapped={!!pen?.next?.snap} aria-hidden="true"></div>{/if}
  {#if label}<div class="live" class:above={centred} style:left="{label.x}px" style:top="{label.y}px" aria-hidden="true">{label.text}</div>{/if}

  {#if drawing && target && pen?.base}
    <div class="status" role="status">
      <span>{T('{0}: wskaż wysokość bryły albo ją wpisz', target.name)}</span>
      <label>{T('Wysokość [m]')} <input type="number" step="any" min="0" placeholder={(pen.next?.dh ?? 0).toFixed(2)} bind:value={view3d.rise} use:focusNow onkeydown={(e) => e.key === 'Enter' && (e.stopPropagation(), pen?.finishDrawing())} /></label>
      <button class="primary" onclick={() => pen?.finishDrawing()}><Icon name="check" size={16} /> {T('Gotowe')}</button>
      <button onclick={() => pen?.undoVertex()}><Icon name="undo" size={16} /> {T('Wróć do obrysu')}</button>
      <button onclick={stopEditing}>{T('Koniec rysowania')}</button>
    </div>
  {:else if drawing && target}
    <div class="status" role="status">
      <span>{editing.draw === 'Point' ? T('{0}: kliknij miejsce', target.name) : T('{0}: wierzchołki {1}', target.name, line.length)}</span>
      {#if env.phone && shapes.length}
        <label>{T('Kształt')} <select value={cad.shape} onchange={(e) => pickShape(e.currentTarget.value as typeof cad.shape)}>{#each shapes as [k, , n] (k)}<option value={k}>{n}</option>{/each}</select></label>
      {/if}
      {#if wantsZ(target)}
        <label title={T('Na powierzchni: teren i bryły pod kursorem. Na poziomie: stała wysokość. W pionie: nad ostatnim wierzchołkiem.')}>
          {T('Rysuj')}
          <select bind:value={view3d.plane} onchange={() => (view3d.level = null)}>
            <option value="surface">{T('na powierzchni')}</option>
            <option value="level">{T('na poziomie')}</option>
            {#if editing.draw !== 'Point'}<option value="vertical">{T('w pionie')}</option>{/if}
          </select>
        </label>
        {#if view3d.plane === 'surface'}
          <label>{T('nad powierzchnią [m]')} <input type="number" step="any" bind:value={view3d.above} /></label>
        {:else}
          <label>{view3d.plane === 'level' ? 'H [m]' : 'ΔH [m]'} <input type="number" step="any" placeholder={levelHint} bind:value={view3d.level} onkeydown={(e) => e.key === 'Enter' && pen?.placeVertex() && e.stopPropagation()} /></label>
        {/if}
      {/if}
      {#if solid}<label title={T('Po obrysie wskaż wysokość: powstanie bryła')}><input type="checkbox" bind:checked={view3d.solid} /> {T('Bryła')}</label>{/if}
      {#if centred}
        <button class="primary" onclick={() => pen?.placeVertex()}><Icon name="plus" size={16} /> {T('Postaw tu wierzchołek')}</button>
        {#if editing.draw !== 'Point'}<button disabled={!line.length} onclick={() => pen?.undoVertex()}><Icon name="undo" size={16} /> {T('Cofnij wierzchołek')}</button>{/if}
      {/if}
      {#if pen?.open}<button class:primary={!centred} disabled={line.length < pen.need} onclick={finishShape}>{T('Zakończ obiekt')}</button>{/if}
      <button onclick={stopEditing}>{T('Koniec rysowania')}</button>
    </div>
  {:else if shaper?.on}
    <div class="status" role="status">
      {#if shaper.active}
        {@const p = shaper.active}
        {#each [['X [m]', 1], ['Y [m]', 0], ['H [m]', 2]] as [string, 0 | 1 | 2][] as [name, axis] (axis)}
          {#if axis < 2 || shaper.z}<label>{name} <input class="long" type="number" step="0.01" value={Number(p[axis].toFixed(3))} onchange={(e) => shaper?.type(axis, e.currentTarget.valueAsNumber)} /></label>{/if}
        {/each}
      {:else}<span>{editTools.mode === 'delete' ? T('Kliknięty wierzchołek znika') : editTools.mode === 'move' ? T('Przeciągnij obiekt w nowe miejsce') : T('Przeciągnij wierzchołek albo środek krawędzi (nowy wierzchołek). Niebieski uchwyt zmienia wysokość.')}</span>{/if}
      {#if env.phone}
        <select aria-label={T('Narzędzie edycji')} bind:value={editTools.mode}>{#each MODES as [k, , n] (k)}<option value={k}>{n}</option>{/each}</select>
      {/if}
      <button class="primary" onclick={stopEditing}>{T('Zakończ edycję')}</button>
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
      {#if centred}<button class="primary" onclick={() => pen?.placeVertex()}><Icon name="plus" size={16} /> {T('Postaw tu punkt')}</button>{/if}
      <button onclick={() => pen?.reset()} disabled={!line.length}>{T('Wyczyść')}</button>
    </div>
  {/if}

  {#if view3d.busy}<div class="pill busy" role="status">{view3d.busy}</div>
  {:else if cursor && !centred}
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
  .status input:not([type='checkbox']) {
    width: 5rem;
  }
  .status input.long {
    width: 8.2rem;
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
  /* Opis następnego wierzchołka: obok kursora, a na dotyku nad palcem. */
  .live {
    position: absolute;
    z-index: 1;
    padding: 3px 9px;
    transform: translate(16px, 14px);
    border: 1px solid var(--glass-edge);
    border-radius: 9px;
    background: var(--menu-bg);
    font-size: 0.78rem;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    pointer-events: none;
  }
  .live.above {
    transform: translate(-50%, -52px);
  }
  .cross {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 34px;
    height: 34px;
    transform: translate(-50%, -50%);
    border-radius: 50%;
    border: 2px solid var(--accent);
    background: linear-gradient(var(--accent), var(--accent)) 50% / 1px 60% no-repeat, linear-gradient(var(--accent), var(--accent)) 50% / 60% 1px no-repeat;
    pointer-events: none;
  }
  .cross.snapped {
    border-color: #f97316;
  }
  .status label {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .status select {
    width: auto;
    padding: 3px 6px;
  }
  .status button {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .note {
    position: absolute;
    inset: 40% 10% auto;
    text-align: center;
  }
</style>
