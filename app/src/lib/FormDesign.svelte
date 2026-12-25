<script lang="ts">
  // Zasady pól klasy: podpis, lista wartości, wymagane, zakres i wartość początkowa. Do tego kontrola obiektów.
  import { coreText, LOCALE, T } from './i18n'
  import { epsgOf } from './crs'
  import { broken, formFromQml, listFrom, listText, tidy, type FieldRule } from './forms'
  import { engine, type Fields } from './gml-engine'
  import { className, featureKey, gmlSelection, persistLayer, type GmlLayer } from './gml.svelte'
  import Icon from './Icon.svelte'
  import { notify, project } from './project.svelte'

  let { layer }: { layer: GmlLayer } = $props()
  const classes = $derived(layer.classes)
  let picked = $state('')
  const cls = $derived(classes.some(([c]) => c === picked) ? picked : (classes[0]?.[0] ?? ''))
  let fields = $state.raw<Fields | null>(null)
  $effect(() => {
    const c = cls
    void layer.index
    fields = null
    if (c) engine.fields(layer.doc, c).then((f) => c === cls && (fields = f), () => {})
  })
  const rules = $derived(layer.forms[cls] ?? {})
  let opened = $state('')

  function set(key: string, p: Partial<FieldRule>) {
    const now = { ...rules }
    const r = tidy({ ...now[key], ...p })
    if (r) now[key] = r
    else delete now[key]
    const all = { ...layer.forms }
    if (Object.keys(now).length) all[cls] = now
    else delete all[cls]
    layer.forms = all
    persistLayer(layer)
  }
  const num = (e: Event) => {
    const v = (e.currentTarget as HTMLInputElement).value.trim()
    return v === '' ? undefined : Number(v.replace(',', '.'))
  }
  async function fromValues(key: string) {
    try {
      const r = await engine.distinct(layer.doc, cls, `"${key.replaceAll('"', '""')}"`, epsgOf(project.crs))
      const list = r.values.map(([v]) => v).filter((v) => v !== '')
      if (list.length > 200) return notify(T('Pole ma {0} różnych wartości: za dużo na listę.', r.total.toLocaleString(LOCALE)), 'error')
      const old = new Map(rules[key]?.list)
      set(key, { list: list.sort((a, b) => a.localeCompare(b, LOCALE, { numeric: true })).map((v) => [v, old.get(v) ?? v]) })
    } catch (e) {
      notify(coreText(e instanceof Error ? e.message : String(e)), 'error')
    }
  }
  function importQml() {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.qml'
    input.onchange = async () => {
      const f = input.files?.[0]
      if (!f || !fields) return
      const got = Object.entries(formFromQml(await f.text())).filter(([k]) => fields!.keys.includes(k))
      if (!got.length) return notify(T('Plik {0} nie ma zasad dla pól tej warstwy.', f.name), 'error')
      layer.forms = { ...layer.forms, [cls]: { ...rules, ...Object.fromEntries(got) } }
      persistLayer(layer)
      notify(T('Wczytano zasady pól: {0}.', got.map(([k]) => k).join(', ')))
    }
    input.click()
  }

  /** Najwięcej obiektów zaznaczanych po kontroli. */
  const MOST = 10_000
  let busy = $state(false)
  async function check() {
    if (!fields) return
    busy = true
    try {
      const ids = await engine.rows(layer.doc, cls, {})
      const at = Object.keys(rules).map((k): [number, FieldRule] => [fields!.keys.indexOf(k), rules[k]]).filter(([i]) => i >= 0)
      const bad: number[] = []
      for (let i = 0; i < ids.length; i += 2000) {
        for (const c of await engine.cells(layer.doc, [...ids.slice(i, i + 2000)])) if (at.some(([k, r]) => broken(r, c[4][k] ?? ''))) bad.push(c[0])
      }
      if (bad.length) {
        gmlSelection.clear()
        for (const n of bad.slice(0, MOST)) gmlSelection.add(featureKey(layer.id, n))
      }
      notify(bad.length ? T('Niezgodne z zasadami: {0} z {1}. Są zaznaczone.', bad.length.toLocaleString(LOCALE), ids.length.toLocaleString(LOCALE)) : T('Wszystkie obiekty ({0}) są zgodne z zasadami.', ids.length.toLocaleString(LOCALE)))
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      busy = false
    }
  }
