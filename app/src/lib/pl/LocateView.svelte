<script lang="ts">
  // Lokalizator: rodzaj obiektu, zapytanie, „co tu jest?”, wyniki, szczegóły z polem i współrzędnymi, historia.
  import { LOCALE, T } from '../i18n'
  import Icon from '../Icon.svelte'
  import { crsLabel } from '../crs'
  import { epsgOf, toGeodetic, transformXY } from '../core'
  import { addLayer } from '../gml.svelte'
  import { fitTo } from '../layers.svelte'
  import { openExternal } from '../portals.svelte'
  import { addPoints, env, isWide, nextId, notify, project, showNetLog, ui } from '../project.svelte'
  import { searchState } from '../search.svelte'
  import { areaOf, find, KIND_ORDER, KINDS, locate, remember, type HistoryEntry, type LocateKind, type Place } from './locate.svelte'
  import { numberSeq } from '../calcs/util'

  let ctrl: AbortController | null = null

  async function run(kind = locate.kind, query = locate.query) {
    ctrl?.abort()
    ctrl = new AbortController()
    locate.busy = true
    locate.error = ''
    locate.results = []
    locate.picked = null
    try {
      const r = await find(kind, query, ctrl.signal)
      locate.results = r
      if (!r.length) locate.error = T('Nic nie znaleziono.')
      if (r.length === 1) pick(r[0])
    } catch (e) {
      if (!ctrl.signal.aborted) locate.error = e instanceof Error ? e.message : String(e)
    } finally {
      locate.busy = false
    }
  }
  function again(h: HistoryEntry) {
    locate.kind = h.kind
    locate.query = h.query
    run(h.kind, h.query)
  }

  const wkt = (p: Place) =>
    p.polygons.length
      ? `MULTIPOLYGON(${p.polygons.map((poly) => `(${poly.map((r) => `(${[...r, r[0]].map((q) => q.join(' ')).join(',')})`).join(',')})`).join(',')})`
      : p.at
        ? `POINT(${p.at.join(' ')})`
        : null
  function extentOf(p: Place): number[] {
    const pts = p.polygons.length ? p.polygons.flat(2) : p.at ? [p.at] : []
    const e = pts.reduce((a, q) => [Math.min(a[0], q[0]), Math.min(a[1], q[1]), Math.max(a[2], q[0]), Math.max(a[3], q[1])], [Infinity, Infinity, -Infinity, -Infinity])
    const pad = p.polygons.length ? 0 : 60
    return [e[0] - pad, e[1] - pad, e[2] + pad, e[3] + pad]
  }
  function pick(p: Place) {
    locate.picked = p
    remember(p)
    show(p)
  }
  function show(p: Place) {
    const w = wkt(p)
    if (w) searchState.hit = { kind: p.kind === 'address' ? 'adres' : p.kind === 'parcel' ? 'działka' : 'jednostka', title: p.title, detail: p.place, wkt: w, extent: extentOf(p), id: p.id }
    fitTo(extentOf(p), 'EPSG:2180')
  }

  /** Punkt (wschód, północ) z PL-1992 do układu `epsg` jako X, Y. */
  const to = (epsg: number, q: [number, number]) => (epsg === 2180 ? { x: q[1], y: q[0] } : transformXY(2180, epsg, { x: q[1], y: q[0] }))
  const geo = (q: [number, number]) => toGeodetic(2180, { x: q[1], y: q[0] })
  /** Strefa PL-2000 dla długości geograficznej. */
  const zoneOf = (lon: number) => 2176 + Math.min(3, Math.max(0, Math.round((lon - 15) / 3)))

  const details = $derived.by(() => {
    const p = locate.picked
    if (!p) return null
    const g = p.at ? geo(p.at) : null
    // Pole w PL-2000: w PL-1992 wyszłoby mniejsze nawet o 0,14%.
    let area: number | null = null
    if (p.polygons.length && g) {
      const zone = zoneOf(g.lon)
      const moved = p.polygons.map((poly) => poly.map((r) => r.map((q): [number, number] => { const z = to(zone, q); return z ? [z.y, z.x] : q })))
      area = areaOf(moved)
    }
    const lines: [string, string][] = []
    if (p.at) {
      const pe = epsgOf(project.crs)
      for (const e of [...new Set([pe, g ? zoneOf(g.lon) : pe, 2180])]) {
        const c = to(e, p.at)
        if (c) lines.push([crsLabel(`EPSG:${e}`), `X ${c.x.toFixed(2)}  Y ${c.y.toFixed(2)}`])
      }
      if (g) lines.push(['WGS 84', `${g.lat.toFixed(6)}, ${g.lon.toFixed(6)}`])
    }
    return { p, g, area, lines }
  })

  const m2 = (v: number) => v.toLocaleString(LOCALE, { maximumFractionDigits: v < 10_000 ? 0 : 0 })
  const ha = (v: number) => (v / 10_000).toLocaleString(LOCALE, { minimumFractionDigits: 4, maximumFractionDigits: 4 })

  function addPoint(p: Place) {
    const c = p.at && to(epsgOf(project.crs), p.at)
    if (!c) return notify(T('Tego miejsca nie da się przeliczyć do układu projektu.'), 'error')
    const id = nextId()
    addPoints([{ id, x: +c.x.toFixed(3), y: +c.y.toFixed(3), h: null, code: p.kind === 'address' ? p.title : p.id }])
    notify(T('Dodano punkt {0}: {1}. To położenie orientacyjne, nie pomiar.', id, p.title))
  }
  function addVertices(p: Place) {
    const ring = p.polygons[0]?.[0] ?? []
    const ids = numberSeq(nextId(), ring.length)
    const pts = ring.flatMap((q, i) => {
      const c = to(epsgOf(project.crs), q)
      return c ? [{ id: ids[i], x: +c.x.toFixed(3), y: +c.y.toFixed(3), h: null, code: p.id }] : []
    })
    addPoints(pts)
    notify(T('Dodano {0} punktów załamania granicy: {1}.', pts.length, p.title))
  }
  async function asLayer(p: Place) {
    const w = wkt(p)
    if (!w) return
    const geometry = p.polygons.length ? { type: 'MultiPolygon', coordinates: p.polygons.map((poly) => poly.map((r) => [...r, r[0]])) } : { type: 'Point', coordinates: p.at }
    const fc = {
      type: 'FeatureCollection',
      crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::2180' } },
      features: [{ type: 'Feature', properties: { nazwa: p.title, identyfikator: p.id, miejsce: p.place, ...p.attrs }, geometry }],
    }
    const name = `${(p.id || p.title).replace(/[\\/:*?"<>|]/g, '_')}.geojson`
    await addLayer(name, { files: [{ name, file: new Blob([JSON.stringify(fc)], { type: 'application/json' }) }] })
  }
  function text(d: NonNullable<typeof details>) {
    const { p, g, area, lines } = d
    return [
      p.title,
      p.place,
      p.id && p.kind !== 'address' ? T('Identyfikator: {0}', p.id) : '',
      area !== null ? T('Pole z geometrii: {0} m² ({1} ha)', m2(area), ha(area)) : '',
      ...lines.map(([k, v]) => `${k}: ${v}`),
      g ? navUrl(g) : '',
    ]
      .filter(Boolean)
      .join('\n')
  }
  const navUrl = (g: { lat: number; lon: number }) => `https://www.google.com/maps/dir/?api=1&destination=${g.lat.toFixed(7)}%2C${g.lon.toFixed(7)}`
  const copy = (t: string) => navigator.clipboard.writeText(t).then(() => notify(T('Skopiowano.')))
  const open = (u: string) => openExternal(u).catch((e: Error) => notify(e.message, 'error'))
  const kindOf = (k: LocateKind) => KINDS[k].label
  /** Szerokie okno zasłania mapę: na czas wskazywania zwija się do bąbelka i wraca po kliknięciu. */
  function pickHere() {
    locate.picking = !locate.picking
    if (locate.picking && !env.phone && isWide('locate')) ui.active = null
  }
