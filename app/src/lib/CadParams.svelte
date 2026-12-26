<script lang="ts">
  // Wartości wybranej zmiany obiektów: odległość, promień, ścięcie albo szyk.
  import { T } from './i18n'
  import { cad } from './geomedit.svelte'
</script>

{#if cad.op === 'offset'}
  <label title={T('0: kopia przechodzi przez kliknięte miejsce')}>{T('Odległość [m]')}<input type="number" min="0" step="any" bind:value={cad.distance} /></label>
{:else if cad.op === 'fillet'}
  <label title={T('0: dwie linie spotykają się w ostrym narożniku')}>{T('Promień [m]')}<input type="number" min="0" step="any" bind:value={cad.radius} /></label>
{:else if cad.op === 'chamfer'}
  <label title={T('Odległość od narożnika na obu ramionach; 0: ostry narożnik z dwóch linii')}>{T('Ścięcie [m]')}<input type="number" min="0" step="any" bind:value={cad.radius} /></label>
{:else if cad.op === 'array'}
  <label>{T('Odstęp [m]')}<input type="number" min="0" step="any" bind:value={cad.step} /></label>
  <label>
    {T('Kopie')}
    <select bind:value={cad.beside}>
      <option value={false}>{T('na linii, od bliższego końca')}</option>
      <option value={true}>{T('obok linii, jak zaznaczony obiekt')}</option>
    </select>
  </label>
  <label><input type="checkbox" bind:checked={cad.turn} /> {T('obracaj z linią')}</label>
{/if}

<style>
  label {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    font-size: 0.78rem;
  }
  select,
  input {
    width: auto;
    min-width: 0;
    max-width: 100%;
    padding: 3px 6px;
    font-size: 0.78rem;
  }
  input[type='number'] {
    width: 80px;
  }
</style>
