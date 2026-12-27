<script lang="ts">
  // Zapisane adresy usług: otwarcie jednym kliknięciem, poprawianie, przenoszenie plikiem.
  import type { SavedAddress } from './addresslist'
  import { exportAddresses, forgetAddress, importAddresses, saveAddress } from './addresses.svelte'
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import { AUTO_LABEL, type AutoKind } from './ogc'
  import { ui } from './project.svelte'

  let { onopen }: { onopen: (a: SavedAddress) => void } = $props()

  let query = $state('')
  /** Poprawiany wpis; `new`: dopisywany ręcznie. */
  let edit = $state<string | null>(null)
  let form = $state({ url: '', kind: 'auto', name: '', group: '', note: '' })
  const label = (k: string) => (k === 'auto' ? T('Auto (rozpoznaj)') : (AUTO_LABEL[k as AutoKind] ?? k))
  const fold = (t: string) => t.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '')
  const names = $derived([...new Set(ui.addresses.map((a) => a.group).filter(Boolean))].sort((a, b) => a.localeCompare(b)))
  const groups = $derived.by(() => {
    const words = fold(query).split(/\s+/).filter(Boolean)
    const list = ui.addresses.filter((a) => words.every((w) => fold(`${a.name} ${a.url} ${a.group} ${a.note} ${a.kind}`).includes(w)))
    return [...names, ''].map((g) => ({ name: g, list: list.filter((a) => a.group === g).sort((a, b) => a.name.localeCompare(b.name)) })).filter((g) => g.list.length)
  })
  function start(a?: SavedAddress) {
    edit = a?.id ?? 'new'
    form = a ? { url: a.url, kind: a.kind, name: a.name, group: a.group, note: a.note } : { url: '', kind: 'auto', name: '', group: '', note: '' }
  }
  function keep(e: SubmitEvent) {
    e.preventDefault()
    if (saveAddress(form, edit === 'new' ? undefined : (edit ?? undefined))) edit = null
  }
</script>

{#snippet editor()}
  <form class="edit" onsubmit={keep}>
    <label class="all">{T('Adres usługi')}<input type="url" required spellcheck="false" bind:value={form.url} /></label>
    <label>{T('Nazwa')}<input bind:value={form.name} /></label>
    <label>
      {T('Rodzaj')}
      <select bind:value={form.kind}>
        {#each ['auto', ...Object.keys(AUTO_LABEL)] as k (k)}<option value={k}>{label(k)}</option>{/each}
      </select>
    </label>
    <label>{T('Grupa')}<input list="address-groups" bind:value={form.group} /></label>
    <label>{T('Notatka')}<input bind:value={form.note} /></label>
    <div class="acts all">
      <button type="button" onclick={() => (edit = null)}>{T('Anuluj')}</button>
      <button class="primary">{T('Zapisz')}</button>
    </div>
  </form>
{/snippet}

<div class="mine">
  <datalist id="address-groups">{#each names as g (g)}<option value={g}></option>{/each}</datalist>
  {#if ui.addresses.length > 6}<input type="search" placeholder={T('Szukaj w zapisanych')} aria-label={T('Szukaj w zapisanych')} bind:value={query} />{/if}
  {#each groups as g (g.name)}
    {#if g.name || groups.length > 1}<p class="group">{g.name || T('Bez grupy')}</p>{/if}
    <ul>
      {#each g.list as a (a.id)}
        <li>
          {#if edit === a.id}{@render editor()}
          {:else}
            <button class="open" title={a.url} onclick={() => onopen(a)}>
              <strong>{a.name}</strong>
              <small>{label(a.kind)} · {a.url}</small>
              {#if a.note}<small>{a.note}</small>{/if}
            </button>
            <button class="ib" title={T('Zmień')} aria-label={T('Zmień: {0}', a.name)} onclick={() => start(a)}><Icon name="pencil" size={15} /></button>
            <button class="ib" title={T('Usuń z listy')} aria-label={T('Usuń z listy: {0}', a.name)} onclick={() => forgetAddress(a.id)}><Icon name="trash" size={15} /></button>
          {/if}
        </li>
      {/each}
    </ul>
  {:else}
    <p class="hint">{ui.addresses.length ? T('Nic nie pasuje do „{0}”.', query) : T('Tu trafią adresy usług, które zapiszesz. Sprawdź usługę na karcie „Usługa z adresu” i wybierz „Zapisz adres”, dopisz adres ręcznie albo wczytaj połączenia z QGIS.')}</p>
  {/each}
  {#if edit === 'new'}{@render editor()}{/if}
  <div class="acts">
    <button onclick={() => start()}><Icon name="plus" size={15} /> {T('Dopisz adres')}</button>
    <button title={T('Lista z Pikiety (JSON), połączenia zapisane w QGIS (XML) albo adresy w wierszach')} onclick={importAddresses}><Icon name="upload" size={15} /> {T('Wczytaj z pliku')}</button>
    <button disabled={!ui.addresses.length} onclick={exportAddresses}><Icon name="save" size={15} /> {T('Zapisz do pliku')}</button>
  </div>
  <p class="hint">{T('Lista jest na tym urządzeniu. Haseł nie zapisuje.')}</p>
</div>

<style>
  .mine {
    display: grid;
    gap: 8px;
    min-width: 0;
  }
  ul {
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }
  .open {
    flex: 1;
    display: grid;
    gap: 1px;
    min-width: 0;
    padding: 7px 10px;
    border-radius: 10px;
    text-align: left;
  }
  .open :is(strong, small) {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  small,
  .hint {
    font-size: 0.74rem;
    color: var(--ink-soft);
  }
  .hint {
    margin: 0;
  }
  .ib {
    display: grid;
    flex: none;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border-radius: 10px;
  }
  .group {
    margin: 6px 0 0;
    font-size: 0.72rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink-soft);
  }
  .edit {
    flex: 1;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    padding: 10px;
    border: 1px solid var(--accent);
    border-radius: 12px;
  }
  .edit label {
    display: grid;
    gap: 3px;
    min-width: 0;
    font-size: 0.76rem;
  }
  .all {
    grid-column: 1 / -1;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .edit .acts {
    justify-content: flex-end;
  }
  .acts button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
</style>
