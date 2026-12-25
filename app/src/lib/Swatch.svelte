<script lang="ts">
  // Próbka symbolu do legendy: wielobok, linia albo punkt.
  import { hatchPath, tickPath } from './patterns'
  import type { MapSymbol } from './style'

  let { symbol, kind = 3, size = 18 }: { symbol: MapSymbol; kind?: number; size?: number } = $props()
  const fill = $derived(symbol.fill ?? 'none')
  const stroke = $derived(symbol.stroke ?? 'none')
  const w = $derived(symbol.ground && kind !== 1 ? 2 : Math.min(4, symbol.width))
  const dash = $derived(symbol.pattern?.length ? symbol.pattern.map((v) => Math.min(7, v * 0.7)).join(' ') : { solid: undefined, dash: '5 3', dot: '1.5 2.5', dashdot: '5 2 1.5 2' }[symbol.dash])
  const ticks = $derived(symbol.ticks ? { ...symbol.ticks, length: Math.min(6, symbol.ticks.length) } : null)
  const r = $derived(Math.min(7.5, Math.max(2, symbol.ground ? 5 : symbol.size / 2)))
</script>

<svg width={size} height={size} viewBox="0 0 18 18" aria-hidden="true">
  <g {fill} fill-opacity={symbol.fillOpacity} {stroke} stroke-opacity={symbol.strokeOpacity} stroke-width={w} stroke-dasharray={kind === 1 ? undefined : dash}>
    {#if kind === 2}
      {#if symbol.casing || ticks}
        {#if symbol.casing}<path d="M1 9h16" fill="none" stroke={symbol.casing.color} stroke-width={Math.min(9, w + 2 * symbol.casing.width)} stroke-dasharray="none" />{/if}
        <path d="M1 9h16" fill="none" />
        {#if ticks}<path d={tickPath(ticks, 1, 9, 16, 0.7)} fill="none" stroke-width={Math.min(2, ticks.width)} stroke-dasharray="none" />{/if}
      {:else}<path d="M1.5 13 7 6l4 5 5.5-7" fill="none" />{/if}
    {:else if kind === 1 && symbol.image}
      {#await import('./symbolart') then m}
        <image href={m.artUrl(symbol.image, symbol.fill, symbol.stroke) ?? ''} x="0.5" y="0.5" width="17" height="17" />
      {/await}
    {:else if kind === 1}
      {#if symbol.shape === 'square'}<rect x={9 - r * 0.88} y={9 - r * 0.88} width={r * 1.76} height={r * 1.76} />
      {:else if symbol.shape === 'diamond'}<path d="M9 {9 - r}L{9 + r} 9 9 {9 + r} {9 - r} 9z" />
      {:else if symbol.shape === 'triangle'}<path d="M9 {9 - r}L{9 + r} {9 + r * 0.7} {9 - r} {9 + r * 0.7}z" />
      {:else if symbol.shape === 'cross'}<path d="M9 {9 - r}V{9 + r}M{9 - r} 9H{9 + r}" />
      {:else if symbol.shape === 'x'}<path d="M{9 - r * 0.7} {9 - r * 0.7}L{9 + r * 0.7} {9 + r * 0.7}M{9 + r * 0.7} {9 - r * 0.7}L{9 - r * 0.7} {9 + r * 0.7}" />
      {:else}<circle cx="9" cy="9" {r} />{/if}
    {:else}
      {#if symbol.hatch}
        <rect x="2" y="3" width="14" height="12" rx="1" stroke="none" />
        <path d={hatchPath(symbol.hatch, 2, 3, 14, 12, 0.6)} fill="none" stroke={symbol.hatch.color} stroke-width={Math.min(2, symbol.hatch.width)} stroke-linecap={symbol.hatch.kind === 'dots' ? 'round' : 'butt'} stroke-dasharray="none" />
        <rect x="2" y="3" width="14" height="12" rx="1" fill="none" />
      {:else}<rect x="2" y="3" width="14" height="12" rx="1" />{/if}
    {/if}
  </g>
</svg>

<style>
  svg {
    flex: none;
  }
</style>
