<script lang="ts">
  // Układ telefonu: dolny pasek i panel wysuwany nad mapą (poziomo: pasek i panel z lewej).
  // Panel przeciąga się za uchwyt: połowa ekranu, cały ekran, zamknięcie.
  import { T } from './i18n'
  import { tick, untrack, type Snippet } from 'svelte'
  import Icon from './Icon.svelte'
  import type { IconName } from './icons'
  import { currentMode, mapBusy } from './modes.svelte'
  import { env, openSheet, phone, picker, ui, type Sheet } from './project.svelte'
  import { dur, easeOut, fadeIn, MOTION, segmented } from './motion'
  import type { TransitionConfig } from 'svelte/transition'

  interface Props {
    /** Zawartość panelu dla danej karty. */
    content: Snippet<[Sheet]>
    /** Zasłonięta część mapy: góra, prawo, dół, lewo. */
    oncover: (padding: [number, number, number, number]) => void
    onclosed: (sheet: Sheet) => void
  }
  let { content, oncover, onclosed }: Props = $props()

  type Tab = 'map' | 'table' | 'calc' | 'layers' | 'menu'
  const TABS: [Tab, IconName, string][] = [
    ['map', 'map', T('Mapa')],
    ['table', 'table', T('Tabele')],
    ['calc', 'calculator', T('Oblicz')],
    ['layers', 'layers', T('Warstwy')],
    ['menu', 'more', T('Więcej')],
  ]

  const TITLES: Record<Sheet, string> = {
    table: T('Tabele'),
    calc: T('Obliczenia'),
    doc: T('Dokument'),
    layers: T('Warstwy mapy'),
    menu: T('Wszystkie polecenia'),
    info: T('Informacje o obiektach'),
  }

  /** Karta paska, do której należy panel. */
  const tab = $derived.by((): Tab => {
    if (phone.sheet === null || phone.sheet === 'info') return 'map'
    if (phone.sheet !== 'doc') return phone.sheet
    const k = ui.active?.kind
    return k === 'gml' ? 'layers' : k === 'calc' || k === 'report' ? 'calc' : 'menu'
  })

  const busy = $derived(mapBusy())
  const pick = $derived(picker.fill && !phone.picking ? currentMode() : null)

  /** Wyszukiwarka u góry mapy. */
  const TOP = 56
  let barH = $state(56)
  let barW = $state(0)
  let sheetW = $state(0)
  /** Wysokość obszaru, od którego liczone są elementy `fixed`, i najmniejsza wysokość okna (z paskami przeglądarki). */
  let winH = $state(window.innerHeight)
  let smallH = $state(0)
  /** Dolna krawędź tego, co naprawdę widać (0: nieznana). */
  let seen = $state(0)
  /**
   * Dół strony zasłonięty paskiem przeglądarki: Chrome na Androidzie potrafi rysować stronę pod swoim dolnym
   * paskiem. Większa różnica to klawiatura ekranowa, a nie pasek.
   */
  const gap = $derived.by(() => {
    const bottom = Math.min(seen || winH, smallH || winH)
    const g = Math.round(winH - bottom)
    return g > 0 && g <= 160 ? g : 0
  })
  $effect(() => {
    const v = window.visualViewport
    if (!v) return
    // Przy powiększeniu strony widok jest mniejszy z innego powodu.
    const read = () => (seen = v.scale > 1.01 ? 0 : v.offsetTop + v.height)
    read()
    v.addEventListener('resize', read)
    v.addEventListener('scroll', read)
    return () => {
      v.removeEventListener('resize', read)
      v.removeEventListener('scroll', read)
    }
  })
  let nav = $state<HTMLElement>()
  // `bind:offsetHeight` nie zauważa zmiany samego odstępu (padding), więc po niej mierzymy sami.
  $effect(() => {
    void gap
    tick().then(() => nav && (barH = nav.offsetHeight))
  })
  /** Wysokość w trakcie przeciągania. */
  let dragH = $state<number | null>(null)

  const room = $derived(winH - barH)
  const half = $derived(Math.round(room * 0.55))
  const height = $derived(dragH ?? (phone.full ? room : half))

  $effect(() => {
    const open = phone.sheet !== null && !busy
    // Przy pełnym panelu mapy nie widać: środek liczony jak przy połowie, żeby nie skakał.
    if (env.landscape) oncover([TOP, 0, gap, barW + (open ? sheetW : 0)])
    else oncover([TOP, 0, barH + (open ? half : 0), 0])
  })

  // Panel zamknięty albo zamieniony na inny.
  let last: Sheet | null = null
  $effect(() => {
    const s = phone.sheet
    untrack(() => {
      if (last && last !== s) onclosed(last)
      last = s
    })
  })

  $effect(() => {
    if (!picker.fill) phone.picking = false
  })

  function go(t: Tab) {
    if (t === 'map') return openSheet(null)
    if (t === 'calc') {
      // Pierwsze dotknięcie: otwarte obliczenie; drugie: lista.
      const open = ui.active?.kind === 'calc' || ui.active?.kind === 'report'
      return openSheet(open && tab !== 'calc' ? 'doc' : tab === 'calc' && phone.sheet === 'calc' ? null : 'calc')
    }
    openSheet(phone.sheet === t ? null : t)
  }

  /** Panel wjeżdża od dołu (poziomo: z lewej) i tak samo, szybciej, wyjeżdża. */
  function slideSheet(_node: Element, { out = false }: { out?: boolean } = {}): TransitionConfig {
    const axis = env.landscape ? 'X' : 'Y'
    const sign = env.landscape ? -1 : 1
    return { duration: dur(out ? MOTION.base : MOTION.slow), easing: easeOut, css: (_t, u) => `transform: translate${axis}(${sign * u * 100}%)` }
  }

  function startDrag(e: PointerEvent) {
    if (env.landscape) return
    const [y0, h0, t0] = [e.clientY, height, e.timeStamp]
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    let moved = 0
    const move = (ev: PointerEvent) => {
      moved = ev.clientY - y0
      dragH = Math.max(40, Math.min(room, h0 - moved))
    }
    const up = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      const h = dragH ?? h0
      dragH = null
      if (ev.type === 'pointercancel') return
      // Dotknięcie uchwytu przełącza połowę i całość; szybki ruch decyduje kierunkiem.
      if (Math.abs(moved) < 6) return void (phone.full = !phone.full)
      const speed = moved / Math.max(1, ev.timeStamp - t0)
      if (speed < -0.5) phone.full = true
      else if (speed > 0.5) phone.full && h > half ? (phone.full = false) : openSheet(null)
      else if (h > (half + room) / 2) phone.full = true
      else if (h > half * 0.6) phone.full = false
      else openSheet(null)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }
