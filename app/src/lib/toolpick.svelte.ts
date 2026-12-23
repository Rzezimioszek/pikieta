// Wybór narzędzia analizy. Osobno od `tools.svelte.ts`, żeby strona startowa nie pobierała opisów narzędzi.
import { showTools, swapBubble, ui } from './project.svelte'

class Picked {
  /** Otwarte narzędzie; pusty tekst: lista, `historia`: wykonane analizy. */
  get tool() {
    return ui.active?.kind === 'tools' ? (ui.active.tool ?? '') : ''
  }
  /** Przejście w tym samym oknie: z listy do narzędzia i z powrotem. */
  set tool(name: string) {
    if (ui.active?.kind !== 'tools') return
    swapBubble(`tools:${this.tool}`, `tools:${name}`)
    ui.active = { kind: 'tools', tool: name }
  }
}
export const picked = new Picked()

export const openTool = (name: string) => showTools(name)
