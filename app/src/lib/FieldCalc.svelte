<script lang="ts">
  // Kalkulator pól: wartość z wyrażenia do istniejącego albo nowego pola, dla wszystkich albo zaznaczonych obiektów.
  import { coreText, LOCALE, T } from './i18n'
  import ExprInput from './ExprInput.svelte'
  import type { Fields } from './gml-engine'
  import { calculateField, type GmlLayer } from './gml.svelte'
  import Icon from './Icon.svelte'
  import { notify } from './project.svelte'

  interface Props {
    layer: GmlLayer
    cls: string
    fields: Fields
    selected: number[]
    onclose: () => void
  }
  let { layer, cls, fields, selected, onclose }: Props = $props()

  const TYPES: [string, string][] = [
    ['real', T('liczba')],
    ['int', T('liczba całkowita')],
    ['text', T('tekst')],
    ['date', T('data')],
    ['bool', T('tak/nie')],
  ]
  let dialog = $state<HTMLDialogElement>()
  $effect(() => dialog?.showModal())

  const editable = $derived(fields.keys.filter((_, i) => fields.editable[i]))
  // svelte-ignore state_referenced_locally
  let fresh = $state(!layer.isGml)
  let key = $state('')
  let name = $state('')
  let type = $state('real')
  let expr = $state('')
  let valid = $state(false)
  // svelte-ignore state_referenced_locally
  let only = $state(selected.length > 0)
  let busy = $state(false)
  let error = $state('')

  const target = $derived(fresh ? name.trim() : key || editable[0] || '')
  async function run() {
    busy = true
    error = ''
    try {
      const n = await calculateField(layer, { cls, key: target, expr, type: fresh ? type : undefined, list: only ? [...selected].sort((a, b) => a - b) : undefined })
      notify(T('Pole {0}: zmieniono {1} obiektów. Cofniesz Ctrl+Z.', target, n.toLocaleString(LOCALE)))
      onclose()
    } catch (e) {
      error = coreText(e instanceof Error ? e.message : String(e))
    } finally {
      busy = false
    }
  }
</script>

<dialog bind:this={dialog} aria-labelledby="calc-title" {onclose}>
  <h2 id="calc-title"><Icon name="sigma" /> {T('Kalkulator pól')}</h2>
  {#if !layer.isGml}
    <div class="row" role="radiogroup" aria-label={T('Pole wyniku')}>
      <label><input type="radio" bind:group={fresh} value={true} /> {T('nowe pole')}</label>
      <label><input type="radio" bind:group={fresh} value={false} disabled={!editable.length} /> {T('istniejące pole')}</label>
    </div>
  {/if}
  {#if fresh}
    <div class="row">
      <label class="grow">{T('Nazwa')}<input bind:value={name} /></label>
      <label>{T('Typ')}<select bind:value={type}>{#each TYPES as [k, n] (k)}<option value={k}>{n}</option>{/each}</select></label>
    </div>
  {:else}
    <label class="row">{T('Pole')}<select value={target} onchange={(e) => (key = e.currentTarget.value)}>{#each editable as k (k)}<option value={k}>{k}</option>{/each}</select></label>
  {/if}
  <div class="row col">
    <span>{T('Wyrażenie')}</span>
    <ExprInput {layer} {cls} label={T('Wyrażenie')} placeholder={T('np. round($area, 2)')} value={expr} onchange={(v) => (expr = v)} onvalid={(ok) => (valid = ok)} />
  </div>
  <p class="hint">{T('$area i $length są liczone w układzie projektu, na płaszczyźnie odwzorowania.')}</p>
  {#if selected.length}
    <label class="row"><input type="checkbox" bind:checked={only} /> {T('tylko zaznaczone obiekty ({0})', selected.length.toLocaleString(LOCALE))}</label>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <div class="actions">
    <button onclick={onclose}>{T('Anuluj')}</button>
    <button class="primary" disabled={busy || !valid || !expr.trim() || !target} onclick={run}>{busy ? T('liczę…') : T('Oblicz')}</button>
  </div>
</dialog>

<style>
  dialog {
    width: min(480px, calc(100vw - 32px));
    margin: auto;
    padding: 16px 18px;
    border: 1px solid var(--field-edge);
    border-radius: 18px;
    background: var(--menu-bg);
    color: var(--ink);
    font-size: 0.86rem;
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 10px;
    font-size: 1.05rem;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 14px;
    margin-bottom: 10px;
  }
  .row label {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .row input[type='radio'],
  .row input[type='checkbox'] {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--accent);
  }
  .grow {
    flex: 1;
  }
  .col {
    display: grid;
    gap: 4px;
  }
  select {
    width: auto;
  }
</style>
