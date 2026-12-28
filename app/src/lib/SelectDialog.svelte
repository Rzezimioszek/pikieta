<script lang="ts" module>
  /** Tabela, w której się zaznacza: punkty, klasa warstwy z pliku albo obiekty usługi wczytane w widoku. */
  export interface SelectSource {
    name: string
    /** Dokument silnika; `temp` zamyka się razem z oknem. */
    open(): Promise<{ doc: string; classes: string[]; temp: boolean; key: (n: number) => string }>
    selection: { size: number; has(k: string): boolean; add(k: string): unknown; delete(k: string): boolean; clear(): void; [Symbol.iterator](): Iterator<string> }
    /** Czy klucz należy do tej tabeli (zaznaczenie warstw z plików jest wspólne). */
    own(k: string): boolean
  }
</script>

<script lang="ts">
  // Zaznaczanie po atrybutach (warunki z listy albo wyrażenie) i po położeniu względem innej warstwy.
  import { onMount } from 'svelte'
  import { epsgOf } from './crs'
  import ExprInput from './ExprInput.svelte'
  import { engine, type FieldKind } from './gml-engine'
  import { coreText, LOCALE, T } from './i18n'
  import Icon from './Icon.svelte'
  import { project } from './project.svelte'
  import { conditionText, OPS, type Condition } from './selection'
  import { keyOf, layerChoices, matchPlace, refOf, TOOLS } from './tools.svelte'

  interface Props {
    source: SelectSource
    start: 'fields' | 'place'
    onclose: () => void
  }
  let { source, start, onclose }: Props = $props()

  /** Tyle najwyżej da się zaznaczyć naraz (jak w tabeli). */
  const MAX_SELECT = 50_000
  const GEOMETRY: [string, string][] = [
    ['$area', T('powierzchnia [m²]')],
    ['$length', T('długość [m]')],
    ['$perimeter', T('obwód [m]')],
    ['$azimuth', T('azymut [°]')],
    ['$x', T('współrzędna wschodnia')],
    ['$y', T('współrzędna północna')],
  ]
  const MODES = [
    ['new', T('nowe zaznaczenie')],
    ['add', T('dodaj do zaznaczonych')],
    ['remove', T('odejmij od zaznaczonych')],
    ['within', T('wybierz z zaznaczonych')],
  ] as const

  let dialog = $state<HTMLDialogElement>()
  // svelte-ignore state_referenced_locally
  let tab = $state(start)
  let from = $state.raw<Awaited<ReturnType<SelectSource['open']>> | null>(null)
  let fields = $state.raw<[string, FieldKind][]>([])
  let mode = $state<(typeof MODES)[number][0]>('new')
  let busy = $state(false)
  let error = $state('')
  let result = $state('')

  let list = $state<Condition[]>([{ field: '', op: '=', value: '' }])
  let every = $state(true)
  let own = $state(false)
  let expr = $state('')
  let valid = $state(false)
  /** Wartości pól do podpowiedzi. */
  let values = $state<Record<string, string[]>>({})

  const choices = layerChoices('any')
  const tool = TOOLS.find((t) => t.name === 'wybierz')!
  const relations = tool.params.flatMap((p) => (p.name === 'relacja' && 'options' in p.kind ? p.kind.options : []))
  let other = $state(choices[0] ? keyOf(choices[0].ref) : '')
  let onlySelected = $state(false)
  let relation = $state('przecina')
  let distance = $state(10)
  let negate = $state(false)

  onMount(() => {
    dialog?.showModal()
    let gone = false
    const close = (f: typeof from) => f?.temp && engine.close(f.doc)
    source.open().then(
      async (f) => {
        if (gone) return close(f)
        from = f
        const seen = new Map<string, FieldKind>()
        for (const c of f.classes) {
          const r = await engine.fields(f.doc, c)
          r.keys.forEach((k, i) => seen.set(k, r.kinds[i]))
        }
        fields = [...seen]
        if (!list[0].field) list[0].field = fields[0]?.[0] ?? '$area'
        suggest(list[0].field)
      },
      (e) => (error = message(e)),
    )
    return () => {
      gone = true
      close(from)
    }
  })

  const message = (e: unknown) => coreText(e instanceof Error ? e.message : String(e))
  const epsg = $derived(epsgOf(project.crs))

  async function suggest(field: string) {
    if (!from || field.startsWith('$') || values[field]) return
    values[field] = []
    try {
      const r = await engine.distinct(from.doc, from.classes[0], `"${field.replace(/"/g, '""')}"`, epsg)
      values[field] = r.values.map(([v]) => v).filter(Boolean).slice(0, 200)
    } catch {
      // Bez podpowiedzi wartość wpisuje się ręcznie.
    }
  }

  const built = $derived(conditionText(list, every))
  const text = $derived(own ? expr.trim() : built)
  const ok = $derived(!!from && !busy && (tab === 'place' ? !!other && (relation !== 'odleglosc' || distance >= 0) : own ? valid && !!text : !!text))

  async function run() {
    if (!from) return
    busy = true
    error = result = ''
    try {
      const found: string[] = []
      for (const c of from.classes) {
        const params = { relacja: relation, ...(relation === 'odleglosc' ? { odleglosc: distance } : {}), odwroc: negate }
        const n = tab === 'fields' ? await engine.matching(from.doc, c, text, epsg) : await matchPlace(from.doc, c, { ...refOf(other), selected: onlySelected }, params)
        for (const i of n) found.push(from.key(i))
      }
      const s = source.selection
      if (mode === 'new' || mode === 'add') {
        if (found.length > MAX_SELECT) throw new Error(T('Warunek spełnia {0} obiektów, a naraz można zaznaczyć najwyżej {1}.', found.length.toLocaleString(LOCALE), MAX_SELECT.toLocaleString(LOCALE)))
        if (mode === 'new') s.clear()
        for (const k of found) s.add(k)
      } else if (mode === 'remove') for (const k of found) s.delete(k)
      else {
        const keep = new Set(found)
        for (const k of [...s]) if (source.own(k) && !keep.has(k)) s.delete(k)
      }
      result = T('Warunek spełnia: {0}. Zaznaczone: {1}.', found.length.toLocaleString(LOCALE), [...s].filter(source.own).length.toLocaleString(LOCALE))
    } catch (e) {
      error = message(e)
    } finally {
      busy = false
    }
  }
