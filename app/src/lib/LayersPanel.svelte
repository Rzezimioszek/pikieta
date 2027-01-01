<script lang="ts">
  // Panel warstw: jedno drzewo z grupami dla punktów, warstw z plików, usług i rastrów. Kolejność w drzewie
  // to kolejność rysowania (góra na wierzchu). Zmienia ją przeciąganie za uchwyt albo strzałki w ustawieniach.
  import { grow } from './motion'
  import { LOCALE, T, decimal } from './i18n'
  import Icon from './Icon.svelte'
  import type { IconName } from './icons'
  import {
    cannotRelease,
    gml,
    geomKind,
    layerTab,
    persistLayer,
    relinkLayer,
    releaseLayer,
    reloadLayer,
    setLayerStyle,
    removeLayer,
    sizeText,
    type GmlLayer,
  } from './gml.svelte'
  import { layerStatus,
    basemapChoices,
    catalog,
    hasTable,
    removeOverlay,
    renameService,
    serviceOf,
    statusText,
    timeOf,
    whyUnavailable,
    zoomToService,
    fitTo,
  } from './layers.svelte'
  import { env, layerDoc, notify, openLayerDoc, openSheet, project, showNetLog, ui, type OverlayEntry } from './project.svelte'
  import { grouped, KIND_LABEL, type WmsService } from './services'
  import { partNames } from './wmsparts'
  import { newLayer } from './newlayer.svelte'
  import { startNew } from './geomedit.svelte'
  import { menuFor, type MenuItem, type MenuList } from './menu.svelte'
  import { addFiles } from './addfile'
  import { describe, persistRaster, rasters, removeRaster, type RasterLayer } from './raster.svelte'
  import { legend } from './style'
  import Swatch from './Swatch.svelte'
  import { netLog } from './net.svelte'
  import { addGroup, canDrop, canMove, dropNode, findNode, moveNode, ungroup, type DropPlace, type TreeNode } from './tree.svelte'

  let { onzoomgml }: { onzoomgml: (target: { layer: string }) => void } = $props()

  const files = $derived(new Map(gml.layers.map((l) => [`g:${l.id}`, l])))
  const services = $derived(new Map(ui.layers.map((l) => [`s:${l.id}`, l])))
  const grids = $derived(new Map(rasters.layers.map((l) => [`r:${l.id}`, l])))

  const choices = $derived(basemapChoices())
  const userBase = $derived(choices.filter((s) => s.user))
  const baseStatus = $derived(ui.basemap === 'none' ? null : statusText(ui.basemap))

  /** Warstwa albo grupa z rozwiniętymi ustawieniami. */
  let opened = $state('')
  /** Grupa, której nazwę właśnie zmieniamy. */
  let renaming = $state('')
  const toggleOpened = (ref: string) => (opened = opened === ref ? '' : ref)

  const isActive = (ref: string) =>
    layerDoc() !== null && `${layerDoc()!.kind === 'gml' ? 'g' : 'r'}:${layerDoc()!.id}` === ref

  function openGml(l: GmlLayer) {
    openLayerDoc('gml', l.id)
    ui.tableTab = l.id
    if (env.phone) openSheet('doc')
  }
  function openRaster(l: RasterLayer) {
    openLayerDoc('raster', l.id)
    if (env.phone) openSheet('doc')
  }
  function openTable(tab: string) {
    ui.tableTab = tab
    if (ui.tableMode === 'hidden') ui.tableMode = 'half'
    if (env.phone) openSheet('table')
  }


  let viewsOpen = $state(false)
  /** Usługa, dla której właśnie ustalamy zasięg (opis usługi). */
  let zooming = $state('')
  async function zoomService(s: WmsService) {
    zooming = s.id
    try {
      if (!(await zoomToService(s))) notify(T('Usługa „{0}” nie podaje zasięgu warstw.', s.label), 'error')
    } catch (e) {
      notify(T('Nie udało się odczytać zasięgu „{0}”: {1}', s.label, e instanceof Error ? e.message : String(e)), 'error')
    } finally {
      zooming = ''
    }
  }

  function gmlSub(l: GmlLayer) {
    if (l.released) return T('zwolniona z pamięci{0}', l.source ? ` · ${sizeText(l.source.size)}` : '')
    if (l.status === 'loading') return `${l.stage || T('wczytywanie')}…`
    if (l.conflict) return T('plik się zmienił · zmiany nie nałożone')
    if (l.status === 'error') return l.error || T('błąd wczytywania')
    const size = l.source ? ` · ${sizeText(l.source.size)}` : ''
    return T('{0} obiektów{1}{2}', l.count.toLocaleString(LOCALE), size, l.issues.some((i) => i.severity === 'error') ? ' ' + T('· błędy w pliku') : '')
  }

  function newGroup(around?: string) {
    renaming = opened = addGroup(around)
  }
  /** Zmienia nazwę grupy albo warstwy na liście; plik na dysku zostaje bez zmian. */
  function rename(ref: string, value: string) {
    if (renaming !== ref) return
    renaming = ''
    const name = value.trim()
    const [file, entry, grid] = [files.get(ref), services.get(ref), grids.get(ref)]
    if (entry) return renameService(entry.id, name)
    if (!name) return
    if (file) {
      file.name = name
      void persistLayer(file)
    } else if (grid) {
      // Rozszerzenie mówi, jak czytać plik po ponownym otwarciu projektu.
      const ext = /\.\w+$/.exec(grid.name)?.[0] ?? ''
      grid.name = name.toLowerCase().endsWith(ext.toLowerCase()) ? name : name + ext
      persistRaster()
    } else {
      const n = findNode(ref)
      if (n) n.name = name
    }
  }
  const focusAll = (el: HTMLInputElement) => {
    el.focus()
    el.select()
  }

  /** Menu podręczne warstwy albo grupy. */
  function treeMenu(n: TreeNode): MenuList {
    const [file, entry, grid] = [files.get(n.ref), services.get(n.ref), grids.get(n.ref)]
    const s = entry && serviceOf(entry.id)
    const named: MenuItem = { icon: 'pencil', label: T('Zmień nazwę'), run: () => (renaming = n.ref) }
    const group: MenuItem = { icon: 'folder', label: T('Nowa grupa z tą warstwą'), run: () => newGroup(n.ref) }
    if (n.items)
      return [
        named,
        { icon: 'x', label: T('Rozwiąż grupę (warstwy zostają)'), run: () => ungroup(n.ref) },
      ]
    if (file) {
      const remove: MenuItem = { icon: 'trash', label: T('Usuń warstwę'), danger: true, run: () => removeLayer(file) }
      if (file.released) return [{ icon: 'reload', label: T('Wczytaj do pamięci'), run: () => reloadLayer(file) }, null, remove]
      if (file.status !== 'ready') return [remove]
      const tab = (id: typeof layerTab.id) => () => ((layerTab.id = id), openGml(file))
      return [
        { icon: 'fit', label: T('Przybliż'), run: () => onzoomgml({ layer: file.id }) },
        { icon: 'table', label: T('Pokaż tabelę'), run: () => openTable(file.id) },
        ...(file.isGml ? [] : [{ icon: 'pencil', label: T('Rysuj obiekty'), run: () => (openGml(file), startNew(file, file.classes[0]?.[0] ?? file.name)) } as MenuItem]),
        { icon: 'palette', label: T('Styl'), run: tab('style') },
        { icon: 'download', label: T('Zapis i właściwości'), run: tab('data') },
        null,
        named,
        group,
        { icon: 'release', label: T('Zwolnij z pamięci'), disabled: !!cannotRelease(file), run: () => releaseLayer(file) },
        remove,
      ]
    }
    if (entry && s)
      return [
        ...((s.kind ?? 'wms') === 'xyz' ? [] : [{ icon: 'fit', label: T('Przybliż'), run: () => zoomService(s) } as MenuItem]),
        ...(hasTable(s) ? [{ icon: 'table', label: T('Pokaż tabelę'), run: () => openTable(`ov:${entry.id}`) } as MenuItem] : []),
        null,
        named,
        group,
        { icon: 'x', label: T('Usuń z mapy'), danger: true, run: () => removeOverlay(entry.id) },
      ]
    if (grid)
      return [
        { icon: 'fit', label: T('Przybliż'), run: () => fitTo(grid.extent, grid.crs) },
        { icon: 'palette', label: T('Styl i operacje'), run: () => openRaster(grid) },
        null,
        named,
        group,
        { icon: 'x', label: T('Usuń z mapy'), danger: true, run: () => removeRaster(grid) },
      ]
    return n.ref === 'p' ? [{ icon: 'table', label: T('Pokaż tabelę'), run: () => openTable('points') }, group] : []
  }

  // --- Przeciąganie za uchwyt: mysz, pióro i palec tak samo ---

  let bands = $state<HTMLDivElement>()
  let drag = $state<{ ref: string; target: string; place: DropPlace } | null>(null)

  function startDrag(e: PointerEvent, ref: string) {
    if (e.button !== 0) return
    e.preventDefault()
    const grip = e.currentTarget as HTMLElement
    grip.setPointerCapture(e.pointerId)
    drag = { ref, target: '', place: 'before' }
    const move = (ev: PointerEvent) => {
      if (!drag || !bands) return
      // Przy krawędzi panelu lista się przewija.
      const box = bands.getBoundingClientRect()
      if (ev.clientY < box.top + 24) bands.scrollTop -= 8
      else if (ev.clientY > box.bottom - 24) bands.scrollTop += 8
      const row = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-ref]')
      const target = row?.dataset.ref
      if (!row || !target || !bands.contains(row) || !canDrop(ref, target)) {
        drag.target = ''
        return
      }
      const r = row.getBoundingClientRect()
      const at = (ev.clientY - r.top) / r.height
      drag.target = target
      drag.place = target.startsWith('t:') ? (at < 0.3 ? 'before' : 'in') : at < 0.5 ? 'before' : 'after'
    }
    const end = (ev: Event) => {
      grip.removeEventListener('pointermove', move)
      grip.removeEventListener('pointerup', end)
      grip.removeEventListener('pointercancel', end)
      removeEventListener('keydown', esc, true)
      const d = drag
      drag = null
      if (ev.type === 'pointerup' && d?.target) dropNode(d.ref, d.target, d.place)
    }
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return
      ev.stopPropagation()
      end(ev)
    }
    grip.addEventListener('pointermove', move)
    grip.addEventListener('pointerup', end)
    grip.addEventListener('pointercancel', end)
    addEventListener('keydown', esc, true)
  }
