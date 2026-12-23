// Wybór narzędzia analizy. Osobno od `tools.svelte.ts`, żeby strona startowa nie pobierała opisów narzędzi.
import { showTools } from './project.svelte'

/** Otwarte narzędzie; pusty tekst: lista, `historia`: wykonane analizy. */
export const picked = $state({ tool: '' })

export function openTool(name: string) {
  picked.tool = name
  showTools()
}
