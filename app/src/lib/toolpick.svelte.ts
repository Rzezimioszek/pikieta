// Wybór narzędzia analizy. Osobno od `tools.svelte.ts`, żeby strona startowa nie pobierała opisów narzędzi.
import { isWide, showTools, swapBubble, ui } from './project.svelte'

class Picked {
  /** Otwarte narzędzie; pusty tekst: lista, `historia`: wykonane analizy. */
  get tool() {
    return ui.active?.kind === 'tools' ? (ui.active.tool ?? '') : ''
  }
  /** Przejście w tym samym oknie: z listy do narzędzia i z powrotem. */
  set tool(name: string) {
    if (ui.active?.kind !== 'tools') return
    const [from, to] = [`tools:${this.tool}`, `tools:${name}`]
    // To samo okno: poszerzone zostaje poszerzone.
    if (isWide(from) !== isWide(to)) ui.wide = { ...ui.wide, [to]: isWide(from) }
    swapBubble(from, to)
    ui.active = { kind: 'tools', tool: name }
  }
}
export const picked = new Picked()

/** Wartości, z którymi ma się otworzyć formularz narzędzia (np. warstwa, z której je wywołano). */
export const preset = new (class {
  now = $state.raw<{ tool: string; values: Record<string, unknown> } | null>(null)
})()

export function openTool(name: string, values?: Record<string, unknown>) {
  if (values) preset.now = { tool: name, values }
  showTools(name)
}
