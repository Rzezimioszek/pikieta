<script lang="ts">
  // Szczegóły warstwy usługi, zanim trafi na mapę: opis, zasięg, skale, podgląd, legenda, pola i gotowe adresy.
  import { copyText } from './copy'
  import Icon from './Icon.svelte'
  import { LOCALE, T } from './i18n'
  import { fitTo } from './layers.svelte'
  import { offerFields, type Offer, type Probe } from './ogc'
  import { typeText } from './offerfields'
  import { featuresUrl, preview } from './offerpreview'
  import { project } from './project.svelte'
  import { isRaster, requestCrs, type WmsService } from './services'
  import { workspace } from './workspace.svelte'

  interface Props {
    source: Probe
    offer: Offer
    /** Usługa taka, jaka trafiłaby na mapę. */
    service: WmsService
    /** Zamyka okno, żeby było widać mapę. */
    onzoom: () => void
  }
  let { source, offer, service, onzoom }: Props = $props()

  const raster = $derived(isRaster(source.kind))
  const crs = $derived(requestCrs(service, project.crs))
  const image = $derived(raster && crs ? preview(service, offer, crs, workspace.map?.viewExtent()) : null)
  const fields = $derived(raster ? null : offerFields(source, offer))
  let broken = $state(0)
  let noLegend = $state(false)

  const LIMIT = 300
  let full = $state(false)
  const round = (n: number) => {
    const p = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1)
    return (Math.round(n / p) * p).toLocaleString(LOCALE)
  }
  const deg = (n: number) => n.toLocaleString(LOCALE, { maximumFractionDigits: 4 })
  const scaleText = ([min, max]: [number, number]) =>
    min > 0 && Number.isFinite(max) ? T('od 1:{0} do 1:{1}', round(min), round(max)) : min > 0 ? T('od 1:{0} i mniejsze', round(min)) : T('do 1:{0} i większe', round(max))

  function zoom() {
    fitTo(offer.bbox!, 'EPSG:4326')
    onzoom()
  }
</script>

