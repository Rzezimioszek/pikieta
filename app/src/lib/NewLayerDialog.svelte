<script lang="ts">
  // Okno nowej warstwy.
  import { T } from './i18n'
  import { crsLabel } from './crs'
  import Icon from './Icon.svelte'
  import type { DrawKind } from './gml.svelte'
  import type { FieldKind } from './gml-engine'
  import { createLayer, FIELD_KINDS, NEW_FORMATS, newLayer, NO_FIELDS, type Draft } from './newlayer.svelte'
  import { gml2021 } from './gml2021/module.svelte'
  import { project } from './project.svelte'

  const KINDS: [DrawKind, string][] = [
    ['Point', T('punkty')],
    ['LineString', T('linie')],
    ['Polygon', T('wieloboki')],
  ]
  const NAMES: Record<string, string> = { text: T('tekst'), int: T('liczba całkowita'), real: T('liczba'), bool: T('tak/nie'), date: T('data') }

  const fresh = (): Draft => ({ name: T('Nowa warstwa'), geometry: 'Polygon', z: false, format: 'gpkg', fields: [{ name: 'nazwa', kind: 'text' }] })
  let dialog = $state<HTMLDialogElement>()
  let form = $state<Draft>(fresh())
  $effect(() => {
    if (!dialog) return
    if (newLayer.open && !dialog.open) {
      form = fresh()
      dialog.showModal()
    } else if (!newLayer.open && dialog.open) dialog.close()
  })

  /** Pusty plik GML: klasy i pola daje standard. */
  const standard = $derived(form.format === 'gml')
  const plain = $derived(NO_FIELDS.includes(form.format))
  const names = $derived(form.fields.map((f) => f.name.trim().toLowerCase()).filter(Boolean))
  const twice = $derived(names.find((n, i) => names.indexOf(n) !== i))

  function create() {
    if (!form.name.trim() || twice) return
    newLayer.open = false
    if (standard) return void import('./gml2021/make.svelte').then((m) => m.newFile(`${form.name.trim().replace(/\.gml$/i, '')}.gml`))
    createLayer({ ...$state.snapshot(form), z: form.z || plain, fields: $state.snapshot(form.fields) as Draft['fields'] })
  }
</script>

<dialog bind:this={dialog} class="surface" aria-labelledby="new-layer" onclose={() => (newLayer.open = false)}>
  <h2 id="new-layer"><Icon name="plus" /> {T('Nowa warstwa')}</h2>
  <form
    onsubmit={(e) => {
      e.preventDefault()
      create()
    }}
  >
    <label>{T('Nazwa')} <input required bind:value={form.name} /></label>
    <div class="two">
      {#if !standard}<label>
        {T('Geometria')}
        <select bind:value={form.geometry}>{#each KINDS as [k, l] (k)}<option value={k}>{l}</option>{/each}</select>
      </label>{/if}
      <label>
        {T('Format zapisu')}
        <select bind:value={form.format}>{#each NEW_FORMATS as [k, l] (k)}<option value={k}>{l}</option>{/each}{#if gml2021.on}<option value="gml">{T('GML 2021 (EGiB, GESUT, BDOT500)')}</option>{/if}</select>
      </label>
    </div>
    {#if !standard}<label class="check"><input type="checkbox" checked={form.z || plain} disabled={plain} onchange={(e) => (form.z = e.currentTarget.checked)} /> {T('Z wysokościami (H w każdym wierzchołku)')}</label>{/if}
    {#if standard}<p class="hint">{T('Pusty plik w układzie {0}. Rodzaj obiektu wybierzesz w karcie „Kartowanie”.', crsLabel(project.crs))}</p>{:else}<p class="hint">{T('Układ: {0}. Format zmienisz też później, przy zapisie.', crsLabel(project.crs))}</p>
    <fieldset>
      <legend>{T('Pola')}</legend>
      {#each form.fields as f, i (i)}
        <div class="row">
          <input aria-label={T('Nazwa pola {0}', i + 1)} placeholder={T('nazwa pola')} bind:value={f.name} />
          <select aria-label={T('Typ pola {0}', i + 1)} bind:value={f.kind}>{#each FIELD_KINDS as k (k)}<option value={k}>{NAMES[k]}</option>{/each}</select>
          <button type="button" title={T('Usuń pole')} aria-label={T('Usuń pole {0}', f.name || i + 1)} onclick={() => form.fields.splice(i, 1)}><Icon name="trash" /></button>
        </div>
      {/each}
      <button type="button" class="mini" onclick={() => form.fields.push({ name: '', kind: 'text' as FieldKind })}><Icon name="plus" size={14} /> {T('Dodaj pole')}</button>
      {#if plain}<p class="hint">{T('Ten format nie zapisuje pól; zostaną w projekcie.')}</p>{/if}
      {#if twice}<p class="error" role="alert">{T('Pole {0} jest dwa razy.', twice)}</p>{/if}
    </fieldset>{/if}
    <div class="actions">
      <button type="button" onclick={() => (newLayer.open = false)}>{T('Anuluj')}</button>
      <button class="primary" disabled={!form.name.trim() || !!twice}>{standard ? T('Utwórz') : T('Utwórz i rysuj')}</button>
    </div>
  </form>
</dialog>

<style>
  dialog {
    width: min(520px, calc(100vw - 24px));
    padding: 18px;
    color: var(--ink);
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 12px;
    font-size: 1.1rem;
  }
  form {
    display: grid;
    gap: 12px;
  }
  label {
    display: grid;
    gap: 3px;
    font-size: 0.85rem;
  }
  .two {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .check input {
    width: auto;
  }
  fieldset {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 10px;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
    font-size: 0.85rem;
  }
  .row {
    display: grid;
    grid-template-columns: 1fr 10rem auto;
    gap: 6px;
  }
  .mini {
    justify-self: start;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .hint {
    margin: 0;
    font-size: 0.78rem;
    color: var(--ink-soft);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
