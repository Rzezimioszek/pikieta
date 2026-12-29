<script lang="ts">
  // Połączenie z bazą PostGIS i wybór tabeli do wczytania.
  import { gdal, gdalInfo } from './gdal.svelte'
  import { LOCALE, T } from './i18n'
  import Icon from './Icon.svelte'
  import { connect, forget, loadTable, nameOf, newConnection, postgis, type Connection, type Table } from './postgis.svelte'

  let dialog = $state<HTMLDialogElement>()
  let form = $state<Connection>(newConnection())
  let password = $state('')
  let remember = $state(false)
  let busy = $state(false)
  let error = $state('')
  let find = $state('')
  let chosen = $state<Table | null>(null)
  let view = $state(true)
  let filter = $state('')

  $effect(() => {
    if (!dialog) return
    if (postgis.open) void gdalInfo()
    if (postgis.open && !dialog.open) dialog.showModal()
    else if (!postgis.open && dialog.open) dialog.close()
  })

  const shown = $derived(
    (postgis.tables ?? []).filter((t) => `${t.schema}.${t.name}`.toLowerCase().includes(find.trim().toLowerCase())),
  )
  const keyOf = (t: Table) => `${t.schema}.${t.name}.${t.column}`

  async function run() {
    busy = true
    error = ''
    chosen = null
    try {
      const r = await connect($state.snapshot(form), password, remember)
      remember = r.saved
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      // Hasło nie zostaje w interfejsie: dalej pamięta je Rust.
      password = ''
      busy = false
    }
  }
  function use(c: Connection) {
    form = { ...c }
    password = ''
    remember = true
    run()
  }
  function back() {
    postgis.tables = null
    chosen = null
    error = ''
  }
  async function load() {
    const t = chosen
    if (!t) return
    postgis.open = false
    // Nieudane wczytanie: okno wraca z tymi samymi ustawieniami, żeby poprawić warunek.
    if (!(await loadTable(t, { view: view && t.srid > 0, filter }))) postgis.open = true
  }
</script>

