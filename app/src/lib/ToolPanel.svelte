<script lang="ts">
  import { LOCALE, T } from './i18n'
  import { untrack } from 'svelte'
  import Icon from './Icon.svelte'
  import { netLog } from './net.svelte'
  import { CALCS, calcTitle } from './calcs'
  import type { Sketch } from './mapapi'
  import { closeBubble, docKey, env, findCalc, isWide, openSheet, picker, project, ui } from './project.svelte'

  interface Props {
    ready: boolean
    epsg: number
    crsLabel: string
    onsketch: (s: Sketch) => void
  }
  let { ready, epsg, crsLabel, onsketch }: Props = $props()


  const session = $derived(ui.active?.kind === 'calc' ? findCalc(ui.active.id) : undefined)

  /** Telefon: powrót do listy, z której otwarto dokument. */
  const back = () => openSheet(ui.active?.kind === 'calc' || ui.active?.kind === 'report' ? 'calc' : 'menu')

  let renaming = $state(false)
  let nameDraft = $state('')

  // Zmiana danych obliczenia przesuwa je na górę historii; samo otwarcie nie.
  let seen = { id: '', snap: '' }
  $effect(() => {
    const s = session
    if (!s) return
    const snap = JSON.stringify(s.data)
    untrack(() => {
      if (seen.id === s.id && seen.snap !== snap) s.updated = Date.now()
      seen = { id: s.id, snap }
    })
  })

  // Pole czekające na punkt z mapy należy do poprzedniego okna.
  $effect(() => {
    void ui.active
    untrack(() => (picker.fill = null))
  })

  $effect(() => {
    if (!session) onsketch({ paths: [] })
  })

  function finishRename() {
    if (!session) return
    const name = nameDraft.trim()
    session.name = name === '' || name === CALCS[session.type].title(session.data) ? null : name
    renaming = false
  }

  function focusOnMount(el: HTMLInputElement) {
    el.focus()
    el.select()
  }
</script>

