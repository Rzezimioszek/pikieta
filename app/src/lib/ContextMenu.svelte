<script lang="ts">
  // Menu podręczne w warstwie nad stroną. Zamyka je kliknięcie obok, Esc, przewijanie i zmiana rozmiaru okna.
  import Icon from './Icon.svelte'
  import { contextMenu, type MenuItem } from './menu.svelte'

  const now = $derived(contextMenu.now!)
  let box = $state<HTMLElement>()
  const close = () => (contextMenu.now = null)

  /** Ręczne zamykanie: zwykłe okienko (`auto`) znikałoby od puszczenia przycisku albo palca, który je otworzył. */
  function show(el: HTMLElement) {
    const { x, y } = now
    el.showPopover()
    const m = el.getBoundingClientRect()
    el.style.left = `${Math.max(6, x + m.width > innerWidth - 6 ? x - m.width : x)}px`
    el.style.top = `${Math.max(6, Math.min(y, innerHeight - 6 - m.height))}px`
    const before = document.activeElement as HTMLElement | null
    el.focus({ preventScroll: true })
    return () => el.contains(document.activeElement) && before?.focus({ preventScroll: true })
  }
  function pick(it: MenuItem) {
    close()
    it.run()
  }
  function key(e: KeyboardEvent) {
    const list = [...box!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    const i = list.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'Escape' || e.key === 'Tab') close()
    else if (e.key === 'ArrowDown') list[(i + 1) % list.length]?.focus()
    else if (e.key === 'ArrowUp') list[i <= 0 ? list.length - 1 : i - 1]?.focus()
    else if (e.key === 'Home') list[0]?.focus()
    else if (e.key === 'End') list.at(-1)?.focus()
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  const outside = (e: Event) => !box?.contains(e.target as Node) && close()
</script>

<svelte:window onpointerdowncapture={outside} onwheelcapture={outside} onresize={close} onblur={close} />

{#key now}
  <div class="menu" popover="manual" role="menu" tabindex="-1" aria-label={now.title || undefined} bind:this={box} onkeydown={key} oncontextmenu={(e) => e.preventDefault()} {@attach show}>
    {#if now.title}<p title={now.title}>{now.title}</p>{/if}
    {#each now.items as it, i (i)}
      {#if it}
        <button role="menuitem" tabindex="-1" class:danger={it.danger} disabled={it.disabled} onclick={() => pick(it)}>
          <span class="ic">{#if it.icon}<Icon name={it.icon} size={17} />{/if}</span><span>{it.label}</span>{#if it.more}<Icon name="chevronRight" size={14} />{/if}
        </button>
      {:else}<hr />{/if}
    {/each}
  </div>
{/key}

<style>
  .menu {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 5px;
    min-width: 200px;
    max-width: min(340px, calc(100vw - 12px));
    max-height: calc(100vh - 12px);
    overflow: auto;
    border-radius: 13px;
    border: 1px solid var(--field-edge);
    background: var(--menu-bg);
    color: var(--ink);
    box-shadow: 0 10px 30px rgb(15 23 42 / 0.28);
    outline: none;
    -webkit-user-select: none;
    user-select: none;
  }
  p {
    margin: 0;
    padding: 4px 10px 6px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.74rem;
    font-variant-numeric: tabular-nums;
    color: var(--ink-soft);
  }
  button {
    display: flex;
    align-items: center;
    gap: 9px;
    width: 100%;
    min-height: 32px;
    padding: 4px 10px;
    border: none;
    border-radius: 9px;
    background: none;
    font-size: 0.84rem;
    font-weight: 500;
    text-align: left;
    white-space: normal;
  }
  button > span:nth-child(2) {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  button:is(:hover, :focus-visible):not(:disabled) {
    background: var(--field-bg);
  }
  .ic {
    display: grid;
    width: 17px;
    color: var(--accent);
  }
  .danger,
  .danger .ic {
    color: var(--danger);
  }
  hr {
    margin: 4px 8px;
    border: none;
    border-top: 1px solid var(--field-edge);
  }
  :global(:is(html.phone, html.touch)) button {
    min-height: 42px;
  }
</style>
