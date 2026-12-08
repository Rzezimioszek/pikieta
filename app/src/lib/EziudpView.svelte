<script lang="ts">
  import { onMount } from 'svelte'
  import Icon from './Icon.svelte'
  import {
    cardUrl,
    eziudp,
    geoportalPreview,
    offlineDate,
    RODZAJE,
    saveOffline,
    search,
    TEMATY,
    validatorUrl,
    type Dataset,
    type ServiceLink,
  } from './eziudp.svelte'
  import { addServiceFromUrl } from './layers.svelte'
  import { zoomToTeryt } from './gugik.svelte'
  import { nativeHttp } from './net.svelte'
  import { openExternal } from './portals.svelte'
  import { notify, showNetLog, ui } from './project.svelte'

  let ctrl: AbortController | null = null
  let saved = $state<number | null>(null)
  let saving = $state(false)
  let filter = $state('')

  onMount(() => {
    offlineDate().then((d) => (saved = d))
  })

  const dateText = (t: number) => new Date(t).toLocaleDateString('pl-PL')

  async function run() {
    ctrl?.abort()
    ctrl = new AbortController()
    eziudp.busy = true
    eziudp.error = ''
    try {
      const r = await search(eziudp.query, ctrl.signal)
      eziudp.results = r.items
      eziudp.offline = r.offline
      eziudp.reason = r.reason ?? ''
      eziudp.searched = true
      filter = ''
    } catch (e) {
      if (!ctrl.signal.aborted) eziudp.error = e instanceof Error ? e.message : String(e)
    } finally {
      eziudp.busy = false
    }
  }

  async function storeOffline() {
    saving = true
    try {
      const n = await saveOffline()
      saved = await offlineDate()
      notify(`Zapisano listę EZiUDP na urządzeniu (${n.toLocaleString('pl-PL')} zbiorów).`)
    } catch (e) {
      notify(`Nie udało się zapisać listy: ${e instanceof Error ? e.message : String(e)}`, 'error')
    } finally {
      saving = false
    }
  }

  function pickOnMap() {
    eziudp.picking = !eziudp.picking
    if (eziudp.picking) {
      if (ui.view === 'calc') ui.view = 'split'
      notify('Kliknij miejsce na mapie, żeby ustalić gminę, powiat i województwo. Esc anuluje.')
    }
  }

  /** Kod TERYT, do którego właśnie przybliżamy (wyszukiwanie granicy w PRG). */
  let zooming = $state('')
  async function zoomTeryt(t: string) {
    const code = t.trim()
    if (!code || zooming) return
    zooming = code
    try {
      const u = await zoomToTeryt(code)
      notify(`Mapa: ${u.kind} ${u.name} (${u.teryt}).`)
    } catch (e) {
      notify(`Nie udało się przybliżyć do ${code}: ${e instanceof Error ? e.message : String(e)}`, 'error')
    } finally {
      zooming = ''
    }
  }

  function useTeryt(t: string) {
    eziudp.query.teryt = t
    run()
  }

  /** Usługi do dodania: WMS i WMTS z „przeglądania”, WFS z „pobierania”. */
  const addable = (d: Dataset): ServiceLink[] =>
    [...d.przegladania, ...d.pobierania].filter((l) => l.kind === 'wms' || l.kind === 'wmts' || l.kind === 'wfs')

  const shown = $derived.by(() => {
    const f = filter.trim().toLocaleLowerCase('pl')
    return f
      ? eziudp.results.filter((d) => `${d.zbior} ${d.organ} ${d.teryt} ${d.obszar}`.toLocaleLowerCase('pl').includes(f))
      : eziudp.results
  })

  const open = (url: string) => openExternal(url).catch((e: Error) => notify(e.message, 'error'))
  const hostOf = (url: string) => {
    try {
      return new URL(url).host
    } catch {
      return url
    }
  }
</script>

