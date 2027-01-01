<script lang="ts">
  // Zdjęcie przypisane do obiektu: miniatura, a po kliknięciu pełny ekran.
  import { T } from './i18n'
  import { readPhoto } from './photostore'

  let { name }: { name: string } = $props()
  let url = $state('')
  let missing = $state(false)
  let full = $state<HTMLDialogElement>()
  $effect(() => {
    let made = ''
    let stale = false
    missing = false
    readPhoto(name).then(
      (b) => {
        if (stale) return
        if (b) url = made = URL.createObjectURL(b)
        else missing = true
      },
      () => !stale && (missing = true),
    )
    return () => {
      stale = true
      url = ''
      if (made) URL.revokeObjectURL(made)
    }
  })
</script>

{#if url}
  <button class="thumb" title={T('Powiększ zdjęcie')} onclick={() => full?.showModal()}><img src={url} alt={name} /></button>
  <dialog bind:this={full} aria-label={name}>
    <button class="thumb" title={T('Zamknij')} onclick={() => full?.close()}><img src={url} alt={name} /></button>
  </dialog>
{:else if missing}
  <p class="hint">{T('Zdjęcia {0} nie ma w pamięci tego urządzenia.', name)}</p>
{/if}

<style>
  .thumb {
    display: block;
    width: 100%;
    padding: 0;
    border: 0;
    background: none;
    cursor: zoom-in;
  }
  .thumb img {
    display: block;
    width: 100%;
    max-height: 220px;
    object-fit: contain;
    border-radius: 10px;
  }
  dialog {
    margin: auto;
    padding: 0;
    border: 0;
    background: none;
    max-width: 96vw;
    max-height: 96vh;
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.8);
  }
  dialog .thumb {
    cursor: zoom-out;
  }
  dialog .thumb img {
    width: auto;
    max-width: 96vw;
    max-height: 94vh;
  }
</style>
