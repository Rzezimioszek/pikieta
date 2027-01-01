<script lang="ts">
  // Zmiany z terenu: co przyszło, co jest na komputerze i gdzie obie strony zmieniły to samo.
  import { LOCALE, T } from '../i18n'
  import Icon from '../Icon.svelte'
  import { gml, type GmlLayer } from '../gml.svelte'
  import type { Opened } from './format'
  import type { ItemChange } from './merge'
  import { packs } from './open.svelte'
  import { applyReview, guess, makeReview, type Review, type Row } from './review.svelte'

  let { pack }: { pack: Opened } = $props()
  // Okno żyje tyle co jedna paczka.
  // svelte-ignore state_referenced_locally
  const o = pack
  let dialog = $state<HTMLDialogElement>()
  $effect(() => {
    if (dialog && !dialog.open) dialog.showModal()
  })

  let review = $state.raw<Review | null>(null)
  let chosen = $state.raw<ReadonlySet<string>>(new Set())
  let busy = $state('')
  let error = $state('')
  let result = $state.raw<{ done: number; failed: string[] } | null>(null)
  let targets = $state.raw<(GmlLayer | null)[]>(o.manifest.layers.map(guess))
  const KIND = { new: T('nowy'), edit: T('zmieniony'), delete: T('usunięty') }

  interface Line {
    key: string
    label: string
    kind: 'new' | 'edit' | 'delete'
    conflict: boolean
    blocked: string
    details: { text: string; conflict: boolean }[]
  }
  const shown = (v: string) => (v === '' ? T('(puste)') : v.length > 80 ? `${v.slice(0, 80)}…` : v)
  const rowLine = (x: Row): Line => {
    const c = x.change
    return {
      key: x.key,
      label: x.label,
      kind: c.kind,
      conflict: c.conflict,
      blocked: x.blocked,
      details: [
        ...(c.gone ? [{ text: T('na komputerze tego obiektu już nie ma; przyjęcie doda go od nowa'), conflict: true }] : []),
        ...(c.kind === 'delete' && c.conflict ? [{ text: T('na komputerze zmieniono go po spakowaniu'), conflict: true }] : []),
        ...c.fields.map((f) => ({ text: f.conflict ? T('{0}: z terenu „{1}”, na komputerze „{2}”', f.key, shown(f.field), shown(f.pc)) : c.kind === 'new' ? `${f.key}: ${shown(f.field)}` : `${f.key}: ${shown(f.base)} → ${shown(f.field)}`, conflict: f.conflict })),
        ...(c.geo && c.kind === 'edit' ? [{ text: c.geo.conflict ? T('inne położenie albo kształt po obu stronach') : T('nowe położenie albo kształt'), conflict: c.geo.conflict }] : []),
      ],
    }
  }
  const itemLine = (kind: string, show: (x: never) => string) => (x: ItemChange<{ id: string }>): Line => ({
    key: `${kind}:${x.id}`,
    label: x.id,
    kind: x.kind,
    conflict: x.conflict,
    blocked: '',
    details: [x.pc && { text: T('na komputerze: {0}', show(x.pc as never)), conflict: x.conflict }, x.field && { text: T('z terenu: {0}', show(x.field as never)), conflict: false }].filter((d) => !!d),
  })
  const point = (p: { x: number; y: number; h: number | null; code: string }) => `X ${p.x.toFixed(3)} Y ${p.y.toFixed(3)}${p.h == null ? '' : ` H ${p.h}`}${p.code ? ` ${p.code}` : ''}`
  const sections = $derived(
    !review
      ? []
      : [
          ...review.groups.map((g) => ({ id: `w${g.i}`, name: g.name, lines: g.rows.map(rowLine), failed: g.failed, lost: !g.layer })),
          { id: 'p', name: T('Punkty'), lines: review.points.map(itemLine('punkt', point)), failed: 0, lost: false },
          { id: 'a', name: T('Adnotacje'), lines: review.notes.map(itemLine('adnotacja', (n: { text: string }) => n.text || T('bez opisu'))).map((l, i) => ({ ...l, label: (review!.notes[i].field ?? review!.notes[i].pc)?.text || T('adnotacja') })), failed: 0, lost: false },
          { id: 'o', name: T('Obliczenia'), lines: review.calcs.map(itemLine('obliczenie', (c: { name: string | null }) => c.name ?? T('bez nazwy'))).map((l, i) => ({ ...l, label: (review!.calcs[i].field ?? review!.calcs[i].pc)?.name ?? T('obliczenie') })), failed: 0, lost: false },
          { id: 'n', name: T('Nowe warstwy'), lines: o.result!.extra.flatMap((l, k): Line[] => (review!.extra.includes(l.name) ? [{ key: `nowa:${k}:${l.name}`, label: l.name, kind: 'new', conflict: false, blocked: '', details: [] }] : [])), failed: 0, lost: false },
          { id: 'z', name: T('Zapisy GPS'), lines: review.records ? [{ key: 'zapisy', label: T('zapisów: {0}', review.records), kind: 'new' as const, conflict: false, blocked: '', details: [] }] : [], failed: 0, lost: false },
        ].filter((s) => s.lines.length || s.failed || s.lost),
  )
  const all = $derived(sections.flatMap((s) => s.lines))
  const conflicts = $derived(all.filter((l) => l.conflict && !l.blocked).length)

  async function load() {
    busy = T('Porównuję…')
    error = ''
    try {
      review = await makeReview(o, targets, (t) => (busy = t))
      // Konflikt rozstrzyga człowiek: na początku zostaje to, co jest na komputerze.
      chosen = new Set(all.filter((l) => !l.conflict && !l.blocked).map((l) => l.key))
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      busy = ''
    }
  }
  void load()
  function aim(i: number, id: string) {
    targets = targets.map((l, k) => (k === i ? (gml.layers.find((x) => x.id === id) ?? null) : l))
    void load()
  }
  function toggle(keys: string[], on: boolean) {
    const next = new Set(chosen)
    for (const k of keys) on ? next.add(k) : next.delete(k)
    chosen = next
  }
  async function apply() {
    if (!review) return
    busy = T('Przyjmuję zmiany…')
    try {
      result = await applyReview(o, review, chosen, (t) => (busy = t))
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      busy = ''
    }
  }
  const MOST = 300
  const n = (v: number) => v.toLocaleString(LOCALE)
