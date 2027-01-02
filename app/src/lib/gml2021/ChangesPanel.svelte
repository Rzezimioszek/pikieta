<script lang="ts">
  // Zmiany wobec wczytanego pliku: lista do sprawdzenia i cofnięcia oraz zapis z historią wersji.
  import { untrack } from 'svelte'
  import { LOCALE, T } from '../i18n'
  import { engine, type HistoryItem } from '../gml-engine'
  import { applyOps, className, deleteFeatures, type GmlLayer } from '../gml.svelte'
  import Icon from '../Icon.svelte'
  import { words } from './build'
  import { notify } from '../project.svelte'
  import { dropDangling } from './relations.svelte'
  import { history, saveHistory, saveList, setReason, work } from './history.svelte'

  interface Props {
    layer: GmlLayer
    onfocus: (layer: GmlLayer, feature: number) => void
  }
  let { layer, onfocus }: Props = $props()

  const MAX = 200
  let empty = $state.raw<[number, string, string][]>([])
  let list = $state.raw<HistoryItem[]>([])
  $effect(() => {
    void [layer.geomRev, layer.attrRev, layer.dataRev]
    const l = layer
    if (l.status !== 'ready' || l.released || (!l.full && !engine.native)) return void untrack(() => ((list = []), (empty = [])))
    let stale = false
    engine.history(l.doc).then(
      (r) => !stale && (list = r),
      () => !stale && (list = []),
    )
    engine.dangling(l.doc).then(
      (r) => !stale && (empty = r),
      () => !stale && (empty = []),
    )
    return () => (stale = true)
  })
  const GROUPS: [HistoryItem['k'], string][] = [
    ['a', T('Dodane')],
    ['c', T('Zmienione')],
    ['d', T('Usunięte')],
  ]
  const num = (n: number) => n.toLocaleString(LOCALE)
  let busy = $state(false)
  async function save(only: boolean) {
    busy = true
    await saveHistory(layer, only).finally(() => (busy = false))
  }
  async function clean() {
    const left = await dropDangling(layer, empty)
    if (left) notify(T('Odwołań, które trzeba poprawić ręcznie: {0}.', left), 'error')
  }
  const undo = (h: HistoryItem) => (h.k === 'a' ? deleteFeatures(layer, [h.i]) : applyOps(layer, [{ f: h.i, op: h.k === 'd' ? 'restore' : 'revert' }], h.k === 'd' ? T('przywrócenie obiektu ({0})', layer.name) : T('odrzucenie zmian obiektu ({0})', layer.name)))
</script>

