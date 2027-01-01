<script lang="ts">
  // Wspólna lista warstw z kilku usług pod jednym adresem: przy każdej wybór, czy na mapę trafi obraz, czy obiekty.
  import { SvelteMap } from 'svelte/reactivity'
  import { T } from './i18n'
  import { joinOffers, type Joined } from './joinoffers'
  import { addService, groupServices, nextColor, whyUnavailable } from './layers.svelte'
  import type { Offer, Probe } from './ogc'
  import { ui } from './project.svelte'
  import { draftService } from './servicedraft'
  import { isRaster, KIND_LABEL } from './services'

  interface Props {
    probes: Probe[]
    name: string
    ondone: () => void
  }
  let { probes, name = $bindable(), ondone }: Props = $props()

  const list = $derived(joinOffers(probes))
  let filter = $state('')
  let prefer = $state<'image' | 'objects'>('image')
  const picked = new SvelteMap<string, boolean>()
  /** Rodzaj wybrany przy warstwie; bez niego według `prefer`. */
  const own = new SvelteMap<string, string>()

  const fold = (t: string) => t.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  const shown = $derived(list.filter((j) => !filter.trim() || fold([j.title, ...j.items.map((i) => i.offer.name)].join(' ')).includes(fold(filter.trim()))))
  const usable = (j: Joined) => j.items.filter((i) => !whyUnavailable(draftService(i.probe, [i.offer])))
  function choice(j: Joined) {
    const all = usable(j)
    return all.find((i) => i.probe.kind === own.get(j.key)) ?? all.find((i) => isRaster(i.probe.kind) === (prefer === 'image')) ?? all[0]
  }
  const what = (p: Probe) => `${isRaster(p.kind) ? T('obraz') : T('obiekty')} (${KIND_LABEL[p.kind]})`
  const chosen = $derived(list.filter((j) => picked.get(j.key) && choice(j)))

  function add() {
    const ids: string[] = []
    // Obrazy jednej usługi WMS to jedna nakładka: mniej zapytań, a składowe wyłącza się na liście warstw.
    const wms = new Map<Probe, { j: Joined; o: Offer }[]>()
    const rest: { j: Joined; p: Probe; o: Offer }[] = []
    for (const j of chosen) {
      const { probe: p, offer: o } = choice(j)
      if (p.kind === 'wms') wms.set(p, [...(wms.get(p) ?? []), { j, o }])
      else rest.push({ j, p, o })
    }
    const one = chosen.length === 1 && name.trim()
    for (const [p, items] of wms) {
      const label = one || (items.length === 1 ? items[0].j.title : `${name.trim() || p.title} (WMS)`)
      const id = addService({ ...draftService(p, items.map((i) => i.o)), label }, 'overlay').id
      const mute = items.filter((i) => i.o.mute).map((i) => i.o.name)
      const entry = ui.layers.find((l) => l.id === id)
      if (entry && items.length > 1 && mute.length) entry.parts = { mute }
      ids.push(id)
    }
    // Obrazy pod obiektami, żeby ich nie zasłoniły.
    rest.sort((a, b) => Number(isRaster(b.p.kind)) - Number(isRaster(a.p.kind)))
    for (const { j, p, o } of rest) ids.push(addService({ ...draftService(p, [o], { color: nextColor() }), label: one || j.title }, 'overlay').id)
    if (ids.length > 1) groupServices(ids, name.trim() || probes[0].title)
    ondone()
  }
</script>

<section class="joined" aria-label={T('Warstwy ze wszystkich usług')}>
  <div class="how" role="radiogroup" aria-label={T('Dodawaj jako')}>
    {T('Dodawaj jako:')}
    <label title={T('Mapa narysowana przez serwer, z jego symboliką')}><input type="radio" name="prefer" checked={prefer === 'image'} onchange={() => ((prefer = 'image'), own.clear())} /> {T('obraz')}</label>
    <label title={T('Obiekty z atrybutami: własny styl, tabela i zapis do pliku')}><input type="radio" name="prefer" checked={prefer === 'objects'} onchange={() => ((prefer = 'objects'), own.clear())} /> {T('obiekty')}</label>
  </div>
  {#if list.length > 8}<input class="filter" placeholder={T('Filtruj warstwy')} aria-label={T('Filtruj warstwy')} bind:value={filter} />{/if}
  <div class="list" role="group" aria-label={T('Warstwy usługi')}>
    {#each shown as j (j.key)}
      {@const all = usable(j)}
      <div class="line" class:off={!all.length}>
        <label>
          <input type="checkbox" checked={!!picked.get(j.key)} disabled={!all.length} onchange={(e) => picked.set(j.key, e.currentTarget.checked)} />
          <span><span class="t">{j.title}</span> <small>{all.length ? [...new Set(j.items.map((i) => i.offer.name))].join(', ') : whyUnavailable(draftService(j.items[0].probe, [j.items[0].offer]))}</small></span>
        </label>
        {#if all.length > 1}
          <select aria-label={T('Jak dodać warstwę {0}', j.title)} value={choice(j).probe.kind} onchange={(e) => own.set(j.key, e.currentTarget.value)}>
            {#each all as i (i.probe.kind)}<option value={i.probe.kind}>{what(i.probe)}</option>{/each}
          </select>
        {:else if all.length}
          <small class="only">{what(all[0].probe)}</small>
        {/if}
      </div>
    {/each}
  </div>
  <label class="field"><span>{T('Nazwa na liście')}</span><input bind:value={name} placeholder={chosen.length === 1 ? chosen[0].title : probes[0].title} /></label>
  <p class="hint">{T('Opcje jednej usługi (stronicowanie, wersja, podkład) są pod przyciskiem z jej nazwą.')}</p>
  <div class="actions"><button class="primary" disabled={!chosen.length} onclick={add}>{T('Dodaj zaznaczone ({0})', chosen.length)}</button></div>
</section>

<style>
  .joined {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
    min-width: 0;
  }
  .how {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
    align-items: center;
  }
  .how label {
    display: flex;
    gap: 6px;
    align-items: center;
  }
  input[type='radio'],
  input[type='checkbox'] {
    width: 15px;
    height: 15px;
    margin: 0;
    accent-color: var(--accent);
    flex: none;
  }
  .list {
    max-height: 300px;
    overflow-y: auto;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    padding: 6px 10px;
  }
  .line + .line {
    border-top: 1px solid var(--field-edge);
  }
  .line label {
    display: flex;
    flex: 1 1 200px;
    align-items: center;
    gap: 8px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .line.off {
    opacity: 0.7;
  }
  .t {
    font-weight: 600;
  }
  small {
    color: var(--ink-soft);
  }
  select {
    width: auto;
    padding: 3px 8px;
    font-size: 0.8rem;
  }
  .field {
    display: grid;
    gap: 4px;
  }
  .hint {
    margin: 0;
    color: var(--ink-soft);
    font-size: 0.78rem;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
  }
</style>