<div class="info" role="group" aria-label={T('Szczegóły warstwy {0}', offer.title)}>
  {#if offer.abstract}
    <p>{offer.abstract.length > LIMIT + 60 && !full ? `${offer.abstract.slice(0, LIMIT)}…` : offer.abstract}{#if offer.abstract.length > LIMIT + 60 && !full}&nbsp;<button class="link" onclick={() => (full = true)}>{T('pokaż wszystko')}</button>{/if}</p>
  {/if}
  <dl>
    {#if offer.keywords?.length}<dt>{T('Słowa kluczowe')}</dt><dd>{offer.keywords.join(', ')}</dd>{/if}
    {#if offer.scale}<dt>{T('Widoczna w skali')}</dt><dd>{scaleText(offer.scale)}</dd>{/if}
    <dt>{T('Zasięg')}</dt>
    <dd>{offer.bbox ? T('długość {0}–{1}°, szerokość {2}–{3}°', deg(offer.bbox[0]), deg(offer.bbox[2]), deg(offer.bbox[1]), deg(offer.bbox[3])) : T('nie podano')}</dd>
  </dl>

  {#if image}
    {#await image}
      <p class="hint" role="status">{T('Wczytywanie…')}</p>
    {:then p}
      {#if p?.tiles.length}
        <figure>
          <div class="view" role="img" aria-label={T('Podgląd warstwy')}>
            {#each p.tiles as t (t.url)}
              <img src={t.url} alt="" referrerpolicy="no-referrer" style:left="{t.left}%" style:top="{t.top}%" style:width="{t.width}%" style:height="{t.height}%" onerror={(e) => ((e.currentTarget as HTMLElement).hidden = true, broken++)} />
            {/each}
          </div>
          <figcaption>
            {#if broken >= p.tiles.length}<span class="bad">{T('Serwer nie oddał obrazu podglądu.')}</span>
            {:else}{p.here ? T('Podgląd: obszar widoczny na mapie, 1:{0}', round(p.scale)) : T('Podgląd: zasięg warstwy, 1:{0}', round(p.scale))}{p.fitted ? ` · ${T('skala dobrana do zakresu warstwy')}` : ''}{/if}
          </figcaption>
        </figure>
      {/if}
    {:catch}
      <p class="hint">{T('Serwer nie oddał obrazu podglądu.')}</p>
    {/await}
  {/if}

  {#if offer.legend && !noLegend}
    <details>
      <summary>{T('Legenda z serwera')}</summary>
      <img class="legend" src={offer.legend} alt={T('Legenda warstwy {0}', offer.title)} referrerpolicy="no-referrer" onerror={() => (noLegend = true)} />
    </details>
  {:else if noLegend}
    <p class="hint">{T('Serwer nie oddał legendy.')}</p>
  {/if}

  {#if fields}
    {#await fields}
      <p class="hint" role="status">{T('Czytam pola warstwy…')}</p>
    {:then list}
      {#if list.length}
        <table>
          <thead><tr><th>{T('Pole')}</th><th>{T('Typ')}</th></tr></thead>
          <tbody>
            {#each list as f, i (i)}<tr><td>{f.name}</td><td title={f.type}>{typeText(f)}</td></tr>{/each}
          </tbody>
        </table>
      {:else}<p class="hint">{T('Serwer nie podał pól tej warstwy.')}</p>{/if}
    {:catch}
      <p class="hint">{T('Serwer nie podał pól tej warstwy.')}</p>
    {/await}
  {/if}

  <div class="acts">
    {#if offer.bbox}<button title={T('Zamyka okno i pokazuje zasięg warstwy; wynik sprawdzenia zostaje w oknie')} onclick={zoom}><Icon name="fit" size={14} /> {T('Przybliż')}</button>{/if}
    <button onclick={() => copyText(offer.name)}><Icon name="copy" size={14} /> {T('Kopiuj nazwę')}</button>
    {#if source.kind === 'wfs' || source.kind === 'oapif'}
      <button title={T('Zapytanie o pierwsze 100 obiektów')} onclick={() => copyText(featuresUrl(source, offer))}><Icon name="link" size={14} /> {T('Kopiuj adres zapytania')}</button>
    {:else if image}
      {#await image then p}
        {#if p?.tiles.length}<button title={T('Adres obrazu z podglądu')} onclick={() => copyText(p.tiles[Math.floor(p.tiles.length / 2)].url)}><Icon name="link" size={14} /> {T('Kopiuj adres zapytania')}</button>{/if}
      {:catch}<!-- bez podglądu nie ma adresu -->{/await}
    {/if}
  </div>
</div>

<style>
  .info {
    display: grid;
    gap: 8px;
    min-width: 0;
    padding: 4px 10px 10px 30px;
    font-size: 0.78rem;
    overflow-wrap: anywhere;
  }
  p,
  figure {
    margin: 0;
  }
  p {
    white-space: pre-line;
  }
  dl {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 2px 10px;
    margin: 0;
  }
  dt,
  figcaption,
  .hint {
    color: var(--ink-soft);
  }
  dd {
    margin: 0;
  }
  .view {
    position: relative;
    aspect-ratio: 2;
    overflow: hidden;
    border: 1px solid var(--field-edge);
    border-radius: 8px;
    background: #fff;
  }
  .view img {
    position: absolute;
    max-width: none;
  }
  figcaption {
    margin-top: 3px;
  }
  .bad {
    color: var(--danger);
  }
  summary {
    cursor: pointer;
  }
  .legend {
    display: block;
    max-width: 100%;
    margin-top: 6px;
    padding: 4px;
    border-radius: 6px;
    background: #fff;
  }
  table {
    border-collapse: collapse;
    width: 100%;
  }
  th,
  td {
    padding: 2px 8px 2px 0;
    border-bottom: 1px solid var(--field-edge);
    text-align: left;
    font-weight: 400;
  }
  th {
    color: var(--ink-soft);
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
  .link {
    display: inline;
    padding: 0;
    border: none;
    background: none;
    color: var(--accent);
    font-size: inherit;
    text-decoration: underline;
  }
  @media (max-width: 600px) {
    .info {
      padding-left: 10px;
    }
  }
</style>
