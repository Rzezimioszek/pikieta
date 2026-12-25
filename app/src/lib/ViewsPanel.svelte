<script lang="ts">
  // Zapisane widoki: zakładki miejsc i kompozycje warstw. Kliknięcie nazwy przywraca widok.
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import { notify, project } from './project.svelte'
  import type { SavedView } from './views'
  import { applyView, capture } from './views.svelte'

  let name = $state('')
  let place = $state(true)
  let layers = $state(true)
  let renaming = $state('')

  function add() {
    const got = capture(place, layers)
    if (!got.place && !got.layers) return
    project.views.push({ id: `v-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name: name.trim() || T('Widok {0}', project.views.length + 1), ...got })
    name = ''
  }
  function update(v: SavedView) {
    Object.assign(v, capture(!!v.place, !!v.layers))
    notify(T('Widok „{0}” zapamiętał to, co jest teraz na mapie. Cofniesz Ctrl+Z.', v.name))
  }
  function rename(v: SavedView, text: string) {
    if (text.trim()) v.name = text.trim()
    renaming = ''
  }
  const what = (v: SavedView) => (v.place && v.layers ? T('miejsce i warstwy') : v.place ? T('miejsce') : T('warstwy'))
</script>

{#if project.views.length}
  <ul>
    {#each project.views as v (v.id)}
      <li>
        {#if renaming === v.id}
          <!-- svelte-ignore a11y_autofocus -->
          <input aria-label={T('Nazwa widoku')} value={v.name} autofocus onblur={(e) => rename(v, e.currentTarget.value)} onkeydown={(e) => (e.key === 'Enter' ? rename(v, e.currentTarget.value) : e.key === 'Escape' && (e.stopPropagation(), (renaming = '')))} />
        {:else}
          <button class="txt" title={T('Pokaż ten widok')} onclick={() => applyView(v)}><span class="name">{v.name}</span><span class="sub">{what(v)}</span></button>
        {/if}
        <button class="ib" title={T('Zapamiętaj bieżący stan mapy w tym widoku')} aria-label={T('Nadpisz widok: {0}', v.name)} onclick={() => update(v)}><Icon name="save" size={15} /></button>
        <button class="ib" title={T('Zmień nazwę')} aria-label={T('Zmień nazwę widoku: {0}', v.name)} onclick={() => (renaming = v.id)}><Icon name="pencil" size={15} /></button>
        <button class="ib" title={T('Usuń widok')} aria-label={T('Usuń widok: {0}', v.name)} onclick={() => (project.views = project.views.filter((x) => x.id !== v.id))}><Icon name="x" size={15} /></button>
      </li>
    {/each}
  </ul>
{:else}
  <p class="sub">{T('Widok zapamiętuje miejsce na mapie albo włączone warstwy z ich stylem. Kompozycję warstw wybierzesz też dla każdej mapy na wydruku.')}</p>
{/if}
<form onsubmit={(e) => (e.preventDefault(), add())}>
  <input aria-label={T('Nazwa nowego widoku')} placeholder={T('nazwa nowego widoku')} bind:value={name} />
  <button type="submit" disabled={!place && !layers}><Icon name="plus" size={14} /> {T('Zapisz widok')}</button>
  <label><input type="checkbox" bind:checked={place} /> {T('miejsce i skala')}</label>
  <label><input type="checkbox" bind:checked={layers} /> {T('warstwy i style')}</label>
</form>

<style>
  ul {
    display: grid;
    gap: 4px;
    margin: 0 0 8px;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px 4px 3px 8px;
    border-radius: 10px;
    border: 1px solid var(--field-edge);
    background: var(--field-bg);
  }
  .txt {
    flex: 1;
    display: grid;
    min-width: 0;
    padding: 2px 0;
    border: none;
    background: none;
    text-align: left;
  }
  .name {
    overflow-wrap: anywhere;
    font-weight: 600;
  }
  .sub {
    margin: 0 0 8px;
    font-size: 0.74rem;
    font-weight: 400;
    color: var(--ink-soft);
  }
  .txt .sub {
    margin: 0;
  }
  .ib {
    flex: none;
    display: flex;
    padding: 4px;
    border: none;
    background: none;
  }
  form {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
  }
  form > input {
    flex: 1 1 120px;
    width: auto;
    min-width: 0;
    padding: 5px 8px;
    font-size: 0.8rem;
  }
  form button {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 5px 9px;
    font-size: 0.78rem;
  }
  label {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 0.78rem;
  }
  label input {
    width: 14px;
    height: 14px;
    margin: 0;
    accent-color: var(--accent);
  }
</style>