</script>

<div class="probe full" bind:clientHeight={winH} aria-hidden="true"></div>
<div class="probe small" bind:clientHeight={smallH} aria-hidden="true"></div>

{#if phone.sheet}
  <section
    in:slideSheet
    out:slideSheet={{ out: true }}
    class="sheet"
    class:tucked={busy}
    class:dragging={dragH !== null}
    style:--h={`${height}px`}
    style:--bar={`${barH}px`}
    style:--gap={`${gap}px`}
    style:--barw={`${barW}px`}
    bind:clientWidth={sheetW}
    aria-label={TITLES[phone.sheet]}
  >
    <button class="handle" aria-label={phone.full ? T('Zmniejsz panel') : T('Powiększ panel')} aria-expanded={phone.full} onpointerdown={startDrag} onclick={(e) => e.detail === 0 && (phone.full = !phone.full)}><span></span></button>
    {#if pick}
      <div class="pickbar">
        <span>{T('Pole:')} <strong>{picker.label}</strong></span>
        <button data-pick onclick={() => (phone.picking = true)}><Icon name="pin" size={16} /> {T('Wskaż na mapie')}</button>
      </div>
    {/if}
    {#key phone.sheet}<div class="content" in:fadeIn={{ duration: MOTION.fast }}>{@render content(phone.sheet)}</div>{/key}
  </section>
{/if}

<nav class="tabbar segmented" use:segmented bind:this={nav} style:--gap={`${gap}px`} aria-label={T('Główna nawigacja')} bind:offsetHeight={barH} bind:offsetWidth={barW}>
  {#each TABS as [id, icon, label] (id)}
    <button aria-current={tab === id ? 'page' : undefined} class:on={tab === id} onclick={() => go(id)}>
      <Icon name={icon} size={22} />
      <span>{label}</span>
    </button>
  {/each}
</nav>

<style>
  .probe {
    position: fixed;
    top: 0;
    left: 0;
    width: 0;
    visibility: hidden;
    pointer-events: none;
  }
  .probe.full {
    bottom: 0;
  }
  .probe.small {
    height: 100svh;
  }
  .sheet {
    position: fixed;
    left: 0;
    right: 0;
    bottom: var(--bar);
    z-index: 20;
    display: flex;
    flex-direction: column;
    height: var(--h);
    border-radius: 20px 20px 0 0;
    border-top: 1px solid var(--field-edge);
    background: var(--surface);
    box-shadow: 0 -6px 24px rgb(15 23 42 / 0.22);
    /* Krzywa jak przy arkuszach w systemach telefonów: szybko rusza, miękko dojeżdża. */
    transition:
      height var(--motion-slow) cubic-bezier(0.32, 0.72, 0, 1),
      transform var(--motion-slow) cubic-bezier(0.32, 0.72, 0, 1);
  }
  .sheet.dragging {
    transition: none;
  }
  /* Tryb na mapie: panel schowany, ale pola zostają, bo wskazany punkt trafia do kolejnych. */
  .sheet.tucked {
    transform: translateY(calc(100% + var(--bar)));
    pointer-events: none;
  }
  .handle {
    flex: none;
    display: grid;
    place-items: center;
    width: 100%;
    height: 26px;
    padding: 0;
    border: none;
    border-radius: 20px 20px 0 0;
    background: none !important;
    touch-action: none;
    cursor: grab;
  }
  .handle span {
    width: 44px;
    height: 5px;
    border-radius: 3px;
    background: var(--control-edge);
  }
  .pickbar {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin: 0 12px 8px;
    padding: 6px 6px 6px 12px;
    border-radius: 14px;
    border: 1px solid var(--accent);
    background: color-mix(in srgb, var(--accent) 10%, var(--surface));
    font-size: 0.86rem;
  }
  .content {
    flex: 1;
    display: grid;
    grid-template: minmax(0, 1fr) / minmax(0, 1fr);
    min-height: 0;
  }

  .tabbar {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 25;
    display: flex;
    padding: 0 max(4px, env(safe-area-inset-right)) calc(env(safe-area-inset-bottom) + var(--gap)) max(4px, env(safe-area-inset-left));
    border-top: 1px solid var(--field-edge);
    background: var(--surface);
  }
  .tabbar button {
    flex: 1;
    display: grid;
    justify-items: center;
    align-content: center;
    gap: 2px;
    height: 56px;
    padding: 0;
    border: none;
    border-radius: 12px;
    background: none;
    color: var(--ink-soft);
    font-size: 0.7rem;
    font-weight: 600;
  }
  .tabbar button.on {
    color: var(--accent);
  }
  /* Tło wybranej karty paska przesuwa się pod nią (`use:segmented`). */
  .tabbar {
    --thumb-r: 12px;
    --thumb-bg: color-mix(in srgb, var(--accent) 12%, transparent);
    --thumb-shadow: none;
  }

  /* Klawiatura ekranowa skraca okno: pasek znika, panel zajmuje to, co zostało. */
  @media (max-height: 480px) and (max-width: 559px) {
    .tabbar {
      display: none;
    }
    .sheet {
      bottom: var(--gap);
      height: calc(100% - var(--gap));
      border-radius: 0;
      transition: none;
    }
    .handle {
      height: 14px;
    }
  }

  /* Telefon poziomo: pasek pionowy i panel z lewej, mapa zostaje na całą wysokość. */
  :global(.landscape) .tabbar {
    top: 0;
    right: auto;
    flex-direction: column;
    justify-content: space-evenly;
    padding: env(safe-area-inset-top) 0 calc(env(safe-area-inset-bottom) + var(--gap)) env(safe-area-inset-left);
    border-top: none;
    border-right: 1px solid var(--field-edge);
  }
  :global(.landscape) .tabbar button {
    flex: 1;
    width: 64px;
    height: auto;
  }
  :global(.landscape) .sheet {
    top: 0;
    bottom: 0;
    left: var(--barw);
    right: auto;
    width: min(420px, 52vw);
    height: auto;
    padding: 6px 0 var(--gap);
    border-radius: 0;
    border-top: none;
    border-right: 1px solid var(--field-edge);
  }
  :global(.landscape) .sheet.tucked {
    transform: translateX(calc(-100% - var(--barw)));
  }
  :global(.landscape) .handle {
    display: none;
  }
</style>
