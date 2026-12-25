<script lang="ts">
  // Edytor wydruków: podgląd arkusza (ten sam SVG, który trafia do PDF), elementy przesuwane myszą,
  // właściwości zaznaczonego elementu, seria arkuszy i zapis.
  import { onMount, untrack } from 'svelte'
  import { LOCALE, T } from '../i18n'
  import Icon from '../Icon.svelte'
  import type { IconName } from '../icons'
  import { engine } from '../gml-engine'
  import { findLayer } from '../gml.svelte'
  import { notify, project } from '../project.svelte'
  import { section } from '../section/section.svelte'
  import { POLAND } from '../poland'
  import { layerChoices, keyOf } from '../tools.svelte'
  import { workspace } from '../workspace.svelte'
  import { DPIS, fromTemplate, IMAGE, ITEM_NAMES, MAX_IMAGE, newId, newItem, PAPERS, SCALES, TEMPLATES, type Item, type ItemType, type Layout, type Template } from './layout'
  import { prints } from './open.svelte'
  import { compositions } from '../views.svelte'
  import { fitScale, layoutData, layoutExtras, legendEntries, loadFonts, PREVIEW_DPI, printLayout, savePdf, settleMaps, sheetsOf, shotsFor, turned, viewOf } from './print.svelte'
  import { drawLegend, drawPage, mainMap, pagesOf, placed, turnOf, type Data, type Page, type Sheet, type Shot } from './sheet'
  import type { ShotResult } from './shot.svelte'

  let templates = $state.raw<Template[]>(TEMPLATES)
  if (POLAND) import('../pl/layouts').then((m) => (templates = [...TEMPLATES.slice(0, -1), ...m.TEMPLATES, ...TEMPLATES.slice(-1)]))

  const layout = $derived(project.layouts.find((l) => l.id === prints.layout) ?? null)
  let picked = $state('')
  const item = $derived(layout?.items.find((i) => i.id === picked) ?? null)
  let creating = $state(false)
  let paper = $state(0)
  let landscape = $state(true)
  let dialog = $state<HTMLDialogElement>()

  onMount(() => {
    dialog?.showModal()
    if (!layout) prints.layout = project.layouts[0]?.id ?? ''
    creating = !project.layouts.length
    loadFonts().then(() => (ready = true), (e) => notify(String(e), 'error'))
    return () => job?.abort()
  })
  const close = () => (prints.open = false)

  function create(t: Template) {
    const [, a, b] = PAPERS[paper]
    const wide = landscape && t.landscape !== false
    const l = fromTemplate(t, wide ? b : a, wide ? a : b)
    const same = project.layouts.filter((x) => x.name === l.name || x.name.startsWith(`${l.name} (`)).length
    if (same) l.name = `${l.name} (${same + 1})`
    settleMaps(l)
    project.layouts.push(l)
    prints.layout = l.id
    creating = false
    picked = ''
    page = 0
  }
  function remove() {
    if (!layout || !confirm(T('Usunąć wydruk „{0}”?', layout.name))) return
    project.layouts = project.layouts.filter((l) => l !== layout)
    prints.layout = project.layouts[0]?.id ?? ''
    creating = !project.layouts.length
  }
  function duplicate() {
    if (!layout) return
    const c = $state.snapshot(layout) as Layout
    c.id = newId()
    c.name = T('{0} (kopia)', c.name)
    project.layouts.push(c)
    prints.layout = c.id
  }

  // --- Podgląd ---

  let ready = $state(false)
  let page = $state(0)
  let sheets = $state.raw<Sheet[]>([{ vars: {} }])
  let data = $state.raw<Data | null>(null)
  let pages = $state.raw<Page[]>([])
  let shots = $state.raw<Record<string, Shot>>({})
  let missing = $state.raw<string[]>([])
  let error = $state('')
  let drawing = $state(false)
  const cache = new Map<string, Promise<ShotResult>>()

  // Seria i dane zależą od ustawień, a nie od położenia elementów, więc liczą się osobno.
  const seriesKey = $derived(layout ? JSON.stringify([layout.id, layout.series, layout.items.find((i) => i.type === 'map')]) : '')
  $effect(() => {
    void seriesKey
    const l = layout
    if (!l || !ready) return
    let stale = false
    const t = setTimeout(async () => {
      try {
        const s = await untrack(() => sheetsOf(l))
        if (!stale) [sheets, error] = [s, '']
      } catch (e) {
        if (!stale) [sheets, error] = [[{ vars: {} }], e instanceof Error ? e.message : String(e)]
      }
    }, 150)
    return () => {
      stale = true
      clearTimeout(t)
    }
  })
  $effect(() => {
    const l = layout
    if (!l || !ready) return
    untrack(() => settleMaps(l))
    data = { ...layoutData(l), ...untrack(() => extras) }
  })
  // Wykresy i przekroje liczą się osobno, bo pytają silnik; położenie elementu ich nie zmienia.
  let extras = $state.raw<Pick<Data, 'charts' | 'sections'>>({})
  const extrasKey = $derived(layout ? JSON.stringify(layout.items.flatMap((i) => (i.type === 'chart' ? [[i.id, i.layer, i.field, i.value]] : i.type === 'section' ? [[i.id, i.w, i.h, i.at, i.crs, i.hor, i.ver, i.near, i.step, i.skip]] : []))) : '')
  $effect(() => {
    const [key, l] = [extrasKey, layout]
    if (!l || !ready || key === '[]') return
    let stale = false
    const t = setTimeout(async () => {
      const r = await untrack(() => layoutExtras(l))
      if (stale) return
      extras = r
      if (data) data = { ...data, ...r }
    }, 200)
    return () => {
      stale = true
      clearTimeout(t)
    }
  })
  $effect(() => {
    if (layout && data) pages = pagesOf(layout, sheets, data)
  })
  const at = $derived(Math.min(page, Math.max(0, pages.length - 1)))

  const mapsKey = $derived(layout ? JSON.stringify(layout.items.filter((i) => i.type === 'map').map((i) => [i.id, i.w, i.h, i.type === 'map' && [i.center, i.scale, i.turn]])) : '')
  $effect(() => {
    void mapsKey
    const [l, p] = [layout, pages[at]]
    if (!l || !p) return
    let stale = false
    const abort = new AbortController()
    const t = setTimeout(async () => {
      drawing = true
      try {
        const r = await untrack(() => shotsFor(l, p, PREVIEW_DPI, cache, abort.signal))
        if (!stale) [shots, missing] = [r.shots, r.missing]
      } catch (e) {
        if (!stale) error = e instanceof Error ? e.message : String(e)
      } finally {
        if (!stale) drawing = false
      }
    }, 300)
    return () => {
      stale = true
      clearTimeout(t)
      abort.abort()
    }
  })
  // Treść z `esc` w `sheet.ts`: żaden tekst użytkownika ani z pliku nie staje się znacznikiem.
  const svg = $derived(layout && data && pages.length ? drawPage(layout, pages, at, data, shots) : '')
  const lost = $derived(item?.type === 'legend' && data ? drawLegend(item, data)[1] : 0)

  // --- Przesuwanie i rozmiar ---

  let sheetEl = $state<HTMLDivElement>()
  let area = $state({ w: 800, h: 600 })
  /** Piksele ekranu na milimetr: cały arkusz mieści się w podglądzie. */
  const zoom = $derived(layout ? Math.max(0.3, Math.min((area.w - 40) / layout.width, (area.h - 40) / layout.height)) : 1)
  let panning = $state(false)
  type Drag = { x: number; y: number; from: Item; edge: string; center?: [number, number]; scale?: number }
  let drag: Drag | null = null
  const snap = (v: number) => Math.round(v)

  function start(e: PointerEvent, i: Item, edge = '') {
    if (e.button) return
    e.preventDefault()
    e.stopPropagation()
    picked = i.id
    const main = layout && i.type === 'map' ? placed(layout, i, { vars: {} }) : undefined
    drag = { x: e.clientX, y: e.clientY, from: $state.snapshot(i) as Item, edge, center: main?.center, scale: main?.scale }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  function move(e: PointerEvent) {
    if (!drag || !item) return
    const [dx, dy] = [(e.clientX - drag.x) / zoom, (e.clientY - drag.y) / zoom]
    const f = drag.from
    if (panning && item.type === 'map' && !drag.edge && drag.center) {
      const k = drag.scale! / 1000
      const [c, s] = [Math.cos(turnOf(item)), Math.sin(turnOf(item))]
      item.center = [drag.center[0] - (dx * c + dy * s) * k, drag.center[1] - (dx * s - dy * c) * k]
      return
    }
    const edge = drag.edge
    if (!edge) {
      item.x = snap(f.x + dx)
      item.y = snap(f.y + dy)
      return
    }
    if (edge.includes('e')) item.w = Math.max(4, snap(f.x + f.w + dx) - f.x)
    if (edge.includes('s')) item.h = Math.max(4, snap(f.y + f.h + dy) - f.y)
    if (edge.includes('w')) {
      item.x = Math.min(snap(f.x + dx), f.x + f.w - 4)
      item.w = f.x + f.w - item.x
    }
    if (edge.includes('n')) {
      item.y = Math.min(snap(f.y + dy), f.y + f.h - 4)
      item.h = f.y + f.h - item.y
    }
  }
  const stop = () => (drag = null)
  function key(e: KeyboardEvent, i: Item) {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (d) {
      const step = e.shiftKey ? 10 : 1
      picked = i.id
      i.x += d[0] * step
      i.y += d[1] * step
    } else if (e.key === 'Delete' || e.key === 'Backspace') drop(i)
    else if (e.key === 'Enter' || e.key === ' ') picked = i.id
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  // --- Elementy ---

  const ICONS: Record<ItemType, IconName> = { map: 'map', text: 'pencil', legend: 'list', scalebar: 'ruler', north: 'arrowUp', table: 'table', points: 'point', report: 'report', chart: 'sigma', section: 'mountain', image: 'file', frame: 'panel' }
  function add(type: ItemType) {
    if (!layout) return
    const i = newItem(type, 20 + (layout.items.length % 5) * 5, 20 + (layout.items.length % 5) * 5)
    layout.items.push(i)
    settleMaps(layout)
    picked = i.id
    if (type === 'image') pickImage()
    if (type === 'section') takeSection()
    if (type === 'chart' && layers.length === 1) chartLayer(keyOf(layers[0].ref))
  }
  /** Oś i ustawienia z okna „Przekrój”. */
  function takeSection() {
    const target = item
    if (target?.type !== 'section') return
    if (section.at.length < 2) return notify(T('Narysuj linię w oknie „Przekrój” i weź ją do wydruku.'), 'error')
    const s = $state.snapshot(section)
    Object.assign(target, { at: s.at, names: s.names, crs: s.crs, hor: Number(s.h) || 0, ver: Number(s.v) || 0, near: Number(s.near) || 0, step: Number(s.step) || 0, skip: s.skip })
  }
  const cutOff = $derived.by(() => {
    const d = item?.type === 'section' ? extras.sections?.[item.id] : undefined
    return typeof d === 'object' && item && (d.w > item.w + 0.5 || d.h > item.h + 0.5) ? d : null
  })
  let fields = $state.raw<{ keys: string[]; kinds: string[] }>({ keys: [], kinds: [] })
  $effect(() => {
    const key = item?.type === 'chart' ? item.layer : ''
    const [id, cls = ''] = key.split('\n')
    const l = key ? findLayer(id) : undefined
    if (!l) return void (fields = { keys: [], kinds: [] })
    engine.fields(l.doc, cls).then((f) => (fields = f), () => {})
  })
  function chartLayer(key: string) {
    if (item?.type === 'chart') Object.assign(item, { layer: key, field: '', value: '', unit: '' })
  }
  function chartValue(v: string) {
    if (item?.type === 'chart') Object.assign(item, { value: v, unit: v === '$area' ? 'm²' : v === '$length' ? 'm' : '' })
  }
  function drop(i: Item) {
    if (!layout) return
    layout.items = layout.items.filter((x) => x.id !== i.id)
    if (picked === i.id) picked = ''
  }
  function raise(i: Item, by: number) {
    if (!layout) return
    const from = layout.items.findIndex((x) => x.id === i.id)
    const to = Math.min(layout.items.length - 1, Math.max(0, from + by))
    const list = [...layout.items]
    list.splice(to, 0, ...list.splice(from, 1))
    layout.items = list
  }
  function pickImage() {
    const target = item
    if (target?.type !== 'image') return
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/png,image/jpeg'
    input.onchange = () => {
      const f = input.files?.[0]
      if (!f) return
      const r = new FileReader()
      r.onload = () => {
        const text = String(r.result)
        if (text.length > MAX_IMAGE) return notify(T('Obraz jest za duży: najwyżej {0} kB.', 500), 'error')
        if (!IMAGE.test(text)) return notify(T('Tylko obrazy PNG i JPEG.'), 'error')
        const image = new Image()
        image.onload = () => {
          target.h = Math.max(4, Math.round((target.w * image.height) / image.width))
          target.data = text
        }
        image.src = text
      }
      r.readAsDataURL(f)
    }
    input.click()
  }
  /** Mapa jak na ekranie: środek i skala, w której mieści się widok. */
  function fromScreen() {
    const [v, e] = [workspace.map?.viewState(), workspace.map?.viewExtent().extent]
    if (item?.type !== 'map' || !v || !e) return
    item.center = [v.center[0], v.center[1]]
    item.crs = project.crs
    item.scale = fitScale(...turned(e[2] - e[0], e[3] - e[1], turnOf(item)), item)
  }

  const layers = $derived(layout ? layerChoices('any').filter((c) => c.ref.layer !== 'punkty') : [])
  const vars = $derived(['tytul', 'projekt', 'uklad', 'skala', 'data', 'arkusz', 'arkuszy', 'nazwa', 'zrodla'])
  const attributes = $derived(sheets[0] ? Object.keys(sheets[0].vars).filter((k) => k !== 'nazwa') : [])
  const number = (text: string) => Number(text.replace(/\s/g, '').replace(',', '.').replace(/^1:/, ''))

  function setPaper(k: number, wide: boolean) {
    if (!layout) return
    const [, a, b] = PAPERS[k]
    layout.width = wide ? b : a
    layout.height = wide ? a : b
  }
  const paperOf = $derived(layout ? PAPERS.findIndex(([, a, b]) => Math.min(layout.width, layout.height) === a && Math.max(layout.width, layout.height) === b) : -1)

  // --- Zapis ---

  let job = $state.raw<AbortController | null>(null)
  let progress = $state('')
  async function output(how: 'pdf' | 'print') {
    if (!layout || job) return
    const abort = new AbortController()
    job = abort
    try {
      const o = { signal: abort.signal, onprogress: (p: number, n: number) => (progress = T('strona {0} z {1}', p, n)) }
      const l = $state.snapshot(layout) as Layout
      await (how === 'pdf' ? savePdf(l, o) : printLayout(l, o))
    } catch (e) {
      if (!abort.signal.aborted) notify(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      job = null
      progress = ''
    }
  }
</script>

{#snippet composition(none: string)}
  {#if compositions().length && (item?.type === 'map' || item?.type === 'legend')}
    <label class="f"><span>{T('Warstwy')}</span>
      <select value={item.view ?? ''} onchange={(e) => (item?.type === 'map' || item?.type === 'legend') && (item.view = e.currentTarget.value || undefined)}>
        <option value="">{none}</option>
        {#each compositions() as v (v.id)}<option value={v.id}>{v.name}</option>{/each}
      </select>
    </label>
  {/if}
{/snippet}

{#snippet field(label: string, value: number, set: (v: number) => void, step = 1)}
  <label class="f"><span>{label}</span><input type="number" {step} value={Math.round(value * 100) / 100} onchange={(e) => Number.isFinite(e.currentTarget.valueAsNumber) && set(e.currentTarget.valueAsNumber)} /></label>
{/snippet}

<dialog bind:this={dialog} class="prints" aria-label={T('Wydruki')} onclose={close} oncancel={(e) => job && e.preventDefault()}>
  <header>
    <strong>{T('Wydruki')}</strong>
    {#if project.layouts.length}
      <select aria-label={T('Wydruk')} value={prints.layout} onchange={(e) => ((prints.layout = e.currentTarget.value), (picked = ''), (page = 0), (creating = false))}>
        {#each project.layouts as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
      </select>
    {/if}
    <button onclick={() => (creating = true)}><Icon name="plus" size={16} /> {T('Nowy')}</button>
    {#if layout && !creating}
      <button title={T('Kopia wydruku')} aria-label={T('Kopia wydruku')} onclick={duplicate}><Icon name="copy" size={16} /></button>
      <button title={T('Usuń wydruk')} aria-label={T('Usuń wydruk')} onclick={remove}><Icon name="trash" size={16} /></button>
    {/if}
    <span class="gap"></span>
    {#if job}
      <span class="hint" role="status">{progress || T('przygotowuję…')}</span>
      <button onclick={() => job?.abort()}>{T('Przerwij')}</button>
    {:else if layout && !creating}
      <button onclick={() => output('print')}><Icon name="printer" size={16} /> {T('Drukuj')}</button>
      <button class="primary" onclick={() => output('pdf')}><Icon name="download" size={16} /> {T('Zapisz PDF')}</button>
    {/if}
    <button title={T('Zamknij')} aria-label={T('Zamknij')} disabled={!!job} onclick={() => dialog?.close()}><Icon name="x" size={18} /></button>
  </header>

  {#if creating || !layout}
    <div class="new">
      <div class="row">
        <label class="f"><span>{T('Papier')}</span><select bind:value={paper}>{#each PAPERS as p, k (p[0])}<option value={k}>{p[0]}</option>{/each}</select></label>
        <label class="f"><span>{T('Układ strony')}</span><select bind:value={landscape}><option value={true}>{T('poziomo')}</option><option value={false}>{T('pionowo')}</option></select></label>
      </div>
      <div class="cards">
        {#each templates as t (t.id)}
          <button class="card" onclick={() => create(t)}><strong>{t.name}</strong><span class="hint">{t.about}</span></button>
        {/each}
      </div>
    </div>
  {:else}
    <div class="work">
      <div class="view" bind:clientWidth={area.w} bind:clientHeight={area.h} role="presentation" onpointerdown={() => (picked = '')}>
        <div class="sheet" bind:this={sheetEl} style:width={`${layout.width * zoom}px`} style:height={`${layout.height * zoom}px`}>
          <!-- eslint-disable-next-line svelte/no-at-html-tags -->
          {@html svg}
          {#if !pages[at]?.rest}
            {#each layout.items as i (i.id)}
              <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
              <div
                class="item"
                class:on={i.id === picked}
                class:pan={panning && i.id === picked && i.type === 'map'}
                role="button"
                tabindex="0"
                aria-label={`${ITEM_NAMES[i.type]}${i.type === 'text' ? `: ${i.text}` : ''}`}
                aria-pressed={i.id === picked}
                style:left={`${i.x * zoom}px`}
                style:top={`${i.y * zoom}px`}
                style:width={`${i.w * zoom}px`}
                style:height={`${i.h * zoom}px`}
                onpointerdown={(e) => start(e, i)}
                onpointermove={move}
                onpointerup={stop}
                onpointercancel={stop}
                onkeydown={(e) => key(e, i)}
              >
                {#if i.id === picked}
                  {#each ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as edge (edge)}
                    <span class="grip {edge}" role="presentation" onpointerdown={(e) => start(e, i, edge)} onpointermove={move} onpointerup={stop}></span>
                  {/each}
                {/if}
              </div>
            {/each}
          {/if}
        </div>
        {#if drawing}<span class="busy hint">{T('rysuję mapę…')}</span>{/if}
      </div>

      <aside>
        {#if pages.length > 1}
          <div class="row pager">
            <button aria-label={T('Poprzednia strona')} disabled={at === 0} onclick={() => (page = at - 1)}><Icon name="chevronLeft" size={16} /></button>
            <span>{T('Strona {0} z {1}', at + 1, pages.length)}</span>
            <button aria-label={T('Następna strona')} disabled={at >= pages.length - 1} onclick={() => (page = at + 1)}><Icon name="chevronRight" size={16} /></button>
          </div>
        {/if}
        {#if error}<p class="error" role="alert">{error}</p>{/if}
        {#each missing as m (m)}<p class="error">{T('Brakuje na mapie: {0}', m)}</p>{/each}

        {#if item}
          <div class="row head">
            <h3>{ITEM_NAMES[item.type]}</h3>
            <button class="mini" title={T('Wyżej')} aria-label={T('Wyżej')} onclick={() => raise(item!, 1)}><Icon name="arrowUp" size={14} /></button>
            <button class="mini" title={T('Niżej')} aria-label={T('Niżej')} onclick={() => raise(item!, -1)}><Icon name="arrowDown" size={14} /></button>
            <button class="mini" title={T('Usuń element')} aria-label={T('Usuń element')} onclick={() => drop(item!)}><Icon name="trash" size={14} /></button>
          </div>
          {#if item.type === 'map'}
            <label class="f"><span>{T('Skala 1:')}</span>
              <input list="skale" value={item.scale.toLocaleString(LOCALE)} onchange={(e) => { const v = number(e.currentTarget.value); if (item?.type === 'map' && v >= 1) item.scale = v }} />
              <datalist id="skale">{#each SCALES as s (s)}<option value={s}></option>{/each}</datalist>
            </label>
            <div class="row">
              <button onclick={fromScreen}>{T('Widok z ekranu')}</button>
              <button class:on={panning} aria-pressed={panning} onclick={() => (panning = !panning)}><Icon name="pan" size={16} /> {T('Przesuwaj mapę')}</button>
            </div>
            {@render composition(T('ekran'))}
            {@render field(T('Obrót w prawo [g]'), item.turn, (v) => item?.type === 'map' && (item.turn = Math.min(400, Math.max(-400, v))))}
            <label class="f"><span>{T('Siatka')}</span>
              <select bind:value={item.grid}><option value="cross">{T('krzyże')}</option><option value="lines">{T('linie')}</option><option value="none">{T('bez siatki')}</option></select>
            </label>
            {#if item.grid !== 'none'}
              {@render field(T('Odstęp [m], 0: co 10 cm'), item.step, (v) => item?.type === 'map' && (item.step = Math.max(0, v)))}
              <label class="chk"><input type="checkbox" bind:checked={item.coords} /> {T('współrzędne na ramce')}</label>
            {/if}
          {:else if item.type === 'text'}
            <label class="f"><span>{T('Treść')}</span><textarea rows="3" bind:value={item.text}></textarea></label>
            <div class="chips">
              {#each [...vars, ...attributes] as v (v)}<button class="mini" onclick={() => item?.type === 'text' && (item.text += `{${v}}`)}>{`{${v}}`}</button>{/each}
            </div>
            <div class="row">
              {@render field(T('Pismo [pkt]'), item.size, (v) => item?.type === 'text' && (item.size = Math.min(200, Math.max(3, v))), 0.5)}
              <label class="f"><span>{T('Wyrównanie')}</span><select bind:value={item.align}><option value="left">{T('do lewej')}</option><option value="center">{T('środek')}</option><option value="right">{T('do prawej')}</option></select></label>
            </div>
            <div class="row"><label class="chk"><input type="checkbox" bind:checked={item.bold} /> {T('pogrubienie')}</label><label class="chk"><input type="color" bind:value={item.color} /> {T('kolor')}</label></div>
          {:else if item.type === 'legend'}
            <label class="f"><span>{T('Tytuł')}</span><input bind:value={item.title} /></label>
            <div class="row">
              {@render field(T('Pismo [pkt]'), item.size, (v) => item?.type === 'legend' && (item.size = Math.min(60, Math.max(3, v))), 0.5)}
              {@render field(T('Kolumny'), item.columns, (v) => item?.type === 'legend' && (item.columns = Math.min(6, Math.max(1, Math.round(v)))))}
            </div>
            {@render composition(T('jak główna mapa'))}
            {#if lost}<p class="error">{T('Nie mieści się pozycji: {0}. Powiększ legendę, zmniejsz pismo albo dodaj kolumnę.', lost)}</p>{/if}
            <fieldset class="list">
              <legend>{T('Pozycje')}</legend>
              {#each legendEntries(viewOf(layout!, item)) as x (x.key)}
                <label class="chk"><input type="checkbox" checked={!item.hidden.includes(x.key)} onchange={(e) => { if (item?.type === 'legend') item.hidden = e.currentTarget.checked ? item.hidden.filter((k) => k !== x.key) : [...item.hidden, x.key] }} /> {#if x.head}<b>{x.label}</b>{:else}{x.label}{/if}</label>
              {:else}<span class="hint">{T('Żadna warstwa nie jest widoczna.')}</span>{/each}
            </fieldset>
          {:else if item.type === 'table'}
            {@render field(T('Kolumny'), item.columns, (v) => item?.type === 'table' && (item.columns = Math.min(12, Math.max(1, Math.round(v)))))}
            <div class="cells">
              {#each item.cells as c, k (k)}
                <div class="row">
                  <input aria-label={T('Opis pola {0}', k + 1)} placeholder={T('opis')} bind:value={c.label} />
                  <input aria-label={T('Wartość pola {0}', k + 1)} placeholder={T('wartość albo {skala}')} bind:value={c.value} />
                  <button class="mini" title={T('Usuń pole')} aria-label={T('Usuń pole {0}', k + 1)} onclick={() => item?.type === 'table' && (item.cells = item.cells.filter((_, j) => j !== k))}><Icon name="x" size={12} /></button>
                </div>
              {/each}
              <button class="mini" onclick={() => item?.type === 'table' && item.cells.push({ label: '', value: '' })}><Icon name="plus" size={14} /> {T('Dodaj pole')}</button>
            </div>
          {:else if item.type === 'points'}
            <div class="row">
              {@render field(T('Pismo [pkt]'), item.size, (v) => item?.type === 'points' && (item.size = Math.min(40, Math.max(3, v))), 0.5)}
              {@render field(T('Kolumny'), item.columns, (v) => item?.type === 'points' && (item.columns = Math.min(6, Math.max(1, Math.round(v)))))}
            </div>
            <label class="chk"><input type="checkbox" bind:checked={item.selected} /> {T('tylko zaznaczone punkty')}</label>
          {:else if item.type === 'report'}
            {@render field(T('Pismo [pkt]'), item.size, (v) => item?.type === 'report' && (item.size = Math.min(40, Math.max(3, v))), 0.5)}
          {:else if item.type === 'chart'}
            <label class="f"><span>{T('Tytuł')}</span><input bind:value={item.title} /></label>
            <label class="f"><span>{T('Warstwa')}</span>
              <select value={item.layer} onchange={(e) => chartLayer(e.currentTarget.value)}><option value="">{layers.length ? T('wybierz') : T('brak pasującej warstwy')}</option>{#each layers as c (keyOf(c.ref))}<option value={keyOf(c.ref)}>{c.label}</option>{/each}</select>
            </label>
            <label class="f"><span>{T('Grupy według pola')}</span>
              <select bind:value={item.field}><option value="">{T('wybierz')}</option>{#each fields.keys as k (k)}<option value={k}>{k}</option>{/each}</select>
            </label>
            <label class="f"><span>{T('Wartość')}</span>
              <select value={item.value} onchange={(e) => chartValue(e.currentTarget.value)}>
                <option value="">{T('liczba obiektów')}</option><option value="$area">{T('powierzchnia [m²]')}</option><option value="$length">{T('długość [m]')}</option>
                {#each fields.keys.filter((_, k) => ['int', 'real'].includes(fields.kinds[k])) as k (k)}<option value={k}>{T('suma pola {0}', k)}</option>{/each}
              </select>
            </label>
            <label class="f"><span>{T('Rodzaj')}</span><select bind:value={item.kind}><option value="bars">{T('słupki')}</option><option value="pie">{T('kołowy (udziały)')}</option></select></label>
            <div class="row">
              {@render field(T('Pismo [pkt]'), item.size, (v) => item?.type === 'chart' && (item.size = Math.min(40, Math.max(3, v))), 0.5)}
              <label class="f"><span>{T('Jednostka')}</span><input bind:value={item.unit} /></label>
            </div>
            <label class="chk"><input type="checkbox" bind:checked={item.percent} /> {T('udział w procentach')}</label>
            <label class="chk"><input type="checkbox" bind:checked={item.mapColors} /> {T('barwy jak na mapie')}</label>
            <p class="hint">{T('Grupy, które się nie mieszczą, są zebrane w pozycji „pozostałe”.')}</p>
          {:else if item.type === 'section'}
            <button onclick={takeSection}>{T('Weź linię z okna „Przekrój”')}</button>
            <div class="row">
              {@render field(T('Skala pozioma 1:'), item.hor, (v) => item?.type === 'section' && (item.hor = Math.max(0, v)))}
              {@render field(T('Skala pionowa 1:'), item.ver, (v) => item?.type === 'section' && (item.ver = Math.max(0, v)))}
            </div>
            <p class="hint">{T('0: skala dobrana do ramki.')}</p>
            {#if cutOff}<p class="error">{T('Przekrój ma {0} × {1} mm i jest przycięty. Powiększ ramkę albo zmniejsz skalę.', Math.ceil(cutOff.w), Math.ceil(cutOff.h))}</p>{/if}
          {:else if item.type === 'image'}
            <button onclick={pickImage}>{item.data ? T('Zmień obraz') : T('Wybierz obraz (PNG, JPEG)')}</button>
          {/if}
          <div class="grid4">
            {@render field('X [mm]', item.x, (v) => item && (item.x = v))}
            {@render field('Y [mm]', item.y, (v) => item && (item.y = v))}
            {@render field(T('Szerokość'), item.w, (v) => item && (item.w = Math.max(4, v)))}
            {@render field(T('Wysokość'), item.h, (v) => item && (item.h = Math.max(4, v)))}
          </div>
        {:else}
          <h3>{T('Arkusz')}</h3>
          <label class="f"><span>{T('Nazwa')}</span><input bind:value={layout.name} /></label>
          <div class="row">
            <label class="f"><span>{T('Papier')}</span>
              <select value={paperOf} onchange={(e) => +e.currentTarget.value >= 0 && setPaper(+e.currentTarget.value, layout!.width > layout!.height)}>
                {#each PAPERS as p, k (p[0])}<option value={k}>{p[0]}</option>{/each}<option value={-1}>{T('inny')}</option>
              </select>
            </label>
            <label class="f"><span>{T('Układ strony')}</span>
              <select value={layout.width > layout.height} onchange={(e) => { const l = layout!; const wide = e.currentTarget.value === 'true'; if (wide !== l.width > l.height) [l.width, l.height] = [l.height, l.width] }}>
                <option value={true}>{T('poziomo')}</option><option value={false}>{T('pionowo')}</option>
              </select>
            </label>
          </div>
          <div class="row">
            {@render field(T('Szerokość'), layout.width, (v) => layout && (layout.width = Math.min(2000, Math.max(50, v))))}
            {@render field(T('Wysokość'), layout.height, (v) => layout && (layout.height = Math.min(2000, Math.max(50, v))))}
          </div>
          <label class="f"><span>{T('Rozdzielczość mapy')}</span><select bind:value={layout.dpi}>{#each DPIS as d (d)}<option value={d}>{d} dpi</option>{/each}</select></label>

          <h3>{T('Dodaj element')}</h3>
          <div class="chips">
            {#each Object.keys(ITEM_NAMES) as ItemType[] as t (t)}<button class="mini" onclick={() => add(t)}><Icon name={ICONS[t]} size={14} /> {ITEM_NAMES[t]}</button>{/each}
          </div>

          {#if mainMap(layout)}
            <h3>{T('Seria arkuszy')}</h3>
            <label class="f"><span>{T('Podział')}</span>
              <select bind:value={layout.series.kind}><option value="none">{T('jeden arkusz')}</option><option value="grid">{T('siatka arkuszy na obszarze')}</option><option value="features">{T('osobny arkusz dla każdego obiektu')}</option></select>
            </label>
            {#if layout.series.kind === 'grid'}
              <label class="f"><span>{T('Obszar')}</span><select bind:value={layout.series.area}><option value="view">{T('widok mapy')}</option><option value="points">{T('punkty projektu')}</option><option value="layer">{T('warstwa')}</option></select></label>
              {@render field(T('Zakładka [%]'), layout.series.overlap, (v) => layout && (layout.series.overlap = Math.min(50, Math.max(0, v))))}
            {/if}
            {#if layout.series.kind === 'features' || (layout.series.kind === 'grid' && layout.series.area === 'layer')}
              <label class="f"><span>{T('Warstwa')}</span>
                <select bind:value={layout.series.layer}><option value="">{layers.length ? T('wybierz') : T('brak pasującej warstwy')}</option>{#each layers as c (keyOf(c.ref))}<option value={keyOf(c.ref)}>{c.label}</option>{/each}</select>
              </label>
            {/if}
            {#if layout.series.kind !== 'none' && layout.series.area !== 'view'}
              <label class="chk"><input type="checkbox" bind:checked={layout.series.selected} /> {T('tylko zaznaczone')}</label>
            {:else if layout.series.kind === 'features'}
              <label class="chk"><input type="checkbox" bind:checked={layout.series.selected} /> {T('tylko zaznaczone')}</label>
            {/if}
            {#if layout.series.kind === 'features'}
              <label class="chk"><input type="checkbox" bind:checked={layout.series.fit} /> {T('skala dobrana do obiektu')}</label>
              <p class="hint">{T('W tekstach i tabelce wpisz {nazwa} albo {nazwa pola}, np. {numer}.')}</p>
            {/if}
          {/if}
        {/if}
      </aside>
    </div>
  {/if}
</dialog>

<style>
  .prints {
    display: grid;
    grid-template-rows: auto 1fr;
    width: min(1500px, 98vw);
    height: 96vh;
    max-width: none;
    max-height: none;
    margin: auto;
    padding: 0;
    overflow: hidden;
    border: 1px solid var(--field-edge);
    border-radius: 18px;
  }
  .prints:not([open]) {
    display: none;
  }
  header,
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  header {
    flex-wrap: wrap;
    padding: 10px 14px;
    border-bottom: 1px solid var(--field-edge);
  }
  header select {
    width: auto;
    max-width: 18rem;
  }
  header button,
  aside button {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .gap {
    flex: 1;
  }
  .new {
    display: grid;
    align-content: start;
    gap: 14px;
    padding: 18px;
    overflow: auto;
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr));
    gap: 10px;
  }
  .card {
    display: grid;
    gap: 4px;
    align-content: start;
    padding: 14px;
    text-align: left;
    border-radius: 14px;
    font-weight: 400;
  }
  .work {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 20rem;
    min-height: 0;
  }
  .view {
    position: relative;
    display: grid;
    place-items: center;
    min-height: 0;
    overflow: auto;
    background: color-mix(in srgb, var(--ink) 14%, transparent);
  }
  .sheet {
    position: relative;
    box-shadow: 0 4px 22px rgb(0 0 0 / 0.3);
  }
  .sheet > :global(svg) {
    display: block;
    width: 100%;
    height: 100%;
  }
  .item {
    position: absolute;
    cursor: move;
    touch-action: none;
  }
  .item:hover {
    outline: 1px dashed var(--accent);
  }
  .item.on {
    outline: 2px solid var(--accent);
    z-index: 1;
  }
  .item.pan {
    cursor: grab;
  }
  .grip {
    position: absolute;
    width: 12px;
    height: 12px;
    margin: -6px;
    background: #fff;
    border: 2px solid var(--accent);
    border-radius: 3px;
    touch-action: none;
  }
  .grip.nw { left: 0; top: 0; cursor: nwse-resize; }
  .grip.n { left: 50%; top: 0; cursor: ns-resize; }
  .grip.ne { left: 100%; top: 0; cursor: nesw-resize; }
  .grip.e { left: 100%; top: 50%; cursor: ew-resize; }
  .grip.se { left: 100%; top: 100%; cursor: nwse-resize; }
  .grip.s { left: 50%; top: 100%; cursor: ns-resize; }
  .grip.sw { left: 0; top: 100%; cursor: nesw-resize; }
  .grip.w { left: 0; top: 50%; cursor: ew-resize; }
  .busy {
    position: absolute;
    right: 12px;
    bottom: 10px;
    padding: 3px 10px;
    border-radius: 999px;
    background: var(--field-bg);
  }
  aside {
    display: grid;
    align-content: start;
    gap: 10px;
    padding: 14px;
    overflow: auto;
    border-left: 1px solid var(--field-edge);
    font-size: 0.85rem;
  }
  h3 {
    flex: 1;
    margin: 4px 0 0;
    font-size: 0.9rem;
  }
  .f {
    display: grid;
    gap: 3px;
    flex: 1;
    min-width: 0;
  }
  .f span {
    font-size: 0.78rem;
    color: var(--ink-soft);
  }
  .f input,
  .f select,
  .cells input {
    min-width: 0;
    width: 100%;
    padding: 5px 8px;
    font-size: 0.85rem;
  }
  .grid4 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .chk {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .chk input {
    flex: none;
    width: auto;
  }
  .chk input[type='color'] {
    width: 34px;
    height: 24px;
    padding: 1px;
  }
  .list {
    display: grid;
    gap: 4px;
    max-height: 16rem;
    overflow: auto;
    margin: 0;
    padding: 8px;
    border: 1px solid var(--field-edge);
    border-radius: 10px;
  }
  .cells {
    display: grid;
    gap: 5px;
    justify-items: stretch;
  }
  .pager {
    justify-content: space-between;
  }
  .hint {
    margin: 0;
    font-size: 0.78rem;
    color: var(--ink-soft);
  }
  .error {
    margin: 0;
  }
  button.on {
    background: var(--select-bg);
    border-color: var(--accent);
  }
  @media (max-width: 800px) {
    .work {
      grid-template-columns: 1fr;
      grid-template-rows: 45vh 1fr;
    }
    aside {
      border-left: none;
      border-top: 1px solid var(--field-edge);
    }
  }
</style>
