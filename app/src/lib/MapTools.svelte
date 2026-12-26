<script lang="ts">
  // Co robi kliknięcie na mapie: nic (samo przesuwanie), zaznaczanie albo informacje. Przeciąganie
  // zawsze przesuwa mapę. Na czas rysowania i wskazywania przyciski znikają: kliknięcie ma wtedy inne znaczenie.
  import { T } from './i18n'
  import { drop, fadeIn, MOTION } from './motion'
  import Icon from './Icon.svelte'
  import type { IconName } from './icons'
  import { mapBusy } from './modes.svelte'
  import { position } from './position.svelte'
  import { env, showGps, ui, type MapTool } from './project.svelte'
  import { view3d } from './view3d.svelte'

  let { selected, onclear }: { selected: number; onclear: () => void } = $props()

  const TOOLS: { id: MapTool; label: string; icon: IconName; title: string }[] = [
    { id: 'pan', label: T('Przesuń'), icon: 'pan', title: T('Przesuwanie: kliknięcie niczego nie zaznacza ani nie otwiera') },
    { id: 'select', label: T('Zaznacz'), icon: 'cursor', title: T('Zaznaczanie punktów i obiektów bez otwierania atrybutów (kolejne: Ctrl+klik albo palcem)') },
    { id: 'info', label: T('Atrybuty'), icon: 'info', title: T('Atrybuty klikniętego obiektu') },
  ]
  const SCOPES: [typeof ui.identify, string, string][] = [
    ['top', T('pod kursorem'), T('obiekty pod kursorem (lista, gdy jest ich kilka)')],
    ['visible', T('widoczne'), T('wszystkie widoczne warstwy')],
    ['all', T('wszystkie'), T('wszystkie wczytane warstwy')],
    ['current', T('bieżąca'), T('bieżąca warstwa')],
  ]
  let scopes = $state(false)

  /** Niska mapa: pasek obok przybliżania, w dwóch kolumnach, żeby żaden przycisk nie wypadł poza nią. */
  let bar = $state<HTMLElement>()
  let height = $state(Infinity)
  $effect(() => {
    const host = bar?.offsetParent
    if (!host) return
    const watch = new ResizeObserver(() => (height = host.clientHeight))
    watch.observe(host)
    return () => watch.disconnect()
  })
  const buttons = $derived(TOOLS.length + 2 + (ui.mapTool === 'info' ? 1 : 0) + (ui.mapTool === 'select' && selected ? 1 : 0))
  const low = $derived(!env.phone && height < 140 + buttons * 48 + 20)
</script>

{#if !mapBusy()}
  <div class="maptools" class:low bind:this={bar} role="group" aria-label={T('Działanie kliknięcia na mapie')}>
    {#each TOOLS as t (t.id)}
      <button aria-pressed={ui.mapTool === t.id} title={t.title} onclick={() => (ui.mapTool = t.id)}>
        <Icon name={t.icon} size={20} /><span>{t.label}</span>
      </button>
    {/each}
    {#if ui.mapTool === 'info'}
      <div class="scopewrap">
        <button class="scope" aria-expanded={scopes} title={T('Zakres informacji: {0}', SCOPES.find((s) => s[0] === ui.identify)![2])} onclick={() => (scopes = !scopes)}>
          <Icon name="list" size={16} /><span>{SCOPES.find((s) => s[0] === ui.identify)![1]}</span>
        </button>
        {#if scopes}
          <div class="menu" role="menu" aria-label={T('Zakres informacji o obiektach')} in:drop out:fadeIn={{ duration: MOTION.fast }}>
            {#each SCOPES as [k, , l] (k)}
              <button role="menuitemradio" aria-checked={ui.identify === k} onclick={() => ((ui.identify = k), (scopes = false))}>{l}</button>
            {/each}
          </div>
        {/if}
      </div>
    {/if}
    <span class="sep" aria-hidden="true"></span>
    <button class="d3" title={T('Widok 3D: teren, bryły, chmury punktów i modele')} onclick={() => (view3d.open = true)}>
      <Icon name="cube" size={20} /><span>3D</span>
    </button>
    <button class="d3" aria-pressed={position.on} title={T('Moja pozycja z GPS i zapisy terenowe')} onclick={() => (position.on ? showGps() : void import('./gps.svelte').then((m) => m.startGps()))}>
      <Icon name="pin" size={20} /><span>GPS</span>
    </button>
    {#if ui.mapTool === 'select' && selected}
      <button class="clear" title={T('Czyści całe zaznaczenie')} aria-label={T('Wyczyść zaznaczenie ({0})', selected)} onclick={onclear}>
        <Icon name="deselect" size={20} /><span>{selected}</span>
      </button>
    {/if}
  </div>
{/if}

<style>
  .maptools {
    position: absolute;
    z-index: 2;
    top: 140px;
    left: 10px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 3px;
    border-radius: 14px;
    border: 1px solid var(--glass-edge);
    background: var(--menu-bg);
    box-shadow: 0 6px 18px var(--glass-shadow);
  }
  button {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    width: 58px;
    min-height: 46px;
    padding: 4px 2px;
    border: none;
    border-radius: 11px;
    background: transparent;
    color: var(--ink);
    font-size: 0.68rem;
    line-height: 1.1;
  }
  button:hover {
    background: var(--field-bg);
  }
  button[aria-pressed='true'] {
    background: var(--accent);
    color: var(--on-accent);
  }
  .maptools.low {
    top: 58px;
    left: 62px;
    display: grid;
    grid-template-columns: auto auto;
  }
  .low .sep {
    display: none;
  }
  .scopewrap {
    position: relative;
  }
  .scope {
    min-height: 34px;
    font-size: 0.64rem;
    color: var(--ink-soft);
    /* Dłuższy napis („pod kursorem”) w dwóch wierszach: w jednym wystawał z paska. */
    white-space: normal;
  }
  .menu {
    position: absolute;
    top: 0;
    left: calc(100% + 8px);
    z-index: 5;
    display: grid;
    min-width: 210px;
    padding: 4px;
    border-radius: 12px;
    border: 1px solid var(--glass-edge);
    background: var(--menu-bg);
    box-shadow: 0 6px 18px var(--glass-shadow);
  }
  .menu button {
    flex-direction: row;
    justify-content: flex-start;
    width: auto;
    min-height: 32px;
    padding: 4px 10px;
    font-size: 0.8rem;
  }
  .menu button[aria-checked='true'] {
    background: var(--select-bg);
    color: var(--ink);
    font-weight: 600;
  }
  .sep {
    height: 1px;
    margin: 2px 6px;
    background: var(--field-edge);
  }
  .d3 {
    color: var(--accent);
    font-weight: 600;
  }
  .clear {
    color: var(--danger);
  }
  /* Telefon: pod prawym kciukiem, nad połową ekranu, którą zasłania panel. */
  :global(.phone) .maptools {
    top: calc(62px + env(safe-area-inset-top));
    left: auto;
    right: calc(8px + env(safe-area-inset-right));
  }
</style>