<div class="calc ez">
  {#if !nativeHttp}
    <p class="hint">
      Wersja przeglądarkowa: EZiUDP i granice PRG mogą nie odpowiadać stronom internetowym (brak CORS). Pełne działanie w
      aplikacji na komputer.
    </p>
  {/if}

  <form
    class="form"
    onsubmit={(e) => {
      e.preventDefault()
      run()
    }}
  >
    <label class="field">
      <span>TERYT</span>
      <div class="row">
        <input type="text" bind:value={eziudp.query.teryt} placeholder="np. 1209 albo 120907_4" spellcheck="false" />
        <button type="button" onclick={pickOnMap} aria-pressed={eziudp.picking} title="Wskaż miejsce na mapie">
          <Icon name="pin" size={16} />
          {eziudp.picking ? 'Kliknij na mapie…' : 'Z mapy'}
        </button>
        <button
          type="button"
          onclick={() => zoomTeryt(eziudp.query.teryt)}
          disabled={!eziudp.query.teryt.trim() || !!zooming}
          title="Przybliż mapę do jednostki o tym kodzie (granica z PRG)"
        >
          <Icon name="fit" size={16} />
          {zooming && zooming === eziudp.query.teryt.trim() ? 'Szukam…' : 'Przybliż'}
        </button>
      </div>
    </label>
    {#if eziudp.place}
      {@const p = eziudp.place}
      <div class="chips" aria-label="Jednostki we wskazanym miejscu">
        <button type="button" class:on={eziudp.query.teryt === p.wojewodztwo} onclick={() => useTeryt(p.wojewodztwo)}>województwo {p.wojewodztwo}</button>
        <button type="button" class:on={eziudp.query.teryt === p.powiat} onclick={() => useTeryt(p.powiat)}>powiat {p.powiat}</button>
        <button type="button" class:on={eziudp.query.teryt === p.gmina.teryt} onclick={() => useTeryt(p.gmina.teryt)}>gmina {p.gmina.name} {p.gmina.teryt}</button>
      </div>
    {/if}
    <div class="grid">
      <label class="field">
        <span>Rodzaj jednostki</span>
        <select bind:value={eziudp.query.rodzaj}>
          {#each RODZAJE as [v, l] (v)}<option value={v}>{l}</option>{/each}
        </select>
      </label>
      <label class="field">
        <span>Temat INSPIRE</span>
        <select bind:value={eziudp.query.temat}>
          <option value="">wszystkie</option>
          {#each TEMATY as [v, l] (v)}<option value={v}>{v} {l}</option>{/each}
        </select>
      </label>
      <label class="field">
        <span>Organ</span>
        <input type="text" bind:value={eziudp.query.organ} placeholder="np. Starosta" />
      </label>
      <label class="field">
        <span>Nazwa zbioru</span>
        <input type="text" bind:value={eziudp.query.zbior} placeholder="np. GESUT" />
      </label>
      <label class="field">
        <span>Usługa</span>
        <select bind:value={eziudp.query.usluga}>
          <option value="">dowolna</option>
          <option value="przegladania">przeglądania (WMS, WMTS)</option>
          <option value="pobierania">pobierania (WFS, ATOM)</option>
          <option value="wyszukiwania">wyszukiwania (CSW)</option>
        </select>
      </label>
    </div>
    <div class="actions start">
      <button class="primary" type="submit" disabled={eziudp.busy}><Icon name="search" /> Szukaj</button>
      <button type="button" onclick={storeOffline} disabled={saving} title="Cała lista EZiUDP (ok. 26 MB) do szukania bez sieci">
        <Icon name="download" />
        {saving ? 'Zapisywanie listy…' : saved ? `Odśwież kopię (z ${dateText(saved)})` : 'Zapisz listę na urządzeniu'}
      </button>
    </div>
  </form>

  {#if eziudp.busy}<p class="hint" role="status">Szukam w EZiUDP…</p>{/if}
  {#if eziudp.error}
    <p class="warn" role="alert">{eziudp.error} <button class="link" onclick={showNetLog}>Debuger usług</button></p>
  {/if}
  {#if eziudp.offline}
    <p class="hint">Wynik z kopii na urządzeniu z {dateText(eziudp.offline)}, bo EZiUDP nie odpowiedział: {eziudp.reason}</p>
  {/if}

  {#if eziudp.searched && !eziudp.busy}
    <div class="head">
      <strong>Zbiory: {eziudp.results.length}</strong>
      {#if eziudp.results.length > 8}<input type="search" bind:value={filter} placeholder="Zawęź wyniki" aria-label="Zawęź wyniki" />{/if}
    </div>
    {#if eziudp.results.length === 0}<p class="hint">Brak zbiorów dla tych warunków.</p>{/if}
    <ul class="list">
      {#each shown.slice(0, 300) as d (d.idiip + d.teryt + d.zbior)}
        {@const services = addable(d)}
        <li>
          <div class="title">{d.zbior}</div>
          <div class="sub">{d.organ} · TERYT {d.teryt || '—'}{d.obszar ? ` · ${d.obszar}` : ''}</div>
          <div class="btns">
            {#if d.teryt}
              <button onclick={() => zoomTeryt(d.teryt)} disabled={!!zooming} title={`Przybliż mapę do jednostki ${d.teryt}`}>
                <Icon name="fit" size={14} /> {zooming === d.teryt ? 'Szukam…' : 'Na mapie'}
              </button>
            {/if}
            {#each services as s (s.url)}
              <button
                class="add"
                onclick={() => addServiceFromUrl(s.url, s.kind === 'wfs' ? 'wfs' : s.kind === 'wmts' ? 'wmts' : 'wms')}
                title={`Dodaj warstwę z ${s.url}`}><Icon name="plus" size={14} /> {s.kind.toUpperCase()} <span class="host">{hostOf(s.url)}</span></button
              >
            {/each}
            {#each services.filter((s) => s.kind === 'wms').slice(0, 1) as s (s.url)}
              <button onclick={() => open(geoportalPreview(s.url))} title="Podgląd usługi w Geoportalu krajowym">Geoportal</button>
            {/each}
            {#each services.filter((s) => s.kind === 'wms' || s.kind === 'wfs') as s (s.url)}
              <button onclick={() => open(validatorUrl(s.url, s.kind === 'wfs' ? 'wfs' : 'wms', d.teryt, d.zbior))} title="Sprawdź usługę w walidatorze GUGiK">
                Walidator {s.kind.toUpperCase()}
              </button>
            {/each}
            {#if d.idiip}<button onclick={() => open(cardUrl(d.idiip))} title="Karta zbioru w EZiUDP">Karta EZiUDP</button>{/if}
            {#if services.length === 0 && (d.przegladania.length || d.pobierania.length)}
              {#each [...d.przegladania, ...d.pobierania] as s (s.url)}
                <button onclick={() => open(s.url)} title={s.url}>{s.kind === 'atom' ? 'ATOM' : 'Adres'}: {hostOf(s.url)}</button>
              {/each}
            {/if}
          </div>
        </li>
      {/each}
    </ul>
    {#if shown.length > 300}<p class="hint">Pokazano 300 z {shown.length}; zawęź wyszukiwanie.</p>{/if}
  {/if}
</div>

<style>
  .ez {
    display: grid;
    gap: 10px;
    align-content: start;
  }
  .form {
    display: grid;
    gap: 8px;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
    gap: 8px;
  }
  .field {
    display: grid;
    gap: 3px;
    font-size: 0.85rem;
  }
  .row {
    display: flex;
    gap: 6px;
  }
  .row input {
    flex: 1;
    min-width: 0;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chips button {
    padding: 3px 10px;
    border-radius: 999px;
    font-size: 0.8rem;
  }
  .chips button.on {
    background: var(--select-bg);
    border-color: var(--accent);
  }
  .head strong {
    white-space: nowrap;
  }
  .head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 6px;
  }
  .list li {
    padding: 8px 10px;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
    background: var(--table-bg);
    display: grid;
    gap: 3px;
  }
  .title {
    font-weight: 600;
    font-size: 0.9rem;
  }
  .sub {
    font-size: 0.78rem;
    color: var(--ink-soft);
  }
  .btns {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    margin-top: 3px;
  }
  .btns button {
    padding: 3px 9px;
    font-size: 0.78rem;
    border-radius: 8px;
  }
  .btns .add {
    font-weight: 600;
  }
  .host {
    font-weight: 400;
    color: var(--ink-soft);
  }
  .warn {
    margin: 0;
    padding: 8px 10px;
    border-left: 3px solid var(--danger);
    border-radius: 6px;
    background: color-mix(in srgb, var(--danger) 10%, transparent);
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    text-decoration: underline;
    cursor: pointer;
  }
</style>
