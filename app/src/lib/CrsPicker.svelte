<script lang="ts">
  // Wyszukiwarka układów EPSG: nazwa, kod albo obszar.
  import { T } from './i18n'
  import { searchCrs, type CrsEntry } from './crs'
  import Grid1965 from './Grid1965.svelte'
  import { POLAND } from './poland'
  import Icon from './Icon.svelte'
  import { is1965 } from './crs'

  interface Props {
    open: boolean
    title?: string
    onpick: (code: string) => void
    onclose: () => void
  }
  let { open, title = T('Układ współrzędnych projektu'), onpick, onclose }: Props = $props()

  let dialog = $state<HTMLDialogElement>()
  let text = $state('')
  let list = $state.raw<CrsEntry[] | null>(null)
  let error = $state('')

  $effect(() => {
    if (!dialog) return
    if (open && !dialog.open) {
      text = ''
      dialog.showModal()
    } else if (!open && dialog.open) dialog.close()
  })

  $effect(() => {
    if (!open) return
    const q = text.trim()
    let stale = false
    error = ''
    // Pierwsze szukanie pobiera moduł układów, więc wczytuje się już przy otwarciu okna.
    const t = setTimeout(() => {
      searchCrs(q || 'ETRS89 UTM').then(
        (r) => !stale && (list = r),
        () => !stale && (error = T('Nie udało się pobrać bazy układów. Sprawdź połączenie i spróbuj ponownie.')),
      )
    }, 150)
    return () => {
      stale = true
      clearTimeout(t)
    }
  })
</script>

<dialog bind:this={dialog} class="surface" aria-labelledby="crsp-title" onclose={() => open && onclose()}>
  <h2 id="crsp-title"><Icon name="globe" /> {title}</h2>
  <!-- svelte-ignore a11y_autofocus -->
  <input autofocus placeholder={T('Nazwa, kod EPSG albo kraj, np. 1965, UTM 32, 27700, Czech')} aria-label={T('Szukaj układu')} bind:value={text} />
  {#if error}
    <p class="error">{error}</p>
  {:else if !list}
    <p class="hint">{T('Pobieranie bazy układów…')}</p>
  {:else if !list.length}
    <p class="hint">{T('Brak układu płaskiego w metrach pasującego do tekstu.')}</p>
  {:else}
    <ul>
      {#each list as c (c.code)}
        <li>
          <button onclick={() => onpick(c.code)}>
            <strong>{c.name}</strong>
            <small>{c.code}{c.area ? ` · ${c.area}` : ''}</small>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
  {#if POLAND && list?.some((c) => is1965(c.code))}<Grid1965 />{/if}
  <div class="actions"><button onclick={onclose}>{T('Anuluj')}</button></div>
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
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 10px;
    font-size: 1.05rem;
  }
  input {
    width: 100%;
  }
  ul {
    display: grid;
    gap: 4px;
    max-height: 45vh;
    margin: 10px 0;
    padding: 0;
    overflow: auto;
    list-style: none;
  }
  li button {
    display: grid;
    width: 100%;
    padding: 7px 10px;
    text-align: left;
    white-space: normal;
  }
  small {
    display: -webkit-box;
    overflow: hidden;
    color: var(--ink-soft);
    font-weight: 400;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
  }
</style>