</script>

<div class="calc loc">
  <div class="kinds" role="radiogroup" aria-label={T('Czego szukasz')}>
    {#each KIND_ORDER as k (k)}
      <button role="radio" aria-checked={locate.kind === k} class:on={locate.kind === k} onclick={() => (locate.kind = k)}>{KINDS[k].label}</button>
    {/each}
  </div>
  <form
    class="row"
    onsubmit={(e) => {
      e.preventDefault()
      run()
    }}
  >
    <label class="field">
      <span>{KINDS[locate.kind].field}</span>
      <input type="search" bind:value={locate.query} placeholder={KINDS[locate.kind].example} spellcheck="false" />
    </label>
    <button class="primary" type="submit" disabled={!locate.query.trim() || locate.busy}><Icon name="search" size={16} /> {T('Szukaj')}</button>
    <button type="button" aria-pressed={locate.picking} title={T('Wskaż miejsce na mapie: działka, budynek, jednostki i najbliższy adres')} onclick={pickHere}>
      <Icon name="pin" size={16} />
      {locate.picking ? T('Kliknij na mapie…') : T('Co tu jest?')}
    </button>
  </form>

  {#if locate.busy}<p class="hint" role="status">{T('Szukam…')}</p>{/if}
  {#if locate.error}<p class="warn" role="alert">{locate.error} <button class="link" onclick={showNetLog}>{T('Debuger usług')}</button></p>{/if}

  <div class="cols">
    <section class="left" aria-label={T('Wyniki')}>
      {#if locate.results.length}
        <h3>{T('Wyniki: {0}', locate.results.length)}</h3>
        <ul class="list">
          {#each locate.results as r, i (i)}
            <li>
              <button class="card" class:on={locate.picked === r} onclick={() => pick(r)}>
                <span class="title">{r.title}</span>
                <span class="sub">{kindOf(r.kind)}{r.place ? ` · ${r.place}` : ''}{r.distance !== undefined ? ` · ${T('{0} m stąd', Math.round(r.distance))}` : ''}</span>
              </button>
            </li>
          {/each}
        </ul>
      {:else if locate.history.length && !locate.busy}
        <h3>{T('Ostatnio szukane')}</h3>
        <ul class="list">
          {#each locate.history as h (h.kind + h.query)}
            <li>
              <button class="card" onclick={() => again(h)}>
                <span class="title">{h.title}</span>
                <span class="sub">{kindOf(h.kind)}{h.place ? ` · ${h.place}` : ''}</span>
              </button>
            </li>
          {/each}
        </ul>
      {:else if !locate.busy}
        <p class="hint">{T('Wybierz, czego szukasz, i wpisz zapytanie albo wskaż miejsce na mapie.')}</p>
      {/if}
    </section>

    {#if details}
      {@const d = details}
      <section class="right" aria-label={T('Szczegóły')}>
        <h3>{d.p.title}</h3>
        {#if d.p.place}<p class="sub">{d.p.place}</p>{/if}
        {#if d.p.id && d.p.kind !== 'address'}<code class="id">{d.p.id}</code>{/if}
        {#if d.p.attrs.function}<p class="sub">{T('Funkcja: {0}', d.p.attrs.function)}</p>{/if}
        {#if d.area !== null}<p><strong>{T('Pole z geometrii: {0} m² ({1} ha)', m2(d.area), ha(d.area))}</strong></p>{/if}
        {#if d.lines.length}
          <dl class="coords">
            {#each d.lines as [k, v] (k)}<dt>{k}</dt><dd>{v}</dd>{/each}
          </dl>
          <p class="hint">{d.p.kind === 'address' ? T('Punkt adresowy z PRG.') : T('Punkt wewnątrz obiektu.')} {T('Położenie orientacyjne, nie pomiar.')}</p>
        {/if}
        <div class="btns">
          <button onclick={() => show(d.p)}><Icon name="fit" size={14} /> {T('Pokaż na mapie')}</button>
          {#if d.p.at}<button onclick={() => addPoint(d.p)}><Icon name="pointAdd" size={14} /> {T('Punkt do projektu')}</button>{/if}
          {#if d.p.kind === 'parcel' || d.p.kind === 'building'}<button onclick={() => addVertices(d.p)}><Icon name="pointAdd" size={14} /> {T('Punkty załamania')}</button>{/if}
          <button onclick={() => asLayer(d.p)}><Icon name="layers" size={14} /> {T('Jako warstwa')}</button>
          <button onclick={() => copy(text(d))}><Icon name="copy" size={14} /> {T('Kopiuj')}</button>
          {#if d.g}<button onclick={() => open(navUrl(d.g!))}><Icon name="map" size={14} /> {T('Nawiguj (Google Maps)')}</button>{/if}
        </div>
      </section>
    {/if}
  </div>
  <p class="hint">ULDK, UUG © GUGiK</p>
</div>

<style>
  .loc {
    display: grid;
    gap: 10px;
    align-content: start;
    container-type: inline-size;
  }
  .kinds {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .kinds button {
    padding: 4px 11px;
    border-radius: 999px;
    font-size: 0.8rem;
  }
  .kinds button.on {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--on-accent);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 6px;
  }
  .field {
    display: grid;
    flex: 1 1 14rem;
    gap: 3px;
    min-width: 0;
    font-size: 0.82rem;
  }
  .cols {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 12px;
  }
  @container (width < 600px) {
    .cols {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .left,
  .right {
    display: grid;
    gap: 6px;
    align-content: start;
    min-width: 0;
  }
  .right {
    padding: 10px 12px;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
    background: var(--table-bg);
  }
  h3 {
    margin: 0;
    font-size: 0.9rem;
  }
  .list {
    display: grid;
    gap: 5px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .card {
    display: grid;
    gap: 2px;
    width: 100%;
    padding: 7px 10px;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
    background: var(--table-bg);
    text-align: left;
    color: var(--ink);
  }
  .card.on {
    border-color: var(--accent);
    background: var(--select-bg);
  }
  .title {
    font-weight: 600;
    font-size: 0.86rem;
  }
  .sub {
    margin: 0;
    font-size: 0.78rem;
    color: var(--ink-soft);
  }
  .id {
    font-size: 0.76rem;
    overflow-wrap: anywhere;
  }
  .right p {
    margin: 0;
  }
  .coords {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 2px 10px;
    margin: 0;
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
  }
  .coords dt {
    color: var(--ink-soft);
  }
  .coords dd {
    margin: 0;
  }
  .btns {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .btns button {
    padding: 3px 9px;
    font-size: 0.76rem;
    border-radius: 8px;
  }
  .warn {
    margin: 0;
    padding: 8px 10px;
    border-left: 3px solid var(--danger);
    border-radius: 6px;
    background: color-mix(in srgb, var(--danger) 10%, transparent);
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    text-decoration: underline;
    cursor: pointer;
  }
</style>
