<script lang="ts" module>
  import type { LayerStyle } from './style'
  /** Schowek stylu: kopiowanie między warstwami. */
  const clip = $state<{ style: LayerStyle | null }>({ style: null })
</script>

<script lang="ts">
  // Styl warstwy z pliku: filtr, symbole (jeden, kategorie, przedziały, reguły), etykiety i zakres skal.
  import { coreText, LOCALE, T } from './i18n'
  import { epsgOf } from './crs'
  import ChartEdit from './ChartEdit.svelte'
  import ExprInput from './ExprInput.svelte'
  import { engine } from './gml-engine'
  import { className, geomKind, setLayerStyle, type GmlLayer } from './gml.svelte'
  import Icon from './Icon.svelte'
  import { notify, project } from './project.svelte'
  import { labelMove } from './labelmove.svelte'
  import { categoryColor, newStyle, RAMPS, rampColor, readStyle, type MapSymbol, type StyleClass, type StyleKind } from './style'
  import Swatch from './Swatch.svelte'
  import SymbolEdit from './SymbolEdit.svelte'

  let { layer }: { layer: GmlLayer } = $props()

  /** Najwięcej kategorii tworzonych z wartości pola. */
  const MAX_CATEGORIES = 200
  const KINDS: [StyleKind, string][] = [
    ['auto', T('Automatyczny')],
    ['one', T('Jeden symbol')],
    ['values', T('Kategorie')],
    ['ranges', T('Przedziały')],
    ['rules', T('Reguły')],
  ]
  const METHODS: [string, string][] = [
    ['jenks', T('naturalne przerwy')],
    ['quantile', T('równa liczba obiektów')],
    ['equal', T('równe przedziały')],
    ['pretty', T('okrągłe granice')],
  ]

  let picked = $state('')
  const classes = $derived(layer.classes)
  const cls = $derived(classes.some(([c]) => c === picked) ? picked : (classes[0]?.[0] ?? ''))
  const style = $derived(layer.styles[cls] ?? null)
  const geom = $derived((void layer.geomRev, geomKind(layer, cls)))

  let opened = $state(-1)
  let method = $state('jenks')
  let count = $state(5)
  let ramp = $state('blues')
  let reverse = $state(false)
  let busy = $state(false)
  let notes = $state<string[]>([])

  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: LayerStyle | null = null
  /** Zmiana koloru suwakiem daje dziesiątki zdarzeń: mapa odświeża się po chwili. */
  function put(s: LayerStyle, wait = 0) {
    pending = s
    layer.styles = { ...layer.styles, [cls]: s }
    clearTimeout(timer)
    const [l, c] = [layer, cls]
    timer = setTimeout(() => pending && setLayerStyle(l, c, pending), wait)
  }
  const patch = (p: Partial<LayerStyle>, wait = 0) => put({ ...(style ?? newStyle()), ...p }, wait)

  function tint(m: MapSymbol, color: string): MapSymbol {
    return geom === 2 ? { ...m, stroke: color } : { ...m, fill: color, fillOpacity: Math.max(m.fillOpacity, 0.75) }
  }

  async function setKind(kind: StyleKind) {
    opened = -1
    notes = []
    const s: LayerStyle = { ...(style ?? newStyle()), kind, classes: [], breaks: [] }
    if (kind === 'rules') s.classes = [{ label: T('Reguła {0}', 1), on: true, symbol: tint(s.base, categoryColor(0)), filter: '' }]
    s.other = { ...s.other, on: kind !== 'rules' }
    put(s)
    if ((kind === 'values' || kind === 'ranges') && s.expr.trim()) await classify(s)
  }

  /** Klasy z wartości wyrażenia: kategorie albo przedziały. */
  async function classify(s: LayerStyle = style!) {
    if (!s.expr.trim()) return
    busy = true
    const epsg = epsgOf(project.crs)
    try {
      if (s.kind === 'values') {
        const r = await engine.distinct(layer.doc, cls, s.expr, epsg)
        const old = new Map(s.classes.map((c) => [c.value, c]))
        const list = r.values.slice(0, MAX_CATEGORIES)
        put({
          ...s,
          classes: list.map(([v], i): StyleClass => old.get(v) ?? { value: v, label: v === '' ? T('brak wartości') : v, on: true, symbol: tint(s.base, categoryColor(i)) }),
        })
        if (r.total > list.length) notify(T('Pole ma {0} różnych wartości; utworzono {1} kategorii, reszta trafia do „pozostałe”.', r.total.toLocaleString(LOCALE), list.length), 'error')
      } else if (s.kind === 'ranges') {
        const r = await engine.breaks(layer.doc, cls, s.expr, epsg, method, count)
        put({ ...s, ...ranges(s, r.breaks) })
        notes = r.skipped ? [T('Bez liczby: {0} obiektów.', r.skipped.toLocaleString(LOCALE))] : []
      }
    } catch (e) {
      notify(coreText(e instanceof Error ? e.message : String(e)), 'error')
    } finally {
      busy = false
    }
  }

  function ranges(s: LayerStyle, breaks: number[]): Pick<LayerStyle, 'breaks' | 'classes'> {
    const step = (breaks[breaks.length - 1] - breaks[0]) / Math.max(1, breaks.length - 1)
    const places = Math.min(6, Math.max(0, step > 0 ? 1 - Math.floor(Math.log10(step)) : 0))
    const f = (v: number) => v.toLocaleString(LOCALE, { maximumFractionDigits: places })
    const n = breaks.length - 1
    return {
      breaks,
      classes: Array.from({ length: n }, (_, i) => ({
        label: `${f(breaks[i])} – ${f(breaks[i + 1])}`,
        on: s.classes[i]?.on ?? true,
        symbol: tint(s.base, rampColor(ramp, n === 1 ? 0.6 : i / (n - 1), reverse)),
      })),
    }
  }

  const setClass = (i: number, p: Partial<StyleClass>, wait = 0) => style && patch({ classes: style.classes.map((c, k) => (k === i ? { ...c, ...p } : c)) }, wait)
  function moveClass(i: number, d: 1 | -1) {
    if (!style || !style.classes[i + d]) return
    const list = [...style.classes]
    ;[list[i], list[i + d]] = [list[i + d], list[i]]
    opened = opened === i ? i + d : opened
    patch({ classes: list })
  }
  function setBreak(i: number, text: string) {
    const v = Number(text.replace(/\s/g, '').replace(',', '.'))
    if (!style || !Number.isFinite(v)) return
    const b = [...style.breaks]
    b[i] = v
    if (b.some((x, k) => k > 0 && x < b[k - 1])) return notify(T('Granice muszą rosnąć.'), 'error')
    patch(ranges(style, b))
  }

  function load() {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.qml,.sld,.xml'
    input.onchange = async () => {
      const f = input.files?.[0]
      if (!f) return
      try {
        const { importStyle } = await import('./styleimport')
        const r = importStyle(await f.text())
        put(r.style)
        notes = r.notes
        notify(r.notes.length ? T('Wczytano styl {0}; część zapisu uproszczono (lista w panelu).', f.name) : T('Wczytano styl {0}.', f.name))
      } catch (e) {
        notify(T('Nie udało się wczytać {0}: {1}', f.name, e instanceof Error ? e.message : String(e)), 'error')
      }
    }
    input.click()
  }
  function reset() {
    clearTimeout(timer)
    pending = null
    notes = []
    setLayerStyle(layer, cls, null)
  }
  /** Właściwości z danych pasujące do rodzaju geometrii. */
  const PROPS = $derived(
    (
      [
        ['size', T('Wielkość'), T('np. "srednica" / 10'), geom === 1],
        ['turn', T('Obrót [°]'), T('w prawo od północy; grady pomnóż przez 0,9'), geom === 1],
        ['color', T('Kolor'), T('pole z #rrggbb albo r,g,b'), true],
        ['width', geom === 1 ? T('Grubość obrysu') : T('Grubość linii'), T('np. "dn" / 100'), true],
      ] as const
    ).filter((p) => p[3]),
  )
  const moved = $derived(Object.keys(style?.label.moved ?? {}).length)
  const scale = (e: Event) => Math.max(0, Math.round(Number((e.currentTarget as HTMLInputElement).value.replace(/[\s.,]/g, '')) || 0))
