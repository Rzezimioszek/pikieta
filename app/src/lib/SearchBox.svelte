<script lang="ts">
  // Pole wyszukiwania nad mapą: działka, jednostka TERYT, adres albo miejscowość.
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import { fitTo } from './layers.svelte'
  import { transform } from 'ol/proj'
  import { addPoints, nextId, notify, project } from './project.svelte'
  import { search, searchState, type SearchHit } from './search.svelte'
  import { POLAND } from './poland'
  import { openViewLink } from './viewlink.svelte'

  let query = $state('')
  let hits = $state<SearchHit[]>([])
  let busy = $state(false)
  let open = $state(false)
  let error = $state('')
  let ctrl: AbortController | null = null

  async function run() {
    // Wklejony odnośnik do widoku mapy.
    if (/[?&]widok=/.test(query) || query.trim().startsWith('widok=')) {
      if (openViewLink(query)) {
        notify(T('Otwarto widok z odnośnika.'))
        query = ''
        return
      }
    }
    ctrl?.abort()
    ctrl = new AbortController()
    busy = true
    error = ''
    open = true
    try {
      hits = await search(query, ctrl.signal)
      if (!hits.length) error = T('Nic nie znaleziono.')
      if (hits.length === 1) pick(hits[0])
    } catch (e) {
      if (!ctrl.signal.aborted) error = e instanceof Error ? e.message : String(e)
    } finally {
      busy = false
    }
  }

  function pick(h: SearchHit) {
    searchState.hit = h
    fitTo(h.extent, h.crs ?? 'EPSG:2180')
  }

  function addPoint(h: SearchHit) {
    if (!h.point) return
    const [y, x] = transform(h.point, h.crs ?? 'EPSG:2180', project.crs)
    const id = nextId()
    addPoints([{ id, x, y, h: null, code: h.id }])
    notify(T('Dodano punkt {0} ({1}).', id, h.title))
  }

  function clear() {
    query = ''
    hits = []
    open = false
    error = ''
    searchState.hit = null
  }

  const KINDS = { działka: T('działka'), jednostka: T('jednostka'), adres: T('adres'), miejscowość: T('miejscowość'), arkusz: T('arkusz'), miejsce: T('miejsce') }
</script>

<div class="search">
  <form
    class="box"
    onsubmit={(e) => {
      e.preventDefault()
      run()
    }}
  >
    <Icon name="search" size={16} />
    <input
      bind:value={query}
      placeholder={POLAND ? T('Działka, adres, miejscowość, TERYT') : T('Miejsce albo adres')}
      aria-label={POLAND ? T('Znajdź działkę, adres albo jednostkę') : T('Znajdź miejsce albo adres')}
      title={!POLAND ? T('Wyszukiwanie w OpenStreetMap (Nominatim) po naciśnięciu Enter') : T('Np. 120907_4.0001.374/3, „Sułkowice 374/3”, „Kraków, Rynek Główny 1”, „Wieliczka”, 1209')}
      onfocus={() => hits.length && (open = true)}
      onkeydown={(e) => e.key === 'Escape' && (open = false)}
    />
    {#if query || searchState.hit}<button type="button" class="ib" aria-label={T('Wyczyść')} onclick={clear}><Icon name="x" size={14} /></button>{/if}
  </form>
  {#if open && (busy || error || hits.length)}
    <ul class="hits" role="listbox" aria-label={T('Wyniki wyszukiwania')}>
      {#if busy}<li class="note">{T('Szukam…')}</li>{/if}
      {#if error}<li class="note err">{error}</li>{/if}
      {#each hits as h, i (i)}
        <li class:on={searchState.hit === h}>
          <button class="hit" onclick={() => pick(h)}>
            <span class="t">{h.title}</span>
            <small>{h.crs ? '' : `${KINDS[h.kind]} · `}{h.detail}</small>
          </button>
          {#if h.point}
            <button class="ib" title={T('Dodaj jako punkt projektu')} aria-label={T('Dodaj punkt: {0}', h.title)} onclick={() => addPoint(h)}>
              <Icon name="pointAdd" size={15} />
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .search {
    position: relative;
    width: min(320px, 100%);
  }
  .box {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 6px 0 10px;
    border-radius: 13px;
    border: 1px solid var(--glass-edge);
    background: var(--glass-bg);
    -webkit-backdrop-filter: blur(18px) saturate(170%);
    backdrop-filter: blur(18px) saturate(170%);
    box-shadow: 0 6px 18px var(--glass-shadow);
  }
  .box input {
    flex: 1;
    min-width: 0;
    border: none;
    background: none;
    padding: 7px 0;
    font-size: 0.85rem;
  }
  .hits {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    right: 0;
    z-index: 5;
    list-style: none;
    margin: 0;
    padding: 4px;
    max-height: 50vh;
    overflow-x: hidden;
    overflow-y: auto;
    border-radius: 12px;
    border: 1px solid var(--field-edge);
    background: var(--menu-bg);
    box-shadow: 0 8px 24px rgb(15 23 42 / 0.25);
  }
  li {
    display: flex;
    align-items: center;
    border-radius: 8px;
  }
  li.on {
    background: var(--select-bg);
  }
  .hit {
    flex: 1;
    min-width: 0;
    white-space: normal;
    overflow-wrap: anywhere;
    display: grid;
    text-align: left;
    padding: 5px 8px;
    border: none;
    background: none;
    font-weight: 400;
  }
  .t {
    font-weight: 600;
    font-size: 0.85rem;
  }
  small {
    color: var(--ink-soft);
  }
  .note {
    padding: 6px 8px;
    font-size: 0.82rem;
    color: var(--ink-soft);
  }
  .err {
    color: var(--danger);
  }
</style>
