<script lang="ts">
  // Edytor modelu: nazwa, dane wejściowe i kroki; przy każdym ustawieniu wybór, czy pytać o nie przy uruchomieniu.
  import { LOCALE, T } from './i18n'
  import Icon from './Icon.svelte'
  import { expose, fix, isLink, keepModel, models, settings, stepTitle, type Link, type Model, type Step } from './models.svelte'
  import type { Param } from './tools.svelte'
  import { coreText } from './i18n'

  interface Props {
    model: Model
    onsaved: (m: Model) => void
    onclose: () => void
  }
  let { model, onsaved, onclose }: Props = $props()

  const data = $derived(model.params.filter((p) => p.kind.type === 'layer' || p.kind.type === 'raster'))
  const asked = (s: Step, p: Param) => isLink(s.values[p.name])
  const label = (l: Link) => (l.step ? T('wynik kroku {0}', l.step) : (model.params.find((p) => p.name === l.param)?.label ?? ''))
  /** Skąd krok bierze dane. */
  function from(s: Step): string {
    const own = new Set(settings(s).map((p) => p.name))
    return Object.entries(s.values)
      .filter(([k]) => !own.has(k))
      .flatMap(([, v]) => (Array.isArray(v) ? v : [v]))
      .filter(isLink)
      .map(label)
      .join(', ')
  }
  function show(p: Param, v: unknown): string {
    if (typeof v === 'boolean') return v ? T('tak') : T('nie')
    if (typeof v === 'number') return v.toLocaleString(LOCALE, { maximumFractionDigits: 10, useGrouping: false })
    const name = (x: unknown) => ('options' in p.kind ? coreText(p.kind.options.find(([k]) => k === x)?.[1] ?? String(x)) : String(x))
    return Array.isArray(v) ? v.map(name).join(', ') : name(v)
  }
  const ready = $derived(!!model.title.trim() && data.every((p) => p.label.trim()))
</script>

<div class="head">
  <button class="mini" onclick={onclose}><Icon name="chevronLeft" size={14} /> {T('Anuluj')}</button>
  <h3>{T('Model')}</h3>
</div>
<form
  onsubmit={(e) => {
    e.preventDefault()
    if (ready && keepModel(model)) onsaved(model)
  }}
>
  <label class="field"><span>{T('Nazwa modelu')}</span><input bind:value={model.title} /></label>
  <label class="field"><span>{T('Opis')}</span><input bind:value={model.about} /></label>

  <section>
    <h3>{T('Dane do podania')}</h3>
    {#each data as p (p.name)}
      <label class="field">
        <span>{p.kind.type === 'raster' ? T('Raster') : T('Warstwa')} <code>{p.name}</code></span>
        <input bind:value={p.label} />
      </label>
    {/each}
  </section>

  <section>
    <h3>{T('Kroki')}</h3>
    <p class="hint">{T('Zaznacz ustawienia, o które model ma pytać przy uruchomieniu. Pozostałe mają stałą wartość.')}</p>
    <ol>
      {#each model.steps as s, i (i)}
        <li>
          <strong>{i + 1}. {stepTitle(s)}</strong>
          <span class="hint">{T('Dane: {0}', from(s))}</span>
          {#each settings(s) as p (p.name)}
            {@const on = asked(s, p)}
            {@const v = on ? model.params.find((q) => q.name === (s.values[p.name] as Link).param)?.default : s.values[p.name]}
            <label class="chk">
              <input type="checkbox" checked={on} onchange={() => (on ? fix(model, i, p) : expose(model, i, p))} />
              <span>{coreText(p.label)}: {show(p, v)}</span>
            </label>
          {/each}
        </li>
      {/each}
    </ol>
  </section>
  <div class="actions start">
    <button class="primary" type="submit" disabled={!ready}>{models.list.some((m) => m.id === model.id) ? T('Zapisz zmiany') : T('Zapisz model')}</button>
  </div>
</form>

<style>
  form,
  section {
    display: grid;
    gap: 10px;
    align-content: start;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .mini {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  h3 {
    margin: 0;
    font-size: 0.95rem;
  }
  section h3 {
    font-size: 0.8rem;
    color: var(--ink-soft);
  }
  .field {
    display: grid;
    gap: 3px;
    font-size: 0.85rem;
  }
  code {
    color: var(--ink-soft);
  }
  .hint {
    margin: 0;
    font-size: 0.78rem;
    color: var(--ink-soft);
  }
  ol {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    gap: 4px;
    padding: 8px 12px;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
    font-size: 0.85rem;
    overflow-wrap: anywhere;
  }
  .chk {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .chk input {
    flex: none;
    width: auto;
  }
</style>