</script>

<dialog bind:this={dialog} aria-labelledby="select-title" {onclose}>
  <h2 id="select-title"><Icon name="search" /> {T('Zaznacz obiekty: {0}', source.name)}</h2>
  <div class="seg" role="group" aria-label={T('Sposób zaznaczania')}>
    <button class:on={tab === 'fields'} aria-pressed={tab === 'fields'} onclick={() => (tab = 'fields')}>{T('Po atrybutach')}</button>
    <button class:on={tab === 'place'} aria-pressed={tab === 'place'} onclick={() => (tab = 'place')}>{T('Po położeniu')}</button>
  </div>

  {#if tab === 'fields'}
    {#if own && from}
      <div class="col">
        <ExprInput live layer={{ doc: from.doc, status: 'ready', attrRev: 0 }} cls={from.classes[0]} label={T('Wyrażenie')} placeholder={T('np. "pole" > 1000')} value={expr} onchange={(v) => (expr = v)} onvalid={(v) => (valid = v)} />
      </div>
    {:else}
      {#each list as c, i (i)}
        <div class="cond">
          <select aria-label={T('Pole {0}', i + 1)} bind:value={c.field} onchange={() => suggest(c.field)}>
            {#each fields as [f] (f)}<option value={f}>{f}</option>{/each}
            <optgroup label={T('Geometria')}>{#each GEOMETRY as [k, n] (k)}<option value={k}>{n}</option>{/each}</optgroup>
          </select>
          <select aria-label={T('Warunek {0}', i + 1)} bind:value={c.op}>{#each OPS as [k, n] (k)}<option value={k}>{n}</option>{/each}</select>
          {#if c.op !== 'empty' && c.op !== 'filled'}
            <input aria-label={T('Wartość {0}', i + 1)} list="select-values-{i}" bind:value={c.value} onkeydown={(e) => e.key === 'Enter' && ok && run()} />
            <datalist id="select-values-{i}">{#each values[c.field] ?? [] as v (v)}<option value={v}></option>{/each}</datalist>
          {/if}
          <button class="ib" title={T('Usuń warunek')} disabled={list.length === 1} onclick={() => (list = list.filter((_, k) => k !== i))}><Icon name="x" size={14} /></button>
        </div>
      {/each}
      <div class="row">
        <button onclick={() => list.push({ field: list.at(-1)!.field, op: '=', value: '' })}><Icon name="plus" size={14} /> {T('Dodaj warunek')}</button>
        {#if list.length > 1}
          <label><input type="radio" bind:group={every} value={true} /> {T('spełnia wszystkie')}</label>
          <label><input type="radio" bind:group={every} value={false} /> {T('spełnia dowolny')}</label>
        {/if}
      </div>
    {/if}
    <label class="row">
      <input type="checkbox" checked={own} onchange={(e) => ((own = e.currentTarget.checked) && !expr ? (expr = built) : null)} />
      {T('własne wyrażenie')}
    </label>
  {:else if choices.length}
    <label class="field">{T('Obiekt, który')}<select bind:value={relation}>{#each relations as [k, n] (k)}<option value={k}>{n}</option>{/each}</select></label>
    {#if relation === 'odleglosc'}<label class="field">{T('Odległość [m]')}<input type="number" min="0" step="any" bind:value={distance} /></label>{/if}
    <label class="field">{T('Względem warstwy')}<select bind:value={other}>{#each choices as c (keyOf(c.ref))}<option value={keyOf(c.ref)}>{c.label}</option>{/each}</select></label>
    <label class="row"><input type="checkbox" bind:checked={onlySelected} /> {T('tylko względem jej zaznaczonych obiektów')}</label>
    <label class="row"><input type="checkbox" bind:checked={negate} /> {T('odwrotnie: obiekty, które tego nie spełniają')}</label>
  {:else}
    <p class="hint">{T('Nie ma warstwy, względem której można zaznaczać. Wczytaj ją z pliku.')}</p>
  {/if}

  <label class="field">{T('Wynik')}<select bind:value={mode}>{#each MODES as [k, n] (k)}<option value={k}>{n}</option>{/each}</select></label>
  {#if error}<p class="error" role="alert">{error}</p>{:else if result}<p class="hint" role="status">{result}</p>{/if}
  <div class="actions">
    <button onclick={onclose}>{T('Zamknij')}</button>
    <button class="primary" disabled={!ok} onclick={run}>{busy ? T('liczę…') : T('Zaznacz')}</button>
  </div>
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
    font-size: 0.86rem;
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 10px;
    font-size: 1.05rem;
    overflow-wrap: anywhere;
  }
  .seg {
    display: flex;
    gap: 4px;
    margin-bottom: 12px;
  }
  .seg button {
    flex: 1;
  }
  .seg .on {
    border-color: var(--accent);
    color: var(--accent);
  }
  .cond {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 6px;
  }
  .cond select,
  .cond input {
    flex: 1;
    width: auto;
    min-width: 0;
  }
  .row,
  .field,
  .col {
    margin-bottom: 10px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
  }
  .row label {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .row button {
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .field {
    display: grid;
    grid-template-columns: 150px 1fr;
    align-items: center;
    gap: 8px;
  }
  input[type='radio'],
  input[type='checkbox'] {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--accent);
  }
  @media (max-width: 520px) {
    .cond {
      flex-wrap: wrap;
    }
    .field {
      grid-template-columns: 1fr;
    }
  }
</style>
