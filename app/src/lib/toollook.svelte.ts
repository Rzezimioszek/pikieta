// Ikony i nazwy otwartych narzędzi.
import { T } from './i18n'
import { CALCS, calcTitle } from './calcs'
import type { IconName } from './icons'
import { findCalc, project } from './project.svelte'
import { toolIcon } from './toolicons'

/** Nazwy narzędzi analizy: opisy pobierają się dopiero, gdy któreś jest otwarte. */
class Tools {
  all = $state.raw<typeof import('./tools.svelte') | null>(null)
}
const tools = new Tools()
let asked = false
function named() {
  if (!asked) {
    asked = true
    void import('./tools.svelte').then((m) => (tools.all = m))
  }
  return tools.all
}

/** Ikona i nazwa otwartego narzędzia: na bąbelku i na karcie panelu. */
export function lookOf(key: string): { icon: IconName; label: string; badge?: string } {
  if (key.startsWith('calc:')) {
    const s = findCalc(key.slice(5))
    return s ? { icon: CALCS[s.type].icon, label: calcTitle(s) } : { icon: 'calculator', label: '' }
  }
  if (key.startsWith('tools:')) {
    const name = key.slice(6)
    if (name === '') return { icon: 'gear', label: T('Narzędzia analizy') }
    if (name === 'historia') return { icon: 'clock', label: T('Historia') }
    const t = named()?.findTool(name)
    // Model użytkownika nie ma własnej ikony: odróżniają go litery nazwy.
    const icon = toolIcon(name)
    return { icon: icon ?? 'sliders', label: t?.title ?? T('Narzędzia analizy'), badge: icon ? undefined : t?.title.slice(0, 2) }
  }
  if (key === 'report') return { icon: 'report', label: T('Raport obliczeń'), badge: project.report.length ? String(project.report.length) : undefined }
  if (key === 'net') return { icon: 'pulse', label: T('Debuger usług') }
  if (key === 'locate') return { icon: 'pin', label: T('Lokalizator') }
  if (key === 'scan') return { icon: 'map', label: T('Kalibracja skanu') }
  if (key === 'gps') return { icon: 'pin', label: T('Pozycja GPS') }
  if (key === 'section') return { icon: 'mountain', label: T('Przekrój') }
  if (key === 'cloud') return { icon: 'dots', label: T('Chmura punktów GUGiK') }
  if (key === 'sheets') return { icon: 'grid', label: T('Godła arkuszy') }
  if (key === 'compare') return { icon: 'split', label: T('Porównanie map') }
  if (key === 'scripts') return { icon: 'code', label: T('Skrypty') }
  if (key === 'offline') return { icon: 'save', label: T('Mapa offline') }
  if (key === 'notes') return { icon: 'leader', label: T('Adnotacje') }
  if (key === 'download') return { icon: 'download', label: T('Pobierz dane GUGiK') }
  return { icon: 'search', label: T('Usługi powiatów i gmin') }
}