</script>

{#snippet ib(icon: IconName, title: string, label: string, onclick: () => void, disabled = false)}
  <button class="ib" {title} aria-label={`${title}: ${label}`} {disabled} {onclick}><Icon name={icon} size={15} /></button>
{/snippet}

{#snippet opacity(value: number, label: string, set: (v: number) => void, done?: () => void)}
  <label class="opacity">
    <span>{T('Krycie')}</span>
    <input type="range" min="0.1" max="1" step="0.05" {value} oninput={(e) => set(+e.currentTarget.value)} onchange={done} aria-label={T('Krycie: {0}', label)} />
    <output>{Math.round(value * 100)}%</output>
  </label>
{/snippet}

{#snippet grip(ref: string, label: string)}
  <span class="grip" title={T('Przeciągnij, żeby zmienić kolejność')} aria-hidden="true" data-grip={label} onpointerdown={(e) => startDrag(e, ref)}>
    <Icon name="grip" size={14} />
  </span>
{/snippet}

{#snippet more(ref: string, label: string)}
  <button class="ib" class:on={opened === ref} title={T('Ustawienia warstwy')} aria-label={T('Ustawienia: {0}', label)} aria-expanded={opened === ref} onclick={() => toggleOpened(ref)}>
    <Icon name="sliders" size={15} />
  </button>
{/snippet}

{#snippet nameBox(ref: string, name: string, label: string)}
  <input
    class="rename"
    aria-label={label}
    value={name}
    use:focusAll
    onblur={(e) => rename(ref, e.currentTarget.value)}
    onkeydown={(e) => {
      if (e.key === 'Enter') rename(ref, e.currentTarget.value)
      else if (e.key === 'Escape') {
        e.stopPropagation()
        renaming = ''
      }
    }}
  />
{/snippet}

{#snippet moving(ref: string, label: string)}
  {@render ib('arrowUp', T('Wyżej'), label, () => moveNode(ref, 1), !canMove(ref, 1))}
  {@render ib('arrowDown', T('Niżej'), label, () => moveNode(ref, -1), !canMove(ref, -1))}
  {#if !ref.startsWith('t:')}{@render ib('folder', T('Nowa grupa z tą warstwą'), label, () => newGroup(ref))}{/if}
{/snippet}

{#snippet fileRow(l: GmlLayer, ref: string)}
  {@const why = cannotRelease(l)}
  <div class="line">
    {@render grip(ref, l.name)}
    <input
      type="checkbox"
      aria-label={T('Widoczna: {0}', l.name)}
      title={l.released ? T('Warstwa zwolniona z pamięci: najpierw wczytaj ją do pamięci') : undefined}
      disabled={l.released}
      checked={l.visible && !l.released}
      onchange={() => {
        l.visible = !l.visible
        persistLayer(l)
      }}
    />
    {#if renaming === ref}{@render nameBox(ref, l.name, T('Nazwa warstwy'))}{:else}
      <button class="txt" title={T('Pokaż tabelę i właściwości warstwy')} onclick={() => openGml(l)}>
        <span class="name">{l.name}{l.dirty ? ' •' : ''}</span>
        <span class="sub" class:err={!l.released && (l.status === 'error' || !!l.conflict)}>{gmlSub(l)}</span>
      </button>
    {/if}
    <span class="tools">
      {#if l.released}
        {@render ib('reload', T('Wczytaj do pamięci'), l.name, () => reloadLayer(l))}
      {:else if l.status === 'error'}
        {@render ib('folder', T('Wskaż plik warstwy'), l.name, () => relinkLayer(l))}
      {:else}
        {@render ib('fit', T('Przybliż do'), l.name, () => onzoomgml({ layer: l.id }), l.status !== 'ready')}
      {/if}
      {@render more(ref, l.name)}
    </span>
  </div>
  {#if opened === ref}
    <div class="set">
      <span class="tools">
        {@render moving(ref, l.name)}
        {@render ib('pencil', T('Zmień nazwę'), l.name, () => (renaming = ref))}
        {#if !l.released && l.status === 'ready'}{@render ib('palette', T('Styl'), l.name, () => ((layerTab.id = 'style'), openGml(l)))}{/if}
        {#if !l.released && l.status !== 'error'}
          <button
            class="ib"
            title={why ?? T('Zwolnij z pamięci: warstwa znika z mapy, zostaje na liście z ustawieniami i zmianami')}
            aria-label={T('Zwolnij z pamięci: {0}', l.name)}
            disabled={!!why}
            onclick={() => releaseLayer(l)}
          >
            <Icon name="release" size={15} />
          </button>
        {/if}
        {@render ib('trash', T('Usuń warstwę'), l.name, () => removeLayer(l))}
      </span>
      {@render opacity(l.opacity, l.name, (v) => (l.opacity = v), () => persistLayer(l))}
    </div>
  {/if}
{/snippet}

{#snippet legendOf(l: GmlLayer)}
  {#each Object.entries(l.styles) as [c, s] (c)}
    {@const list = legend(s)}
    {#if list && !l.released}
      <ul class="legend" aria-label={T('Legenda: {0}', l.name)}>
        {#each list.slice(0, 40) as x, i (i)}
          <li>
            <label>
              <input type="checkbox" checked={x.on} onchange={() => setLayerStyle(l, c, { ...s, classes: s.classes.map((y, k) => (k === i ? { ...y, on: !y.on } : y)) })} />
              <Swatch symbol={x.symbol} kind={geomKind(l, c)} size={15} /> {x.label}
            </label>
          </li>
        {/each}
        {#if list.length > 40}<li>{T('…i {0} kolejnych.', list.length - 40)}</li>{/if}
      </ul>
    {/if}
    {#if s.chart?.on && s.chart.parts.length && !l.released}
      <ul class="legend" aria-label={T('Legenda wykresu: {0}', l.name)}>
        {#each s.chart.parts as p, i (i)}<li class="row"><span class="part" style:background={p.color}></span> {p.label}</li>{/each}
      </ul>
    {/if}
  {/each}
{/snippet}

{#snippet dates(s: WmsService)}
  {#await import('./TimeSlider.svelte') then { default: TimeSlider }}<TimeSlider service={s} value={timeOf(s)} onchange={(at) => (ui.times[s.id] = at)} />{/await}
{/snippet}

{#snippet serviceRow(o: OverlayEntry, s: WmsService, ref: string)}
  {@const st = statusText(o.id)}
  {@const wms = (s.kind ?? 'wms') === 'wms'}
  {@const many = wms && (s.layers.trim() === '*' || partNames(s).length > 1)}
  <div class="line">
    {@render grip(ref, s.label)}
    {#if many}
      <button class="ib fold" class:closed={!o.open} aria-label={T('{0} warstwy: {1}', o.open ? T('Zwiń') : T('Rozwiń'), s.label)} title={T('Warstwy składowe')} aria-expanded={!!o.open} onclick={() => (o.open = !o.open)}>
        <Icon name="chevronDown" size={14} />
      </button>
    {/if}
    <input type="checkbox" aria-label={T('Widoczna: {0}', s.label)} bind:checked={o.visible} disabled={!!whyUnavailable(s)} />
    {#if renaming === ref}{@render nameBox(ref, s.label, T('Nazwa warstwy'))}{:else}<div class="txt">
      <button class="txt" title={hasTable(s) ? T('Pokaż tabelę obiektów w widoku') : T('Ustawienia warstwy')} onclick={() => (hasTable(s) ? openTable(`ov:${o.id}`) : toggleOpened(ref))}>
        <span class="name">
          {#if s.color && (!s.tileStyle || s.tileStyle.off)}<span class="swatch" style:background={s.color}></span>{/if}{s.label}
        </span>
        <span class="sub">{KIND_LABEL[s.kind ?? 'wms']}{s.user ? ' ' + T('· dodana') : ''}</span>
      </button>
      {#if st}<span class="sub" class:err={st.tone === 'error'} role={st.tone === 'error' ? 'status' : undefined}>{st.text}</span>{/if}
      {#if st?.tone === 'error' && !layerStatus[o.id]?.own}
        <button
          class="link"
          onclick={() => {
            netLog.service = s.label
            showNetLog()
          }}>{T('Szczegóły w debugerze')}</button
        >
      {/if}
    </div>{/if}
    <span class="tools">
      {#if (s.kind ?? 'wms') !== 'xyz'}
        {@render ib('fit', zooming === s.id ? T('Odczytuję zasięg') : T('Przybliż do'), s.label, () => zoomService(s), zooming === s.id)}
      {/if}
      {@render more(ref, s.label)}
    </span>
  </div>
  {#if many && o.open}
    <div class="set">{#await import('./WmsParts.svelte') then { default: WmsParts }}<WmsParts entry={o} service={s} />{/await}</div>
  {/if}
  {#if opened === ref}
    <div class="set">
      <span class="tools">
        {@render moving(ref, s.label)}
        {@render ib('pencil', T('Zmień nazwę'), s.label, () => (renaming = ref))}
        {@render ib('info', T('O usłudze: co potrafi i kto ją prowadzi'), s.label, () => ((catalog.prefill = { url: s.url, kind: s.kind ?? 'wms', name: s.label, about: true }), (catalog.tab = 'url')))}
        {@render ib('x', T('Usuń z mapy'), s.label, () => removeOverlay(o.id))}
      </span>
      {@render opacity(o.opacity, s.label, (v) => (o.opacity = v))}
      {#if s.time}{@render dates(s)}{/if}
      {#if wms && !many}{#await import('./WmsParts.svelte') then { default: WmsParts }}<WmsParts entry={o} service={s} />{/await}{/if}
      {#if !s.noInfo && (wms || hasTable(s))}
        <label class="sub crs" title={T('Wyłącz, gdy ta warstwa przeszkadza przy klikaniu narzędziem „Atrybuty”')}>
          <input type="checkbox" checked={!o.noInfo} onchange={() => (o.noInfo = !o.noInfo)} /> {T('Informacje o obiektach po kliknięciu')}
        </label>
      {/if}
      {#if wms && !s.noInfo && !o.noInfo}{#await import('./InfoFormat.svelte') then { default: InfoFormat }}<InfoFormat entry={o} service={s} />{/await}{/if}
      {#if s.kind === 'wfs' || s.kind === 'oapif'}{#await import('./ServiceLoad.svelte') then { default: ServiceLoad }}<ServiceLoad entry={o} service={s} />{/await}{/if}
      {#if s.tileStyle}{#await import('./TileStyle.svelte') then { default: TileStyle }}<TileStyle service={s} />{/await}{/if}
      {#if s.user}{#await import('./ServiceLogin.svelte') then { default: ServiceLogin }}<ServiceLogin url={s.url} />{/await}{/if}
      {#if s.user && s.kind === 'wfs'}
        <label class="sub crs" title={T('Kolejność osi w zapytaniu i odpowiedzi WFS; zmień, gdy obiekty lądują w złym miejscu albo ich nie ma')}>
          {T('Osie')}
          <select value={s.axis ?? 'auto'} onchange={(e) => (s.axis = e.currentTarget.value as 'auto' | 'en' | 'ne')} aria-label={T('Kolejność osi: {0}', s.label)}>
            <option value="auto">{T('automatycznie')}</option>
            <option value="en">{T('wschód, północ (X, Y w GIS)')}</option>
            <option value="ne">{T('północ, wschód (EPSG)')}</option>
          </select>
        </label>
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet rasterRow(l: RasterLayer, ref: string)}
  <div class="line">
    {@render grip(ref, l.name)}
    <input type="checkbox" aria-label={T('Widoczny: {0}', l.name)} bind:checked={l.visible} onchange={persistRaster} />
    {#if renaming === ref}{@render nameBox(ref, l.name, T('Nazwa warstwy'))}{:else}
      <button class="txt" title={T('Pokaż styl i operacje')} onclick={() => openRaster(l)}>
        <span class="name">{l.name}</span>
        <span class="sub">{describe(l)}</span>
      </button>
    {/if}
    <span class="tools">
      {@render ib('fit', T('Przybliż do'), l.name, () => fitTo(l.extent, l.crs))}
      {@render more(ref, l.name)}
    </span>
  </div>
  {#if opened === ref}
    <div class="set">
      <span class="tools">
        {@render moving(ref, l.name)}
        {@render ib('pencil', T('Zmień nazwę'), l.name, () => (renaming = ref))}
        {@render ib('x', T('Usuń z mapy'), l.name, () => removeRaster(l))}
      </span>
      {@render opacity(l.opacity, l.name, (v) => (l.opacity = v), persistRaster)}
    </div>
  {/if}
{/snippet}

{#snippet pointsRow(ref: string)}
  <div class="line">
    {@render grip(ref, T('Punkty projektu'))}
    <input type="checkbox" aria-label={T('Widoczna: Punkty projektu')} bind:checked={ui.pointsVisible} />
    <button class="txt" title={T('Pokaż tabelę punktów')} onclick={() => openTable('points')}>
      <span class="name">{T('Punkty projektu')}</span>
      <span class="sub">{T('{0} pkt · ze szkicem obliczenia', project.points.length.toLocaleString(LOCALE))}</span>
    </button>
    <span class="tools">{@render more(ref, T('Punkty projektu'))}</span>
  </div>
  {#if opened === ref}
    <div class="set"><span class="tools">{@render moving(ref, T('Punkty projektu'))}</span></div>
  {/if}
{/snippet}

{#snippet groupRow(n: TreeNode)}
  {@const name = n.name ?? T('Grupa')}
  <div class="line">
    {@render grip(n.ref, name)}
    <button class="ib fold" class:closed={n.open === false} aria-label={T('{0} grupę: {1}', n.open === false ? T('Rozwiń') : T('Zwiń'), name)} aria-expanded={n.open !== false} onclick={() => (n.open = n.open === false)}>
      <Icon name="chevronDown" size={14} />
    </button>
    <input type="checkbox" aria-label={T('Widoczna grupa: {0}', name)} checked={n.visible !== false} onchange={() => (n.visible = n.visible === false)} />
    {#if renaming === n.ref}
      {@render nameBox(n.ref, name, T('Nazwa grupy'))}
    {:else}
      <button class="txt" title={T('Ustawienia grupy')} onclick={() => toggleOpened(n.ref)} ondblclick={() => (renaming = n.ref)}>
        <span class="name">{name}</span>
      </button>
    {/if}
    <span class="tools">{@render more(n.ref, name)}</span>
  </div>
  {#if opened === n.ref}
    <div class="set">
      <span class="tools">
        {@render moving(n.ref, name)}
        {@render ib('pencil', T('Zmień nazwę'), name, () => (renaming = n.ref))}
        {@render ib('x', T('Rozwiąż grupę (warstwy zostają)'), name, () => ungroup(n.ref))}
      </span>
    </div>
  {/if}
{/snippet}

{#snippet branch(nodes: TreeNode[], off: boolean)}
  {#each nodes as n (n.ref)}
    {@const file = files.get(n.ref)}
    {@const entry = services.get(n.ref)}
    {@const service = entry && serviceOf(entry.id)}
    {@const grid = grids.get(n.ref)}
    {#if n.items || file || service || grid || n.ref === 'p'}
      <li class:group={!!n.items} class:off class:dragged={drag?.ref === n.ref}>
        <div
          class="node"
          data-ref={n.ref}
          role="presentation"
          oncontextmenu={(e) => menuFor(e, () => treeMenu(n), n.name ?? file?.name ?? service?.label ?? grid?.name ?? T('Punkty projektu'))}
          class:active={isActive(n.ref)}
          class:released={file?.released}
          class:before={drag?.target === n.ref && drag.place === 'before'}
          class:after={drag?.target === n.ref && drag.place === 'after'}
          class:into={drag?.target === n.ref && drag.place === 'in'}
        >
          {#if n.items}{@render groupRow(n)}
          {:else if file}{@render fileRow(file, n.ref)}{@render legendOf(file)}
          {:else if entry && service}{@render serviceRow(entry, service, n.ref)}
          {:else if grid}{@render rasterRow(grid, n.ref)}
          {:else}{@render pointsRow(n.ref)}{/if}
        </div>
        {#if n.items && n.open !== false}
          <ul transition:grow>
            {@render branch(n.items, off || n.visible === false)}
            {#if !n.items.length}<li class="empty">{T('Pusta. Przeciągnij tu warstwę za uchwyt.')}</li>{/if}
          </ul>
        {/if}
      </li>
    {/if}
  {/each}
{/snippet}

<section class="layers" aria-label={T('Warstwy mapy')}>
  <div class="row">
    <button class="add" aria-label={T('Dodaj plik')} title={T('Warstwy (GML, Shapefile, DXF, DWG, GeoPackage…), rastry (GeoTIFF, EVR, ASCII), chmury punktów (LAS, LAZ, E57, PLY) i modele 3D (OBJ, glTF): program sam rozpozna format. W przeglądarce zaznacz razem pliki towarzyszące (DBF, PRJ, MTL, tekstury).')} onclick={() => addFiles()}><Icon name="upload" size={15} /> {T('Dodaj plik')}</button>
    <button class="add" aria-label={T('Utwórz plik')} title={T('Nowa, pusta warstwa do rysowania: nazwa, rodzaj geometrii, pola i format zapisu')} aria-haspopup="dialog" onclick={() => (newLayer.open = true)}><Icon name="pencil" size={15} /> {T('Utwórz plik')}</button>
    <button class="add" aria-label={T('Dodaj usługę')} title={T('Usługi WMS, WMTS, WFS i inne: z katalogu albo z adresu')} onclick={() => (catalog.tab = 'catalog')} aria-haspopup="dialog"><Icon name="globe" size={15} /> {T('Usługa')}</button>
    <button class="add" onclick={() => newGroup()}><Icon name="folder" size={15} /> {T('Nowa grupa')}</button>
  </div>

  <div class="bands" bind:this={bands} class:dragging={!!drag}>
    <details class="views" bind:open={viewsOpen}>
      <summary>{T('Widoki')}{#if project.views.length}<span class="count">{project.views.length}</span>{/if}</summary>
      {#if viewsOpen}{#await import('./ViewsPanel.svelte') then { default: ViewsPanel }}<ViewsPanel />{/await}{/if}
    </details>
    {#if rasters.loading}<p class="sub" role="status">{T('Wczytywanie: {0}…', rasters.loading)}</p>{/if}
    <ul class="tree">{@render branch(ui.tree, false)}</ul>

    <section aria-labelledby="band-base">
      <h3 id="band-base">{T('Podkład')}</h3>
      <select bind:value={ui.basemap} aria-labelledby="band-base">
        {#each grouped(choices.filter((s) => !s.user)) as [group, list] (group)}
          <optgroup label={group}>
            {#each list as b (b.id)}<option value={b.id} disabled={!!whyUnavailable(b)}>{b.label}</option>{/each}
          </optgroup>
        {/each}
        {#if userBase.length}
          <optgroup label={T('Dodane usługi')}>
            {#each userBase as b (b.id)}<option value={b.id} disabled={!!whyUnavailable(b)}>{b.label}</option>{/each}
          </optgroup>
        {/if}
        <option value="none">{T('Bez podkładu')}</option>
      </select>
      {#if serviceOf(ui.basemap)?.time}{@render dates(serviceOf(ui.basemap)!)}{/if}
      {#if baseStatus}<p class="sub" class:err={baseStatus.tone === 'error'}>{baseStatus.text}</p>{/if}
    </section>
  </div>
</section>

<style>
  .layers {
    display: grid;
    grid-template-rows: auto 1fr;
    gap: 8px;
    min-height: 0;
    color: var(--ink);
    font-size: 0.85rem;
  }
  .bands {
    display: grid;
    align-content: start;
    gap: 12px;
    min-height: 0;
    overflow-x: hidden;
    overflow-y: auto;
    margin: 0 -4px;
    padding: 2px 4px;
  }
  .bands > section {
    display: grid;
    min-width: 0;
    gap: 6px;
    padding-top: 10px;
    border-top: 1px solid var(--field-edge);
  }
  .views summary {
    cursor: pointer;
    font-size: 0.8rem;
    font-weight: 600;
  }
  .views[open] summary {
    margin-bottom: 8px;
  }
  .count {
    margin-left: 6px;
    padding: 0 6px;
    border-radius: 8px;
    background: var(--field-edge);
    font-size: 0.7rem;
  }
  h3 {
    margin: 0;
    font-size: 0.72rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink-soft);
  }
  ul {
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .legend {
    gap: 2px;
    margin: 4px 0 2px 26px;
    font-size: 0.76rem;
  }
  .legend .row,
  .legend label {
    display: flex;
    align-items: center;
    gap: 5px;
    overflow-wrap: anywhere;
  }
  .part {
    flex: none;
    width: 13px;
    height: 13px;
    border-radius: 3px;
  }
  .legend input {
    flex: none;
    width: 13px;
    height: 13px;
    margin: 0;
    accent-color: var(--accent);
  }
  /* Gałęzie grupy: wcięcie z linią. */
  .tree ul {
    margin: 4px 0 0 9px;
    padding-left: 9px;
    border-left: 1px solid var(--field-edge);
  }
  li {
    min-width: 0;
  }
  .node {
    position: relative;
    padding: 5px 5px 5px 3px;
    border-radius: 10px;
    border: 1px solid var(--field-edge);
    background: var(--field-bg);
  }
  .group > .node {
    background: none;
    border-color: transparent;
  }
  .node.active {
    border-color: var(--accent);
  }
  /* Zwolniona z pamięci: przygaszona nazwa, przerywana ramka. */
  .node.released {
    border-style: dashed;
  }
  .node.released .name,
  .off .name {
    color: var(--ink-soft);
  }
  .dragged > .node {
    opacity: 0.45;
  }
  .dragging {
    user-select: none;
  }
  /* Miejsce upuszczenia. */
  .node.before::before,
  .node.after::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    height: 3px;
    border-radius: 2px;
    background: var(--accent);
  }
  .node.before::before {
    top: -4px;
  }
  .node.after::after {
    bottom: -4px;
  }
  .node.into {
    border-color: var(--accent);
    border-style: dashed;
  }
  .line {
    display: flex;
    align-items: flex-start;
    gap: 6px;
  }
  .line > input[type='checkbox'] {
    flex: none;
    width: 16px;
    height: 16px;
    margin: 2px 0 0;
    accent-color: var(--accent);
  }
  .grip {
    flex: none;
    padding: 3px 0;
    color: var(--ink-soft);
    cursor: grab;
    touch-action: none;
  }
  .dragging,
  .dragging .grip {
    cursor: grabbing;
  }
  .fold {
    flex: none;
    width: 20px;
    height: 20px;
  }
  .fold :global(svg) {
    transition: transform var(--motion-fast) var(--ease-out);
  }
  .fold.closed :global(svg) {
    transform: rotate(-90deg);
  }
  .rename {
    flex: 1;
    min-width: 0;
    padding: 1px 6px;
    font-size: 0.85rem;
  }
  .set {
    display: grid;
    gap: 6px;
    margin: 6px 4px 2px 20px;
    padding-top: 6px;
    border-top: 1px solid var(--field-edge);
  }
  .txt {
    flex: 1;
    display: grid;
    gap: 2px;
    min-width: 0;
    padding: 0;
    border: none;
    background: none;
    text-align: left;
    font-weight: 400;
    white-space: normal;
  }
  button.txt:hover:not(:disabled) {
    background: none;
    text-decoration: underline;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .swatch {
    flex: none;
    width: 10px;
    height: 10px;
    border-radius: 3px;
    border: 1px solid rgb(0 0 0 / 0.4);
  }
  .sub {
    margin: 0;
    font-size: 0.76rem;
    color: var(--ink-soft);
  }
  .sub.err {
    color: var(--danger);
  }
  .tools {
    display: flex;
    flex: none;
  }
  .tools .ib {
    width: 26px;
    height: 26px;
  }
  .opacity {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.74rem;
    color: var(--ink-soft);
  }
  .opacity input {
    flex: 1;
    width: auto;
    min-width: 40px;
    padding: 0;
    border: none;
    background: none;
    accent-color: var(--accent);
  }
  .opacity output {
    width: 3.2em;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .crs {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .crs input {
    flex: none;
    width: 15px;
    height: 15px;
    margin: 0;
    accent-color: var(--accent);
  }
  .crs select {
    width: auto;
    padding: 1px 4px;
    font-size: 0.76rem;
  }
  .empty {
    margin: 0;
    font-size: 0.8rem;
    color: var(--ink-soft);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .add {
    justify-self: start;
    padding: 5px 8px;
    gap: 5px;
    border-radius: 10px;
    border-color: var(--control-edge);
    background: var(--surface);
    font-size: 0.8rem;
    white-space: normal;
    text-align: left;
  }
  select {
    font-size: 0.85rem;
  }
  .link {
    justify-self: start;
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font-size: 0.78rem;
    text-decoration: underline;
    cursor: pointer;
  }
  /* Palec: większy uchwyt i przyciski nie ściskają nazwy. */
  :global(.touch) .grip {
    padding: 8px 6px 8px 2px;
  }
</style>
