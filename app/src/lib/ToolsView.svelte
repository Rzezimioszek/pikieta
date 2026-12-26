<script lang="ts" module>
  import type { Values } from './tools.svelte'
  /** Wartości formularzy: zostają po przejściu do innego narzędzia i po zamknięciu panelu. */
  const forms: Record<string, Values> = {}
</script>

<script lang="ts">
  // Narzędzia analizy: lista, formularz tworzony z opisu parametrów (`tools.json`) i historia.
  import { untrack } from 'svelte'
  import { LOCALE, T } from './i18n'
  import CrsPicker from './CrsPicker.svelte'
  import ExprInput from './ExprInput.svelte'
  import { findLayer } from './gml.svelte'
  import Icon from './Icon.svelte'
  import { toolIcon } from './toolicons'
  import ModelEditor from './ModelEditor.svelte'
  import { exportModel, fromHistory, importModel, models, modelTools, removeModel } from './models.svelte'
  import { notify } from './project.svelte'
  import { picked, preset } from './toolpick.svelte'
  import {
    fieldsOf,
    findTool,
    forget,
    history,
    keyOf,
    layerChoices,
    nameOf,
    openResult,
    pickFolder,
    POINTS,
    rasterChoices,
    refOf,
    running,
    runTool,
    selectedOf,
    sqlNames,
    TOOLS,
    type Entry,
    type LayerRef,
    type Param,
    type Shape,
    type Tool,
  } from './tools.svelte'

  const tool = $derived(findTool(picked.tool))
  let values = $state<Values>({})
  let error = $state('')
  let done = $state.raw<Entry | null>(null)
  let query = $state('')

  // --- Kilka warstw naraz ---

  /** Parametr, dla którego narzędzie wykona się osobno z każdą wybraną warstwą. */
  let batch = $state<{ param: string; keys: string[] } | null>(null)
  let summed = $state.raw<{ ok: Entry[]; bad: { name: string; error: string }[] } | null>(null)
  let step = $state('')
  $effect.pre(() => {
    const t = tool
    const asked = preset.now
    if (t && asked?.tool === t.name) {
      forms[t.name] = untrack(() => ({ ...defaults(t), ...asked.values }))
      preset.now = null
    }
    // Lista warstw zmienia się po każdym wyniku; formularz ma zostać bez zmian.
    values = t ? untrack(() => forms[t.name] ?? defaults(t)) : {}
    error = ''
    done = null
    batch = null
    summed = null
  })

  const main = $derived(tool?.params.find((p) => !p.optional && (p.kind.type === 'layer' || p.kind.type === 'raster')))
  const choices = $derived.by((): { key: string; label: string; value: unknown }[] => {
    if (!main) return []
    if (main.kind.type === 'layer') return layerChoices(main.kind.shape).map((c) => ({ key: keyOf(c.ref), label: c.label, value: c.ref }))
    return rasterChoices().map((l) => ({ key: l.id, label: l.name, value: l.id }))
  })
  const picks = $derived(batch ? choices.filter((c) => batch!.keys.includes(c.key)) : [])
  function setBatch(keys: string[] | null) {
    batch = keys && main ? { param: main.name, keys } : null
    // Pola do wyboru są z pierwszej warstwy.
    const first = choices.find((c) => keys?.includes(c.key))
    const now = values[main!.name]
    if (first && first.key !== (typeof now === 'string' ? now : now ? keyOf(now as LayerRef) : '')) set(main!, first.value)
  }

  let stopped = false
  async function runBatch(t: Tool, base: Values) {
    const out = { ok: [] as Entry[], bad: [] as { name: string; error: string }[] }
    const folder = t.output === 'raster' ? await pickFolder() : undefined
    if (folder === null) return
    stopped = false
    const list = picks
    for (const [i, c] of list.entries()) {
      if (stopped) break
      step = T('{0} z {1}: {2}', i + 1, list.length, c.label)
      try {
        out.ok.push(await runTool(t, { ...base, [main!.name]: c.value }, folder))
      } catch (e) {
        out.bad.push({ name: c.label, error: e instanceof Error ? e.message : String(e) })
      }
    }
    step = ''
    if (tool?.name === t.name) summed = out
    else notify(T('{0}: gotowe warstwy: {1}, błędy: {2}.', t.title, out.ok.length, out.bad.length), out.bad.length ? 'error' : undefined)
  }

  // --- Modele ---

  /** Wpisy historii wybrane do modelu; `null`, gdy nie trwa wybór. */
  let picking = $state<string[] | null>(null)
  const usable = (e: Entry) => !e.error && !e.tool.startsWith('model:') && !!findTool(e.tool)
  function makeModel() {
    const chosen = history.list.filter((e) => picking?.includes(e.id))
    models.draft = fromHistory($state.snapshot(chosen) as Entry[])
    picking = null
    picked.tool = 'model'
  }
  function editModel() {
    models.draft = $state.snapshot(tool!.model!) as typeof models.draft
    picked.tool = 'model'
  }
  function dropModel() {
    const m = tool!.model!
    if (!confirm(T('Usunąć model „{0}”?', m.title))) return
    picked.tool = ''
    removeModel(m.id)
  }

  let crsFor = $state<Param | null>(null)

  const isData = (p: Param) => ['layer', 'layers', 'raster', 'rasters'].includes(p.kind.type)
  function defaults(t: Tool): Values {
    const out: Values = {}
    const used = new Set<string>()
    for (const p of t.params) {
      out[p.name] = p.default ?? undefined
      if (p.optional) continue
      // Każdy parametr dostaje inną warstwę, dopóki starcza.
      if (p.kind.type === 'layer') {
        const all = layerChoices(p.kind.shape)
        const one = all.find((c) => !used.has(keyOf(c.ref))) ?? all[0]
        if (one) used.add(keyOf(one.ref))
        out[p.name] = one?.ref
      } else if (p.kind.type === 'raster') out[p.name] = rasterChoices()[0]?.id
      else if (p.kind.type === 'layers') out[p.name] = layerChoices('any').slice(0, 1).map((c) => c.ref)
      else if (p.kind.type === 'rasters') out[p.name] = rasterChoices().slice(0, 1).map((l) => l.id)
    }
    return out
  }

  const shown = $derived(tool ? tool.params.filter((p) => !p.when || p.when[1].includes(String(values[p.when[0]]))) : [])
  function set(p: Param, v: unknown) {
    const next = { ...values, [p.name]: v }
    // Inna warstwa ma inne pola.
    if (isData(p)) for (const q of tool!.params) if ('of' in q.kind && q.kind.of === p.name && q.kind.type !== 'sql') next[q.name] = undefined
    values = next
    forms[tool!.name] = next
  }
  const ref = (name: string) => values[name] as LayerRef | undefined
  const refs = (name: string) => (values[name] as LayerRef[] | undefined) ?? []
  /** Wpis historii sprzed wyboru kilku rastrów ma sam napis. */
  const texts = (name: string) => [(values[name] as string[] | string | undefined) ?? []].flat()
  /** Dokłada albo zdejmuje pozycję listy; kolejność zaznaczania zostaje (kalkulator rastrów: A, B, C). */
  const toggled = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

  const missing = $derived(
    batch && !picks.length ? main :
    shown.find((p) => {
      const v = values[p.name]
      return !p.optional && (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length))
    }),
  )

  async function run() {
    if (!tool) return
    error = ''
    done = null
    summed = null
    const t = tool
    const v = Object.fromEntries(shown.map((p) => [p.name, values[p.name]]))
    if (batch) return runBatch(t, v)
    try {
      const e = await runTool(t, v)
      if (tool?.name === t.name) done = e
      else notify(T('{0}: gotowe, warstwa {1}.', t.title, e.result))
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    }
  }

  function reuse(e: Entry) {
    forms[e.tool] = { ...($state.snapshot(e.values) as Values) }
    picked.tool = e.tool
  }
  async function again(e: Entry) {
    const t = findTool(e.tool)
    if (!t) return
    try {
      const r = await runTool(t, e.values)
      notify(T('{0}: gotowe, warstwa {1}.', t.title, r.result))
    } catch (x) {
      notify(`${t.title}: ${x instanceof Error ? x.message : String(x)}`, 'error')
    }
  }
  const show = (e: Entry) => openResult(e) || notify(T('Tej warstwy nie ma już w projekcie.'), 'error')

  /** Parametry wpisu historii, bez warstw i wartości domyślnych. */
  function summary(e: Entry): string {
    const t = findTool(e.tool)
    if (!t) return ''
    const text = (p: Param, v: unknown): string => {
      if (typeof v === 'boolean') return v ? T('tak') : T('nie')
      const name = (x: unknown) => ('options' in p.kind ? (p.kind.options.find(([k]) => k === x)?.[1] ?? String(x)) : String(x))
      return Array.isArray(v) ? v.map(name).join(', ') : name(v)
    }
    return t.params
      .filter((p) => !isData(p) && e.values[p.name] !== undefined && e.values[p.name] !== '' && JSON.stringify(e.values[p.name]) !== JSON.stringify(p.default))
      .map((p) => `${p.label}: ${text(p, e.values[p.name])}`)
      .join('; ')
  }

  const fold = (s: string) => s.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '')
  const groups = $derived.by(() => {
    const words = fold(query).split(/\s+/).filter(Boolean)
    const named = (t: Tool) => words.every((w) => fold(t.title).includes(w))
    const hits = [...modelTools(), ...TOOLS].filter((t) => words.every((w) => fold(`${t.title} ${t.about} ${t.group} ${t.name}`).includes(w)))
    // Trafienie w nazwie przed trafieniem w opisie; kolejność grup idzie za tym.
    if (words.length) hits.sort((a, b) => Number(named(b)) - Number(named(a)))
    return [...new Set(hits.map((t) => t.group))].map((g) => ({ name: g, tools: hits.filter((t) => t.group === g) }))
  })
  const time = (ms: number) => (ms < 1000 ? T('{0} ms', ms) : T('{0} s', (ms / 1000).toLocaleString(LOCALE, { maximumFractionDigits: 1 })))
