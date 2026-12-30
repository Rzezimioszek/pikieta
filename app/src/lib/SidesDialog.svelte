<script lang="ts">
  // Brakujące pliki Shapefile albo MapInfo: wskazanie folderu, plików albo wczytanie bez nich.
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import { canPickFolder, fromFiles, fromFolder, sidesDraft } from './sides.svelte'
  import type { NamedFile } from './gml-engine'

  let dialog = $state<HTMLDialogElement>()
  let error = $state('')
  const draft = $derived(sidesDraft.draft)

  $effect(() => {
    if (!dialog) return
    if (draft && !dialog.open) {
      error = ''
      dialog.showModal()
    } else if (!draft && dialog.open) dialog.close()
  })

  async function take(pick: typeof fromFolder) {
    const d = draft
    if (!d) return
    error = ''
    let files: NamedFile[] | null
    try {
      files = await pick(d.list)
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
      return
    }
    if (!files) return
    const names = files.map((f) => f.name.toLowerCase())
    const missing = d.list.filter((l) => !names.includes(l.need.toLowerCase()))
    if (missing.length === d.list.length) error = T('Nie ma tam pliku {0}.', missing.map((l) => l.need).join(', '))
    else d.done(files)
  }
</script>

<dialog bind:this={dialog} class="sides" aria-labelledby="sides-title" onclose={() => sidesDraft.draft?.done(null)}>
  {#if draft}
    <h2 id="sides-title"><Icon name="layers" /> {T('Brakuje plików warstwy')}</h2>
    <p>{T('Warstwa składa się z kilku plików, a przeglądarka widzi tylko wskazane. Brakuje:')} <strong>{draft.list.map((l) => l.need).join(', ')}</strong></p>
    <p class="hint">{T('Wskaż folder, w którym leżą, a program sam wybierze pliki o tej samej nazwie. Pliki zostają na tym urządzeniu.')}</p>
    {#if error}<p class="warn" role="alert">{error}</p>{/if}
    <div class="actions">
      {#if canPickFolder()}<button class="primary" onclick={() => take(fromFolder)}><Icon name="folder" /> {T('Wskaż folder')}</button>{/if}
      <button onclick={() => take(fromFiles)}>{T('Wskaż pliki')}</button>
      <button onclick={() => draft.done([])}>{T('Wczytaj bez nich')}</button>
      <button onclick={() => draft.done(null)}>{T('Anuluj')}</button>
    </div>
  {/if}
</dialog>

<style>
  .sides {
    width: min(520px, calc(100vw - 32px));
    border: 1px solid var(--field-edge);
    border-radius: 18px;
    margin: auto;
    padding: 16px 18px;
    background: var(--menu-bg);
    color: var(--ink);
  }
  h2 {
    display: flex;
    gap: 8px;
    align-items: center;
    margin: 0 0 6px;
    font-size: 1.05rem;
  }
  p {
    margin: 8px 0;
    overflow-wrap: anywhere;
  }
  .warn {
    color: var(--danger);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 12px;
  }
</style>