<dialog bind:this={dialog} class="surface" aria-labelledby="pg-title" onclose={() => { postgis.open = false; password = '' }}>
  <h2 id="pg-title"><Icon name="table" /> {T('Baza PostGIS')}</h2>
  {#if !postgis.tables}
    {#if gdal.info === null || gdal.info?.postgres === false}
      <p class="missing">
        {gdal.info ? T('GDAL na tym komputerze nie obsługuje baz PostgreSQL.') : T('Do połączenia z bazą potrzebny jest GDAL, którego nie ma na tym komputerze.')}
        <button onclick={() => { postgis.open = false; gdal.open = true }}>{T('Jak zainstalować')}</button>
      </p>
    {/if}
    {#if postgis.connections.length}
      <ul aria-label={T('Zapisane połączenia')}>
        {#each postgis.connections as c (nameOf(c))}
          <li>
            <button class="grow" disabled={busy} onclick={() => use(c)}>{nameOf(c)}</button>
            <button disabled={busy} title={T('Usuń połączenie i zapamiętane hasło')} aria-label={T('Usuń połączenie {0}', nameOf(c))} onclick={() => forget(c)}><Icon name="trash" /></button>
          </li>
        {/each}
      </ul>
    {/if}
    <form
      onsubmit={(e) => {
        e.preventDefault()
        run()
      }}
    >
      <label class="wide">{T('Serwer')} <input required bind:value={form.host} placeholder="gis.example.com" autocomplete="off" spellcheck="false" /></label>
      <label>{T('Port')} <input required type="number" min="1" max="65535" bind:value={form.port} /></label>
      <label class="wide">{T('Baza danych')} <input required bind:value={form.database} autocomplete="off" spellcheck="false" /></label>
      <label>
        SSL
        <select bind:value={form.ssl}>
          <option value="prefer">{T('gdy serwer umie')}</option>
          <option value="require">{T('wymagane')}</option>
          <option value="verify-full">{T('wymagane, sprawdź certyfikat')}</option>
          <option value="disable">{T('wyłączone')}</option>
        </select>
      </label>
      <label class="wide">{T('Użytkownik')} <input required bind:value={form.user} autocomplete="off" spellcheck="false" /></label>
      <label>{T('Hasło')} <input type="password" bind:value={password} autocomplete="off" /></label>
      <label class="check"><input type="checkbox" bind:checked={remember} /> {T('Zapamiętaj hasło w systemowym magazynie haseł')}</label>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <div class="actions">
        <button type="button" onclick={() => (postgis.open = false)}>{T('Anuluj')}</button>
        <button class="primary" disabled={busy}>{busy ? T('Łączenie…') : T('Połącz')}</button>
      </div>
    </form>
  {:else}
    <p class="hint">{postgis.current ? nameOf(postgis.current) : ''}. {T('Pikieta wczytuje kopię tabeli do pliku. Zmiany trafią do bazy dopiero, gdy je zapiszesz we właściwościach warstwy, w części „Baza PostGIS”.')}</p>
    <input placeholder={T('Szukaj tabeli')} aria-label={T('Szukaj tabeli')} bind:value={find} />
    <div class="tables" role="radiogroup" aria-label={T('Tabele')}>
      {#each shown as t (keyOf(t))}
        <label class="row">
          <input type="radio" name="pg-table" checked={chosen === t} onchange={() => (chosen = t)} />
          <strong>{t.schema}.{t.name}</strong>
          <small>{t.column} · {t.kind.toLowerCase()} · {t.srid > 0 ? `EPSG:${t.srid}` : T('bez układu')}{t.count === null ? '' : ` · ${T('ok. {0} obiektów', t.count.toLocaleString(LOCALE))}`}</small>
        </label>
      {:else}
        <p class="hint">{postgis.tables.length ? T('Brak tabel o takiej nazwie.') : T('W bazie nie ma tabel z geometrią, które możesz czytać.')}</p>
      {/each}
    </div>
    <label class="check"><input type="checkbox" checked={view && chosen?.srid !== 0} disabled={chosen?.srid === 0} onchange={(e) => (view = e.currentTarget.checked)} /> {T('Tylko obiekty z widocznej części mapy')}</label>
    <label>{T('Warunek SQL (niekonieczny)')} <input bind:value={filter} placeholder="pow > 1000 AND obreb = '0001'" spellcheck="false" autocomplete="off" /></label>
    <div class="actions">
      <button onclick={back}>{T('Inne połączenie')}</button>
      <button onclick={() => (postgis.open = false)}>{T('Anuluj')}</button>
      <button class="primary" disabled={!chosen} onclick={load}><Icon name="download" /> {T('Wczytaj')}</button>
    </div>
  {/if}
</dialog>

<style>
  dialog {
    width: min(560px, calc(100vw - 32px));
    margin: auto;
    padding: 16px 18px;
    border: 1px solid var(--field-edge);
    border-radius: 18px;
    background: var(--menu-bg);
    color: var(--ink);
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 10px;
    font-size: 1.05rem;
  }
  form {
    display: grid;
    grid-template-columns: 2fr 1fr;
    gap: 10px;
  }
  label {
    display: grid;
    gap: 4px;
    font-size: 0.85rem;
  }
  .check {
    display: flex;
    grid-column: 1 / -1;
    align-items: center;
    gap: 8px;
    margin: 8px 0;
  }
  ul {
    display: grid;
    gap: 4px;
    max-height: 25vh;
    margin: 0 0 12px;
    padding: 0;
    overflow: auto;
    list-style: none;
  }
  li {
    display: flex;
    gap: 6px;
  }
  .grow {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-align: left;
    text-overflow: ellipsis;
  }
  .tables {
    display: grid;
    gap: 4px;
    max-height: 38vh;
    margin: 8px 0;
    overflow: auto;
  }
  .row {
    grid-template-columns: auto 1fr;
    column-gap: 8px;
    padding: 6px 8px;
    border: 1px solid var(--field-edge);
    border-radius: 10px;
  }
  .row small {
    grid-column: 2;
    color: var(--ink-soft);
  }
  .missing {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin: 0 0 12px;
    font-size: 0.85rem;
  }
  .missing button {
    flex: none;
  }
  .error {
    grid-column: 1 / -1;
    margin: 0;
    color: var(--danger);
  }
  .actions {
    display: flex;
    grid-column: 1 / -1;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 10px;
  }
</style>
