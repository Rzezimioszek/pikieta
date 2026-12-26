<script lang="ts">
  // Druga mapa nad pierwszą, przycięta linią. Ma wspólny widok z pierwszą, więc rusza się dokładnie razem z nią.
  import { onMount, untrack } from 'svelte'
  import { compare, defaultOther } from './compare.svelte'
  import { epsgOf } from './crs'
  import { engine } from './gml-engine'
  import { gml, looksOf } from './gml.svelte'
  import { T } from './i18n'
  import { mapStack, serviceOf, timedService, timeOf } from './layers.svelte'
  import { createMap } from './map'
  import type { MapHandle } from './mapapi'
  import { layerData, overlaySpecs, rasterSpecs, shown } from './mapdata.svelte'
  import { notify, project, ui } from './project.svelte'
  import type { WmsService } from './services'
  import { groupOn, POINTS } from './tree.svelte'
  import { stateOf } from './views.svelte'

  let { main }: { main: MapHandle } = $props()
  let el = $state<HTMLDivElement>()
  let map = $state.raw<MapHandle>()

  if (!compare.what) compare.what = defaultOther()
  const view = $derived(compare.what.startsWith('v:') ? stateOf(compare.what.slice(2)) : undefined)
  const base = $derived(view ? view.basemap : compare.what.slice(2))
  const layers = $derived(!!view || compare.layers)

  onMount(() => {
    const h = createMap(el!, project.crs, { onPointer() {}, onClick() {}, onMoveEnd() {}, onLayerStatus() {} }, { still: true, follow: main })
    map = h
    return () => {
      map = undefined
      h.destroy()
    }
  })

  $effect(() => {
    void project.crs
    const s = base === 'none' ? undefined : serviceOf(base)
    map?.setBasemap(s ? (view ? timedService($state.snapshot(s) as WmsService, view.times) : { ...($state.snapshot(s) as WmsService), at: timeOf(s, compare.times) }) : null).catch((e: Error) => notify(T('Nie udało się wczytać podkładu {0}. {1}', s?.label ?? '', e.message), 'error'))
  })
  $effect(() => map?.setOverlays(layers ? overlaySpecs(view) : []))
  $effect(() => map?.setRasters(layers ? rasterSpecs(view) : []))
  $effect(() => map?.setPoints(layers ? project.points : []))
  $effect(() => map?.setPointsVisible(view ? shown(view, POINTS) : ui.pointsVisible && groupOn(POINTS)))
  $effect(() => map?.setStack(mapStack(view)))
  // Warstwy z plików: te same bufory co na pierwszej mapie, a w zapisanym widoku z jego stylami.
  $effect(() => {
    const [h, v, crs] = [map, view, project.crs]
    if (!h) return
    const list = layers ? gml.layers.filter((l) => !l.released && l.status === 'ready' && l.index && l.decoded) : []
    h.keepGmlLayers(list.map((l) => l.id))
    for (const l of list) {
      void l.geomRev
      const styles = v?.styles[l.id] ?? {}
      const on = v ? shown(v, `g:${l.id}`) : l.on
      const hidden = [...(v ? (v.hidden[l.id] ?? []) : l.hidden)]
      untrack(() => {
        const looks = v && looksOf(l, styles)
        // Wycinek dużej warstwy ma przydział stylu z ekranu, więc w widoku o innym stylu rysuje się jak na ekranie.
        if (!v || l.index!.windowed || !looks || !Object.keys(looks).length) return h.setGmlLayer(l.id, layerData(l, undefined, v && !l.index!.windowed ? { styles, look: null } : undefined), on, hidden)
        void engine.lookAside(l.doc, epsgOf(crs), looks).then((look) => map === h && h.setGmlLayer(l.id, layerData(l, undefined, { styles, look }), on, hidden))
      })
    }
  })

  const clip = $derived(compare.rows ? `inset(${compare.at * 100}% 0 0 0)` : `inset(0 0 0 ${compare.at * 100}%)`)
  let dragging = $state(false)
  function move(e: PointerEvent) {
    if (!dragging) return
    const b = el!.getBoundingClientRect()
    compare.at = Math.min(0.98, Math.max(0.02, compare.rows ? (e.clientY - b.top) / b.height : (e.clientX - b.left) / b.width))
  }
  function key(e: KeyboardEvent) {
    const by = { ArrowLeft: -0.02, ArrowUp: -0.02, ArrowRight: 0.02, ArrowDown: 0.02 }[e.key]
    if (!by) return
    e.preventDefault()
    e.stopPropagation()
    compare.at = Math.min(0.98, Math.max(0.02, compare.at + by))
  }
</script>

<div class="other" bind:this={el} style:clip-path={clip} aria-hidden="true"></div>
<div
  class="line"
  class:rows={compare.rows}
  class:dragging
  style:left={compare.rows ? undefined : `${compare.at * 100}%`}
  style:top={compare.rows ? `${compare.at * 100}%` : undefined}
  role="slider"
  tabindex="0"
  aria-label={T('Linia porównania map')}
  aria-orientation={compare.rows ? 'vertical' : 'horizontal'}
  aria-valuemin="0"
  aria-valuemax="100"
  aria-valuenow={Math.round(compare.at * 100)}
  onpointerdown={(e) => {
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    dragging = true
  }}
  onpointermove={move}
  onpointerup={() => (dragging = false)}
  onpointercancel={() => (dragging = false)}
  onkeydown={key}
>
  <span class="grip" aria-hidden="true">
    <svg viewBox="0 0 24 24" width="22" height="22"><path d="M9 6l-6 6 6 6M15 6l6 6-6 6" /></svg>
  </span>
</div>

<style>
  .other {
    position: absolute;
    inset: 0;
    background: #fff;
    pointer-events: none;
  }
  .other :global(.ol-attribution) {
    pointer-events: auto;
  }
  .line {
    position: absolute;
    z-index: 2;
    top: 0;
    bottom: 0;
    width: 28px;
    margin-left: -14px;
    cursor: ew-resize;
    touch-action: none;
  }
  .line::before {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 12.5px;
    width: 3px;
    background: #fff;
    box-shadow: 0 0 4px rgb(0 0 0 / 0.6);
  }
  .rows {
    left: 0;
    right: 0;
    bottom: auto;
    width: auto;
    height: 28px;
    margin: -14px 0 0;
    cursor: ns-resize;
  }
  .rows::before {
    inset: 12.5px 0 auto;
    width: auto;
    height: 3px;
  }
  .grip {
    position: absolute;
    top: 50%;
    left: 50%;
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    margin: -20px;
    border-radius: 50%;
    background: var(--menu-bg);
    border: 1px solid var(--glass-edge);
    box-shadow: 0 4px 12px var(--glass-shadow);
  }
  .rows .grip {
    transform: rotate(90deg);
  }
  .grip path {
    fill: none;
    stroke: var(--accent);
    stroke-width: 2.4;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
