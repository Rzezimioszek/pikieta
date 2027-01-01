<script lang="ts">
  // Atrybuty zaznaczonego obiektu jako formularz: lista wartości, pole wyboru, liczba, data albo tekst.
  import { T } from './i18n'
  import { broken } from './forms'
  import { engine, type FeatureLinks, type FieldKind } from './gml-engine'
  import { setGmlProperty, type GmlLayer } from './gml.svelte'
  import Icon from './Icon.svelte'
  import { isPhoto } from './photostore'
  import Linked from './Linked.svelte'
  import LinkText from './LinkText.svelte'
  import { followLink } from './portals.svelte'
  import { firstUrl } from './weblinks'

  interface Props {
    layer: GmlLayer
    feature: number
    cls: string
    attrs: [string, string, boolean][]
    links?: FeatureLinks
    /** Zapis pola w toku: kto zamyka formularz, czeka na niego. */
    onput?: (done: Promise<void>) => void
  }
  let { layer, feature, cls, attrs, links, onput }: Props = $props()
  const rules = $derived(layer.forms[cls] ?? {})
  let kinds = $state.raw<Map<string, FieldKind>>(new Map())
  $effect(() => {
    const c = cls
    engine.fields(layer.doc, c).then(
      (f) => c === cls && (kinds = new Map(f.keys.map((k, i) => [k, f.kinds[i]]))),
      () => {},
    )
  })
  let wrong = $state<Record<string, string>>({})
  $effect(() => {
    void feature
    wrong = {}
  })
  async function put(e: Event, key: string, old: string) {
    const el = e.currentTarget as HTMLInputElement | HTMLSelectElement
    const value = el instanceof HTMLInputElement && el.type === 'checkbox' ? String(el.checked) : el.value
    const why = broken(rules[key], value)
    wrong = { ...wrong, [key]: why }
    if (why || value === old) return
    if (await setGmlProperty(layer, feature, key, value)) layer.attrRev++
    else el.value = old
  }
  const send = (e: Event, key: string, old: string) => {
    const done = put(e, key, old)
    onput?.(done)
  }
</script>

<div class="form">
  {#each attrs as [key, value, editable] (key)}
    {@const r = rules[key]}
    {@const why = wrong[key] || broken(r, value)}
    {@const groups = links?.out.filter((g) => g.key === key) ?? []}
    {@const gone = links?.missing.filter(([k]) => k === key) ?? []}
    {#if groups.length || gone.length}
      <div class="ref">
        <span title={key}>{r?.label ?? key.split('.').pop()}</span>
        <div>
          {#each groups as g (g.cls)}<Linked {layer} from={feature} group={g} />{/each}
          {#each gone as [, href] (href)}<p class="gone" title={href}>{T('Nie ma w tym pliku: {0}', href)}</p>{/each}
        </div>
      </div>
    {:else}
    {@const url = editable ? firstUrl(value) : undefined}
    <label class:need={r?.required}>
      <span title={key}>{r?.label ?? key}</span>
      {#if !editable}
        <output><LinkText text={r?.list?.find(([v]) => v === value)?.[1] ?? value} /></output>
      {:else if r?.list?.length}
        <select {value} onchange={(e) => send(e, key, value)} aria-invalid={!!why}>
          {#if !r.required || value === ''}<option value=""></option>{/if}
          {#if value !== '' && !r.list.some(([v]) => v === value)}<option {value}>{value}</option>{/if}
          {#each r.list as [v, t] (v)}<option value={v}>{t}</option>{/each}
        </select>
      {:else if kinds.get(key) === 'bool'}
        <input type="checkbox" checked={/^(true|1|t)$/i.test(value)} onchange={(e) => send(e, key, value)} />
      {:else}
        <input
          type={kinds.get(key) === 'date' && /^(\d{4}-\d\d-\d\d)?$/.test(value) ? 'date' : 'text'}
          inputmode={kinds.get(key) === 'int' || kinds.get(key) === 'real' ? 'decimal' : undefined}
          {value}
          onchange={(e) => send(e, key, value)}
          aria-invalid={!!why}
          autocomplete="off"
        />
      {/if}
      {#if url}<a class="open" href={url} target="_blank" rel="noopener noreferrer" title={url} onclick={(e) => followLink(e, url)}><Icon name="globe" size={14} /> {T('Otwórz w przeglądarce')}</a>{/if}
      {#if why}<small role="alert">{why}</small>{/if}
    </label>
    {#if isPhoto(value)}{#await import('./PhotoBox.svelte') then { default: PhotoBox }}<PhotoBox name={value} />{/await}{/if}
    {/if}
  {/each}
</div>

<style>
  .form {
    display: grid;
    gap: 6px;
  }
  .ref {
    align-items: start;
  }
  .ref > div {
    min-width: 0;
  }
  /* Rozwinięty obiekt dostaje całą szerokość panelu. */
  .ref:has(:global([aria-expanded='true'])) > * {
    grid-column: 1 / -1;
  }
  .ref > span {
    padding-top: 3px;
  }
  .gone {
    margin: 0;
    padding: 3px 4px;
    overflow-wrap: anywhere;
    color: var(--ink-soft);
  }
  label,
  .ref {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    align-items: center;
    gap: 2px 8px;
    font-size: 0.82rem;
  }
  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ink-soft);
  }
  .need span::after {
    content: ' *';
    color: var(--danger);
  }
  input,
  select {
    min-width: 0;
    padding: 5px 8px;
    font-size: 0.84rem;
  }
  input[type='checkbox'] {
    justify-self: start;
    width: 18px;
    height: 18px;
    margin: 0;
    accent-color: var(--accent);
  }
  output {
    overflow-wrap: anywhere;
  }
  .open {
    grid-column: 2;
    justify-self: start;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 0;
    font-size: 0.78rem;
    color: var(--accent);
  }
  :global(:is(html.phone, html.touch)) .open {
    min-height: 40px;
  }
  [aria-invalid='true'] {
    border-color: var(--danger);
  }
  small {
    grid-column: 2;
    font-size: 0.72rem;
    color: var(--danger);
  }
</style>
