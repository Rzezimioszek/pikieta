<script lang="ts">
  // Co robi kliknięcie na mapie: nic (samo przesuwanie), zaznaczanie albo informacje. Przeciąganie
  // zawsze przesuwa mapę. Na czas rysowania i wskazywania przyciski znikają: kliknięcie ma wtedy inne znaczenie.
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import type { IconName } from './icons'
  import { mapBusy } from './modes.svelte'
  import { ui, type MapTool } from './project.svelte'

  let { selected, onclear }: { selected: number; onclear: () => void } = $props()

  const TOOLS: { id: MapTool; label: string; icon: IconName; title: string }[] = [
    { id: 'pan', label: T('Przesuń'), icon: 'pan', title: T('Przesuwanie: kliknięcie niczego nie zaznacza ani nie otwiera') },
    { id: 'select', label: T('Zaznacz'), icon: 'cursor', title: T('Zaznaczanie punktów i obiektów bez otwierania atrybutów (kolejne: Ctrl+klik albo palcem)') },
    { id: 'info', label: T('Atrybuty'), icon: 'info', title: T('Atrybuty klikniętego obiektu') },
  ]
</script>

{#if !mapBusy()}
  <div class="maptools" role="group" aria-label={T('Działanie kliknięcia na mapie')}>
    {#each TOOLS as t (t.id)}
      <button aria-pressed={ui.mapTool === t.id} title={t.title} onclick={() => (ui.mapTool = t.id)}>
        <Icon name={t.icon} size={20} /><span>{t.label}</span>
      </button>
    {/each}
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
