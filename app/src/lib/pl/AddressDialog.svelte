<script lang="ts">
  // Adresy z tabeli: wybór kolumn, postęp, a potem lista wierszy, które wymagają decyzji.
  import { LOCALE, T } from '../i18n'
  import Icon from '../Icon.svelte'
  import { addressOf, queries, ROLES, type Role } from './addresses'
  import { addressTable } from './addressopen.svelte'
  import { cancel, job, retry, run, saveRest, toMap, type Line } from './addressjob.svelte'

  let dialog = $state<HTMLDialogElement>()
  $effect(() => {
    if (!dialog) return
    if (addressTable.open && !dialog.open) dialog.showModal()
    else if (!addressTable.open && dialog.open) dialog.close()
  })
  const LABEL: Record<Role, string> = { whole: T('Cały adres w jednej kolumnie'), city: T('Miejscowość'), street: T('Ulica'), number: T('Numer domu'), code: T('Kod pocztowy'), commune: T('Gmina') }
  const width = $derived(Math.max(0, ...job.rows.map((r) => r.length)))
  const columnName = (i: number) => (job.header && job.rows[0]?.[i]) || T('kolumna {0}', i + 1)
  const body = $derived(job.rows.slice(job.header ? 1 : 0))
  const sample = $derived(body.slice(0, 3).map((r) => queries(addressOf(r, job.columns))[0]?.text ?? ''))
  const ready = $derived(job.columns.whole !== undefined || job.columns.city !== undefined)
  function choose(r: Role, v: string) {
    const c = { ...job.columns }
    if (v === '') delete c[r]
    else c[r] = Number(v)
    job.columns = c
  }
  const placed = $derived(job.lines.filter((l) => l.pick >= 0).length)
  // Kolejność jak w tabeli; rozstrzygnięty wiersz zostaje na liście, żeby dało się zmienić wybór.
  const todo = $derived(job.lines.filter((l) => l.state !== 'found' && l.state !== 'wait'))
  const failed = $derived(job.lines.filter((l) => l.state === 'error' || l.state === 'wait').length)
  let limit = $state(50)
  const WHY: Record<string, string> = { none: T('nie znaleziono'), many: T('kilka miejsc'), check: T('do sprawdzenia'), error: T('błąd sieci') }
  function pick(l: Line, v: string) {
    l.pick = Number(v)
    l.byHand = l.pick >= 0
  }
  const n = (x: number) => x.toLocaleString(LOCALE)
  function close() {
    cancel()
    addressTable.open = false
  }
</script>

