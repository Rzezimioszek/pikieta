<script lang="ts">
  // Kartowanie: rodzaj obiektu z wyszukiwarką, pola nowego obiektu i sposób utworzenia.
  import { untrack } from 'svelte'
  import { LOCALE, T } from '../i18n'
  import { className, type GmlLayer } from '../gml.svelte'
  import { editing, stopEditing } from '../geomedit.svelte'
  import Icon from '../Icon.svelte'
  import { findKinds, lacking, words, type Shape } from './build'
  import { addChosen, addCoded, addPlain, allFit, assign, baseIn, choose, chosen, codeRows, draw, kindAt, KINDS, learnSpace, maker, setSpace, spaceOk, targets } from './make.svelte'
  import { STANDARD, type BaseName } from './standard'
  import SignsBar from './SignsBar.svelte'
  import StandardFields from './StandardFields.svelte'

  let { layer }: { layer: GmlLayer } = $props()

  const BASES = Object.keys(STANDARD) as BaseName[]
  const SHAPES: Record<Shape, string> = { Point: T('punkt'), LineString: T('linia'), Polygon: T('wielobok') }
  const MAX = 60

  let text = $state('')
  let picking = $state(false)
  const kind = $derived(kindAt(maker.kind))
  const open = $derived(!kind || picking)
  const list = $derived(findKinds(text.trim() ? KINDS : KINDS.filter((k) => k.base === maker.base), text))
  const values = $derived((kind && maker.values[kind.cls]) ?? {})
  const lack = $derived(kind ? lacking(STANDARD[kind.base], kind.cls, values) : [])
  const good = $derived(!!kind && spaceOk(kind.base) && allFit(kind.base, kind.cls, values))
  const drawing = $derived(editing.layer === layer.id && !!editing.draw && !!editing.cls)
  const from = $derived(chosen(layer))
  const count = $derived(from.points.length + from.features.length)
  let coded = $state(false)
  const rows = $derived(coded ? codeRows() : [])
  const ready = $derived(rows.filter((r) => r.to))
  const num = (n: number) => n.toLocaleString(LOCALE)

  // Plik mówi, w której bazie i w którym powiecie się pracuje.
  let seen = ''
  $effect(() => {
    if (layer.status !== 'ready' || layer.released || seen === layer.id) return
    const id = layer.id
    untrack(() => {
      seen = id
      const b = baseIn(layer)
      if (b && !maker.kind) maker.base = b
      for (const x of BASES) void learnSpace(layer, x).catch(() => {})
    })
  })
  function take(key: string) {
    const again = drawing
    if (again) stopEditing()
    choose(kindAt(key)!)
    picking = false
    text = ''
    if (again && good) void draw(layer)
  }
  function reshape(s: Shape) {
    maker.shape = s
    if (drawing) void draw(layer)
  }
</script>

