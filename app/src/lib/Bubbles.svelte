<script lang="ts">
  // Otwarte narzędzia jako bąbelki przy prawej krawędzi mapy. Kliknięcie otwiera albo zwija narzędzie, krzyżyk
  // i upuszczenie na kosz zamyka. Obliczenie po zamknięciu zostaje w historii.
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import { openMenu, type MenuItem } from './menu.svelte'
  import { toolShown } from './ribbontabs.svelte'
  import { lookOf } from './toollook.svelte'
  import { closeBubble, docKey, docOf, show, ui } from './project.svelte'

  /** Widoczne narzędzie: w panelu może je zasłaniać inna karta. */
  const active = $derived(toolShown() ? docKey(ui.active) : '')
  const toggle = (key: string) => (active === key ? (ui.active = null) : show(docOf(key)))

  // --- Bąbelki, które mieszczą się w pionie ---

  /** Bąbelek z odstępem [px]. */
  const STEP = 58
  let height = $state(0)
  const room = $derived(height ? Math.max(2, Math.floor(height / STEP)) : Infinity)
  /** Najnowsze i otwarte; starsze są na liście pod „+N”. */
  const shown = $derived.by(() => {
    if (ui.bubbles.length <= room) return ui.bubbles
    const last = ui.bubbles.slice(1 - room)
    return active && !last.includes(active) ? [active, ...last.slice(1)] : last
  })
  const rest = $derived(ui.bubbles.filter((k) => !shown.includes(k)))
  function more(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    openMenu(r.left, r.bottom, [
      ...[...rest].reverse().map((k): MenuItem => ({ icon: lookOf(k).icon, label: lookOf(k).label, run: () => show(docOf(k)) })),
      null,
      { icon: 'trash', label: T('Zamknij wszystkie'), run: () => [...ui.bubbles].forEach(closeBubble) },
    ], T('Otwarte narzędzia'))
  }

  // --- Przeciąganie do kosza ---

  let drag = $state<{ key: string; dx: number; dy: number; over: boolean } | null>(null)
  let bin = $state<HTMLDivElement>()
  let moved = false
  function start(e: PointerEvent, key: string) {
    if (e.button !== 0) return
    const [x0, y0] = [e.clientX, e.clientY]
    moved = false
    const move = (ev: PointerEvent) => {
      const [dx, dy] = [ev.clientX - x0, ev.clientY - y0]
      if (!moved && Math.hypot(dx, dy) < 6) return
      moved = true
      const b = bin?.getBoundingClientRect()
      const over = !!b && Math.hypot(ev.clientX - b.left - b.width / 2, ev.clientY - b.top - b.height / 2) < b.width * 0.8
      drag = { key, dx, dy, over }
    }
    const end = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      if (drag?.over && ev.type === 'pointerup') closeBubble(key)
      drag = null
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }
  function click(key: string) {
    // Koniec przeciągania też zgłasza kliknięcie.
    if (moved) return void (moved = false)
    toggle(key)
  }
</script>

