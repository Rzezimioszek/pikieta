<script lang="ts">
  // Pasek trwającego pobierania: część całości, gdy ją znamy, a inaczej ile już przyszło, jak szybko i od kiedy.
  import { LOCALE, T } from './i18n'
  import type { Transfer } from './progress.svelte'

  let { transfer, label = '' }: { transfer: Transfer; label?: string } = $props()

  let now = $state(Date.now())
  $effect(() => {
    if (!transfer.started) return
    now = Date.now()
    const t = setInterval(() => (now = Date.now()), 500)
    return () => clearInterval(t)
  })
  /** Pasek bywa poniżej widocznej części panelu: pokazuje się na początku i gdy serwer zacznie odpowiadać. */
  const waiting = $derived(transfer.got === null)
  function show(el: HTMLElement) {
    void waiting
    const t = setTimeout(() => el.scrollIntoView({ block: 'nearest' }), 60)
    return () => clearTimeout(t)
  }
  const num = (v: number, digits = 1) => v.toLocaleString(LOCALE, { maximumFractionDigits: digits })
  const seconds = $derived(Math.max(0, Math.floor((now - transfer.started) / 1000)))
  const clock = $derived(`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`)
  const bytes = $derived(transfer.before + (transfer.got ?? 0))
  const part = $derived(transfer.items ? (transfer.items.of ? transfer.items.done / transfer.items.of : null) : transfer.total ? (transfer.got ?? 0) / transfer.total : null)
  const text = $derived.by(() => {
    if (!bytes && transfer.got === null) return T('Czekam na odpowiedź serwera')
    const mb = num(bytes / 1e6)
    const size = transfer.total && !transfer.items ? T('{0} z {1} MB', mb, num(transfer.total / 1e6)) : `${mb} MB`
    return seconds > 1 && bytes ? `${size} · ${num(bytes / 1e6 / seconds)} MB/s` : size
  })
</script>

{#if transfer.started}
  <div class="transfer" {@attach show}>
    <progress max="1" value={part ?? undefined} aria-label={label || T('Postęp pobierania')}></progress>
    <p><span>{part === null ? '' : `${Math.min(100, Math.floor(part * 100))}% · `}{text}</span><span class="clock" title={T('Czas od początku pobierania')}>{clock}</span></p>
    {#if transfer.got === null && !transfer.before && seconds >= 10}
      <p>{T('Serwer przygotowuje dane. Przy dużym obszarze może to potrwać kilka minut.')}</p>
    {/if}
  </div>
{/if}

<style>
  .transfer {
    display: grid;
    gap: 4px;
    scroll-margin-block: 8px;
  }
  progress {
    width: 100%;
    height: 8px;
    accent-color: var(--accent);
  }
  p {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    margin: 0;
    font-size: 0.8rem;
    color: var(--ink-soft);
    font-variant-numeric: tabular-nums;
  }
  .clock {
    flex: none;
  }
</style>
