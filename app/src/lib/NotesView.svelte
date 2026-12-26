<script lang="ts">
  // Adnotacje: rysowanie, treść, kolor i wielkość pisma. Wierzchołki przeciąga się na mapie, gdy widok jest otwarty:
  // jako karta wstążki (dostaje jej przyciski i grupy) albo na telefonie jako okno.
  import { T } from './i18n'
  import { onMount, type Snippet } from 'svelte'
  import Icon from './Icon.svelte'
  import type { IconName } from './icons'
  import { fitTo } from './layers.svelte'
  import { mapDraw } from './mapdraw.svelte'
  import { noteId, NOTE_KINDS, type MapNote, type NoteKind } from './notes'
  import { notesState, project } from './project.svelte'

  interface Props {
    big?: Snippet<[IconName, string, () => void, { on?: boolean; disabled?: boolean; title?: string }?]>
    group?: Snippet<[string, Snippet]>
  }
  let { big, group }: Props = $props()

  const ICONS: Record<NoteKind, IconName> = { text: 'leader', arrow: 'arrow', line: 'polyline', area: 'area', dim: 'dimension' }
  const NAMES: Record<NoteKind, string> = { text: T('Opis ze strzałką'), arrow: T('Strzałka'), line: T('Linia'), area: T('Obszar'), dim: T('Wymiar') }
  const HINTS: Record<NoteKind, string> = {
    text: T('Opis: kliknij miejsce, a potem położenie tekstu'),
    arrow: T('Strzałka: kliknij początek i koniec'),
    line: T('Linia: klikaj wierzchołki, dwuklik kończy'),
    area: T('Obszar: klikaj wierzchołki, dwuklik kończy'),
    dim: T('Wymiar: kliknij dwa punkty (z przyciąganiem)'),
  }
  let color = $state('#b91c1c')
  let size = $state(14)
  let fresh = $state('')

  function draw(kind: NoteKind) {
    mapDraw.now = {
      kind: kind === 'area' ? 'Polygon' : 'LineString',
      shape: kind === 'line' || kind === 'area' ? undefined : 'line',
      text: HINTS[kind],
      ondraw: (json) => {
        const c = (JSON.parse(json) as { coordinates: number[][] | number[][][] }).coordinates
        const ring = (kind === 'area' ? (c as number[][][])[0].slice(0, -1) : (c as number[][])).map((p): [number, number] => [p[0], p[1]])
        const n: MapNote = { id: noteId(), kind, at: ring, crs: project.crs, text: '', color, size }
        project.notes.push(n)
        fresh = n.id
      },
    }
  }
  const focus = (el: HTMLElement, on: boolean) => {
    if (on) el.focus()
  }
  function show(n: MapNote) {
    const [x, y] = [n.at.map((p) => p[0]), n.at.map((p) => p[1])]
    const pad = Math.max(20, Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y)) * 0.5
    fitTo([Math.min(...x) - pad, Math.min(...y) - pad, Math.max(...x) + pad, Math.max(...y) + pad], n.crs)
  }
  onMount(() => {
    notesState.editing = true
    return () => {
      notesState.editing = false
      if (mapDraw.now) mapDraw.now = null
    }
  })
</script>

<div class="notes" class:calc={!group} class:tab={!!group}>
  {#if big && group}
    {#snippet kinds()}
      {#each NOTE_KINDS as k (k)}{@render big(ICONS[k], NAMES[k], () => draw(k), { on: mapDraw.now?.text === HINTS[k], title: HINTS[k] })}{/each}
    {/snippet}
    {@render group(T('Nowa adnotacja'), kinds)}
  {:else}
    <div class="kinds" role="group" aria-label={T('Nowa adnotacja')}>
      {#each NOTE_KINDS as k (k)}<button aria-pressed={mapDraw.now?.text === HINTS[k]} onclick={() => draw(k)}>{NAMES[k]}</button>{/each}
    </div>
  {/if}
  <div class="opts">
    <label>{T('Kolor nowych')}<input type="color" bind:value={color} /></label>
    <label>{T('Pismo [px]')}<input type="number" min="6" max="60" bind:value={size} /></label>
    <label class="chk"><input type="checkbox" checked={!notesState.hidden} onchange={(e) => (notesState.hidden = !e.currentTarget.checked)} /> {T('pokaż na mapie')}</label>
  </div>
  {#if project.notes.length}
    <ul>
      {#each project.notes as n, i (n.id)}
        <li>
          <input type="color" aria-label={T('Kolor adnotacji {0}', i + 1)} bind:value={n.color} />
          <label class="text">
            <small>{NAMES[n.kind]}</small>
            <textarea rows={Math.min(5, n.text.split('\n').length)} aria-label={T('Treść adnotacji {0}', i + 1)} placeholder={n.kind === 'dim' ? T('tekst przed wymiarem') : T('treść')} bind:value={n.text} use:focus={n.id === fresh}></textarea>
          </label>
          <input class="size" type="number" min="6" max="60" aria-label={T('Pismo adnotacji {0}', i + 1)} value={n.size} onchange={(e) => (n.size = Math.min(60, Math.max(6, +e.currentTarget.value || 14)))} />
          <button class="ib" title={T('Pokaż na mapie')} onclick={() => show(n)}><Icon name="fit" size={16} /></button>
          <button class="ib" title={T('Usuń adnotację {0}', i + 1)} onclick={() => (project.notes = project.notes.filter((x) => x.id !== n.id))}><Icon name="trash" size={16} /></button>
        </li>
      {/each}
    </ul>
    <p class="hint">{T('Gdy adnotacje są otwarte, końce strzałek, opisy i wierzchołki przesuniesz, przeciągając je na mapie. Adnotacje zapisują się z projektem i drukują z mapą. Wymiar to długość w układzie mapy.')}</p>
  {:else}
    <p class="hint">{T('Opisy, strzałki i wymiary na mapie: do szkicu, uzgodnień i wydruku. Nie zmieniają warstw.')}</p>
  {/if}
</div>

<style>
  .notes {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    padding: 0;
  }
  .notes p {
    margin: 0;
  }
  /* Karta wstążki jest wąska: przyciski adnotacji nad jej treścią. */
  .tab li {
    grid-template-columns: auto minmax(0, 1fr) auto auto;
    padding: 8px;
    border-radius: 12px;
    background: var(--field-bg);
  }
  .tab .text {
    grid-row: 2;
    grid-column: 1 / -1;
  }
  .tab .hint {
    padding: 0 4px;
    font-size: 0.74rem;
  }
  .kinds,
  .opts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .kinds button {
    padding: 6px 12px;
    font-size: 0.84rem;
  }
  .kinds button[aria-pressed='true'] {
    background: var(--accent);
    color: var(--on-accent);
  }
  .opts {
    gap: 6px 14px;
  }
  .opts label {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.82rem;
  }
  input[type='color'] {
    width: 34px;
    height: 28px;
    padding: 1px;
    border-radius: 7px;
  }
  .opts input[type='number'],
  .size {
    width: 58px;
    padding: 4px 6px;
    font-size: 0.82rem;
  }
  .chk input {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--accent);
  }
  ul {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto auto;
    align-items: center;
    gap: 6px;
  }
  .text {
    display: grid;
    min-width: 0;
  }
  .text small {
    font-size: 0.7rem;
    color: var(--ink-soft);
  }
  textarea {
    min-width: 0;
    padding: 5px 8px;
    font-size: 0.84rem;
    resize: vertical;
  }
</style>
