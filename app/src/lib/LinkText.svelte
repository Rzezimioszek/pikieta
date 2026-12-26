<script lang="ts">
  // Tekst, w którym adresy stron są odnośnikami.
  import { followLink } from './portals.svelte'
  import { webParts } from './weblinks'

  let { text }: { text: string } = $props()
</script>

{#each webParts(text) as p, i (i)}{#if p.href}<a href={p.href} target="_blank" rel="noopener noreferrer" onclick={(e) => followLink(e, p.href!)}>{p.text}</a>{:else}{p.text}{/if}{/each}

<style>
  a {
    color: var(--accent);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
</style>