</script>

<div class="design">
  {#if classes.length > 1}
    <select aria-label={T('Klasa obiektów')} value={cls} onchange={(e) => (picked = e.currentTarget.value)}>{#each classes as [c] (c)}<option value={c}>{className(c)}</option>{/each}</select>
  {/if}
  <p class="hint">{T('Zasady pilnują wartości w formularzu obiektu i w tabeli i zapisują się z projektem. Plik warstwy ich nie zawiera.')}</p>
  {#each fields?.keys ?? [] as key, i (key)}
    {#if fields!.editable[i]}
      {@const r = rules[key]}
      <button class="field" aria-expanded={opened === key} onclick={() => (opened = opened === key ? '' : key)}>
        <strong>{key}</strong>
        <small>{[r?.required && T('wymagane'), r?.list && T('lista: {0}', r.list.length), (r?.min !== undefined || r?.max !== undefined) && `${r?.min ?? '…'}–${r?.max ?? '…'}`, r?.initial && `= ${r.initial}`].filter(Boolean).join(' · ') || T('bez zasad')}</small>
        <Icon name={opened === key ? 'chevronUp' : 'chevronDown'} size={14} />
      </button>
      {#if opened === key}
        <div class="box">
          <label>{T('Podpis')}<input value={r?.label ?? ''} placeholder={key} onchange={(e) => set(key, { label: e.currentTarget.value })} /></label>
          <label class="chk"><input type="checkbox" checked={!!r?.required} onchange={(e) => set(key, { required: e.currentTarget.checked })} /> {T('wymagane')}</label>
          <label>{T('Wartość nowego obiektu')}<input value={r?.initial ?? ''} title={T('$dzis wstawia datę, $teraz datę i godzinę')} onchange={(e) => set(key, { initial: e.currentTarget.value })} /></label>
          {#if fields!.kinds[i] === 'int' || fields!.kinds[i] === 'real'}
            <label>{T('Od')}<input inputmode="decimal" value={r?.min ?? ''} onchange={(e) => set(key, { min: num(e) })} /></label>
            <label>{T('Do')}<input inputmode="decimal" value={r?.max ?? ''} onchange={(e) => set(key, { max: num(e) })} /></label>
          {/if}
          <label class="wide">{T('Lista wartości (w wierszu: wartość; opis)')}<textarea rows="4" spellcheck="false" value={listText(r?.list)} onchange={(e) => set(key, { list: listFrom(e.currentTarget.value) })}></textarea></label>
          <button class="mini" onclick={() => fromValues(key)}>{T('Weź z wartości w warstwie')}</button>
        </div>
      {/if}
    {/if}
  {/each}
  <div class="actions start">
    <button disabled={busy || !Object.keys(rules).length} onclick={check}><Icon name="check" size={16} /> {busy ? T('sprawdzam…') : T('Sprawdź obiekty')}</button>
    <button disabled={!fields} title={T('Listy wartości, aliasy i pola wymagane ze stylu QGIS')} onclick={importQml}><Icon name="upload" size={16} /> {T('Z pliku QML')}</button>
  </div>
</div>

<style>
  .design {
    display: grid;
    gap: 6px;
  }
  .design p {
    margin: 0;
  }
  .field {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: center;
    gap: 8px;
    padding: 5px 10px;
    text-align: left;
    font-size: 0.82rem;
  }
  .field strong,
  .field small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .field small {
    color: var(--ink-soft);
  }
  .box {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px 10px;
    padding: 8px 10px;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
    font-size: 0.8rem;
  }
  .box label {
    display: grid;
    gap: 2px;
    min-width: 0;
  }
  .box .chk {
    display: flex;
    align-items: end;
    gap: 6px;
  }
  .chk input {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--accent);
  }
  .wide {
    grid-column: 1 / -1;
  }
  .box input:not([type]),
  .box textarea {
    min-width: 0;
    padding: 4px 8px;
    font-size: 0.8rem;
  }
  .mini {
    grid-column: 1 / -1;
    justify-self: start;
  }
</style>
