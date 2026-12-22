<script lang="ts">
  import { T } from '../i18n'
  import { tick } from 'svelte'
  import { coords } from './util'
  import { findPoint, phone, picker } from '../project.svelte'

  interface Props {
    label: string
    value: string
  }
  let { label, value = $bindable() }: Props = $props()

  let input = $state<HTMLInputElement>()
  const p = $derived(findPoint(value))
  const missing = $derived(value.trim() !== '' && !p)

  /** Po wskazaniu punktu na mapie przechodzi do kolejnego pola punktu w tym samym oknie. */
  function arm() {
    picker.label = label
    picker.fill = async (id) => {
      value = id
      await tick()
      const all = [...(input?.closest('.calc')?.querySelectorAll<HTMLInputElement>('input[data-pick]') ?? [])]
      const next = all[all.indexOf(input!) + 1]
      // Wskazywanie na mapie telefonu: kolejne pole bez klawiatury i przewijania, po ostatnim koniec.
      if (next) next.focus({ preventScroll: phone.picking })
      else if (phone.picking) picker.fill = null
    }
  }
</script>

<label class="field pf">
  {label}
  <input
    bind:this={input}
    bind:value
    data-pick
    inputmode={phone.picking ? 'none' : undefined}
    list="point-ids"
    placeholder={T('nr punktu')}
    autocomplete="off"
    onfocus={arm}
  />
  <small class:error={missing}>{missing ? T('brak punktu w projekcie') : p ? coords(p) : ' '}</small>
</label>

<style>
  small {
    min-height: 1.2em;
    font-size: 0.72rem;
    font-variant-numeric: tabular-nums;
    color: var(--ink-soft);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  small.error {
    color: var(--danger);
  }
</style>
