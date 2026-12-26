<script lang="ts">
  // Skrypty: edytor, uruchomienie, pytania skryptu i wyniki.
  import Icon from './Icon.svelte'
  import { lang, LOCALE, T } from './i18n'
  import docs from './scriptdocs.json'
  import { addScript, exportScript, importScript, removeScript, runScript, saveScripts, scripts, stopScript } from './scripts.svelte'

  const examples = (docs.examples as unknown as Record<'pl' | 'en', [string, string]>[]).map((e) => e[lang])
  const help = (docs.help as [string, string, string][]).map(([code, pl, en]) => [code, lang === 'pl' ? pl : en])
  const script = $derived(scripts.list.find((s) => s.id === scripts.open) ?? null)
  let area = $state<HTMLTextAreaElement>()
  let answer = $state('')
  $effect(() => void (answer = scripts.ask?.value ?? ''))
  let output = $state<HTMLElement>()
  $effect(() => {
    void scripts.lines.length
    output?.scrollTo({ top: output.scrollHeight })
  })

  let timer = 0
  function edited() {
    scripts.error = null
    clearTimeout(timer)
    timer = window.setTimeout(saveScripts, 400)
  }
  function run() {
    if (!script) return
    saveScripts()
    void runScript($state.snapshot(script))
  }
  function keys(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      return run()
    }
    // Tab wstawia wcięcie; Escape i Tab dalej wychodzą z pola.
    if (e.key === 'Tab' && !e.shiftKey && area && !leaving) {
      e.preventDefault()
      area.setRangeText('  ', area.selectionStart, area.selectionEnd, 'end')
      area.dispatchEvent(new Event('input', { bubbles: true }))
    }
    leaving = e.key === 'Escape'
  }
  let leaving = false
  /** Przechodzi do wiersza z błędem. */
  function showLine(n: number) {
    if (!area || !script) return
    const from = script.code.split('\n').slice(0, n - 1).join('\n').length + (n > 1 ? 1 : 0)
    area.focus()
    area.setSelectionRange(from, from + (script.code.split('\n')[n - 1]?.length ?? 0))
    area.scrollTop = Math.max(0, (n - 5) * 18)
  }
  function start(name: string, code: string) {
    const taken = new Set(scripts.list.map((s) => s.name))
    let free = name
    for (let k = 2; taken.has(free); k++) free = `${name} ${k}`
    addScript(free, code)
  }
</script>