<section class="tool surface" aria-labelledby="tool-heading">
  <h2 id="tool-heading" class="sr-only">
    {session
      ? calcTitle(session)
      : ui.active?.kind === 'report'
        ? T('Raport obliczeń')
        : ui.active?.kind === 'net'
          ? T('Debuger usług')
          : ui.active?.kind === 'download'
            ? T('Pobierz dane GUGiK')
            : ui.active?.kind === 'eziudp'
              ? T('Usługi powiatów i gmin (EZiUDP)')
              : ui.active?.kind === 'locate'
                ? T('Lokalizator')
                : ui.active?.kind === 'scan'
                  ? T('Kalibracja skanu')
                  : ui.active?.kind === 'gps'
                    ? T('Pozycja GPS')
                    : ui.active?.kind === 'section'
                      ? T('Przekrój')
                      : ui.active?.kind === 'cloud'
                        ? T('Chmura punktów GUGiK')
                      : ui.active?.kind === 'sheets'
                        ? T('Godła arkuszy')
                      : ui.active?.kind === 'compare'
                        ? T('Porównanie map')
                      : ui.active?.kind === 'notes'
                        ? T('Adnotacje')
                        : ui.active?.kind === 'scripts'
                          ? T('Skrypty')
                        : ui.active?.kind === 'offline'
                          ? T('Mapa offline')
                : T('Narzędzia analizy')}
  </h2>
  <header>
    {#if env.phone && ui.active}
      <button class="close back" aria-label={T('Wróć do listy')} onclick={back}><Icon name="chevronLeft" /></button>
    {/if}
    {#if session}
      <span class="ic"><Icon name={CALCS[session.type].icon} size={20} /></span>
      <div class="titles">
        {#if renaming}
          <input
            class="rename"
            aria-label={T('Nazwa obliczenia')}
            bind:value={nameDraft}
            use:focusOnMount
            onblur={finishRename}
            onkeydown={(e) => {
              if (e.key === 'Enter') finishRename()
              if (e.key === 'Escape') renaming = false
            }}
          />
        {:else}
          <button
            class="title"
            title={T('Kliknij, aby zmienić nazwę')}
            onclick={() => {
              nameDraft = calcTitle(session)
              renaming = true
            }}>{calcTitle(session)}</button
          >
        {/if}
        <span class="sub">{CALCS[session.type].label} · {crsLabel}</span>
      </div>
    {:else if ui.active?.kind === 'report'}
      <span class="ic"><Icon name="report" size={20} /></span>
      <div class="titles">
        <strong class="heading">{T('Raport obliczeń')}</strong>
        <span class="sub">{T('Pozycje: {0} · {1}', project.report.length, crsLabel)}</span>
      </div>
    {:else if ui.active?.kind === 'net'}
      <span class="ic"><Icon name="pulse" size={20} /></span>
      <div class="titles">
        <strong class="heading">{T('Debuger usług')}</strong>
        <span class="sub">{T('Zapytania do usług sieciowych{0}', netLog.errors ? ' ' + T('· błędy: {0}', netLog.errors) : '')}</span>
      </div>
    {:else if ui.active?.kind === 'tools'}
      <span class="ic"><Icon name="gear" size={20} /></span>
      <div class="titles">
        <strong class="heading">{T('Narzędzia analizy')}</strong>
        <span class="sub">{T('Wynik jest nową warstwą; dane wejściowe się nie zmieniają')}</span>
      </div>
    {:else if ui.active?.kind === 'download'}
      <span class="ic"><Icon name="download" size={20} /></span>
      <div class="titles">
        <strong class="heading">{T('Pobierz dane GUGiK')}</strong>
        <span class="sub">{T('Usługi zbiorcze WFS: EGiB, RCN, PRG')}</span>
      </div>
    {:else if ui.active?.kind === 'eziudp'}
      <span class="ic"><Icon name="search" size={20} /></span>
      <div class="titles">
        <strong class="heading">{T('Usługi powiatów i gmin')}</strong>
        <span class="sub">{T('Ewidencja zbiorów i usług danych przestrzennych (EZiUDP)')}</span>
      </div>
    {:else if ui.active?.kind === 'locate'}
      <span class="ic"><Icon name="pin" size={20} /></span>
      <div class="titles">
        <strong class="heading">{T('Lokalizator')}</strong>
        <span class="sub">{T('Adresy (UUG), działki, budynki i jednostki (ULDK)')}</span>
      </div>
    {:else if ui.active?.kind === 'gps'}
      <span class="ic"><Icon name="pin" size={20} /></span>
      <div class="titles">
        <strong class="heading">{T('Pozycja GPS')}</strong>
        <span class="sub">{T('Gdzie stoję, zapis punktów i zdjęć w terenie')}</span>
      </div>
    {:else if ui.active?.kind === 'scripts'}
      <span class="ic"><Icon name="code" size={20} /></span>
      <div class="titles">
        <strong class="heading">{T('Skrypty')}</strong>
        <span class="sub">{T('Powtarzalna praca zapisana jako polecenia')}</span>
      </div>
    {:else if ui.active?.kind === 'offline'}
      <span class="ic"><Icon name="download" size={20} /></span>
      <div class="titles">
        <strong class="heading">{T('Mapa offline')}</strong>
        <span class="sub">{T('Wycinek usług w jednym pliku, na wyjazd bez zasięgu')}</span>
      </div>
    {:else if ui.active?.kind === 'notes'}
      <span class="ic"><Icon name="pencil" size={20} /></span>
      <div class="titles">
        <strong class="heading">{T('Adnotacje')}</strong>
        <span class="sub">{T('Opisy, strzałki i wymiary na mapie')}</span>
      </div>
    {:else if ui.active?.kind === 'section'}
      <span class="ic"><Icon name="mountain" size={20} /></span>
      <div class="titles">
        <strong class="heading">{T('Przekrój')}</strong>
        <span class="sub">{T('Teren, chmury, przewody i bryły wzdłuż linii')}</span>
      </div>
    {:else if ui.active?.kind === 'cloud'}
      <span class="ic"><Icon name="dots" size={20} /></span>
      <div class="titles">
        <strong class="heading">{T('Chmura punktów GUGiK')}</strong>
        <span class="sub">{T('Skaning lotniczy ze wskazanego miejsca')}</span>
      </div>
    {:else if ui.active?.kind === 'sheets'}
      <span class="ic"><Icon name="grid" size={20} /></span>
      <div class="titles">
        <strong class="heading">{T('Godła arkuszy')}</strong>
        <span class="sub">{T('Sekcje map w układach 1992, 2000 i 1965')}</span>
      </div>
    {:else if ui.active?.kind === 'compare'}
      <span class="ic"><Icon name="split" size={20} /></span>
      <div class="titles">
        <strong class="heading">{T('Porównanie map')}</strong>
        <span class="sub">{T('Dwie mapy tego samego miejsca, rozdzielone linią')}</span>
      </div>
    {:else if ui.active?.kind === 'scan'}
      <span class="ic"><Icon name="map" size={20} /></span>
      <div class="titles">
        <strong class="heading">{T('Kalibracja skanu')}</strong>
        <span class="sub">{T('Mapa, szkic albo PDF wpasowane na punkty')}</span>
      </div>
    {/if}
    <div class="right">
      {#if !env.phone}
        {@const wide = isWide(docKey(ui.active))}
        <button
          class="close"
          aria-pressed={wide}
          title={wide ? T('Przenieś do panelu bocznego') : T('Poszerz: okno nad mapą i tabelą')}
          aria-label={wide ? T('Przenieś do panelu bocznego') : T('Poszerz: okno nad mapą i tabelą')}
          onclick={() => (ui.wide = { ...ui.wide, [docKey(ui.active)]: !wide })}><Icon name={wide ? 'narrow' : 'widen'} /></button
        >
        <button class="close" title={T('Zwiń do bąbelka')} aria-label={T('Zwiń do bąbelka')} onclick={() => (ui.active = null)}><Icon name="chevronRight" /></button>
      {/if}
      <button class="close" title={session ? T('Zamknij (zostaje w historii)') : T('Zamknij')} aria-label={T('Zamknij')} onclick={() => closeBubble(docKey(ui.active))}><Icon name="x" /></button>
    </div>
  </header>

  <div class="body">
    {#if !ready}
      <p class="hint">{T('Ładowanie rdzenia obliczeniowego…')}</p>
    {:else if session}
      {#await import('./calcs/views') then { VIEWS }}
        {@const View = VIEWS[session.type]}
        {#key session.id}
          <View data={session.data} {epsg} title={calcTitle(session)} {crsLabel} {onsketch} />
        {/key}
      {/await}
    {:else if ui.active?.kind === 'report'}
      {#await import('./ReportView.svelte') then { default: ReportView }}<ReportView {crsLabel} />{/await}
    {:else if ui.active?.kind === 'net'}
      {#await import('./NetView.svelte') then { default: NetView }}<NetView />{/await}
    {:else if ui.active?.kind === 'tools'}
      {#await import('./ToolsView.svelte') then { default: ToolsView }}<ToolsView />{/await}
    {:else if ui.active?.kind === 'download'}
      {#await import('./pl/DownloadView.svelte') then { default: DownloadView }}<DownloadView />{/await}
    {:else if ui.active?.kind === 'eziudp'}
      {#await import('./pl/EziudpView.svelte') then { default: EziudpView }}<EziudpView />{/await}
    {:else if ui.active?.kind === 'locate'}
      {#await import('./pl/LocateView.svelte') then { default: LocateView }}<LocateView />{/await}
    {:else if ui.active?.kind === 'gps'}
      {#await import('./GpsView.svelte') then { default: GpsView }}<GpsView />{/await}
    {:else if ui.active?.kind === 'scripts'}
      {#await import('./ScriptsView.svelte') then { default: ScriptsView }}<ScriptsView />{/await}
    {:else if ui.active?.kind === 'offline'}
      {#await import('./OfflineView.svelte') then { default: OfflineView }}<OfflineView />{/await}
    {:else if ui.active?.kind === 'notes'}
      {#await import('./NotesView.svelte') then { default: NotesView }}<NotesView />{/await}
    {:else if ui.active?.kind === 'section'}
      {#await import('./section/SectionView.svelte') then { default: SectionView }}<SectionView />{/await}
    {:else if ui.active?.kind === 'cloud'}
      {#await import('./pl/CloudHereView.svelte') then { default: CloudHereView }}<CloudHereView />{/await}
    {:else if ui.active?.kind === 'sheets'}
      {#await import('./pl/SheetsView.svelte') then { default: SheetsView }}<SheetsView />{/await}
    {:else if ui.active?.kind === 'compare'}
      {#await import('./CompareView.svelte') then { default: CompareView }}<CompareView />{/await}
    {:else if ui.active?.kind === 'scan'}
      {#await import('./ScanView.svelte') then { default: ScanView }}<ScanView />{/await}
    {/if}
  </div>
</section>

<style>
  .tool {
    display: grid;
    grid-template-rows: auto 1fr;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }
  header {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 12px 12px 16px;
    border-bottom: 1px solid var(--field-edge);
  }
  .ic {
    display: grid;
    place-items: center;
    flex: none;
    width: 38px;
    height: 38px;
    border-radius: 12px;
    background: color-mix(in srgb, var(--accent) 20%, transparent);
    color: var(--accent);
  }
  .titles {
    display: grid;
    min-width: 0;
    flex: 1;
  }
  .heading,
  .title {
    justify-self: start;
    max-width: 100%;
    padding: 0;
    border: none;
    background: none;
    font-size: 1.02rem;
    font-weight: 650;
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  button.title:hover {
    background: none !important;
    text-decoration: underline dotted;
  }
  .rename {
    padding: 4px 8px;
    font-size: 1rem;
  }
  .sub {
    font-size: 0.76rem;
    color: var(--ink-soft);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .right {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .close {
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    padding: 0;
    border-radius: 11px;
  }
  .body {
    overflow: auto;
    min-height: 0;
    padding: 16px;
    container-type: inline-size;
    scrollbar-width: thin;
  }
  /* W wysuwanym panelu telefonu ramkę daje sam panel. */
  :global(.phone) .tool {
    border: none;
    border-radius: 0;
    box-shadow: none;
  }
  :global(.phone) header {
    gap: 10px;
    padding: 0 12px 10px;
  }
  /* Nad mapą ikonę narzędzia pokazuje bąbelek, a nazwa potrzebuje miejsca. */
  :global(html:not(.phone)) .ic,
  :global(.phone) .ic {
    display: none;
  }
  :global(.phone) .close {
    width: 42px;
    height: 42px;
  }
  :global(.phone) .body {
    padding: 14px;
  }
</style>