</script>

<dialog bind:this={dialog} aria-labelledby="review-title" oncancel={(e) => busy && e.preventDefault()} onclose={() => (packs.review = null)}>
  <h2 id="review-title"><Icon name="pin" /> {T('Zmiany z terenu: {0}', o.manifest.name)}</h2>
  <p class="hint">{T('Odesłano {0}', new Date(o.result!.saved).toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'short' }))}</p>
  {#if result}
    <p role="status">{T('Przyjęto zmian: {0}. Ctrl+Z cofa je warstwa po warstwie.', n(result.done))}</p>
    {#if result.failed.length}
      <p class="bad" role="alert">{T('Nie udało się przenieść: {0}', n(result.failed.length))}</p>
      <ul>{#each result.failed.slice(0, MOST) as f (f)}<li>{f}</li>{/each}</ul>
    {/if}
  {:else if review}
    {#each o.manifest.layers as l, i (i)}
      {#if !targets[i] && o.result!.edits[i]?.length}
        <label class="aim">{T('Nie wiadomo, do której warstwy należą zmiany „{0}”:', l.name)}
          <select disabled={!!busy} onchange={(e) => aim(i, e.currentTarget.value)}>
            <option value="">{T('pomiń')}</option>
            {#each gml.layers.filter((x) => x.status === 'ready' && !x.released && x.isGml === (l.cls === '')) as x (x.id)}<option value={x.id}>{x.name}</option>{/each}
          </select>
        </label>
      {/if}
    {/each}
    {#if review.missing.length}<p class="hint">{T('Warstwy usunięte na telefonie (na komputerze zostają): {0}', review.missing.join(', '))}</p>{/if}
    {#if conflicts}<p class="warn" role="status">{T('Zmienione po obu stronach: {0}. Te pozycje są odznaczone; zaznacz je, jeśli ma wygrać wersja z terenu.', n(conflicts))}</p>{/if}
    {#if !all.length}<p role="status">{T('Nie ma nic do przyjęcia: wszystko już jest w projekcie.')}</p>{/if}
    <div class="list">
      {#each sections as s (s.id)}
        {@const free = s.lines.filter((l) => !l.blocked).map((l) => l.key)}
        {@const on = free.filter((k) => chosen.has(k)).length}
        <section>
          <h3><label class="chk"><input type="checkbox" checked={on > 0 && on === free.length} indeterminate={on > 0 && on < free.length} disabled={!free.length || !!busy} onchange={(e) => toggle(free, e.currentTarget.checked)} /> {s.name}</label> <small>{T('{0} z {1}', n(on), n(s.lines.length))}</small></h3>
          {#if s.failed}<p class="warn">{T('Zmian, których nie udało się odczytać: {0}', n(s.failed))}</p>{/if}
          <ul>
            {#each s.lines.slice(0, MOST) as l (l.key)}
              <li class:conflict={l.conflict}>
                <label class="chk"><input type="checkbox" checked={chosen.has(l.key)} disabled={!!l.blocked || !!busy} onchange={(e) => toggle([l.key], e.currentTarget.checked)} /> <span class="kind {l.kind}">{KIND[l.kind]}</span> {l.label}</label>
                {#if l.blocked}<small>{l.blocked}</small>{/if}
                {#each l.details as d (d.text)}<small class:warn={d.conflict}>{d.text}</small>{/each}
              </li>
            {/each}
          </ul>
          {#if s.lines.length > MOST}<p class="hint">{T('…i jeszcze {0}; zaznaczenie przy nazwie obejmuje wszystkie.', n(s.lines.length - MOST))}</p>{/if}
        </section>
      {/each}
    </div>
  {/if}
  {#if busy}<p role="status">{busy}</p>{/if}
  {#if error}<p class="bad" role="alert">{error}</p>{/if}
  <div class="foot">
    <button disabled={!!busy} onclick={() => dialog?.close()}>{result || !all.length ? T('Zamknij') : T('Nie teraz')}</button>
    {#if !result && all.length}<button class="primary" disabled={!!busy || !chosen.size} onclick={apply}><Icon name="check" size={16} /> {T('Przyjmij wybrane ({0})', n(chosen.size))}</button>{/if}
  </div>
</dialog>

<style>
  dialog {
    width: min(680px, calc(100vw - 24px));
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
    margin: 0 0 4px;
    font-size: 1.05rem;
  }
  h3 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 12px 0 2px;
    font-size: 0.92rem;
  }
  p {
    margin: 6px 0;
    font-size: 0.88rem;
  }
  .list {
    max-height: 52vh;
    overflow: auto;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    padding: 4px 8px;
    border-bottom: 1px solid var(--field-edge);
    font-size: 0.86rem;
  }
  li small {
    display: block;
    margin-left: 26px;
    overflow-wrap: anywhere;
  }
  small {
    color: var(--ink-soft);
  }
  .conflict {
    border-left: 3px solid var(--accent);
  }
  .chk {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .kind {
    flex: none;
    padding: 1px 7px;
    border: 1px solid var(--field-edge);
    border-radius: 999px;
    font-size: 0.74rem;
  }
  .kind.delete {
    border-color: var(--danger);
    color: var(--danger);
  }
  .warn {
    color: var(--accent-ink, var(--accent));
    font-weight: 600;
  }
  .bad {
    color: var(--danger);
  }
  .aim {
    display: grid;
    gap: 4px;
    margin: 8px 0;
    font-size: 0.86rem;
  }
  .foot {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 12px;
  }
</style>
