<script lang="ts">
  // Pole wyrażenia: sprawdzane w trakcie pisania, z listą pól i funkcji oraz wynikiem dla pierwszego obiektu.
  import { coreText, T } from './i18n'
  import { epsgOf } from './crs'
  import { engine } from './gml-engine'
  import type { GmlLayer } from './gml.svelte'
  import { project } from './project.svelte'

  interface Props {
    layer: Pick<GmlLayer, 'doc' | 'status' | 'attrRev'> & { lookRev?: number }
    cls: string
    value: string
    label: string
    placeholder?: string
    onchange: (value: string) => void
    /** Wynik sprawdzenia: `true`, gdy wyrażenie da się policzyć. */
    onvalid?: (ok: boolean) => void
    /** Puste wyrażenie jest dozwolone (filtr). */
    optional?: boolean
    /** Oddaje tekst w trakcie pisania, a nie po wyjściu z pola. */
    live?: boolean
  }
  let { layer, cls, value, label, placeholder = '', onchange, onvalid, optional = false, live = false }: Props = $props()

  const FUNCTIONS = [
    'round(|, 2)', 'coalesce(|, \'\')', 'if(|, , )', 'concat(|)', 'upper(|)', 'lower(|)', 'length(|)', 'left(|, 3)', 'right(|, 3)', 'substr(|, 1, 3)',
    'replace(|, \'\', \'\')', 'to_int(|)', 'to_real(|)', 'format_number(|, 2)', 'abs(|)', 'min(|, )', 'max(|, )', 'CASE WHEN | THEN  ELSE  END',
    'sin(radians(|))', 'cos(radians(|))', 'tan(radians(|))', 'atan2(|, )', 'degrees(|)', 'radians(|)',
    '$area', '$length', '$perimeter', '$azimuth', '$x', '$y', '$id',
  ]

  let fields = $state.raw<string[]>([])
  $effect(() => {
    void layer.attrRev
    void layer.lookRev
    if (layer.status !== 'ready' || !layer.doc) return
    let stale = false
    engine.fields(layer.doc, cls).then((f) => !stale && (fields = f.keys), () => {})
    return () => (stale = true)
  })

  // svelte-ignore state_referenced_locally
  let text = $state(value)
  $effect(() => {
    text = value
  })
  let area = $state<HTMLTextAreaElement>()
  let result = $state.raw<{ error: string; sample: string | null; missing: string[] }>({ error: '', sample: null, missing: [] })

  $effect(() => {
    const t = text.trim()
    void layer.attrRev
    if (!t) {
      result = { error: '', sample: null, missing: [] }
      onvalid?.(optional)
      return
    }
    let stale = false
    const timer = setTimeout(() => {
      engine.check(layer.doc, cls, t, epsgOf(project.crs)).then(
        (r) => {
          if (stale) return
          result = { error: '', sample: r.sample, missing: r.missing }
          onvalid?.(!r.missing.length)
        },
        (e) => {
          if (stale) return
          result = { error: coreText(e instanceof Error ? e.message : String(e)), sample: null, missing: [] }
          onvalid?.(false)
        },
      )
    }, 250)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  })

  /** Wstawia tekst w miejscu kursora; `|` to miejsce kursora po wstawieniu. */
  function insert(piece: string) {
    if (!area) return
    const [a, b] = [area.selectionStart, area.selectionEnd]
    const at = piece.indexOf('|')
    const picked = text.slice(a, b)
    const put = at < 0 ? piece : piece.replace('|', picked)
    text = text.slice(0, a) + put + text.slice(b)
    const caret = a + (at < 0 ? put.length : at + picked.length)
    commit()
    requestAnimationFrame(() => {
      area?.focus()
      area?.setSelectionRange(caret, caret)
    })
  }
  function commit() {
    if (text !== value) onchange(text)
  }
</script>

<div class="expr">
  <textarea
    bind:this={area}
    bind:value={text}
    rows={text.length > 60 ? 3 : 1}
    aria-label={label}
    {placeholder}
    spellcheck="false"
    class:bad={!!result.error || result.missing.length > 0}
    onblur={commit}
    oninput={() => live && commit()}
    onkeydown={(e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        commit()
      }
    }}
  ></textarea>
  <div class="row">
    <select aria-label={T('Wstaw pole')} value="" onchange={(e) => (insert(`"${e.currentTarget.value.replace(/"/g, '""')}"`), (e.currentTarget.value = ''))}>
      <option value="">{T('Pole')}…</option>
      {#each fields as f (f)}<option value={f}>{f}</option>{/each}
    </select>
    <select aria-label={T('Wstaw funkcję')} value="" onchange={(e) => (insert(e.currentTarget.value), (e.currentTarget.value = ''))}>
      <option value="">{T('Funkcja')}…</option>
      {#each FUNCTIONS as f (f)}<option value={f}>{f.replace('|', '')}</option>{/each}
    </select>
    {#if result.error}<span class="msg err" role="status">{result.error}</span>
    {:else if result.missing.length}<span class="msg err" role="status">{T('Nie ma pola: {0}', result.missing.join(', '))}</span>
    {:else if result.sample !== null}<span class="msg" title={T('Wynik dla pierwszego obiektu')}>= {result.sample === '' ? T('brak wartości') : result.sample}</span>{/if}
  </div>
</div>

<style>
  .expr {
    display: grid;
    gap: 4px;
    min-width: 0;
  }
  textarea {
    width: 100%;
    resize: vertical;
    font-family: ui-monospace, Consolas, monospace;
    font-size: 0.8rem;
    line-height: 1.35;
    padding: 5px 8px;
    border-radius: 8px;
    border: 1px solid var(--control-edge);
    background: var(--field-bg);
    color: var(--ink);
  }
  textarea.bad {
    border-color: var(--danger);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .row select {
    width: auto;
    max-width: 90px;
    padding: 2px 4px;
    font-size: 0.74rem;
  }
  .msg {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
    font-size: 0.76rem;
    color: var(--ink-soft);
  }
  .err {
    color: var(--danger);
  }
</style>
