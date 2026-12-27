<script lang="ts">
  // Współrzędne kursora (bez niego: środka widoku) i skala; kliknięcie: kopiowanie albo przejście do miejsca.
  import { get as getProjection, transform } from 'ol/proj'
  import { tick } from 'svelte'
  import { copyText } from './copy'
  import { coordPick } from './coordpick.svelte'
  import { boxText, pointText, readPlace, resOf, scaleOf, type Place } from './coordtext'
  import { epsgOf, toGeodetic, type XY } from './core'
  import { LOCALE, T } from './i18n'
  import Icon from './Icon.svelte'
  import type { Height } from './raster.svelte'
  import { openMenu } from './menu.svelte'
  import { env, notify, project, ui } from './project.svelte'
  import { searchState } from './search.svelte'
  import { workspace } from './workspace.svelte'

  interface Props {
    cursor: XY | null
    height: Height | null
    /** Środek widoku (wschód, północ) i metry na piksel. */
    view: { center: number[]; resolution: number } | null
  }
  let { cursor, height, view }: Props = $props()

  const at = $derived<XY | null>(cursor ?? (view ? { x: view.center[1], y: view.center[0] } : null))
  const geo = $derived(env.core && at ? toGeodetic(epsgOf(project.crs), at) : null)
  const scale = $derived(view ? Math.round(scaleOf(view.resolution)) : 0)
  const projected = () => getProjection(project.crs)?.getUnits() !== 'degrees'
  const d = $derived(project.precision.coord)

  function menu(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const v = workspace.map?.viewExtent()
    openMenu(r.left, r.top, [
      { icon: 'pin', label: T('Wskaż na mapie i kopiuj współrzędne'), run: () => (coordPick.on = true) },
      { icon: 'copy', label: T('Kopiuj współrzędne środka widoku'), disabled: !view, run: () => view && copyText(pointText(view.center, ui.coordOrder, d)) },
      { icon: 'copy', label: T('Kopiuj zasięg widoku (bbox)'), disabled: !v, run: () => v && copyText(boxText(v.extent, ui.coordOrder, d)) },
      null,
      { icon: 'search', label: T('Przejdź do współrzędnych albo zasięgu…'), run: () => openGo('') },
      { icon: 'download', label: T('Przejdź do współrzędnych ze schowka'), run: fromClipboard },
      null,
      { icon: ui.coordOrder === 'xy' ? 'check' : undefined, label: T('Kolejność X Y (geodezyjna)'), run: () => (ui.coordOrder = 'xy') },
      { icon: ui.coordOrder === 'en' ? 'check' : undefined, label: T('Kolejność E N (jak w GIS)'), run: () => (ui.coordOrder = 'en') },
    ], T('Współrzędne w układzie {0}', project.crs))
  }

  // --- Przejście do miejsca ---

  let dialog = $state<HTMLDialogElement>()
  let field = $state<HTMLTextAreaElement>()
  let text = $state('')
  let scaleText = $state('')
  const place = $derived(readPlace(text, ui.coordOrder, projected()))
  /** Miejsce w układzie mapy: stopnie przeliczone. */
  const target = $derived.by((): Place | null => {
    const p = place
    if (!p || !p.geo) return p
    const to = (c: number[]) => transform(c, 'EPSG:4326', project.crs) as [number, number]
    if (p.kind === 'point') return { kind: 'point', at: to(p.at), geo: true }
    const [a, b] = [to([p.box[0], p.box[1]]), to([p.box[2], p.box[3]])]
    return { kind: 'box', box: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])], geo: true }
  })
  const m = (v: number) => v.toLocaleString(LOCALE, { maximumFractionDigits: 0 })
  const preview = $derived.by(() => {
    const t = target
    if (!text.trim()) return ''
    if (!t) return T('Nie rozpoznano: wpisz dwie liczby (punkt) albo cztery (zasięg).')
    const deg = t.geo ? `${T('stopnie')} · ` : ''
    if (t.kind === 'point') return `${deg}${T('punkt')} X ${t.at[1].toFixed(2)}, Y ${t.at[0].toFixed(2)}`
    return `${deg}${T('zasięg {0} × {1} m', m(t.box[2] - t.box[0]), m(t.box[3] - t.box[1]))}`
  })

  async function openGo(value: string) {
    text = value
    scaleText = ''
    dialog?.showModal()
    await tick()
    field?.focus()
    field?.select()
  }
  async function fromClipboard() {
    let value = ''
    try {
      value = await navigator.clipboard.readText()
    } catch {
      notify(T('Przeglądarka nie dała odczytać schowka: wklej współrzędne w okno (Ctrl+V).'), 'error')
    }
    await openGo(value.trim())
  }
  function go() {
    const t = target
    const map = workspace.map
    if (!t || !map) return
    const s = Number(scaleText.replace(/\s/g, '').replace(',', '.'))
    if (t.kind === 'point') {
      map.setViewState(t.at, s > 0 ? resOf(s) : map.viewState().resolution, project.crs)
      searchState.hit = { kind: 'miejsce', id: '', title: text.trim(), detail: '', wkt: `POINT(${t.at[0]} ${t.at[1]})`, extent: [...t.at, ...t.at], point: t.at, crs: project.crs }
    } else {
      const [a, b, c, e] = t.box
      map.fitExtent(t.box, project.crs)
      searchState.hit = { kind: 'miejsce', id: '', title: text.trim(), detail: '', wkt: `POLYGON((${a} ${b},${c} ${b},${c} ${e},${a} ${e},${a} ${b}))`, extent: [...t.box], crs: project.crs }
    }
    dialog?.close()
  }
