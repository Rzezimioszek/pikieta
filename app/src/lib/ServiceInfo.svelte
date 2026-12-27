<script lang="ts">
  // Karta „O usłudze”: co usługa potrafi, jej limity, operacje i dostawca (z GetCapabilities albo dokumentów OGC API).
  import { copyText } from './copy'
  import { describe, type Description } from './describe'
  import Icon from './Icon.svelte'
  import type { IconName } from './icons'
  import { T } from './i18n'
  import type { AutoKind } from './ogc'
  import { openExternal } from './portals.svelte'
  import { notify } from './project.svelte'
  import { asText, STATE_LABEL, type State } from './serviceinfo'

  interface Props {
    kind: AutoKind
    url: string
    title: string
    maxZoom?: number
    layers?: number
  }
  let { kind, url, title, maxZoom, layers }: Props = $props()

  const loading = $derived<Promise<Description>>(describe(kind, url, { maxZoom, layers }))
  const ICON: Record<State, IconName> = { yes: 'check', no: 'x', warn: 'info', unknown: 'dots' }
  /** Dłuższe wartości zwijają się do tylu znaków. */
  const LIMIT = 160
  let full = $state<Record<string, boolean>>({})
  const cut = (v: string) => `${v.slice(0, LIMIT).replace(/[\s,·]+\S*$/, '')}…`
</script>

<div class="about">
  {#await loading}
    <p class="hint" role="status">{T('Czytam opis usługi…')}</p>
  {:then d}
    <div class="acts">
      <button onclick={() => copyText(asText(title, url, d.sections))}><Icon name="copy" size={14} /> {T('Kopiuj opis')}</button>
      <button onclick={() => copyText(url)}><Icon name="link" size={14} /> {T('Kopiuj adres')}</button>
      {#if d.source}<button onclick={() => openExternal(d.source).catch((e: Error) => notify(e.message, 'error'))}><Icon name="globe" size={14} /> {T('Pokaż dokument źródłowy')}</button>{/if}
    </div>
    <div class="cards">
      {#each d.sections as s, i (i)}
        <section>
          <h4>{s.title}</h4>
          <dl>
            {#each s.rows as r, k (k)}
              {@const id = `${i}/${k}`}
              {@const long = r.value.length > LIMIT + 40}
              <div class="row {r.state ?? ''}">
                <dt>{#if r.state}<span class="mark" title={STATE_LABEL[r.state]}><Icon name={ICON[r.state]} size={13} /></span>{/if}{r.label}{#if r.state}<span class="sr-only">: {STATE_LABEL[r.state]}</span>{/if}</dt>
                {#if /^https?:\/\/\S+$/.test(r.value)}
                  <dd><button class="link" title={r.value} onclick={() => openExternal(r.value)}>{r.value}</button></dd>
                {:else if r.value}
                  <dd>{long && !full[id] ? cut(r.value) : r.value}{#if long && !full[id]} <button class="link" onclick={() => (full[id] = true)}>{T('pokaż wszystko')}</button>{/if}</dd>
                {/if}
              </div>
            {/each}
          </dl>
        </section>
      {/each}
    </div>
  {:catch e}
    <p class="error" role="alert">{T('Nie udało się odczytać opisu usługi: {0}', e instanceof Error ? e.message : String(e))}</p>
  {/await}
</div>

<style>
  .about,
  .cards {
    display: grid;
    gap: 8px;
    min-width: 0;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .acts button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 10px;
    border-radius: 10px;
    font-size: 0.78rem;
  }
  section {
    min-width: 0;
    padding: 8px 12px 10px;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
    background: var(--field-bg);
  }
  h4 {
    margin: 0 0 6px;
    font-size: 0.82rem;
  }
  dl {
    display: grid;
    gap: 4px;
    margin: 0;
    font-size: 0.78rem;
  }
  .row {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    gap: 2px 10px;
  }
  dt {
    color: var(--ink-soft);
  }
  .row:is(.yes, .no, .warn, .unknown) dt {
    position: relative;
    padding-left: 20px;
    color: var(--ink);
  }
  .row:is(.no, .unknown) dt {
    color: var(--ink-soft);
  }
  .mark {
    position: absolute;
    left: 0;
    top: 2px;
    display: inline-flex;
    color: var(--ink-soft);
  }
  .yes .mark {
    color: var(--ok, #15803d);
  }
  .warn .mark {
    color: var(--accent);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .link {
    display: inline;
    padding: 0;
    border: none;
    background: none;
    color: var(--accent);
    font-size: inherit;
    text-align: left;
    text-decoration: underline;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .hint,
  .error {
    margin: 0;
    font-size: 0.8rem;
  }
  .hint {
    color: var(--ink-soft);
  }
  .error {
    color: var(--danger);
  }
  @media (max-width: 480px) {
    .row {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