<section aria-label={T('Zmiany do przekazania')}>
  <h3>{T('Zmiany do przekazania')}{#if list.length}<span class="count">{num(list.length)}</span>{/if}</h3>
  {#if !list.length}<p class="hint">{T('Od wczytania pliku nie zmieniono żadnego obiektu.')}</p>{/if}
  {#each GROUPS as [k, label] (k)}
    {@const part = list.filter((h) => h.k === k)}
    {#if part.length}
      <details>
        <summary>{label}<span class="count">{num(part.length)}</span></summary>
        {#each part.slice(0, MAX) as h (h.i)}
          <div class="item" role="group" aria-label={h.l || h.id}>
            {#if k === 'd'}<span class="what">{h.l || h.id}<small>{className(h.c)}</small></span>
            {:else}<button class="what" title={T('Przejdź do obiektu')} onclick={() => onfocus(layer, h.i)}>{h.l || h.id}<small>{className(h.c)}{h.f.length ? `: ${h.f.map(words).join(', ')}` : ''}</small></button>{/if}
            <button class="mini" title={k === 'd' ? T('Przywróć obiekt') : k === 'a' ? T('Usuń nowy obiekt') : T('Odrzuć zmiany obiektu')} aria-label={k === 'd' ? T('Przywróć obiekt') : k === 'a' ? T('Usuń nowy obiekt') : T('Odrzuć zmiany obiektu')} onclick={() => undo(h)}><Icon name={k === 'a' ? 'trash' : 'undo'} size={14} /></button>
            {#if h.f.length === 1 && h.f[0] === 'status'}<p class="hint warn">{T('Zmienił się sam status. Po wybudowaniu wpisz też geometrię i atrybuty z inwentaryzacji.')}</p>{/if}
            {#if k === 'd'}<input aria-label={T('Powód usunięcia')} placeholder={T('powód, np. nie istnieje w terenie')} value={history.reasons[h.id] ?? ''} onchange={(e) => setReason(h.id, e.currentTarget.value)} />{/if}
          </div>
        {/each}
        {#if part.length > MAX}<p class="hint">{T('Pokazano {0} z {1}.', MAX, num(part.length))}</p>{/if}
      </details>
    {/if}
  {/each}
  {#if empty.length}
    <div class="empty" role="group" aria-label={T('Puste odwołania')}>
      <p class="hint error">{T('Odwołania do usuniętych obiektów: {0}', num(empty.length))}</p>
      {#each empty.slice(0, 20) as [i, key, href], n (n)}<button class="what" title={href} onclick={() => onfocus(layer, i)}>{layer.index?.label[i] || href}<small>{className(layer.classOf(i))}: {words(key)}</small></button>{/each}
      <button onclick={clean}>{T('Usuń puste odwołania')}</button>
    </div>
  {/if}
  {#if list.length}
    <label class="survey" title={T('Trafia do nowych obiektów i nowych wersji BDOT500 i GESUT. W EGiB operat jest osobnym obiektem, na który wskazuje pole.')}>{T('Numer operatu')} <input bind:value={work.survey} placeholder="P.1234.2026.1" autocomplete="off" spellcheck="false" /></label>
    <label class="check"><input type="checkbox" bind:checked={work.archive} /> {T('Dołącz poprzednie wersje zmienionych obiektów')}</label>
    <div class="actions start">
      <button class="primary" disabled={busy} title={T('Wszystkie obiekty: zmienione z nową wersją, usunięte z datą końca')} onclick={() => save(false)}><Icon name="download" /> {T('Cały plik z historią')}</button>
      <button disabled={busy} title={T('Tylko obiekty dodane, zmienione i usunięte')} onclick={() => save(true)}><Icon name="download" /> {T('Same zmiany')}</button>
      <button title={T('Tabela CSV: rodzaj zmiany, klasa, identyfikator, zmienione pola i powód')} onclick={() => saveList(layer, list)}><Icon name="table" /> {T('Wykaz zmian')}</button>
    </div>
    <p class="hint">{T('Chwila zapisu staje się początkiem nowych wersji i końcem poprzednich. Usunięty obiekt zostaje w pliku z datą końca. Zwykły „Eksportuj GML” zapisuje obiekty bez historii.')}</p>
  {/if}
</section>

<style>
  section {
    display: grid;
    gap: 8px;
    margin-top: 14px;
    padding-top: 10px;
    border-top: 1px solid var(--field-edge);
    min-width: 0;
  }
  h3 {
    margin: 0;
    font-size: 0.86rem;
  }
  .count {
    margin-left: 6px;
    color: var(--ink-soft);
    font-weight: 400;
  }
  summary {
    cursor: pointer;
    font-size: 0.84rem;
  }
  .item {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 4px;
    align-items: center;
    padding: 4px 0;
    border-bottom: 1px solid var(--field-edge);
  }
  .item input {
    grid-column: 1 / -1;
  }
  .warn {
    grid-column: 1 / -1;
    margin: 0;
  }
  .what {
    min-width: 0;
    padding: 3px 6px;
    border: none;
    background: none;
    text-align: left;
    font-size: 0.82rem;
    overflow-wrap: anywhere;
  }
  small {
    display: block;
    color: var(--ink-soft);
  }
  .mini {
    padding: 4px 7px;
  }
  .empty {
    display: grid;
    gap: 3px;
    justify-items: start;
  }
  .survey {
    display: grid;
    gap: 3px;
    font-size: 0.82rem;
    color: var(--ink-soft);
  }
  .check {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.82rem;
  }
</style>