</script>

<div class="style">
  <div class="top">
    {#if classes.length > 1}
      <select aria-label={T('Klasa obiektów')} value={cls} onchange={(e) => ((picked = e.currentTarget.value), (opened = -1))}>
        {#each classes as [c] (c)}<option value={c}>{className(c)}{layer.styles[c] ? ' •' : ''}</option>{/each}
      </select>
    {/if}
    <button onclick={load} title={T('Styl QGIS (QML) albo SLD')}><Icon name="upload" size={15} /> {T('Wczytaj styl')}</button>
    {#if style}<button onclick={() => (clip.style = { ...($state.snapshot(style) as LayerStyle), label: { ...style.label, moved: undefined } })}><Icon name="copy" size={15} /> {T('Kopiuj')}</button>{/if}
    {#if clip.style}<button onclick={() => put(readStyle(clip.style)!)}><Icon name="check" size={15} /> {T('Wklej')}</button>{/if}
    {#if style}<button onclick={reset} title={T('Wróć do wyglądu automatycznego')}><Icon name="undo" size={15} /> {T('Domyślny')}</button>{/if}
  </div>
  {#if layer.lookError}<p class="error" role="alert">{coreText(layer.lookError)}</p>{/if}
  {#if notes.length}
    <ul class="notes" role="status">{#each notes as n (n)}<li>{n}</li>{/each}</ul>
  {/if}

  <section>
    <h3>{T('Filtr')}{#if layer.filtered} <small>{T('ukrywa {0} obiektów', layer.filtered.toLocaleString(LOCALE))}</small>{/if}</h3>
    <ExprInput {layer} {cls} optional label={T('Filtr warstwy')} placeholder={T('np. "pole" > 1000')} value={style?.filter ?? ''} onchange={(v) => patch({ filter: v })} />
  </section>

  <section>
    <h3>{T('Symbole')}</h3>
    <div class="kinds" role="radiogroup" aria-label={T('Rodzaj stylu')}>
      {#each KINDS as [k, name] (k)}
        <button role="radio" aria-checked={(style?.kind ?? 'auto') === k} class:on={(style?.kind ?? 'auto') === k} onclick={() => setKind(k)}>{name}</button>
      {/each}
    </div>
    {#if !style || style.kind === 'auto'}
      <p class="hint">{layer.isGml ? T('Wygląd automatyczny: znaki mapy zasadniczej albo styl domyślny.') : T('Wygląd automatyczny. Wybierz rodzaj stylu, żeby go zmienić.')}</p>
    {:else if style.kind === 'one'}
      <SymbolEdit kind={geom} symbol={style.base} onchange={(base) => patch({ base }, 120)} />
    {:else}
      {#if style.kind !== 'rules'}
        <ExprInput {layer} {cls} label={T('Wyrażenie stylu')} placeholder={T('pole albo wyrażenie')} value={style.expr} onchange={(expr) => classify({ ...style!, expr, classes: [] })} />
      {/if}
      {#if style.kind === 'ranges'}
        <div class="opts">
          <label>{T('Podział')}
            <select bind:value={method} onchange={() => classify()}>{#each METHODS as [k, n] (k)}<option value={k}>{n}</option>{/each}</select>
          </label>
          <label>{T('Klas')}<input type="number" min="1" max="20" bind:value={count} onchange={() => classify()} /></label>
          <label>{T('Paleta')}
            <select bind:value={ramp} onchange={() => patch(ranges(style!, style!.breaks))}>{#each Object.keys(RAMPS) as r (r)}<option value={r}>{r}</option>{/each}</select>
          </label>
          <span class="ramp" aria-hidden="true" style:background={`linear-gradient(to right, ${(reverse ? [...RAMPS[ramp]].reverse() : RAMPS[ramp]).join(', ')})`}></span>
          <label class="chk"><input type="checkbox" bind:checked={reverse} onchange={() => patch(ranges(style!, style!.breaks))} /> {T('odwróć')}</label>
        </div>
      {/if}
      <ul class="list">
        {#each style.classes as c, i (i)}
          <li>
            <div class="line">
              <input type="checkbox" checked={c.on} aria-label={T('Pokaż klasę: {0}', c.label)} onchange={() => setClass(i, { on: !c.on })} />
              <button class="ib" aria-label={T('Symbol klasy: {0}', c.label)} aria-expanded={opened === i} onclick={() => (opened = opened === i ? -1 : i)}><Swatch symbol={c.symbol} kind={geom} /></button>
              <input class="name" aria-label={T('Nazwa klasy {0}', i + 1)} value={c.label} onchange={(e) => setClass(i, { label: e.currentTarget.value })} />
              {#if style.kind === 'ranges'}
                <input class="brk" aria-label={T('Górna granica klasy {0}', i + 1)} value={+style.breaks[i + 1].toPrecision(6)} onchange={(e) => setBreak(i + 1, e.currentTarget.value)} />
              {:else if style.kind === 'rules'}
                <button class="ib" title={T('Wyżej')} aria-label={T('Wyżej: {0}', c.label)} disabled={!i} onclick={() => moveClass(i, -1)}><Icon name="arrowUp" size={14} /></button>
                <button class="ib" title={T('Niżej')} aria-label={T('Niżej: {0}', c.label)} disabled={i === style.classes.length - 1} onclick={() => moveClass(i, 1)}><Icon name="arrowDown" size={14} /></button>
              {/if}
              {#if style.kind !== 'ranges'}
                <button class="ib" title={T('Usuń')} aria-label={T('Usuń klasę: {0}', c.label)} onclick={() => ((opened = -1), patch({ classes: style!.classes.filter((_, k) => k !== i) }))}><Icon name="x" size={14} /></button>
              {/if}
            </div>
            {#if style.kind === 'rules'}
              <ExprInput {layer} {cls} optional label={T('Warunek reguły {0}', i + 1)} placeholder={T('wszystkie obiekty')} value={c.filter ?? ''} onchange={(filter) => setClass(i, { filter })} />
            {/if}
            {#if opened === i}<div class="box"><SymbolEdit kind={geom} symbol={c.symbol} onchange={(symbol) => setClass(i, { symbol }, 120)} /></div>{/if}
          </li>
        {/each}
        {#if style.kind === 'rules' || style.classes.length}
          <li>
            <div class="line">
              <input type="checkbox" checked={style.other.on} aria-label={T('Pokaż pozostałe')} onchange={() => patch({ other: { ...style!.other, on: !style!.other.on } })} />
              <button class="ib" aria-label={T('Symbol pozostałych')} aria-expanded={opened === -2} onclick={() => (opened = opened === -2 ? -1 : -2)}><Swatch symbol={style.other.symbol} kind={geom} /></button>
              <span class="name">{T('pozostałe')}</span>
            </div>
            {#if opened === -2}<div class="box"><SymbolEdit kind={geom} symbol={style.other.symbol} onchange={(symbol) => patch({ other: { ...style!.other, symbol } }, 120)} /></div>{/if}
          </li>
        {/if}
      </ul>
      <div class="top">
        {#if style.kind === 'rules'}
          <button onclick={() => patch({ classes: [...style!.classes, { label: T('Reguła {0}', style!.classes.length + 1), on: true, symbol: tint(style!.base, categoryColor(style!.classes.length)), filter: '' }] })}><Icon name="plus" size={15} /> {T('Dodaj regułę')}</button>
        {:else if style.classes.length}
          <button disabled={busy} onclick={() => classify()}><Icon name="reload" size={15} /> {busy ? T('liczę…') : T('Odśwież z danych')}</button>
        {/if}
      </div>
      {#if style.kind === 'rules'}<p class="hint">{T('Obiekt dostaje symbol pierwszej pasującej reguły.')}</p>{/if}
    {/if}
  </section>

  {#if style && style.kind !== 'auto'}
    <details open={!!style.data && Object.keys(style.data).length > 0}>
      <summary>{T('Właściwości z danych')}</summary>
      <p class="hint">{T('Wyrażenie liczone dla każdego obiektu zastępuje wartość z symbolu. Puste pole: bez zmian.')}</p>
      {#each PROPS as [k, name, tip] (k)}
        <div class="prop">
          <span>{name}</span>
          <ExprInput {layer} {cls} optional label={T('Z danych: {0}', name)} placeholder={tip} value={style.data?.[k] ?? ''} onchange={(v) => patch({ data: { ...style!.data, [k]: v.trim() || undefined } })} />
        </div>
      {/each}
    </details>
  {/if}

  <section>
    <ChartEdit {layer} {cls} chart={style?.chart} onchange={(chart, wait) => patch({ chart }, wait)} />
  </section>

  <section>
    <h3><label class="chk"><input type="checkbox" checked={style?.label.on ?? false} onchange={(e) => patch({ label: { ...(style ?? newStyle()).label, on: e.currentTarget.checked } })} /> {T('Etykiety')}</label></h3>
    {#if style?.label.on}
      {@const l = style.label}
      <ExprInput {layer} {cls} label={T('Wyrażenie etykiety')} placeholder={T('pole albo wyrażenie')} value={l.expr} onchange={(expr) => patch({ label: { ...l, expr } })} />
      <div class="opts">
        <label>{T('Wielkość')}<input type="number" min="6" max="60" value={l.size} onchange={(e) => patch({ label: { ...l, size: Math.min(60, Math.max(6, +e.currentTarget.value || 12)) } })} /></label>
        <label>{T('Kolor')}<input type="color" value={l.color} oninput={(e) => patch({ label: { ...l, color: e.currentTarget.value } }, 120)} /></label>
        <label class="chk"><input type="checkbox" checked={l.bold} onchange={(e) => patch({ label: { ...l, bold: e.currentTarget.checked } })} /> {T('pogrubione')}</label>
        <label>{T('Otoczka')}<input type="number" min="0" max="10" step="0.5" value={l.halo} onchange={(e) => patch({ label: { ...l, halo: Math.min(10, Math.max(0, +e.currentTarget.value || 0)) } })} /></label>
        <label>{T('Kolor otoczki')}<input type="color" value={l.haloColor} oninput={(e) => patch({ label: { ...l, haloColor: e.currentTarget.value } }, 120)} /></label>
        {#if geom === 2}<label class="chk"><input type="checkbox" checked={!!l.along} onchange={(e) => patch({ label: { ...l, along: e.currentTarget.checked } })} /> {T('wzdłuż linii')}</label>{/if}
        <label>{T('Widoczne od skali 1:')}<input class="den" inputmode="numeric" placeholder={T('zawsze')} value={l.maxScale || ''} onchange={(e) => patch({ label: { ...l, maxScale: scale(e) } })} /></label>
      </div>
      <label class="chk"><input type="checkbox" checked={!!l.leader} onchange={(e) => patch({ label: { ...l, leader: e.currentTarget.checked || undefined } })} /> {T('linia od przesuniętej etykiety do obiektu')}</label>
      <p class="hint">{T('Etykiety, które by na siebie zachodziły, są pomijane do czasu przybliżenia mapy.')}</p>
    {/if}
    <div class="top">
      <button aria-pressed={labelMove.on} class:on={labelMove.on} title={T('Przeciągaj etykiety na mapie; ustawione ręcznie są zawsze widoczne')} onclick={() => (labelMove.on = !labelMove.on)}><Icon name="pan" size={15} /> {T('Przesuwaj etykiety')}</button>
      {#if moved}<button onclick={() => patch({ label: { ...style!.label, moved: undefined } })}><Icon name="undo" size={15} /> {T('Przywróć położenia ({0})', moved)}</button>{/if}
    </div>
  </section>

  <section>
    <h3>{T('Widoczność w skalach')}</h3>
    <div class="opts">
      <label>{T('od 1:')}<input class="den" inputmode="numeric" placeholder={T('bez granicy')} value={style?.minScale || ''} onchange={(e) => patch({ minScale: scale(e) })} /></label>
      <label>{T('do 1:')}<input class="den" inputmode="numeric" placeholder={T('bez granicy')} value={style?.maxScale || ''} onchange={(e) => patch({ maxScale: scale(e) })} /></label>
    </div>
  </section>
</div>

<style>
  .style,
  section {
    display: grid;
    gap: 8px;
    min-width: 0;
  }
  .style {
    gap: 14px;
    font-size: 0.84rem;
  }
  details {
    display: grid;
    gap: 8px;
  }
  summary {
    cursor: pointer;
    font-weight: 600;
  }
  .prop {
    display: grid;
    grid-template-columns: 92px minmax(0, 1fr);
    gap: 8px;
    margin-top: 6px;
  }
  .prop span {
    padding-top: 5px;
    font-size: 0.78rem;
  }
  h3 {
    margin: 0;
    font-size: 0.86rem;
  }
  h3 small {
    font-weight: 400;
    color: var(--ink-soft);
  }
  .top,
  .opts,
  .kinds {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
  }
  .top button,
  .kinds button {
    padding: 4px 9px;
    font-size: 0.78rem;
    border-radius: 9px;
  }
  .top button.on,
  .kinds button.on {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-ink, #fff);
  }
  .opts label {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 0.78rem;
  }
  .opts input,
  .opts select,
  .top select {
    width: auto;
    padding: 3px 6px;
    font-size: 0.8rem;
  }
  .opts input[type='number'] {
    width: 56px;
  }
  .opts .den {
    width: 92px;
  }
  .opts input[type='color'] {
    width: 34px;
    height: 24px;
    padding: 1px;
  }
  .ramp {
    width: 90px;
    height: 14px;
    border-radius: 4px;
    border: 1px solid var(--field-edge);
  }
  .chk {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .chk input {
    width: 15px;
    height: 15px;
    margin: 0;
    accent-color: var(--accent);
  }
  .list {
    display: grid;
    gap: 4px;
    max-height: 420px;
    overflow: auto;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .list li {
    display: grid;
    gap: 4px;
    min-width: 0;
  }
  .line {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .line > input[type='checkbox'] {
    flex: none;
    width: 15px;
    height: 15px;
    margin: 0;
    accent-color: var(--accent);
  }
  .line .ib {
    width: 26px;
    height: 26px;
  }
  .name {
    flex: 1;
    min-width: 0;
    padding: 3px 7px;
    font-size: 0.8rem;
  }
  .brk {
    width: 84px;
    padding: 3px 6px;
    font-size: 0.78rem;
    text-align: right;
  }
  .box {
    padding: 8px 10px;
    border: 1px solid var(--field-edge);
    border-radius: 10px;
    background: var(--field-bg);
  }
  .notes {
    margin: 0;
    padding: 6px 10px 6px 24px;
    border-radius: 10px;
    background: var(--field-bg);
    font-size: 0.78rem;
  }
</style>