</script>

{#snippet layerPick(p: Param, shape: Shape)}
  {@const list = layerChoices(shape)}
  {@const now = ref(p.name)}
  {@const count = now ? selectedOf(now.layer).length : 0}
  <label class="field">
    <span>{p.label}</span>
    <select value={now ? keyOf(now) : ''} onchange={(e) => set(p, e.currentTarget.value ? refOf(e.currentTarget.value) : undefined)}>
      {#if !now || p.optional}<option value="">{list.length ? T('wybierz') : T('brak pasującej warstwy')}</option>{/if}
      {#each list as c (keyOf(c.ref))}<option value={keyOf(c.ref)}>{c.label}</option>{/each}
    </select>
  </label>
  {#if now && count}
    <label class="chk"><input type="checkbox" checked={!!now.selected} onchange={(e) => set(p, { ...now, selected: e.currentTarget.checked })} /> {T('tylko zaznaczone ({0})', count)}</label>
  {/if}
{/snippet}

{#snippet checks(p: Param, options: [string, string][])}
  <fieldset class="field">
    <legend>{p.label}</legend>
    <div class="checks">
      {#each options as [v, l] (v)}
        <label class="chk"><input type="checkbox" checked={texts(p.name).includes(v)} onchange={() => set(p, toggled(texts(p.name), v))} /> {l}</label>
      {:else}<span class="hint">{T('brak')}</span>{/each}
    </div>
  </fieldset>
{/snippet}

<div class="calc analysis">
  {#if tool}
    <div class="head">
      <button class="mini" onclick={() => (picked.tool = '')}><Icon name="chevronLeft" size={14} /> {T('Wszystkie')}</button>
      <h3>{tool.title}</h3>
    </div>
    <p class="hint">{tool.about}</p>
    {#if tool.model}
      <div class="row">
        <button class="mini" onclick={editModel}>{T('Zmień model')}</button>
        <button class="mini" onclick={() => exportModel(tool.model!)}>{T('Zapisz do pliku')}</button>
        <button class="mini" onclick={dropModel}>{T('Usuń model')}</button>
      </div>
    {/if}
    <form
      onsubmit={(e) => {
        e.preventDefault()
        if (!running.tool && !step && !missing) run()
      }}
    >
      {#each shown as p (p.name)}
        {@const k = p.kind}
        {#if batch?.param === p.name}
          <fieldset class="field">
            <legend>{p.label}</legend>
            <div class="checks">
              {#each choices as c (c.key)}
                <label class="chk">
                  <input type="checkbox" checked={batch.keys.includes(c.key)} onchange={() => setBatch(toggled(batch!.keys, c.key))} />
                  {c.label}
                </label>
              {/each}
            </div>
          </fieldset>
        {:else if k.type === 'layer'}
          {@render layerPick(p, k.shape)}
        {:else if k.type === 'layers'}
          {@const list = layerChoices('any')}
          <fieldset class="field">
            <legend>{p.label}</legend>
            <div class="checks">
              {#each list as c (keyOf(c.ref))}
                {@const on = refs(p.name).some((r) => keyOf(r) === keyOf(c.ref))}
                <label class="chk">
                  <input type="checkbox" checked={on} onchange={() => set(p, on ? refs(p.name).filter((r) => keyOf(r) !== keyOf(c.ref)) : [...refs(p.name), c.ref])} />
                  {c.label}
                </label>
              {:else}<span class="hint">{T('brak pasującej warstwy')}</span>{/each}
            </div>
          </fieldset>
        {:else if k.type === 'raster'}
          <label class="field">
            <span>{p.label}</span>
            <select value={values[p.name] ?? ''} onchange={(e) => set(p, e.currentTarget.value || undefined)}>
              {#if !values[p.name] || p.optional}<option value="">{p.optional ? T('bez') : rasterChoices().length ? T('wybierz') : T('brak rastra w projekcie')}</option>{/if}
              {#each rasterChoices() as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
            </select>
          </label>
        {:else if k.type === 'rasters'}
          {@const on = texts(p.name)}
          {@const all = rasterChoices()}
          <!-- Kalkulator nazywa rastry literami; gdzie indziej kolejność mówi, który wygrywa. -->
          {@const mark = (i: number) => (tool.name === 'kalkulator_rastrow' ? `${String.fromCharCode(65 + i)} = ` : on.length > 1 ? `${i + 1}. ` : '')}
          {@render checks(p, all.map((l): [string, string] => [l.id, on.includes(l.id) ? mark(on.indexOf(l.id)) + l.name : l.name]))}
          {#if all.length > 1 && !all.every((l) => on.includes(l.id))}
            <button type="button" class="mini" onclick={() => set(p, [...on, ...all.map((l) => l.id).filter((id) => !on.includes(id))])}>{T('Zaznacz wszystkie')}</button>
          {/if}
        {:else if k.type === 'choice'}
          <label class="field">
            <span>{p.label}</span>
            <select value={values[p.name]} onchange={(e) => set(p, e.currentTarget.value)}>
              {#each k.options as [v, l] (v)}<option value={v}>{l}</option>{/each}
            </select>
          </label>
        {:else if k.type === 'choices'}
          {@render checks(p, k.options)}
        {:else if k.type === 'bool'}
          <label class="chk"><input type="checkbox" checked={!!values[p.name]} onchange={(e) => set(p, e.currentTarget.checked)} /> {p.label}</label>
        {:else if k.type === 'field' || k.type === 'fields'}
          {@const from = ref(k.of)}
          {#await from ? fieldsOf(from, k.numeric) : [] then fields}
            {#if k.type === 'fields'}
              {@render checks(p, fields.map((f): [string, string] => [f, f]))}
            {:else}
              <label class="field">
                <span>{p.label}</span>
                <select value={values[p.name] ?? ''} onchange={(e) => set(p, e.currentTarget.value || undefined)}>
                  <option value="">{p.optional ? T('bez') : T('wybierz')}</option>
                  {#each fields as f (f)}<option value={f}>{f}</option>{/each}
                </select>
              </label>
            {/if}
          {/await}
        {:else if k.type === 'crs'}
          <div class="field">
            <label for="tool-{p.name}">{p.label}</label>
            <div class="pair">
              <input id="tool-{p.name}" inputmode="numeric" placeholder={T('kod EPSG, np. 2178')} value={String(values[p.name] ?? '')} oninput={(e) => set(p, e.currentTarget.value)} />
              <button type="button" class="mini" onclick={() => (crsFor = p)}>{T('Wybierz…')}</button>
            </div>
          </div>
        {:else if k.type === 'expr' && ref(k.of) && ref(k.of)!.layer !== POINTS && findLayer(ref(k.of)!.layer)}
          <div class="field">
            <span>{p.label}</span>
            <ExprInput live layer={findLayer(ref(k.of)!.layer)!} cls={ref(k.of)!.cls} label={p.label} value={String(values[p.name] ?? '')} onchange={(v) => set(p, v)} />
          </div>
        {:else if k.type === 'sql'}
          {@const names = sqlNames(refs(k.of).map(nameOf))}
          <label class="field">
            <span>{p.label}</span>
            <textarea rows="4" spellcheck="false" placeholder={`SELECT * FROM ${names[0] ?? '…'} WHERE …`} value={String(values[p.name] ?? '')} oninput={(e) => set(p, e.currentTarget.value)}></textarea>
          </label>
          {#each refs(k.of) as r, i (keyOf(r))}
            {#await fieldsOf(r, false) then fields}
              <p class="hint"><code>{names[i]}</code>: {fields.join(', ')}</p>
            {/await}
          {/each}
        {:else}
          <label class="field">
            <span>{p.label}</span>
            <input inputmode={k.type === 'number' ? 'decimal' : undefined} value={String(values[p.name] ?? '')} oninput={(e) => set(p, e.currentTarget.value)} />
          </label>
        {/if}
        {#if p.help}<p class="hint">{p.help}</p>{/if}
        {#if p === main && choices.length > 1}
          <label class="chk"><input type="checkbox" checked={!!batch} onchange={(e) => setBatch(e.currentTarget.checked ? choices.map((c) => c.key) : null)} /> {T('Osobno dla kilku warstw')}</label>
        {/if}
      {/each}

      {#if error}<p class="error" role="alert">{error}</p>{/if}
      {#if done}
        <div class="card done" role="status">
          <strong>{T('Gotowe: {0}', done.result)}</strong>
          <span class="hint">{[done.count === undefined ? '' : T('obiektów: {0}', done.count.toLocaleString(LOCALE)), time(done.ms)].filter(Boolean).join(', ')}</span>
          {#each done.notes as n (n)}<span class="hint">{n}</span>{/each}
          <button type="button" class="mini" onclick={() => show(done!)}>{T('Pokaż warstwę')}</button>
        </div>
      {/if}
      {#if summed}
        <div class="card done" role="status">
          <strong>{T('Gotowe warstwy: {0}', summed.ok.length)}</strong>
          {#each summed.ok as e (e.id)}
            <button type="button" class="mini" onclick={() => show(e)}>{e.result}{e.count === undefined ? '' : ` (${e.count.toLocaleString(LOCALE)})`}</button>
          {/each}
          {#each summed.bad as b (b.name)}<span class="error">{b.name}: {b.error}</span>{/each}
        </div>
      {/if}
      <div class="actions start">
        <button class="primary" type="submit" disabled={!!running.tool || !!step || !!missing} title={missing ? T('Brakuje: {0}', missing.label) : undefined}>
          {running.tool || step ? [step, running.stage].filter(Boolean).join(', ') || T('liczę…') : T('Wykonaj')}
        </button>
        {#if running.abort || step}<button
            type="button"
            onclick={() => {
              stopped = true
              running.abort?.abort()
            }}>{T('Przerwij')}</button
          >{/if}
      </div>
    </form>
  {:else if picked.tool === 'model' && models.draft}
    <ModelEditor
      model={models.draft}
      onclose={() => (picked.tool = '')}
      onsaved={(m) => {
        delete forms[`model:${m.id}`]
        picked.tool = `model:${m.id}`
        notify(T('Zapisano model „{0}”.', m.title))
      }}
    />
  {:else if picked.tool === 'historia'}
    <div class="head">
      <button class="mini" onclick={() => (picked.tool = '')}><Icon name="chevronLeft" size={14} /> {T('Wszystkie')}</button>
      <h3>{T('Historia')}</h3>
      {#if picking}
        <button class="mini" onclick={() => (picking = null)}>{T('Anuluj')}</button>
      {:else if history.list.length}
        {#if history.list.some(usable)}<button class="mini" onclick={() => (picking = [])}>{T('Utwórz model')}</button>{/if}
        <button class="mini" onclick={() => forget()}>{T('Wyczyść')}</button>
      {/if}
    </div>
    {#if picking}
      <p class="hint">{T('Zaznacz kroki modelu. Wykonają się od najstarszego, a warstwa zrobiona w jednym kroku przejdzie do następnego.')}</p>
      <div class="actions start"><button class="primary" disabled={!picking.length} onclick={makeModel}>{T('Dalej ({0})', picking.length)}</button></div>
    {/if}
    <ul class="log">
      {#each history.list as e (e.id)}
        <li class:bad={!!e.error}>
          <div>
            {#if picking && usable(e)}
              <label class="chk"><input type="checkbox" checked={picking.includes(e.id)} onchange={() => (picking = toggled(picking!, e.id))} /> <strong>{findTool(e.tool)?.title}</strong></label>
            {:else}<strong>{e.title ?? findTool(e.tool)?.title ?? e.tool}</strong>{/if}
            <span class="hint">{new Date(e.at).toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'short' })}{e.error ? '' : `, ${time(e.ms)}`}</span>
          </div>
          <span class="hint">{e.inputs.join(', ')}</span>
          {#if summary(e)}<span class="hint">{summary(e)}</span>{/if}
          {#if e.error}<span class="error">{e.error}</span>
          {:else}<span>→ {e.result}{e.count === undefined ? '' : ` (${e.count.toLocaleString(LOCALE)})`}</span>{/if}
          <div class="row">
            <button class="mini" disabled={!!running.tool || !findTool(e.tool)} onclick={() => again(e)}>{T('Ponów')}</button>
            <button class="mini" disabled={!findTool(e.tool)} onclick={() => reuse(e)}>{T('Zmień parametry')}</button>
            {#if !e.error}<button class="mini" onclick={() => show(e)}>{T('Pokaż warstwę')}</button>{/if}
            <button class="mini" title={T('Usuń z historii')} aria-label={T('Usuń z historii')} onclick={() => forget(e.id)}><Icon name="x" size={14} /></button>
          </div>
        </li>
      {:else}<li class="hint">{T('Nie wykonano jeszcze żadnej analizy.')}</li>{/each}
    </ul>
  {:else}
    <div class="head">
      <input type="search" placeholder={T('Szukaj narzędzia')} aria-label={T('Szukaj narzędzia')} bind:value={query} />
      <button class="mini" onclick={() => (picked.tool = 'historia')}><Icon name="clock" size={14} /> {T('Historia')}</button>
    </div>
    {#each groups as g (g.name)}
      <section>
        <h3>{g.name}</h3>
        {#each g.tools as t (t.name)}
          <button class="item" onclick={() => (picked.tool = t.name)}><strong><Icon name={toolIcon(t.name) ?? 'sliders'} size={16} /> {t.title}</strong><span class="hint">{t.about}</span></button>
        {/each}
      </section>
    {:else}<p class="hint">{T('Nie ma takiego narzędzia.')}</p>{/each}
    <div class="row">
      <button
        class="mini"
        onclick={async () => {
          const m = await importModel()
          if (m) picked.tool = `model:${m.id}`
        }}>{T('Wczytaj model z pliku')}</button
      >
    </div>
  {/if}
</div>
<CrsPicker
  open={!!crsFor}
  onpick={(code) => {
    if (crsFor) set(crsFor, code.replace(/^EPSG:/i, ''))
    crsFor = null
  }}
  onclose={() => (crsFor = null)}
/>

<style>
  .analysis,
  form,
  section {
    display: grid;
    gap: 10px;
    align-content: start;
  }
  section {
    gap: 6px;
  }
  h3 {
    margin: 0;
    font-size: 0.95rem;
  }
  section h3 {
    font-size: 0.8rem;
    color: var(--ink-soft);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .head h3,
  .head input {
    flex: 1;
    min-width: 0;
  }
  .head .mini,
  .row .mini {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .hint {
    margin: 0;
    font-size: 0.78rem;
    color: var(--ink-soft);
  }
  .field {
    display: grid;
    gap: 3px;
    min-width: 0;
    margin: 0;
    padding: 0;
    border: none;
    font-size: 0.85rem;
  }
  .field legend {
    padding: 0;
    margin-bottom: 3px;
  }
  .pair {
    display: flex;
    gap: 6px;
  }
  .pair input {
    flex: 1;
    min-width: 0;
  }
  .checks {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
    gap: 4px 10px;
    max-height: 11rem;
    overflow: auto;
    padding: 6px 8px;
    border: 1px solid var(--field-edge);
    border-radius: 10px;
  }
  .chk {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.85rem;
    overflow-wrap: anywhere;
  }
  .chk input {
    flex: none;
    width: auto;
  }
  textarea {
    font-family: ui-monospace, monospace;
    font-size: 0.82rem;
    resize: vertical;
  }
  .item {
    white-space: normal;
    display: grid;
    gap: 2px;
    padding: 8px 12px;
    text-align: left;
    border-radius: 12px;
    font-weight: 400;
  }
  .done {
    display: grid;
    gap: 4px;
    justify-items: start;
    padding: 10px 12px;
  }
  .log {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .log li {
    display: grid;
    gap: 3px;
    padding: 8px 12px;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
    font-size: 0.85rem;
    overflow-wrap: anywhere;
  }
  .log li > div:first-child {
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }
  .log .bad {
    border-color: var(--danger, #dc2626);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 4px;
  }
</style>