<div class="calc scripts">
  <div class="actions start">
    <select aria-label={T('Skrypt')} bind:value={scripts.open} disabled={!!scripts.running}>
      <option value="">{scripts.list.length ? T('Wybierz skrypt') : T('Brak skryptów')}</option>
      {#each scripts.list as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
    </select>
    <select
      aria-label={T('Nowy skrypt')}
      value=""
      disabled={!!scripts.running}
      onchange={(e) => {
        const v = e.currentTarget.value
        e.currentTarget.value = ''
        if (v === 'pusty') start(T('Nowy skrypt'), '')
        else if (v) start(...examples[Number(v)])
      }}
    >
      <option value="">{T('Nowy…')}</option>
      <option value="pusty">{T('pusty')}</option>
      {#each examples as [name], i (i)}<option value={String(i)}>{T('przykład: {0}', name)}</option>{/each}
    </select>
    <button disabled={!!scripts.running} onclick={importScript}><Icon name="upload" size={16} /> {T('Z pliku')}</button>
  </div>

  {#if script}
    <div class="name">
      <label class="field">{T('Nazwa')}<input bind:value={script.name} oninput={edited} autocomplete="off" /></label>
      <button class="ib" title={T('Zapisz skrypt do pliku')} onclick={() => exportScript(script)}><Icon name="download" size={16} /></button>
      <button class="ib" title={T('Usuń skrypt')} disabled={!!scripts.running} onclick={() => removeScript(script)}><Icon name="trash" size={16} /></button>
    </div>
    <textarea bind:this={area} bind:value={script.code} oninput={edited} onkeydown={keys} aria-label={T('Kod skryptu')} spellcheck="false" autocapitalize="off" autocomplete="off" wrap="off"></textarea>
    <div class="actions start">
      {#if scripts.running}
        <button onclick={stopScript}><Icon name="x" size={16} /> {T('Zatrzymaj')}</button>
        <span class="hint" role="status">{scripts.ask ? T('Skrypt czeka na odpowiedź.') : T('Skrypt działa…')}</span>
      {:else}
        <button class="primary" disabled={!script.code.trim()} onclick={run}>{T('Uruchom')} (Ctrl+Enter)</button>
      {/if}
    </div>
  {:else}
    <p class="hint">{T('Skrypt to kilka poleceń w JavaScripcie, które robią za Ciebie powtarzalną pracę: zmieniają atrybuty, uruchamiają narzędzia, czytają i zapisują pliki. Zacznij od przykładu.')}</p>
  {/if}

  {#if scripts.ask}
    {@const q = scripts.ask}
    <form
      class="card ask"
      onsubmit={(e) => {
        e.preventDefault()
        q.answer(answer)
      }}
    >
      {#if q.kind === 'open' || q.kind === 'save'}
        <p>{q.label}</p>
      {:else}
        <label class="field">{q.label}
          {#if q.kind === 'text'}
            <!-- svelte-ignore a11y_autofocus -->
            <input bind:value={answer} autofocus autocomplete="off" />
          {:else}
            <select bind:value={answer}>{#each q.options as [v, label] (v)}<option value={v}>{label}</option>{/each}</select>
          {/if}
        </label>
      {/if}
      <div class="actions start">
        <button class="primary">{q.kind === 'open' ? T('Wybierz plik…') : q.kind === 'save' ? T('Zapisz…') : T('Dalej')}</button>
        <button type="button" onclick={() => q.answer(null)}>{T('Anuluj')}</button>
      </div>
    </form>
  {/if}

  {#if scripts.lines.length}
    <div class="out" role="log" aria-label={T('Wyniki skryptu')} bind:this={output}>
      {#each scripts.lines as l, i (i)}
        {#if 'text' in l}
          <p class={l.tone ?? ''}>{l.text}</p>
        {:else}
          <table>
            {#if l.head.length}<thead><tr>{#each l.head as h, k (k)}<th>{h}</th>{/each}</tr></thead>{/if}
            <tbody>{#each l.rows as r, k (k)}<tr>{#each r as c, j (j)}<td>{c}</td>{/each}</tr>{/each}</tbody>
          </table>
          {#if l.more > 0}<p class="info">{T('i jeszcze {0} wierszy', l.more.toLocaleString(LOCALE))}</p>{/if}
        {/if}
      {/each}
    </div>
    {#if scripts.error?.line && script}
      {@const n = scripts.error.line}
      <div class="actions start"><button onclick={() => showLine(n)}>{T('Pokaż wiersz {0}', n)}</button></div>
    {/if}
  {/if}

  <details>
    <summary>{T('Polecenia w skryptach')}</summary>
    <dl>
      {#each help as [code, text] (code)}
        <dt><code>{code}</code></dt>
        <dd>{text}</dd>
      {/each}
    </dl>
    <p class="hint">{T('Zwykły JavaScript, z „await” przed poleceniami. Wszystkie zmiany jednego uruchomienia cofa jedno Ctrl+Z.')}</p>
  </details>
  <p class="hint">{T('Skrypt nie ma dostępu do internetu ani do plików, których nie wskażesz. Może jednak zmieniać i usuwać dane projektu, więc obcy skrypt przeczytaj, zanim go uruchomisz.')}</p>
</div>

<style>
  .scripts {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    padding: 0;
  }
  p {
    margin: 0;
  }
  .actions select {
    width: auto;
    min-width: 0;
    max-width: 100%;
    flex: 1 1 140px;
  }
  .name {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: end;
    gap: 6px;
  }
  textarea {
    width: 100%;
    min-height: 300px;
    padding: 10px 12px;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
    background: var(--field-bg);
    color: var(--ink);
    font: 13px/18px ui-monospace, monospace;
    tab-size: 2;
    resize: vertical;
  }
  .ask {
    display: grid;
    gap: 10px;
    padding: 12px;
    border-color: var(--accent);
  }
  .out {
    display: grid;
    gap: 4px;
    max-height: 320px;
    overflow: auto;
    padding: 10px 12px;
    border-radius: 12px;
    background: var(--field-bg);
    font: 12.5px/1.45 ui-monospace, monospace;
  }
  .out p {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .out .error {
    color: var(--danger);
  }
  .out .info {
    color: var(--ink-soft);
  }
  table {
    width: max-content;
    border-collapse: collapse;
  }
  th,
  td {
    padding: 2px 10px 2px 0;
    text-align: left;
    white-space: nowrap;
  }
  summary {
    cursor: pointer;
    font-weight: 600;
    font-size: 0.88rem;
  }
  dl {
    margin: 8px 0;
    font-size: 0.82rem;
  }
  dt {
    margin-top: 6px;
    overflow-wrap: anywhere;
  }
  dd {
    margin: 0;
    color: var(--ink-soft);
  }
</style>