<section aria-label={T('Kartowanie')}>
  <SignsBar {layer} />
  {#if open}
    <div class="seg" role="group" aria-label={T('Baza danych')}>
      {#each BASES as b (b)}<button class:on={maker.base === b} aria-pressed={maker.base === b} onclick={() => (maker.base = b)}>{b}</button>{/each}
    </div>
    <input type="search" aria-label={T('Szukaj rodzaju obiektu')} placeholder={T('nazwa albo kod, np. hydrant, OTKJ')} bind:value={text} />
    <ul class="kinds">
      {#each list.slice(0, MAX) as k (k.key)}
        <li><button onclick={() => take(k.key)}><b>{k.code}</b><span>{k.name}<small>{className(k.cls)}{text.trim() ? ` · ${k.base}` : ''}</small></span></button></li>
      {/each}
    </ul>
    {#if !list.length}<p class="hint">{T('Nic nie pasuje.')}</p>{/if}
    {#if list.length > MAX}<p class="hint">{T('Pokazano {0} z {1}.', MAX, num(list.length))} {T('Zawęź szukaniem.')}</p>{/if}
    {#if kind}<button onclick={() => (picking = false)}>{T('Anuluj')}</button>{/if}
  {:else if kind}
    <div class="now">
      <b>{kind.code}</b><span>{kind.name}<small>{className(kind.cls)} · {kind.base}</small></span>
      <button onclick={() => (picking = true)}>{T('Zmień')}</button>
    </div>
    {#if kind.shapes.length > 1}
      <div class="seg" role="group" aria-label={T('Geometria')}>
        {#each kind.shapes as x (x)}<button class:on={maker.shape === x} aria-pressed={maker.shape === x} onclick={() => reshape(x)}>{SHAPES[x]}</button>{/each}
      </div>
    {/if}
    <label class="space" title={T('Początek identyfikatora: PL.PZGiK, numer powiatu i nazwa bazy')}>
      {T('Przestrzeń nazw')}
      <input aria-invalid={!spaceOk(kind.base)} placeholder={`PL.PZGiK.1234.${kind.base}`} value={maker.spaces[kind.base] ?? ''} oninput={(e) => setSpace(kind.base, e.currentTarget.value)} spellcheck="false" autocomplete="off" />
    </label>
    <h3>{T('Pola nowych obiektów')}</h3>
    {#key kind.cls}
      <StandardFields base={kind.base} cls={kind.cls} {values} pick={(c) => targets(layer, kind.base, c)} onput={(f, items) => (maker.values[kind.cls] = { ...values, [f[0]]: items })} />
    {/key}
    {#if lack.length}<p class="hint">{T('Do uzupełnienia, teraz albo w karcie „Obiekt” po utworzeniu: {0}.', lack.map(words).join(', '))}</p>{/if}
    <div class="actions start">
      {#if !kind.shapes.length}
        <button class="primary" disabled={!good} onclick={() => addPlain(layer)}><Icon name="plus" /> {T('Dodaj obiekt')}</button>
      {:else if drawing}
        <button class="primary" onclick={stopEditing}><Icon name="check" /> {T('Zakończ rysowanie')}</button>
      {:else}
        <button class="primary" disabled={!good} onclick={() => draw(layer)}><Icon name="pencil" /> {T('Rysuj na mapie')}</button>
      {/if}
      {#if kind.shapes.length && count}
        <button disabled={!good} title={T('Zaznaczone punkty projektu i obiekty innych warstw. Linia i wielobok powstają z punktów w kolejności z tabeli.')} onclick={() => addChosen(layer)}><Icon name="copy" /> {T('Utwórz z zaznaczonych ({0})', num(count))}</button>
      {/if}
    </div>
    {#if !spaceOk(kind.base)}<p class="hint">{T('Podaj przestrzeń nazw, żeby program mógł nadać identyfikatory.')}</p>{/if}
  {/if}

  <details class="codes" bind:open={coded}>
    <summary>{T('Z kodów punktów')}</summary>
    <p class="hint">{T('Pierwsze słowo kodu mówi, co to jest, a dalsza część numeruje obiekty: punkty „SUWP 1” tworzą jeden przewód, „SUWP 2” następny.')}</p>
    {#each rows as r (r.code)}
      {@const k = r.to && kindAt(r.to.kind)}
      <div class="code" role="group" aria-label={r.code}>
        <b>{r.code}</b><small>{num(r.n)}</small>
        {#if r.to && k}
          <span title={className(k.cls)}>{k.name}</span>
          <select aria-label={T('Geometria')} value={r.to.shape} onchange={(e) => assign(r.code, { kind: k.key, shape: e.currentTarget.value as Shape })}>{#each k.shapes as x (x)}<option value={x}>{SHAPES[x]}</option>{/each}</select>
        {:else}<span class="muted">{T('nieprzypisany')}</span>{/if}
        {#if kind?.shapes.length && kind.key !== r.to?.kind}<button title={T('Przypisz wybrany rodzaj: {0}', kind.name)} onclick={() => assign(r.code, { kind: kind.key, shape: maker.shape })}>{T('Przypisz wybrany')}</button>{/if}
        {#if maker.codes[r.code]}<button title={T('Usuń przypisanie')} aria-label={T('Usuń przypisanie')} onclick={() => assign(r.code, null)}><Icon name="x" size={14} /></button>{/if}
      </div>
    {:else}<p class="hint">{T('Punkty projektu nie mają kodów.')}</p>{/each}
    {#if ready.length}
      {@const bad = [...new Set(ready.map((r) => kindAt(r.to!.kind)!.base))].filter((b) => !spaceOk(b))}
      {#each bad as b (b)}
        <label class="space">{T('Przestrzeń nazw')} {b} <input aria-invalid="true" placeholder={`PL.PZGiK.1234.${b}`} value={maker.spaces[b] ?? ''} onchange={(e) => setSpace(b, e.currentTarget.value)} /></label>
      {/each}
      <button class="primary" disabled={!!bad.length} onclick={() => addCoded(layer)}><Icon name="plus" /> {T('Utwórz obiekty z kodów')}</button>
    {/if}
  </details>
</section>

<style>
  section {
    display: grid;
    gap: 8px;
    min-width: 0;
  }
  h3 {
    margin: 6px 0 0;
    font-size: 0.86rem;
  }
  .seg {
    display: flex;
    gap: 4px;
  }
  .seg button {
    flex: 1;
    padding: 5px 6px;
  }
  .on {
    border-color: var(--accent);
    color: var(--accent);
  }
  .kinds {
    display: grid;
    gap: 2px;
    max-height: 46vh;
    margin: 0;
    padding: 0;
    overflow: auto;
    list-style: none;
  }
  .kinds button,
  .now {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    text-align: left;
    font-size: 0.84rem;
  }
  .kinds button {
    padding: 5px 8px;
  }
  .now {
    padding: 8px 10px;
    border: 1px solid var(--accent);
    border-radius: 10px;
  }
  .kinds b,
  .now b {
    min-width: 3.2em;
    font-variant-numeric: tabular-nums;
  }
  .kinds span,
  .now span {
    flex: 1;
    min-width: 0;
  }
  small {
    color: var(--ink-soft);
  }
  .kinds small,
  .now small {
    display: block;
  }
  .space {
    display: grid;
    gap: 3px;
    font-size: 0.82rem;
    color: var(--ink-soft);
  }
  .codes {
    padding-top: 6px;
    border-top: 1px solid var(--field-edge);
  }
  summary {
    cursor: pointer;
    font-size: 0.86rem;
  }
  .code {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 4px 0;
    border-bottom: 1px solid var(--field-edge);
    font-size: 0.82rem;
  }
  .code span {
    flex: 1;
  }
  .code select {
    width: auto;
  }
  .code button {
    padding: 3px 8px;
    font-size: 0.78rem;
  }
  .codes > .primary {
    margin-top: 8px;
  }
</style>
