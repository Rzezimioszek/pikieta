<script lang="ts">
  // Pola klasy według standardu: słowniki, typy, powtórzenia i odwołania. Dla nowego obiektu i dla istniejącego.
  import type { Snippet } from 'svelte'
  import { T } from '../i18n'
  import Icon from '../Icon.svelte'
  import { allowed, fits, kindsOf, lacking, tidy, typed, unitOf, words, type Item, type Values } from './build'
  import { fieldsOf, STANDARD, type BaseName, type Field } from './standard'

  interface Props {
    base: BaseName
    cls: string
    values: Values
    onput: (f: Field, items: Item[]) => void
    /** Identyfikatory zaznaczonych obiektów, na które pole może wskazać. */
    pick: (cls: string) => Promise<string[]>
    /** Identyfikatory obiektów, które pasują położeniem. */
    place?: (cls: string) => Promise<string[]>
    /** Wskazane obiekty w pełnej postaci (podgląd i przejście). */
    linked?: Snippet<[string]>
  }
  let { base, cls, values, onput, pick, place, linked }: Props = $props()

  const s = $derived(STANDARD[base])
  const fields = $derived(fieldsOf(s, cls).filter(typed))
  const must = $derived(fields.filter((f) => f[2] > 0))
  const may = $derived(fields.filter((f) => !f[2]))
  const lack = $derived(new Set(lacking(s, cls, values)))
  const used = $derived(may.filter((f) => values[f[0]]?.length).length)

  /** Obie strony odwołania mają miejsce na mapie. */
  const placeable = (of: string) => [cls, of].every((c) => kindsHere.some((k) => k.shapes.length && allowed(s, c).includes(k.cls)))
  const kindsHere = $derived(kindsOf(base))
  let hint = $state('')
  const many = (f: Field) => f[3] !== 1
  const set = (f: Field, i: number, item: Item) => {
    const list = [...(values[f[0]] ?? [])]
    list[i] = item
    onput(f, list)
  }
  const drop = (f: Field, i: number) => onput(f, (values[f[0]] ?? []).filter((_, k) => k !== i))
  function typedIn(e: Event, f: Field, i: number, old: Item) {
    const el = e.currentTarget as HTMLInputElement | HTMLSelectElement
    const t = tidy(f, el.value)
    el.setCustomValidity(fits(f, t) ? '' : T('zła wartość'))
    if (fits(f, t) && t !== (old.t ?? '')) set(f, i, { ...old, t })
  }
  async function point(f: Field, from = pick) {
    const of = f[1].split(':')[1]
    const have = new Set((values[f[0]] ?? []).map((i) => i.h?.replace(/^#/, '')))
    const ids = (await from(of)).filter((id) => !have.has(id))
    hint = ids.length ? '' : from === place ? T('W tym miejscu nie ma kolejnych obiektów klasy {0}.', words(of)) : T('Zaznacz najpierw w tej warstwie obiekt klasy {0} (na mapie albo w tabeli).', words(of))
    if (ids.length) onput(f, many(f) ? [...(values[f[0]] ?? []), ...ids.map((h) => ({ h }))] : [{ h: ids[0] }])
  }
</script>

{#snippet input(f: Field, item: Item, label: string, put: (e: Event) => void)}
  {@const [kind, of] = f[1].split(':')}
  {#if kind === 'l'}
    {@const list = s.lists[of]}
    <select aria-label={label} value={item.t ?? ''} onchange={put}>
      <option value=""></option>
      {#if item.t && !(item.t in list)}<option value={item.t}>{item.t}</option>{/if}
      {#each Object.entries(list) as [v, t] (v)}<option value={v}>{t === v ? v : `${words(t)} (${v})`}</option>{/each}
    </select>
  {:else if kind === 'b'}
    <select aria-label={label} value={item.t ?? ''} onchange={put}>
      {#if !f[2]}<option value=""></option>{/if}
      <option value="true">{T('tak')}</option>
      <option value="false">{T('nie')}</option>
    </select>
  {:else}
    <input aria-label={label} aria-invalid={!fits(f, item.t ?? '')} type={kind === 'D' ? 'date' : 'text'} inputmode={kind === 'i' || kind === 'd' || kind === 'm' ? 'decimal' : undefined} value={item.t ?? ''} onchange={put} autocomplete="off" />
    {#if kind === 'm'}<small class="unit">{item.u || unitOf(f[0])}</small>{/if}
  {/if}
{/snippet}

{#snippet row(f: Field)}
  {@const [kind, of] = f[1].split(':')}
  {@const items = values[f[0]] ?? []}
  <div class="field" class:need={f[2] > 0} class:lack={lack.has(f[0])} role="group" aria-label={f[0]}>
    <span class="name" title={f[4] || f[0]}>{words(f[0])}</span>
    <div class="value">
      {#if kind === 'r'}
        {@render linked?.(f[0])}
        {#each items as i, k (k)}
          <div class="ref">
            {#if !linked}<span title={i.h}>{i.h}</span>{:else if items.length > 1}<span title={i.h}>{k + 1}.</span>{/if}
            <button class="mini" title={T('Usuń odwołanie')} aria-label={T('Usuń odwołanie {0}', i.h ?? '')} onclick={() => drop(f, k)}><Icon name="x" size={14} /></button>
          </div>
        {/each}
        {#if many(f) || !items.length}<button class="mini" onclick={() => point(f)}><Icon name="plus" size={14} /> {T('Wskaż zaznaczony')}</button>{#if place && placeable(of)}<button class="mini" title={T('Obiekty, które pasują położeniem, np. punkty na wierzchołkach działki')} onclick={() => point(f, place)}><Icon name="pin" size={14} /> {T('Z położenia')}</button>{/if}{/if}
      {:else if kind === 'o'}
        {#each items as i, k (k)}
          <fieldset>
            {#each fieldsOf(s, of) as g (g[0])}
              <label><span title={g[4] || g[0]}>{words(g[0])}</span>{@render input(g, { t: i.c?.[g[0]] }, g[0], (e) => {
                const t = tidy(g, (e.currentTarget as HTMLInputElement).value)
                if (fits(g, t)) set(f, k, { ...i, c: { ...i.c, [g[0]]: t } })
              })}</label>
            {/each}
            <button class="mini" onclick={() => drop(f, k)}><Icon name="trash" size={14} /> {T('Usuń')}</button>
          </fieldset>
        {/each}
        {#if many(f) || !items.length}<button class="mini" onclick={() => onput(f, [...items, { c: {} }])}><Icon name="plus" size={14} /> {T('Dodaj')}</button>{/if}
      {:else}
        {#each items.length ? items : [{}] as i, k (k)}
          <div class="line">{@render input(f, i, items.length > 1 ? `${f[0]} ${k + 1}` : f[0], (e) => typedIn(e, f, k, i))}</div>
        {/each}
        {#if many(f) && items.length && items.at(-1)?.t}<button class="mini" onclick={() => onput(f, [...items, { t: '' }])}><Icon name="plus" size={14} /> {T('Dodaj')}</button>{/if}
      {/if}
    </div>
  </div>
{/snippet}

<div class="fields">
  {#each must as f (f[0])}{@render row(f)}{/each}
  {#if hint}<p class="hint" role="status">{hint}</p>{/if}
  {#if may.length}
    <details open={used > 0}>
      <summary>{T('Pola nieobowiązkowe')}{#if used}<span class="count">{used}</span>{/if}</summary>
      {#each may as f (f[0])}{@render row(f)}{/each}
    </details>
  {/if}
</div>

<style>
  .fields,
  details {
    display: grid;
    gap: 6px;
    min-width: 0;
  }
  summary {
    cursor: pointer;
    font-size: 0.82rem;
    margin: 4px 0;
  }
  .count {
    margin-left: 6px;
    color: var(--ink-soft);
  }
  .field,
  label {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    gap: 2px 8px;
    align-items: center;
    font-size: 0.82rem;
  }
  .field + .field {
    margin-top: 6px;
  }
  .fields > .field + .field {
    margin-top: 0;
  }
  .name,
  label > span {
    color: var(--ink-soft);
    overflow-wrap: anywhere;
  }
  .need > .name::after {
    content: ' *';
    color: var(--danger);
  }
  .lack > .name {
    color: var(--danger);
  }
  .value {
    display: grid;
    gap: 4px;
    justify-items: start;
    min-width: 0;
  }
  .line {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
  }
  .line :global(:is(input, select)),
  label :global(:is(input, select)) {
    width: 100%;
    min-width: 0;
  }
  .unit {
    color: var(--ink-soft);
  }
  .ref {
    display: flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
  }
  .ref span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  fieldset {
    display: grid;
    gap: 4px;
    width: 100%;
    min-width: 0;
    margin: 0;
    padding: 6px;
    border: 1px solid var(--field-edge);
    border-radius: 8px;
  }
  .mini {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    justify-self: start;
    padding: 3px 8px;
    font-size: 0.78rem;
  }
</style>
