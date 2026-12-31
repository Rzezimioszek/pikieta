<script lang="ts">
  // Składowe nakładki WMS (od wierzchniej): widoczność, informacje o obiektach i styl każdej z nich.
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import { splitService } from './layers.svelte'
  import { request } from './net.svelte'
  import { probe, withParams } from './ogc'
  import type { OverlayEntry } from './project.svelte'
  import type { WmsService } from './services'
  import { DEFAULT_STYLE, partNames, sldBody, styleFrom, type PartKind, type PartStyle, type WmsParts } from './wmsparts'

  let { entry, service }: { entry: OverlayEntry; service: WmsService } = $props()

  /** Opis usługi: tytuły, style i to, czy serwer przyjmuje SLD. Bez niego zostają same nazwy. */
  const about = $derived(probe('wms', service.url).catch(() => null))
  let info = $state.raw<Awaited<typeof about>>(null)
  let ready = $state(false)
  $effect(() => {
    let on = true
    ready = false
    void about.then((r) => on && ((info = r), (ready = true)))
    return () => (on = false)
  })

  // `*`: wszystkie warstwy z opisu, który wymienia je od wierzchniej.
  const names = $derived(service.layers.trim() === '*' ? (info?.offers.map((o) => o.name) ?? []) : [...partNames(service)].reverse())
  const offer = (n: string) => info?.offers.find((o) => o.name === n)
  const title = (n: string) => service.titles?.[n] ?? offer(n)?.title ?? n
  const canSld = $derived(!info || !!info.sld)
  const single = $derived(names.length === 1)

  const parts = (): WmsParts => (entry.parts ??= {})
  function flip(key: 'off' | 'mute', n: string) {
    const list = parts()[key] ?? []
    parts()[key] = list.includes(n) ? list.filter((x) => x !== n) : [...list, n]
  }

  /** Składowa z otwartym stylem. */
  let styling = $state('')
  const mode = (n: string) => (entry.parts?.own?.[n] ? '\u0000own' : (entry.parts?.styles?.[n] ?? ''))
  async function choose(n: string, v: string) {
    const p = parts()
    p.styles ??= {}
    p.own ??= {}
    if (v !== '\u0000own') {
      delete p.own[n]
      if (v) p.styles[n] = v
      else delete p.styles[n]
      return
    }
    p.own[n] = { ...DEFAULT_STYLE }
    // Zaczynamy od kolorów serwera, jeśli je podaje.
    try {
      const r = await request(withParams(service.url, { SERVICE: 'WMS', VERSION: '1.1.1', REQUEST: 'GetStyles', LAYERS: n }), { kind: 'capabilities', service: service.label })
      const s = r.ok ? styleFrom(r.text) : null
      if (s && entry.parts?.own?.[n]) entry.parts.own[n] = s
    } catch {
      /* zostaje styl domyślny programu */
    }
  }
  const KINDS: [PartKind, string][] = [
    ['polygon', T('powierzchnie')],
    ['line', T('linie')],
    ['point', T('punkty')],
  ]
  /** Zmiana koloru wysyła zapytanie o obraz, więc czeka na puszczenie suwaka albo zamknięcie palety. */
  const set = (n: string, v: Partial<PartStyle>) => Object.assign(entry.parts!.own![n], v)
  const long = $derived((sldBody(names, entry.parts?.own) ?? '').length > 4500)
</script>

