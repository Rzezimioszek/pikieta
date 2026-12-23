<script lang="ts">
  import { LOCALE, T } from './i18n'
  import type { Component } from 'svelte'
  import { untrack } from 'svelte'
  import Icon from './Icon.svelte'
  import ReportView from './ReportView.svelte'
  import NetView from './NetView.svelte'
  import { netLog } from './net.svelte'
  import StartSteps from './StartSteps.svelte'
  import GmlView from './GmlView.svelte'
  import RasterView from './RasterView.svelte'
  import { rasters } from './raster.svelte'
  import { findLayer, type GmlLayer } from './gml.svelte'
  import ViewSwitch from './ViewSwitch.svelte'
  import { CALCS, calcTitle, type CalcType } from './calcs'
  import AngleInt from './calcs/AngleInt.svelte'
  import CombinedInt from './calcs/CombinedInt.svelte'
  import Construct from './calcs/Construct.svelte'
  import Area from './calcs/Area.svelte'
  import Azimuth from './calcs/Azimuth.svelte'
  import DistInt from './calcs/DistInt.svelte'
  import FromOffset from './calcs/FromOffset.svelte'
  import LineInt from './calcs/LineInt.svelte'
  import Offset from './calcs/Offset.svelte'
  import Profile from './calcs/Profile.svelte'
  import Polar from './calcs/Polar.svelte'
  import Resection from './calcs/Resection.svelte'
  import Transform from './calcs/Transform.svelte'
  import AreaAdjust from './calcs/AreaAdjust.svelte'
  import Division from './calcs/Division.svelte'
  import Stakeout from './calcs/Stakeout.svelte'
  import Tachy from './calcs/Tachy.svelte'
  import Traverse from './calcs/Traverse.svelte'
  import type { XY } from './core'
  import type { Sketch } from './mapapi'
  import { closeCalc, env, findCalc, openSheet, picker, project, ui } from './project.svelte'

  interface Props {
    ready: boolean
    epsg: number
    crsLabel: string
    onsketch: (s: Sketch) => void
    onzoomgml: (target: string[] | { layer: string }) => void
    onfocusgml: (layer: GmlLayer, feature: number) => void
    onzoom: (points: XY[]) => void
  }
  let { ready, epsg, crsLabel, onsketch, onzoomgml, onfocusgml, onzoom }: Props = $props()

  const raster = $derived(ui.active?.kind === 'raster' ? rasters.layers.find((l) => l.id === (ui.active as { id: string }).id) : undefined)
  const gmlLayer = $derived(ui.active?.kind === 'gml' ? findLayer(ui.active.id) : undefined)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const VIEWS: Record<CalcType, Component<any>> = {
    azimuth: Azimuth,
    polar: Polar,
    offset: Offset,
    fromOffset: FromOffset,
    distInt: DistInt,
    lineInt: LineInt,
    area: Area,
    traverse: Traverse,
    tachy: Tachy,
    stakeout: Stakeout,
    resection: Resection,
    transform: Transform,
    areaAdjust: AreaAdjust,
    division: Division,
    profile: Profile,
    angleInt: AngleInt,
    combinedInt: CombinedInt,
    construct: Construct,
  }

  const session = $derived(ui.active?.kind === 'calc' ? findCalc(ui.active.id) : undefined)
  const View = $derived(session ? VIEWS[session.type] : null)

  /** Telefon: powrót do listy, z której otwarto dokument. */
  const back = () => openSheet(ui.active?.kind === 'gml' || ui.active?.kind === 'raster' ? 'layers' : ui.active?.kind === 'calc' || ui.active?.kind === 'report' ? 'calc' : 'menu')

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
          : gmlLayer
            ? gmlLayer.name
            : raster
              ? raster.name
              : T('Nowe obliczenie')}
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
        <strong class="title">{T('Raport obliczeń')}</strong>
        <span class="sub">{T('Pozycje: {0} · {1}', project.report.length, crsLabel)}</span>
      </div>
    {:else if ui.active?.kind === 'net'}
      <span class="ic"><Icon name="pulse" size={20} /></span>
      <div class="titles">
        <strong class="title">{T('Debuger usług')}</strong>
        <span class="sub">{T('Zapytania do usług sieciowych{0}', netLog.errors ? ' ' + T('· błędy: {0}', netLog.errors) : '')}</span>
      </div>
    {:else if ui.active?.kind === 'tools'}
      <span class="ic"><Icon name="gear" size={20} /></span>
      <div class="titles">
        <strong class="title">{T('Narzędzia analizy')}</strong>
        <span class="sub">{T('Wynik jest nową warstwą; dane wejściowe się nie zmieniają')}</span>
      </div>
    {:else if ui.active?.kind === 'download'}
      <span class="ic"><Icon name="download" size={20} /></span>
      <div class="titles">
        <strong class="title">{T('Pobierz dane GUGiK')}</strong>
        <span class="sub">{T('Usługi zbiorcze WFS: EGiB, RCN, PRG')}</span>
      </div>
    {:else if ui.active?.kind === 'eziudp'}
      <span class="ic"><Icon name="search" size={20} /></span>
      <div class="titles">
        <strong class="title">{T('Usługi powiatów i gmin')}</strong>
        <span class="sub">{T('Ewidencja zbiorów i usług danych przestrzennych (EZiUDP)')}</span>
      </div>
    {:else if gmlLayer}
      <span class="ic"><Icon name="layers" size={20} /></span>
      <div class="titles">
        <strong class="title" title={gmlLayer.name}>{gmlLayer.name}</strong>
        <span class="sub">
          {gmlLayer.isGml ? T('Warstwa GML') : T('Warstwa')} · {gmlLayer.status === 'loading' ? T('wczytywanie…') : T('{0} obiektów', gmlLayer.count.toLocaleString(LOCALE))}{gmlLayer.dirty ? ' ' + T('· zmieniona') : ''}
        </span>
      </div>
    {:else if raster}
      <span class="ic"><Icon name="mountain" size={20} /></span>
      <div class="titles">
        <strong class="title" title={raster.name}>{raster.name}</strong>
        <span class="sub">{raster.info.kind === 'cloud' ? T('Chmura punktów') : 'Raster'}</span>
      </div>
    {:else}
      <span class="ic"><Icon name="panel" size={20} /></span>
      <div class="titles">
        <strong class="title">{T('Nowe obliczenie')}</strong>
        <span class="sub">{T('Nie ma otwartego obliczenia')}</span>
      </div>
    {/if}
    <div class="right">
      {#if !env.phone}<ViewSwitch />{/if}
      {#if session}
        <button class="close" title={T('Zamknij (zostaje w historii)')} onclick={() => closeCalc(session.id)}>
          <Icon name="x" />
        </button>
      {:else if ui.active?.kind === 'report' || ui.active?.kind === 'net' || ui.active?.kind === 'tools' || ui.active?.kind === 'download' || ui.active?.kind === 'eziudp' || gmlLayer || raster}
        <button class="close" title={T('Zamknij')} onclick={() => (ui.active = null)}><Icon name="x" /></button>
      {/if}
    </div>
  </header>

  <div class="body">
    {#if !ready}
      <p class="hint">{T('Ładowanie rdzenia obliczeniowego…')}</p>
    {:else if session && View}
      {#key session.id}
        <View data={session.data} {epsg} title={calcTitle(session)} {crsLabel} {onsketch} />
      {/key}
    {:else if ui.active?.kind === 'report'}
      <ReportView {crsLabel} />
    {:else if ui.active?.kind === 'net'}
      <NetView />
    {:else if ui.active?.kind === 'tools'}
      {#await import('./ToolsView.svelte') then { default: ToolsView }}<ToolsView />{/await}
    {:else if ui.active?.kind === 'download'}
      {#await import('./pl/DownloadView.svelte') then { default: DownloadView }}<DownloadView />{/await}
    {:else if ui.active?.kind === 'eziudp'}
      {#await import('./pl/EziudpView.svelte') then { default: EziudpView }}<EziudpView />{/await}
    {:else if raster}
      {#key raster.id}<RasterView layer={raster} />{/key}
    {:else if gmlLayer}
      {#key gmlLayer.id}<GmlView layer={gmlLayer} onzoom={onzoomgml} onfocus={onfocusgml} />{/key}
    {:else}
      <StartSteps {onzoom} />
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
