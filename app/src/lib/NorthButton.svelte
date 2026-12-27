<script lang="ts">
  // Przycisk północy, zawsze widoczny: strzałka obraca się z mapą. Kliknięcie ustawia mapę północą do góry,
  // przytrzymanie albo prawy przycisk myszy zakłada i zdejmuje kłódkę (blokadę obracania).
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import type { MapHandle } from './mapapi'
  import { notify, ui } from './project.svelte'

  let { map, turn }: { map: Pick<MapHandle, 'lockTurn' | 'turnNorth'> | null | undefined; turn: number } = $props()

  $effect(() => map?.lockTurn(ui.northLock))
  const degrees = $derived(((Math.round((turn * 180) / Math.PI) % 360) + 360) % 360)

  function toggleLock() {
    ui.northLock = !ui.northLock
    notify(ui.northLock ? T('Obracanie mapy zablokowane.') : T('Obracanie mapy odblokowane.'))
  }

  // Przytrzymanie własnym licznikiem: nie każda przeglądarka zgłasza je jako menu podręczne.
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Przytrzymanie już zadziałało: kliknięcie po puszczeniu się nie liczy. */
  let held = false
  function press(e: PointerEvent) {
    held = false
    clearTimeout(timer)
    if (e.button !== 0) return
    timer = setTimeout(() => {
      held = true
      toggleLock()
    }, 550)
  }
  const release = () => clearTimeout(timer)
  function menu(e: MouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    if ((e as PointerEvent).pointerType !== 'touch') toggleLock()
  }
  const click = () => (held ? (held = false) : map?.turnNorth())
</script>

<button
  class="north"
  class:turned={degrees !== 0}
  class:locked={ui.northLock}
  aria-label={ui.northLock ? T('Północ do góry (obracanie zablokowane)') : T('Północ do góry')}
  title={ui.northLock
    ? T('Ustaw mapę północą do góry (obrót {0}°). Obracanie zablokowane: przytrzymanie albo prawy przycisk myszy zdejmuje kłódkę', degrees)
    : T('Ustaw mapę północą do góry (obrót {0}°). Przytrzymanie albo prawy przycisk myszy blokuje obracanie', degrees)}
  onpointerdown={press}
  onpointerup={release}
  onpointerleave={release}
  onpointercancel={release}
  oncontextmenu={menu}
  onclick={click}
>
  <svg viewBox="0 0 40 40" width="38" height="38" aria-hidden="true" style:transform={`rotate(${turn}rad)`}>
    <path class="n" d="M20 1l8 18h-16z" />
    <path class="s" d="M20 39l8-18h-16z" />
    <text x="20" y="17" text-anchor="middle">N</text>
  </svg>
  {#if ui.northLock}<span class="lock"><Icon name="lock" size={12} /></span>{/if}
</button>

<style>
  .north {
    position: absolute;
    z-index: 3;
    right: 10px;
    bottom: 54px;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    padding: 0;
    border-radius: 50%;
    border: 1px solid var(--glass-edge);
    background: var(--menu-bg);
    box-shadow: 0 6px 18px var(--glass-shadow);
    touch-action: manipulation;
    -webkit-tap-highlight-color: transparent;
    -webkit-touch-callout: none;
    -webkit-user-select: none;
    user-select: none;
  }
  .turned {
    border-color: var(--accent);
  }
  .n {
    fill: #dc2626;
  }
  .s {
    fill: var(--ink-soft);
    opacity: 0.55;
  }
  text {
    font-size: 10px;
    font-weight: 800;
    fill: #fff;
  }
  .lock {
    position: absolute;
    right: -4px;
    bottom: -4px;
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: var(--accent);
    color: var(--on-accent);
  }
  :global(.phone) .north {
    right: calc(8px + env(safe-area-inset-right));
    bottom: calc(52px + var(--cover-bottom, 0px) + var(--edit-bar, 0px));
  }
</style>
