<script lang="ts">
  import { LOCALE, T } from './i18n'
  import Icon from './Icon.svelte'
  import { CALCS, calcTitle } from './calcs'
  import {
    env,
    deleteCalc,
    openCalc,
    openTaskPicker,
    project,
    showReport,
    ui,
    type CalcSession,
  } from './project.svelte'

  let { coreVersion }: { coreVersion: string } = $props()

  let query = $state('')
  let renaming = $state<string | null>(null)
  let nameDraft = $state('')

  const DAY = 86_400_000
  const startOfToday = () => new Date().setHours(0, 0, 0, 0)

  const matching = $derived.by(() => {
    const q = query.trim().toLowerCase()
    return [...project.calcs]
      .sort((a, b) => b.updated - a.updated)
      .filter((s) => q === '' || calcTitle(s).toLowerCase().includes(q) || CALCS[s.type].label.toLowerCase().includes(q))
  })
  /** Jedna lista od najnowszego, w grupach według daty ostatniej zmiany. */
  const history = $derived.by(() => {
    const today = startOfToday()
    const groups: [string, CalcSession[]][] = [
      [T('Dzisiaj'), []],
      [T('Wczoraj'), []],
      [T('Ostatnie 7 dni'), []],
      [T('Starsze'), []],
    ]
    for (const s of matching) {
      const g = s.updated >= today ? 0 : s.updated >= today - DAY ? 1 : s.updated >= today - 7 * DAY ? 2 : 3
      groups[g][1].push(s)
    }
    return groups.filter(([, list]) => list.length)
  })

  const isActive = (s: CalcSession) => ui.active?.kind === 'calc' && ui.active.id === s.id

  function when(t: number) {
    const d = new Date(t)
    return t >= startOfToday()
      ? d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' })
  }

  function startRename(s: CalcSession) {
    renaming = s.id
    nameDraft = calcTitle(s)
  }

  function finishRename(s: CalcSession) {
    const name = nameDraft.trim()
    s.name = name === '' || name === CALCS[s.type].title(s.data) ? null : name
    renaming = null
  }

  function remove(s: CalcSession) {
    if (confirm(T('Usunąć obliczenie „{0}” z historii?', calcTitle(s)))) deleteCalc(s.id)
  }

  function focusOnMount(el: HTMLInputElement) {
    el.focus()
    el.select()
  }
</script>