<div class="ruler" bind:clientHeight={height}></div>
{#if ui.bubbles.length}
  <div class="bubbles" role="group" aria-label={T('Otwarte narzędzia')}>
    {#if rest.length}
      <button class="bubble more" aria-label={T('Pozostałe otwarte narzędzia: {0}', rest.length)} title={T('Pozostałe otwarte narzędzia: {0}', rest.length)} onclick={more}>+{rest.length}</button>
    {/if}
    {#each shown as key (key)}
      {@const b = lookOf(key)}
      {@const on = active === key}
      <div class="item" class:on class:dragged={drag?.key === key} style:transform={drag?.key === key ? `translate(${drag.dx}px, ${drag.dy}px)` : undefined}>
        <button
          class="bubble"
          aria-label={b.label}
          aria-expanded={on}
          title={T('{0} (przeciągnij do kosza, żeby zamknąć)', b.label)}
          onpointerdown={(e) => start(e, key)}
          onclick={() => click(key)}
          onkeydown={(e) => {
            if (e.key === 'Delete') closeBubble(key)
            else if (e.key === 'Enter' || e.key === ' ') moved = false
          }}
        >
          <Icon name={b.icon} size={22} />
          {#if b.badge}<span class="badge" aria-hidden="true">{b.badge}</span>{/if}
        </button>
        <button class="x" title={T('Zamknij')} aria-label={T('Zamknij: {0}', b.label)} onclick={() => closeBubble(key)}><Icon name="x" size={12} /></button>
        <span class="tip" aria-hidden="true">{b.label}</span>
      </div>
    {/each}
  </div>
{/if}
{#if drag}
  <div class="bin" class:over={drag.over} bind:this={bin} aria-hidden="true"><Icon name="trash" size={26} /></div>
{/if}

<style>
  .bubbles {
    position: absolute;
    top: 10px;
    right: 10px;
    z-index: 8;
    display: flex;
    flex-direction: column;
    gap: 10px;
    max-height: calc(100% - 20px);
    /* Miejsce na krzyżyk i pierścień, których przewijanie by nie pokazało. */
    padding: 6px 6px 6px 4px;
    margin: -6px -6px 0 0;
  }
  /* Wysokość miejsca na bąbelki. */
  .ruler {
    position: absolute;
    top: 10px;
    bottom: 10px;
    right: 0;
    width: 0;
  }
  .more {
    font-weight: 700;
    font-size: 0.9rem;
  }
  .item {
    position: relative;
    touch-action: none;
  }
  .item.dragged {
    z-index: 2;
    pointer-events: none;
  }
  .bubble {
    position: relative;
    display: grid;
    place-items: center;
    width: 48px;
    height: 48px;
    padding: 0;
    border: 2px solid var(--surface);
    border-radius: 50%;
    background: var(--menu-bg);
    color: var(--accent);
    box-shadow: 0 4px 14px var(--glass-shadow);
    touch-action: none;
  }
  .item.on .bubble {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--on-accent);
  }
  .badge {
    position: absolute;
    right: -3px;
    bottom: -3px;
    min-width: 20px;
    padding: 0 4px;
    border-radius: 999px;
    border: 1px solid var(--field-edge);
    background: var(--surface);
    color: var(--ink);
    font-size: 0.66rem;
    line-height: 1.5;
    text-align: center;
  }
  .x {
    position: absolute;
    top: -5px;
    left: -5px;
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    padding: 0;
    border-radius: 50%;
    border: 1px solid var(--field-edge);
    background: var(--surface);
    opacity: 0;
  }
  .item:is(:hover, :focus-within) .x {
    opacity: 1;
  }
  .tip {
    position: absolute;
    top: 50%;
    right: calc(100% + 10px);
    max-width: 260px;
    padding: 5px 10px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    transform: translateY(-50%);
    border-radius: 10px;
    background: var(--ink);
    color: var(--surface);
    font-size: 0.78rem;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.12s;
  }
  .item:not(.on, .dragged):is(:hover, :focus-within) .tip {
    opacity: 1;
  }
  .bin {
    position: absolute;
    left: 50%;
    bottom: 26px;
    z-index: 7;
    display: grid;
    place-items: center;
    width: 72px;
    height: 72px;
    transform: translateX(-50%);
    border-radius: 50%;
    border: 2px dashed var(--control-edge);
    background: var(--menu-bg);
    color: var(--ink-soft);
    box-shadow: 0 6px 22px var(--glass-shadow);
    transition:
      width 0.12s,
      height 0.12s;
  }
  .bin.over {
    width: 88px;
    height: 88px;
    border-style: solid;
    border-color: var(--danger);
    color: var(--danger);
  }
  @media (hover: none) {
    .x {
      opacity: 1;
    }
  }
</style>
