<script lang="ts">
  // Zgodność pliku ze schematem: błędy pogrupowane według klasy i pola, z przejściem do obiektu.
  import { LOCALE, T } from '../i18n'
  import Icon from '../Icon.svelte'
  import { untrack } from 'svelte'
  import type { Conformity } from '../gml-engine'
  import { className, type GmlLayer } from '../gml.svelte'
  import { conform, reports } from './report.svelte'
  import { baseOf, fieldAt, STANDARD, type BaseName } from './standard'

  interface Props {
    layer: GmlLayer
    onfocus: (layer: GmlLayer, feature: number) => void
  }
  let { layer, onfocus }: Props = $props()

  const MAX = 100
  const now = $derived(reports.get(layer.id))
  const data = $derived(now?.data)
  const busy = $derived(!!now?.busy)
  const error = $derived(now?.error)
  const num = (n: number) => n.toLocaleString(LOCALE)
  const used = $derived((data?.bases ?? []).filter(([, n]) => n > 0) as [BaseName, number][])

  // Po każdej zmianie w warstwie (także po cofnięciu) wynik liczy się od nowa.
  $effect(() => {
    void [layer.geomRev, layer.attrRev, layer.dataRev]
    const l = layer
    if (!untrack(() => reports.get(l.id)?.data) || l.status !== 'ready' || l.released) return
    const t = setTimeout(() => void conform(l), 300)
    return () => clearTimeout(t)
  })

  type Found = Conformity['found'][number]
  const fieldOf = (g: Found) => {
    const b = baseOf(g.c, used.map(([n]) => n))
    return b && fieldAt(STANDARD[b], g.c, g.f)
  }
  /** Brak danych w polu nieobowiązkowym i odwołanie poza plik (wycinek z ośrodka) to uwagi, a nie błędy. */
  const soft = (g: Found) => g.k === 'ref' || (g.k === 'empty' && fieldOf(g)?.[2] === 0)
  const GEOMETRY: Record<string, string> = { P: T('punkt'), L: T('linia'), A: T('wielobok'), MA: T('wieloboki'), ML: T('linie') }
  const TYPES: Record<string, string> = { i: T('liczba całkowita'), d: T('liczba z kropką'), m: T('liczba z kropką'), b: 'true / false', t: T('data i godzina, np. 2026-01-31T12:00:00'), D: T('data, np. 2026-01-31'), uuid: T('32 znaki w grupach 8-4-4-4-12'), ns: T('np. PL.PZGiK.1234.EGIB') }
  function text(g: Found): string {
    const [kind, of] = (fieldOf(g)?.[1] ?? '').split(':')
    switch (g.k) {
      case 'noclass':
        return T('tej klasy nie ma w standardzie')
      case 'unknown':
        return T('tego pola nie ma w standardzie')
      case 'missing':
        return T('brak pola obowiązkowego')
      case 'empty':
        return T('pole jest puste')
      case 'few':
        return T('za mało powtórzeń, potrzeba co najmniej {0}', g.v)
      case 'many':
        return T('za dużo powtórzeń, dozwolonych najwyżej {0}', g.v)
      case 'order':
        return T('pole w złej kolejności')
      case 'list':
        return T('wartości „{0}” nie ma w słowniku', g.v)
      case 'type':
        return g.v ? T('zła wartość „{0}”; ma być: {1}', g.v, TYPES[kind] ?? '') : T('zła wartość; ma być: {0}', TYPES[kind] ?? '')
      case 'ref':
        return T('wskazanego obiektu nie ma w pliku')
      case 'class':
        return T('wskazuje na {0}, a powinno na {1}', g.v, of ?? '')
      case 'geometry':
        return T('geometria {0}; ma być: {1}', g.v, GEOMETRY[of ?? ''] ?? '')
      case 'old':
        return T('zapis ze starszej wersji standardu')
    }
  }
  const errors = $derived(data?.found.filter((g) => !soft(g)) ?? [])
  const notes = $derived(data?.found.filter(soft) ?? [])
</script>

{#snippet rows(list: Found[])}
  {#each list as g (`${g.c}|${g.f}|${g.k}|${g.v}`)}
    <details>
      <summary><b>{className(g.c)}</b>{g.f ? ` · ${g.f}` : ''}<br />{text(g)} <span class="n">{num(g.n)}</span></summary>
      {#if fieldOf(g)?.[4]}<p class="hint">{fieldOf(g)![4]}</p>{/if}
      <div class="objects">
        {#each g.list.slice(0, MAX) as i (i)}<button onclick={() => onfocus(layer, i)}>{layer.index?.label[i] || i + 1}</button>{/each}
      </div>
      {#if g.n > MAX}<p class="hint">{T('Pokazano {0} z {1}.', MAX, num(g.n))}</p>{/if}
    </details>
  {/each}
{/snippet}

<section aria-label={T('Zgodność ze standardem 2021')}>
  <h3>
    {T('Zgodność ze standardem 2021')}
    {#if data && used.length}<span class="b" class:ok={!errors.length}>{errors.length ? T('rodzajów błędów: {0}', num(errors.length)) : T('bez błędów')}</span>{/if}
  </h3>
  {#if !data}
    <button disabled={busy || layer.status !== 'ready'} onclick={() => conform(layer)}><Icon name="search" /> {busy ? T('Sprawdzanie…') : T('Sprawdź według schematu')}</button>
    <p class="hint">{T('Klasy, pola obowiązkowe, słowniki, typy wartości i odwołania według schematów GUGiK dla EGiB, GESUT i BDOT500.')}</p>
  {:else if !used.length}
    <p class="hint">{T('W pliku nie ma obiektów w standardzie z 2021 r. (EGiB, GESUT, BDOT500).')}</p>
  {:else}
    <p class="hint">
      {#each used as [n, c] (n)}{T('{0}: sprawdzono obiektów {1}, schemat {2} z {3}.', n, num(c), STANDARD[n].version, STANDARD[n].date)}{' '}{/each}
      {#if data.archived}{T('Pominięto wersje archiwalne: {0}.', num(data.archived))}{/if}
    </p>
    {@render rows(errors)}
    {#if notes.length}
      <h4>{T('Uwagi')}</h4>
      {@render rows(notes)}
    {/if}
  {/if}
  {#if error}<p class="bad" role="alert">{error}</p>{/if}
</section>

<style>
  h3,
  h4 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 14px 0 8px;
    font-size: 0.86rem;
  }
  .b {
    padding: 1px 8px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--accent) 25%, transparent);
    color: var(--accent);
    font-size: 0.7rem;
    font-weight: 600;
  }
  .b.ok {
    background: color-mix(in srgb, var(--ok) 22%, transparent);
    color: var(--ok);
  }
  details {
    padding: 4px 0;
    border-bottom: 1px solid var(--field-edge);
    font-size: 0.82rem;
  }
  summary {
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  .n {
    color: var(--ink-soft);
    font-variant-numeric: tabular-nums;
  }
  .objects {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    max-height: 200px;
    margin-top: 6px;
    overflow: auto;
  }
  .objects button {
    padding: 2px 8px;
    font-size: 0.78rem;
  }
  .bad {
    color: var(--danger);
  }
</style>
