<script lang="ts">
  // Powiązania warstwy z innymi: lista, dodawanie i wybór dołączanych pól.
  import { coreText, LOCALE, T } from './i18n'
  import { engine } from './gml-engine'
  import { className, gml, persistLayer, type GmlLayer } from './gml.svelte'
  import Icon from './Icon.svelte'
  import type { Link } from './links'
  import { linkStates, linkUi, targetOf, usable } from './links.svelte'

  let { layer }: { layer: GmlLayer } = $props()

  /** Pola klasy bez dołączonych (te nie mają zmiany wartości, ale mają je też pola binarne: `own` je rozróżnia). */
  async function own(l: GmlLayer, cls: string): Promise<string[]> {
    const added = new Set(l.links.filter((k) => k.cls === cls).flatMap((k) => k.fields.map((f) => k.prefix + f)))
    return (await engine.fields(l.doc, cls)).keys.filter((k) => !added.has(k))
  }
  function fieldsOf(l: () => GmlLayer | undefined, cls: () => string, put: (f: string[]) => void) {
    $effect(() => {
      const [x, c] = [l(), cls()]
      put([])
      if (!usable(x) || !c) return
      void x.attrRev
      let stale = false
      own(x, c).then((f) => !stale && put(f), () => {})
      return () => (stale = true)
    })
  }

  const others = $derived(gml.layers.filter((l) => l !== layer && usable(l) && l.classes.length))
  let picked = $state({ cls: '', key: '', layer: '', toCls: '', to: '' })
  const target = $derived(others.find((l) => l.id === picked.layer) ?? others[0])
  const cls = $derived(layer.classes.some(([c]) => c === picked.cls) ? picked.cls : (layer.classes[0]?.[0] ?? ''))
  const toCls = $derived(target?.classes.some(([c]) => c === picked.toCls) ? picked.toCls : (target?.classes[0]?.[0] ?? ''))
  let mine = $state.raw<string[]>([])
  let theirs = $state.raw<string[]>([])
  fieldsOf(() => layer, () => cls, (f) => (mine = f))
  fieldsOf(() => target, () => toCls, (f) => (theirs = f))
  // Na początek pola o tej samej nazwie.
  const common = $derived(mine.find((k) => theirs.some((t) => t.toLowerCase() === k.toLowerCase())) ?? mine[0] ?? '')
  const key = $derived(mine.includes(picked.key) ? picked.key : common)
  const to = $derived(theirs.includes(picked.to) ? picked.to : (theirs.find((t) => t.toLowerCase() === key.toLowerCase()) ?? theirs[0] ?? ''))

  function save(links: Link[]) {
    layer.links = links
    persistLayer(layer)
  }
  let choice = $state.raw<string[]>([])
  const link = $derived(layer.links.find((k) => k.id === linkUi.opened))
  fieldsOf(() => link && targetOf(link), () => link?.toCls ?? '', (f) => (choice = f))

  function add() {
    if (!target || !key || !to) return
    const taken = new Set(mine)
    // Pole o nazwie już zajętej byłoby niewidoczne, więc wszystkie dostają początek z nazwy warstwy.
    const prefix = theirs.some((f) => f !== to && taken.has(f)) || layer.links.some((k) => k.cls === cls) ? `${target.name.replace(/\.\w+$/, '')}_` : ''
    const k: Link = { id: `l-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, cls, key, layer: target.id, toCls, to, fields: [], prefix }
    save([...layer.links, k])
    linkUi.opened = k.id
  }
  const change = (id: string, p: Partial<Link>) => save(layer.links.map((k) => (k.id === id ? { ...k, ...p } : k)))
  const toggle = (k: Link, f: string) => change(k.id, { fields: k.fields.includes(f) ? k.fields.filter((x) => x !== f) : choice.filter((x) => x === f || k.fields.includes(x)) })
  const n = (v: number) => v.toLocaleString(LOCALE)
</script>

<div class="design">
  <p class="hint">{T('Obiekty dwóch warstw łączy wspólna wartość, np. numer działki. Powiązane obiekty widać w formularzu, a wybrane pola działają jak własne w tabeli, stylu, etykietach i filtrze.')}</p>
  {#each layer.links as k (k.id)}
    {@const t = targetOf(k)}
    {@const s = linkStates[k.id]}
    <div class="row">
      <button class="field" aria-expanded={linkUi.opened === k.id} onclick={() => (linkUi.opened = linkUi.opened === k.id ? '' : k.id)}>
        <strong>{t?.name ?? T('warstwa usunięta')}{#if t && t.classes.length > 1}: {className(k.toCls)}{/if}</strong>
        <small>{layer.classes.length > 1 ? `${className(k.cls)}: ` : ''}{k.key} = {k.to}{k.fields.length ? ` · ${T('pola: {0}', k.fields.length)}` : ''}</small>
      </button>
      <button class="ib" title={T('Usuń powiązanie')} aria-label={T('Usuń powiązanie: {0}', t?.name ?? k.to)} onclick={() => save(layer.links.filter((x) => x.id !== k.id))}><Icon name="x" size={15} /></button>
    </div>
    {#if linkUi.opened === k.id && t}
      <div class="box">
        {#if !usable(t)}
          <p class="hint">{T('Warstwa nie jest wczytana do pamięci.')}</p>
        {:else}
          <fieldset>
            <legend>{T('Dołącz pola')}</legend>
            {#each choice as f (f)}<label class="chk"><input type="checkbox" checked={k.fields.includes(f)} onchange={() => toggle(k, f)} /> {f}</label>{/each}
          </fieldset>
          {#if k.fields.length}
            <label class="pre">{T('Początek nazw')}<input value={k.prefix} onchange={(e) => change(k.id, { prefix: e.currentTarget.value.trim() })} /></label>
            {#if s?.error}<p class="error">{coreText(s.error)}</p>
            {:else if s}
              <p class="hint">{T('Dopasowane obiekty: {0} z {1}.', n(s.matched), n(s.total))}{#if s.repeated} {T('W drugiej warstwie wartości się powtarzają ({0}): pola pochodzą z pierwszego obiektu, a formularz pokazuje wszystkie.', n(s.repeated))}{/if}</p>
            {/if}
          {/if}
        {/if}
      </div>
    {/if}
  {/each}

  {#if target}
    <form onsubmit={(e) => (e.preventDefault(), add())}>
      {#if layer.classes.length > 1}
        <label>{T('Klasa obiektów')}<select value={cls} onchange={(e) => (picked.cls = e.currentTarget.value)}>{#each layer.classes as [c] (c)}<option value={c}>{className(c)}</option>{/each}</select></label>
      {/if}
      <label>{T('Pole tej warstwy')}<select value={key} onchange={(e) => (picked.key = e.currentTarget.value)}>{#each mine as f (f)}<option value={f}>{f}</option>{/each}</select></label>
      <label>{T('Druga warstwa')}<select value={target.id} onchange={(e) => (picked.layer = e.currentTarget.value)}>{#each others as l (l.id)}<option value={l.id}>{l.name}</option>{/each}</select></label>
      {#if target.classes.length > 1}
        <label>{T('Klasa drugiej warstwy')}<select value={toCls} onchange={(e) => (picked.toCls = e.currentTarget.value)}>{#each target.classes as [c] (c)}<option value={c}>{className(c)}</option>{/each}</select></label>
      {/if}
      <label>{T('Pole drugiej warstwy')}<select value={to} onchange={(e) => (picked.to = e.currentTarget.value)}>{#each theirs as f (f)}<option value={f}>{f}</option>{/each}</select></label>
      <button type="submit" disabled={!key || !to}><Icon name="plus" size={14} /> {T('Powiąż warstwy')}</button>
    </form>
  {:else}
    <p class="hint">{T('Wczytaj drugą warstwę albo tabelę (np. CSV), żeby ją powiązać.')}</p>
  {/if}
</div>

<style>
  .design,
  form,
  .box {
    display: grid;
    gap: 6px;
  }
  .hint,
  .error {
    margin: 0;
    font-size: 0.78rem;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .field {
    flex: 1;
    display: grid;
    min-width: 0;
    padding: 6px 10px;
    text-align: left;
    overflow-wrap: anywhere;
  }
  small {
    font-weight: 400;
    color: var(--ink-soft);
  }
  .ib {
    flex: none;
    display: flex;
    padding: 6px;
    border: none;
    background: none;
  }
  .box {
    padding: 4px 10px 8px;
  }
  fieldset {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    max-height: 180px;
    margin: 0;
    padding: 6px 10px;
    overflow-y: auto;
    border: 1px solid var(--field-edge);
    border-radius: 10px;
  }
  legend {
    padding: 0 4px;
    font-size: 0.76rem;
    color: var(--ink-soft);
  }
  .chk {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 0.8rem;
  }
  .chk input {
    width: 14px;
    height: 14px;
    margin: 0;
    accent-color: var(--accent);
  }
  form label,
  .pre {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    align-items: center;
    gap: 8px;
    font-size: 0.8rem;
  }
  select,
  .pre input {
    min-width: 0;
    padding: 5px 8px;
    font-size: 0.82rem;
  }
  form button {
    justify-self: start;
    display: flex;
    align-items: center;
    gap: 4px;
  }
</style>