<dialog bind:this={dialog} aria-labelledby="adr-title" onclose={close}>
  <h2 id="adr-title"><Icon name="pin" /> {T('Adresy z tabeli: {0}', job.name)}</h2>
  {#if !job.lines.length}
    <p class="hint">{T('Program wyśle do lokalizatora GUGiK same adresy, bez pozostałych kolumn. Wynik to warstwa punktów ze wszystkimi kolumnami tabeli.')}</p>
    <label class="check"><input type="checkbox" bind:checked={job.header} /> {T('Pierwszy wiersz to nagłówki')}</label>
    <div class="cols">
      {#each ROLES as r (r)}
        <label>
          <span>{LABEL[r]}</span>
          <select value={job.columns[r] ?? ''} onchange={(e) => choose(r, e.currentTarget.value)}>
            <option value="">{T('(brak)')}</option>
            {#each Array.from({ length: width }, (_, i) => i) as i (i)}<option value={i}>{columnName(i)}</option>{/each}
          </select>
        </label>
      {/each}
    </div>
    {#if ready}<p class="hint">{T('Program będzie szukał np.: {0}', sample.filter(Boolean).join(' · ') || T('(nic: sprawdź kolumny)'))}</p>{/if}
    <div class="actions">
      <button onclick={close}>{T('Anuluj')}</button>
      <button class="primary" disabled={!ready || !body.length} onclick={run}><Icon name="search" /> {T('Szukaj adresów ({0})', n(body.length))}</button>
    </div>
  {:else}
    {#if job.running}
      <progress max={job.lines.length} value={job.done} aria-label={T('Postęp')}></progress>
    {/if}
    <p role="status">{T('Sprawdzone: {0} z {1}. Z położeniem: {2}.', n(job.running ? job.done : job.lines.length - job.lines.filter((l) => l.state === 'wait').length), n(job.lines.length), n(placed))}</p>
    {#if todo.length}
      <ul class="list" aria-label={T('Adresy do decyzji')}>
        {#each todo.slice(0, limit) as l (l)}
          <li class:ok={l.pick >= 0}>
            <form onsubmit={(e) => (e.preventDefault(), retry(l))}>
              <input bind:value={l.query} aria-label={T('Szukany adres')} />
              <button type="submit" title={T('Szukaj ponownie')} aria-label={T('Szukaj ponownie')}><Icon name="search" size={16} /></button>
            </form>
            <small>{l.pick >= 0 ? T('wybrany') : WHY[l.state]}{l.address.code ? ` · ${l.address.code}` : ''}{l.address.commune ? ` · ${l.address.commune}` : ''}</small>
            {#if l.list.length}
              <select value={l.pick} onchange={(e) => pick(l, e.currentTarget.value)} aria-label={T('Miejsce dla {0}', l.query)}>
                <option value={-1}>{T('(pomiń)')}</option>
                {#each l.list as c, i (i)}<option value={i}>{c.title}{c.whole ? ` (${T('środek ulicy')})` : ''}{c.detail ? ` · ${c.detail}` : ''}</option>{/each}
              </select>
            {/if}
          </li>
        {/each}
      </ul>
      {#if todo.length > limit}<button onclick={() => (limit += 100)}>{T('Pokaż więcej ({0})', n(todo.length - limit))}</button>{/if}
    {/if}
    <div class="actions">
      {#if job.running}
        <button onclick={cancel}>{T('Przerwij')}</button>
      {:else}
        {#if failed}<button onclick={run}>{T('Szukaj pozostałych ({0})', n(failed))}</button>{/if}
        {#if placed < job.lines.length}<button onclick={saveRest}><Icon name="download" size={16} /> {T('Zapisz resztę (CSV)')}</button>{/if}
        <button onclick={close}>{T('Anuluj')}</button>
      {/if}
      <button class="primary" disabled={job.running || !placed} onclick={toMap}><Icon name="plus" /> {T('Dodaj do mapy ({0})', n(placed))}</button>
    </div>
  {/if}
</dialog>

<style>
  dialog {
    width: min(640px, calc(100vw - 32px));
    border: 1px solid var(--field-edge);
    border-radius: 18px;
    margin: auto;
    padding: 16px 18px;
    background: var(--menu-bg);
    color: var(--ink);
  }
  h2 {
    display: flex;
    gap: 8px;
    align-items: center;
    margin: 0 0 6px;
    font-size: 1.05rem;
    overflow-wrap: anywhere;
  }
  p {
    margin: 6px 0;
    font-size: 0.88rem;
  }
  .cols {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
    gap: 8px;
    margin: 8px 0;
  }
  .cols label {
    display: grid;
    gap: 2px;
    font-size: 0.82rem;
  }
  select {
    width: 100%;
    min-width: 0;
  }
  .check {
    font-size: 0.88rem;
  }
  progress {
    width: 100%;
  }
  .list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
    max-height: 46vh;
    overflow: auto;
    margin: 8px 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    gap: 4px;
    padding: 6px 8px;
    border: 1px solid var(--field-edge);
    border-radius: 10px;
  }
  li.ok {
    border-color: var(--accent);
  }
  form {
    display: flex;
    gap: 6px;
  }
  form input {
    flex: 1;
    min-width: 0;
  }
  small {
    color: var(--ink-soft);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 10px;
  }
</style>