<div class="parts">
  {#if !names.length}<p class="sub">{ready ? T('Nie udało się odczytać listy warstw usługi.') : T('Wczytywanie…')}</p>{/if}
  <ul aria-label={T('Warstwy składowe: {0}', service.label)}>
    {#each names as n (n)}
      {@const muted = !!entry.parts?.mute?.includes(n) || !!offer(n)?.mute}
      {@const own = entry.parts?.own?.[n]}
      <li>
        <div class="line">
          {#if !single}
            <label title={n}>
              <input type="checkbox" checked={!entry.parts?.off?.includes(n)} onchange={() => flip('off', n)} aria-label={T('Widoczna: {0}', title(n))} />
              <span>{title(n)}</span>
            </label>
            <button
              class="ib"
              class:muted
              aria-pressed={!muted}
              disabled={!!offer(n)?.mute}
              title={offer(n)?.mute ? T('Serwer nie podaje informacji o obiektach tej warstwy') : muted ? T('Kliknięcie pomija tę warstwę. Włącz informacje o obiektach') : T('Kliknięcie pyta o obiekty tej warstwy. Wyłącz')}
              aria-label={T('Informacje o obiektach: {0}', title(n))}
              onclick={() => flip('mute', n)}><Icon name="info" size={15} /></button
            >
          {/if}
          <button class="ib" class:wide={single} class:on={styling === n} aria-expanded={styling === n} title={T('Styl warstwy')} aria-label={T('Styl: {0}', title(n))} onclick={() => (styling = styling === n ? '' : n)}>
            <Icon name="palette" size={15} />{#if single}<span>{T('Styl')}</span>{/if}
          </button>
        </div>
        {#if styling === n}
          <div class="style">
            <label>
              {T('Styl')}
              <select value={mode(n)} aria-label={T('Styl')} onchange={(e) => choose(n, e.currentTarget.value)}>
                <option value="">{T('domyślny serwera')}</option>
                {#each offer(n)?.styles?.filter((s) => s.name !== 'default') ?? [] as s (s.name)}<option value={s.name}>{s.title}</option>{/each}
                {#if canSld || own}<option value={'\u0000own'}>{T('własny')}</option>{/if}
              </select>
            </label>
            {#if ready && !canSld}<p class="sub">{T('Ta usługa nie przyjmuje własnych stylów (SLD).')}</p>{/if}
            {#if own}
              <label>
                {T('Rodzaj')}
                <select value={own.kind} aria-label={T('Rodzaj')} onchange={(e) => set(n, { kind: e.currentTarget.value as PartKind })}>{#each KINDS as [k, l] (k)}<option value={k}>{l}</option>{/each}</select>
              </label>
              <label>{T('Linia')} <input type="color" value={own.stroke} onchange={(e) => set(n, { stroke: e.currentTarget.value })} aria-label={T('Kolor linii')} />
                <input type="number" min="0" max="50" step="0.5" value={own.width} onchange={(e) => set(n, { width: Math.min(50, Math.max(0, +e.currentTarget.value || 0)) })} aria-label={T('Grubość linii [px]')} /> px</label
              >
              {#if own.kind !== 'line'}
                <label>{T('Wypełnienie')} <input type="color" value={own.fill} onchange={(e) => set(n, { fill: e.currentTarget.value, ...(own.alpha ? {} : { alpha: 0.5 }) })} aria-label={T('Kolor wypełnienia')} />
                  <input type="range" min="0" max="1" step="0.05" value={own.alpha} onchange={(e) => set(n, { alpha: +e.currentTarget.value })} aria-label={T('Krycie wypełnienia')} /> {Math.round(own.alpha * 100)}%</label
                >
              {/if}
              {#if own.kind === 'point'}
                <label>{T('Średnica')} <input type="number" min="1" max="200" value={own.size} onchange={(e) => set(n, { size: Math.min(200, Math.max(1, +e.currentTarget.value || 1)) })} /> px</label>
              {/if}
              <p class="sub">{T('Styl rysuje serwer, jednakowo dla wszystkich obiektów. Warstwa z samymi opisami (np. numery działek) może w nim stracić napisy: wtedy wróć do domyślnego.')}</p>
            {/if}
          </div>
        {/if}
      </li>
    {/each}
  </ul>
  {#if long}<p class="sub">{T('Własne style wielu warstw wydłużają adres zapytania. Jeśli serwer przestanie zwracać obraz, rozdziel nakładkę na osobne warstwy.')}</p>{/if}
  {#if partNames(service).length > 1}
    <button class="split" title={T('Każda składowa staje się osobną warstwą w grupie: można zmieniać jej krycie i kolejność')} onclick={() => splitService(entry, service)}><Icon name="layers" size={14} /> {T('Rozdziel na osobne warstwy')}</button>
  {/if}
</div>

<style>
  .parts {
    display: grid;
    gap: 6px;
    min-width: 0;
  }
  ul {
    display: grid;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    min-width: 0;
  }
  .line {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .line label {
    flex: 1;
    display: flex;
    align-items: flex-start;
    gap: 6px;
    min-width: 0;
    font-size: 0.8rem;
    overflow-wrap: anywhere;
  }
  input[type='checkbox'] {
    flex: none;
    width: 15px;
    height: 15px;
    margin: 1px 0 0;
    accent-color: var(--accent);
  }
  .ib {
    flex: none;
    width: 26px;
    height: 26px;
  }
  .ib.wide {
    width: auto;
    padding: 0 8px;
    gap: 5px;
    font-size: 0.78rem;
  }
  .ib.muted {
    opacity: 0.4;
  }
  .style {
    display: grid;
    gap: 5px;
    margin: 4px 0 6px 21px;
    font-size: 0.78rem;
  }
  .style label {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--ink-soft);
  }
  .style select,
  .style input[type='range'] {
    flex: 1;
    min-width: 0;
    padding: 3px 6px;
    font-size: 0.78rem;
  }
  .style input[type='range'] {
    padding: 0;
    accent-color: var(--accent);
  }
  .style input[type='color'] {
    flex: none;
    width: 34px;
    height: 24px;
    padding: 1px 2px;
  }
  .style input[type='number'] {
    width: 4.6em;
    padding: 3px 6px;
    font-size: 0.78rem;
  }
  .sub {
    margin: 0;
    font-size: 0.74rem;
    color: var(--ink-soft);
  }
  .split {
    justify-self: start;
    padding: 4px 9px;
    border-radius: 9px;
    font-size: 0.78rem;
    white-space: normal;
  }
</style>