</script>

{#if at}
  <button class="coordbar" title={T('Współrzędne i skala: kliknij, żeby skopiować albo przejść do miejsca')} onclick={menu}>
    {#if !cursor}<span class="center" title={T('środek widoku')}><Icon name="fit" size={13} /><span class="sr-only">{T('środek')}</span></span>{/if}
    <span>X {at.x.toFixed(2)}</span>
    <span>Y {at.y.toFixed(2)}</span>
    {#if cursor && height}<span title={T('Wysokość z {0}', height.layer.name)}>H {height.h.toFixed(2)}</span>{/if}
    {#if geo && !env.phone}
      <span class="sep"></span>
      <span>B {geo.lat.toFixed(6)}°</span>
      <span>L {geo.lon.toFixed(6)}°</span>
    {/if}
    {#if scale}
      <span class="sep"></span>
      <span>1:{scale}</span>
    {/if}
  </button>
{/if}

<dialog bind:this={dialog} class="go surface" aria-labelledby="go-title" onclick={(e) => e.target === dialog && dialog?.close()}>
  <form method="dialog" onsubmit={(e) => (e.preventDefault(), go())}>
    <h2 id="go-title">{T('Przejdź do miejsca')}</h2>
    <label>
      {T('Współrzędne albo zasięg')}
      <textarea
        bind:this={field}
        bind:value={text}
        rows="2"
        spellcheck="false"
        placeholder={ui.coordOrder === 'xy' ? T('X Y albo Xmin Ymin Xmax Ymax') : T('E N albo minE,minN,maxE,maxN')}
        onkeydown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), go())}
      ></textarea>
    </label>
    <p class="preview" class:bad={!!text.trim() && !target} role="status">{preview}</p>
    <div class="row">
      <label>
        {T('Kolejność')}
        <select bind:value={ui.coordOrder}>
          <option value="xy">{T('X Y (północ, wschód)')}</option>
          <option value="en">{T('E N (wschód, północ)')}</option>
        </select>
      </label>
      {#if target?.kind !== 'box'}<label>{T('Skala 1:')}<input inputmode="numeric" placeholder={String(scale || '')} bind:value={scaleText} /></label>{/if}
    </div>
    <p class="hint">{T('Układ {0}. Stopnie z mapy internetowej (szerokość, długość) przelicza sam.', project.crs)}</p>
    <div class="actions">
      <button type="button" onclick={() => dialog?.close()}>{T('Anuluj')}</button>
      <button class="primary" disabled={!target}>{T('Przejdź')}</button>
    </div>
  </form>
</dialog>

<style>
  .coordbar {
    position: absolute;
    left: 10px;
    bottom: 10px;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 10px;
    max-width: calc(100% - 20px);
    padding: 6px 14px;
    border-radius: 999px;
    border: 1px solid var(--glass-edge);
    background: var(--glass-bg);
    -webkit-backdrop-filter: blur(18px) saturate(170%);
    backdrop-filter: blur(18px) saturate(170%);
    box-shadow: 0 6px 18px var(--glass-shadow);
    color: var(--ink);
    font-size: 0.78rem;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .coordbar:hover {
    border-color: var(--accent);
  }
  .center {
    display: inline-flex;
    color: var(--accent);
  }
  .sep {
    width: 1px;
    height: 14px;
    background: var(--field-edge);
  }
  .go {
    width: min(460px, calc(100vw - 24px));
    margin: auto;
    padding: 0;
    color: var(--ink);
    background: var(--menu-bg);
  }
  .go::backdrop {
    background: rgb(0 0 0 / 0.35);
  }
  form {
    display: grid;
    gap: 10px;
    padding: 16px 18px;
  }
  h2 {
    margin: 0;
    font-size: 1.02rem;
  }
  label {
    display: grid;
    gap: 4px;
    font-size: 0.8rem;
  }
  textarea {
    resize: vertical;
    font-family: inherit;
    font-variant-numeric: tabular-nums;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  .row label {
    flex: 1 1 160px;
  }
  .preview {
    min-height: 1.2em;
    margin: 0;
    font-size: 0.8rem;
    color: var(--accent);
  }
  .preview.bad {
    color: var(--danger);
  }
  .hint {
    margin: 0;
    font-size: 0.74rem;
    color: var(--ink-soft);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  :global(.phone) .coordbar {
    left: calc(8px + var(--cover-left, 0px));
    bottom: calc(8px + var(--cover-bottom, 0px) + var(--edit-bar, 0px));
    gap: 8px;
    padding: 6px 12px;
  }
  @media (max-width: 900px) {
    .coordbar {
      flex-wrap: wrap;
      gap: 2px 8px;
      border-radius: 14px;
    }
  }
</style>
