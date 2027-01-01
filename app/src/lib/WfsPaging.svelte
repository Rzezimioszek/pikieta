<script lang="ts">
  // Stronicowanie zapytań WFS i OGC API Features: przy dodawaniu usługi i w ustawieniach warstwy.
  import { T } from './i18n'

  let { kind, paging = $bindable(), page = $bindable(), limit = $bindable(), timeout = $bindable(), most }: { kind: string; paging: boolean; page: number; /** Najwięcej obiektów na mapie i czas oczekiwania [s]; puste: bez ograniczenia. */ limit?: number; timeout?: number; /** Limit serwera z opisu usługi. */ most?: number } = $props()

  function resize(el: HTMLInputElement) {
    const n = Math.round(Number(el.value))
    if (n >= 10 && n <= 100_000) page = n
    el.value = String(page)
  }
  /** Puste pole albo zero: bez ograniczenia. */
  function optional(el: HTMLInputElement, most: number) {
    const n = Math.round(Number(el.value))
    const v = n > 0 ? Math.min(n, most) : undefined
    el.value = v ? String(v) : ''
    return v
  }
</script>

<div class="paging">
  {#if kind === 'wfs'}
    <label title={T('Obiekty przychodzą stronami. Wyłącz, gdy serwer nie obsługuje stronicowania: program zapyta o wszystko naraz, a uciętą odpowiedź pobierze mniejszymi polami.')}>
      <input type="checkbox" bind:checked={paging} />
      {T('Stronicowanie')}
    </label>
  {/if}
  {#if paging || kind !== 'wfs'}
    <label>
      {T('Obiektów na stronie')}
      <input type="number" min="10" max="100000" step="10" value={page} onchange={(e) => resize(e.currentTarget)} />
    </label>
    {#if most}<span class="hint">{T('Serwer oddaje najwyżej {0} naraz.', most)}</span>{/if}
  {/if}
  <label title={T('Najwięcej obiektów na mapie. Puste: tyle, ile zmieści się w pamięci.')}>
    {T('Limit obiektów')}
    <input type="number" min="1" step="1000" placeholder={T('bez limitu')} value={limit ?? ''} onchange={(e) => (limit = optional(e.currentTarget, 10_000_000))} />
  </label>
  <label title={T('Po tym czasie zapytanie bez odpowiedzi jest przerywane. Puste: tyle, ile pozwala sieć.')}>
    {T('Czas oczekiwania [s]')}
    <input type="number" min="1" step="10" placeholder={T('bez limitu')} value={timeout ?? ''} onchange={(e) => (timeout = optional(e.currentTarget, 3600))} />
  </label>
</div>

<style>
  .paging,
  label {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
  }
  label {
    gap: 6px;
  }
  input[type='number'] {
    width: 6.5rem;
    padding: 3px 6px;
  }
  .hint {
    color: var(--ink-soft);
    font-size: 0.78rem;
  }
</style>