{#snippet item(s: CalcSession)}
  <li class="row" class:active={isActive(s)}>
    {#if renaming === s.id}
      <input
        class="rename"
        aria-label={T('Nazwa obliczenia')}
        bind:value={nameDraft}
        use:focusOnMount
        onblur={() => finishRename(s)}
        onkeydown={(e) => {
          if (e.key === 'Enter') finishRename(s)
          if (e.key === 'Escape') renaming = null
        }}
      />
    {:else}
      <button class="open" aria-current={isActive(s) ? 'true' : undefined} onclick={() => openCalc(s.id)} ondblclick={() => startRename(s)}>
        <span class="ic"><Icon name={CALCS[s.type].icon} size={16} /></span>
        <span class="txt">
          <span class="t">{calcTitle(s)}</span>
          <span class="sub">{CALCS[s.type].label} · {when(s.updated)}</span>
        </span>
      </button>
      <span class="acts">
        <button class="mini" title={T('Zmień nazwę')} aria-label={T('Zmień nazwę: {0}', calcTitle(s))} onclick={() => startRename(s)}>
          <Icon name="pencil" size={14} />
        </button>
        <button class="mini" title={T('Usuń z historii')} aria-label={T('Usuń z historii: {0}', calcTitle(s))} onclick={() => remove(s)}>
          <Icon name="trash" size={14} />
        </button>
      </span>
    {/if}
  </li>
{/snippet}

<div class="pane">
  <button class="primary new" onclick={() => openTaskPicker()} title={T('Wybierz zadanie (Ctrl+K)')} aria-haspopup="dialog">
    <Icon name="plus" /> {T('Nowe obliczenie')}
  </button>

  <label class="search">
    <Icon name="search" size={16} />
    <input placeholder={T('Szukaj w historii')} aria-label={T('Szukaj w historii obliczeń')} bind:value={query} />
  </label>

  <nav aria-label={T('Historia obliczeń')}>
    {#each history as [label, list] (label)}
      <h2>{label}</h2>
      <ul>
        {#each list as s (s.id)}{@render item(s)}{/each}
      </ul>
    {/each}
    {#if project.calcs.length === 0}
      <p class="hint pad">{T('Tu pojawi się historia obliczeń. Zacznij od „Nowe obliczenie”{0}.', env.touch ? '' : ' (Ctrl+K)')}</p>
    {:else if matching.length === 0}
      <p class="hint pad">{T('Nic nie pasuje do „{0}”.', query)}</p>
    {/if}
  </nav>

  <footer>
    <button class="report" class:active={ui.active?.kind === 'report'} onclick={showReport}>
      <Icon name="report" size={16} /> {T('Raport')}
      {#if project.report.length}<span class="count">{project.report.length}</span>{/if}
    </button>
    <span class="ver">{coreVersion ? T('rdzeń {0}', coreVersion) : T('ładowanie rdzenia…')}</span>
  </footer>
</div>

<style>
  .pane {
    display: grid;
    grid-template-rows: auto auto 1fr auto;
    gap: 10px;
    min-height: 0;
  }
  .new {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    width: 100%;
  }
  .search {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 10px;
    border-radius: 12px;
    border: 1px solid var(--field-edge);
    background: var(--field-bg);
    color: var(--ink-soft);
  }
  .search input {
    padding: 7px 0;
    border: none;
    background: none;
    box-shadow: none;
    font-size: 0.85rem;
  }
  nav {
    overflow-y: auto;
    min-height: 0;
    margin: 0 -6px;
    padding: 0 6px;
    scrollbar-width: thin;
  }
  h2 {
    margin: 10px 4px 4px;
    font-size: 0.7rem;
    font-weight: 650;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink-soft);
  }
  ul {
    list-style: none;
    padding: 0;
    display: grid;
    gap: 2px;
  }
  .row {
    position: relative;
    display: flex;
    align-items: center;
    border-radius: 12px;
  }
  .row:hover,
  .row:focus-within {
    background: color-mix(in srgb, var(--ink) 7%, transparent);
  }
  .row.active {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
  }
  .open {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    padding: 7px 8px;
    border: none;
    background: none;
    text-align: left;
    font-weight: 400;
  }
  .open:hover {
    background: none !important;
  }
  .ic {
    display: grid;
    place-items: center;
    flex: none;
    width: 28px;
    height: 28px;
    border-radius: 9px;
    background: var(--field-bg);
    border: 1px solid var(--field-edge);
    color: var(--accent);
  }
  .txt {
    display: grid;
    min-width: 0;
  }
  .t,
  .sub {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .t {
    font-size: 0.86rem;
    font-weight: 550;
  }
  .sub {
    font-size: 0.72rem;
    color: var(--ink-soft);
  }
  .acts {
    display: none;
    gap: 2px;
    padding-right: 4px;
  }
  .row:hover .acts,
  .row:focus-within .acts {
    display: flex;
  }
  /* Ekrany dotykowe nie mają najechania: przyciski muszą być widoczne zawsze. */
  @media (hover: none) {
    .acts {
      display: flex;
    }
  }
  .mini {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    padding: 0;
    border-radius: 8px;
    border: none;
    background: transparent;
  }
  .rename {
    margin: 3px;
    padding: 6px 8px;
    font-size: 0.86rem;
  }
  .pad {
    padding: 8px 4px;
  }
  footer {
    display: grid;
    gap: 6px;
    padding-top: 8px;
    border-top: 1px solid var(--field-edge);
  }
  .report {
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: 8px;
    padding: 7px 10px;
    border: none;
    background: transparent;
    font-weight: 550;
  }
  .report.active {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
  }
  .count {
    margin-left: auto;
    padding: 0 7px;
    border-radius: 999px;
    background: var(--field-bg);
    border: 1px solid var(--field-edge);
    font-size: 0.72rem;
  }
  .ver {
    padding-left: 10px;
    font-size: 0.7rem;
    color: var(--ink-soft);
  }
</style>
