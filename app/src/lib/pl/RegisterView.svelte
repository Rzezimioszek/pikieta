<script lang="ts">
  // Wykaz usług Geoportalu Krajowego: wyszukiwanie, rodzaj usługi i przejście do wyboru jej warstw.
  import { T } from '../i18n'
  import Icon from '../Icon.svelte'
  import { AUTO_LABEL, type AutoKind } from '../ogc'
  import { canRefresh, refreshRegister, register, type Listed } from './register.svelte'

  let { query = $bindable(''), onopen }: { query?: string; onopen: (s: Listed) => void } = $props()

  let kind = $state<AutoKind | ''>('')
  const fold = (t: string) => t.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '')
  const words = $derived(fold(query).split(/\s+/).filter(Boolean))
  const found = $derived(register.now.list.filter((s) => words.every((w) => fold(`${s.name} ${s.group} ${s.url}`).includes(w))))
  const kinds = $derived([...new Set(register.now.list.map((s) => s.kind))].map((k) => ({ k, n: found.filter((s) => s.kind === k).length })))
  const groups = $derived.by(() => {
    const out = new Map<string, Listed[]>()
    for (const s of found) if (!kind || s.kind === kind) out.set(s.group, [...(out.get(s.group) ?? []), s])
    return [...out].sort((a, b) => a[0].localeCompare(b[0], 'pl'))
  })
  /** Przy wyszukiwaniu wszystko widać od razu, inaczej grupy są zwinięte. */
  const open = $derived(words.length > 0 || groups.length < 4)
</script>

<label class="search">
  <Icon name="search" size={16} />
  <input placeholder={T('Szukaj, np. geologia, lasy, NMT, zabytki')} aria-label={T('Szukaj w wykazie GUGiK')} bind:value={query} />
</label>
<div class="kinds" role="group" aria-label={T('Rodzaj usługi')}>
  <button class:on={!kind} aria-pressed={!kind} onclick={() => (kind = '')}>{T('Wszystkie')} <small>{found.length}</small></button>
  {#each kinds as { k, n } (k)}
    <button class:on={kind === k} aria-pressed={kind === k} disabled={!n && kind !== k} onclick={() => (kind = kind === k ? '' : k)}>{AUTO_LABEL[k]} <small>{n}</small></button>
  {/each}
</div>

{#each groups as [name, list] (name)}
  <details {open}>
    <summary>{name} <small>{list.length}</small></summary>
    <ul>
      {#each list as s (`${s.kind} ${s.url}`)}
        <li>
          <button onclick={() => onopen(s)} title={s.url}>
            <span>{s.name}</span><small class="kind">{AUTO_LABEL[s.kind]}</small><Icon name="chevronRight" size={14} />
          </button>
        </li>
      {/each}
    </ul>
  </details>
{:else}
  <p class="hint">{T('Nic nie pasuje do „{0}”.', query)}</p>
{/each}

{#if register.error}<p class="error" role="alert">{register.error}</p>{/if}
<div class="foot">
  <p class="hint">{T('Wykaz usług Geoportalu Krajowego, stan na {0}. Wybierz usługę, a potem jej warstwy. Usługi prowadzą GUGiK i inne instytucje; część bywa niedostępna albo działa tylko w aplikacji na komputer.', register.now.date)}</p>
  {#if canRefresh}<button disabled={register.busy} onclick={refreshRegister}><Icon name="reload" size={14} /> {register.busy ? T('Pobieranie…') : T('Odśwież wykaz')}</button>{/if}
</div>

<style>
  .search {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 10px;
    border-radius: 12px;
    border: 1px solid var(--control-edge);
    background: var(--surface);
    color: var(--ink-soft);
  }
  .search input {
    padding: 8px 0;
    border: none;
    background: none;
  }
  .kinds {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .kinds button {
    padding: 3px 10px;
    border-radius: 999px;
    font-size: 0.76rem;
  }
  .kinds .on {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--on-accent);
  }
  .kinds .on small {
    color: inherit;
  }
  small {
    color: var(--ink-soft);
    font-weight: 400;
  }
  details {
    border: 1px solid var(--field-edge);
    border-radius: 10px;
    background: var(--field-bg);
  }
  summary {
    padding: 7px 10px;
    font-weight: 600;
    cursor: pointer;
  }
  ul {
    display: grid;
    gap: 2px;
    margin: 0;
    padding: 0 5px 5px;
    list-style: none;
  }
  li button {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 6px 8px;
    border: none;
    border-radius: 8px;
    background: none;
    text-align: left;
    font-weight: 500;
  }
  li button:hover {
    background: var(--surface);
  }
  li span {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .kind {
    white-space: nowrap;
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .hint {
    flex: 1;
    margin: 0;
    color: var(--ink-soft);
    font-size: 0.78rem;
  }
  .error {
    margin: 0;
    color: var(--danger);
  }
</style>
