<script lang="ts">
  // Data usługi z wymiarem czasu: suwak i skok o rok. Mapa pyta serwer dopiero, gdy suwak na chwilę stanie.
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import type { WmsService } from './services'
  import { stepAt, timeLabel, timeSteps, yearOff } from './wmstime'

  let { service, value, onchange }: { service: WmsService; value: string | undefined; onchange: (at: string) => void } = $props()
  const steps = $derived(timeSteps(service.time ?? ''))
  let moving = $state<number | null>(null)
  const index = $derived(moving ?? (value ? stepAt(steps, value) : steps.length - 1))
  let timer: ReturnType<typeof setTimeout> | undefined
  function set(i: number, wait: number) {
    moving = i
    clearTimeout(timer)
    timer = setTimeout(() => {
      onchange(steps[i])
      moving = null
    }, wait)
  }
</script>

{#if steps.length}
  <div class="time" role="group" aria-label={T('Data: {0}', service.label)}>
    <button title={T('Rok wcześniej')} aria-label={T('Rok wcześniej')} disabled={index <= 0} onclick={() => set(yearOff(steps, index, -1), 0)}><Icon name="chevronLeft" size={16} /></button>
    <input type="range" min="0" max={steps.length - 1} value={index} aria-label={T('Data obrazu')} aria-valuetext={timeLabel(steps[index], steps)} oninput={(e) => set(Number(e.currentTarget.value), 300)} />
    <button title={T('Rok później')} aria-label={T('Rok później')} disabled={index >= steps.length - 1} onclick={() => set(yearOff(steps, index, 1), 0)}><Icon name="chevronRight" size={16} /></button>
    <output>{timeLabel(steps[index], steps)}</output>
  </div>
  {#if service.timeNote}<p class="sub">{service.timeNote}</p>{/if}
{/if}

<style>
  .time {
    display: grid;
    grid-template-columns: auto minmax(60px, 1fr) auto;
    align-items: center;
    gap: 4px 6px;
  }
  input {
    width: 100%;
    min-width: 0;
    padding: 0;
  }
  button {
    display: grid;
    place-items: center;
    padding: 4px;
    border-radius: 8px;
  }
  output {
    grid-column: 1 / -1;
    text-align: center;
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
  }
  .sub {
    margin: 2px 0 0;
    font-size: 0.74rem;
    color: var(--ink-soft);
  }
  :global(.phone) button {
    min-width: 42px;
    min-height: 42px;
  }
</style>
