<script lang="ts">
  // Paczka terenowa: spakowanie projektu na telefon, a gdy paczka jest otwarta, odesłanie zmian.
  import { LOCALE, T } from '../i18n'
  import Icon from '../Icon.svelte'
  import { activePack, collectResult, leavePack, makePack, maps, packable, sendBack } from './pack.svelte'
  import { packs } from './open.svelte'

  let dialog = $state<HTMLDialogElement>()
  $effect(() => {
    if (dialog && !dialog.open) dialog.showModal()
  })

  const layers = packable()
  const rasters = maps()
  let chosen = $state(layers.filter((l) => l.visible).map((l) => l.id))
  let taken = $state(rasters.filter((r) => r.visible).map((r) => r.id))
  let photos = $state(true)
  let view = $state(false)
  let busy = $state('')
  let error = $state('')
  let done = $state('')
  const mb = (n: number) => `${(n / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: 1 })} MB`

  let active = $state.raw<Awaited<ReturnType<typeof activePack>>>(null)
  let ready = $state(false)
  let changes = $state(0)
  let extra = $state(0)
  async function look() {
    active = await activePack()
    if (active) {
      const r = await collectResult(active)
      changes = r.changes
      extra = r.result.extra.length
    }
    ready = true
  }
  look().catch((e) => ((error = e instanceof Error ? e.message : String(e)), (ready = true)))

  async function run(work: () => Promise<string>) {
    error = done = ''
    busy = T('Pakuję…')
    try {
      done = await work()
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      busy = ''
    }
  }
  const pack = () =>
    run(async () => {
      const r = await makePack({ layers: [...chosen], maps: [...taken], photos, view }, (t) => (busy = t))
      return r ? T('Zapisano {0} ({1}). Prześlij plik na telefon i otwórz go tam w Pikiecie: Projekt → Otwórz.', r.name, mb(r.size)) : ''
    })
  const back = () =>
    run(async () => {
      const name = await sendBack(active!)
      return name ? T('Zapisano {0}. Otwórz ten plik na komputerze w projekcie, z którego jest paczka: Projekt → Otwórz.', name) : ''
    })
  async function leave() {
    if (!confirm(T('Zakończyć pracę z paczką? Projekt zostanie tutaj, ale zmian nie da się już odesłać jako listy.'))) return
    await leavePack()
    active = null
  }
</script>

<dialog bind:this={dialog} aria-labelledby="pack-title" onclose={() => (packs.open = false)}>
  <h2 id="pack-title"><Icon name="pin" /> {T('Paczka terenowa')}</h2>
  {#if !ready}
    <p role="status">{T('Sprawdzam…')}</p>
  {:else if active}
    <p>{T('Pracujesz na paczce „{0}”.', active.name)}</p>
    <p>{T('Zmian w warstwach: {0}', changes.toLocaleString(LOCALE))}{extra ? ` · ${T('nowych warstw: {0}', extra)}` : ''}</p>
    <p class="hint">{T('Do pliku trafią też punkty, adnotacje, obliczenia, zapisy GPS i zdjęcia. Możesz odsyłać wiele razy: program na komputerze pokaże tylko to, czego jeszcze nie przyjęto.')}</p>
  {:else}
    <p class="hint">{T('Jeden plik na telefon: projekt, dane wybranych warstw, mapy offline i zdjęcia. Po powrocie program pokaże listę zmian z terenu, a Ty wybierzesz, które przyjąć.')}</p>
    <fieldset disabled={!!busy}>
      <h3>{T('Warstwy')}</h3>
      {#each layers as l (l.id)}<label class="chk"><input type="checkbox" value={l.id} bind:group={chosen} /> {l.name} <small>{T('{0} obiektów', l.count.toLocaleString(LOCALE))}</small></label>{:else}<p class="hint">{T('Nie ma wczytanych warstw: pojadą punkty, obliczenia i usługi.')}</p>{/each}
      {#if layers.some((l) => !l.isGml)}
        <label class="chk"><input type="checkbox" bind:checked={view} /> {T('tylko obiekty z widoku na ekranie')}</label>
        {#if view && layers.some((l) => l.isGml && chosen.includes(l.id))}<p class="hint">{T('Pliki GML jadą zawsze w całości.')}</p>{/if}
      {/if}
      <h3>{T('Mapy offline')}</h3>
      {#each rasters as r (r.id)}<label class="chk"><input type="checkbox" value={r.id} bind:group={taken} /> {r.name}</label>{:else}<p class="hint">{T('Brak. Podkład na miejsce bez zasięgu zrobisz w Mapa → Mapa offline, a potem wróć tutaj.')}</p>{/each}
      <label class="chk"><input type="checkbox" bind:checked={photos} /> {T('zdjęcia obiektów')}</label>
    </fieldset>
    <p class="hint">{T('Plik nie jest szyfrowany. Jeśli są w nim dane osobowe, prześlij go bezpieczną drogą.')}</p>
  {/if}
  {#if busy}<p role="status">{busy}</p>{/if}
  {#if error}<p class="bad" role="alert">{error}</p>{/if}
  {#if done}<p role="status">{done}</p>{/if}
  <div class="foot">
    {#if active}<button disabled={!!busy} onclick={leave}>{T('Zakończ pracę z paczką')}</button>{/if}
    <button disabled={!!busy} onclick={() => dialog?.close()}>{T('Zamknij')}</button>
    {#if active}
      <button class="primary" disabled={!!busy} onclick={back}><Icon name="download" size={16} /> {T('Zapisz zmiany do odesłania')}</button>
    {:else}
      <button class="primary" disabled={!!busy || !ready} onclick={pack}><Icon name="download" size={16} /> {T('Zapisz paczkę')}</button>
    {/if}
  </div>
</dialog>

<style>
  dialog {
    width: min(560px, calc(100vw - 24px));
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
    margin: 0 0 6px;
    font-size: 1.05rem;
  }
  h3 {
    margin: 12px 0 4px;
    font-size: 0.92rem;
  }
  p {
    margin: 6px 0;
    font-size: 0.88rem;
  }
  fieldset {
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  .chk {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 30px;
    font-size: 0.88rem;
    overflow-wrap: anywhere;
  }
  small {
    color: var(--ink-soft);
  }
  .bad {
    color: var(--danger);
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 12px;
  }
</style>
