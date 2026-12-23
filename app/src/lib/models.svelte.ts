// Modele: kilka narzędzi po kolei zapisane jako jedno. Powstają z historii analiz; ten sam plik `.json`
// wykonuje wiersz poleceń i serwer MCP. Liczy je `pikieta-tools` (`model.rs`), tu jest tylko opis.
import { openText, saveText, type FileType } from './files.svelte'
import { coreText, T } from './i18n'
import { notify } from './project.svelte'
import type { Entry, Kind, LayerRef, Param, Tool } from './tools.svelte'
import registry from './tools.json'

export interface Link {
  param?: string
  step?: number
}
export interface Step {
  tool: string
  /** Stała, `Link` albo lista `Link` (kilka warstw). */
  values: Record<string, unknown>
  /** Nazwy warstw w zapytaniu SQL. */
  names?: string[]
}
export interface Model {
  id: string
  format: 'pikieta-model'
  version: 1
  title: string
  about: string
  params: Param[]
  steps: Step[]
}

const RAW = registry as unknown as Tool[]
const rawTool = (name: string) => RAW.find((t) => t.name === name)
const isData = (k: Kind) => ['layer', 'layers', 'raster', 'rasters'].includes(k.type)
export const isLink = (v: unknown): v is Link => !!v && typeof v === 'object' && !Array.isArray(v) && ('param' in v || 'step' in v)

const FILE: FileType = { name: T('Model Pikiety'), extensions: ['json'], mime: 'application/json' }
const KEY = 'pikieta.models.v1'

function stored(): Model[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown[]
    return list.map(clean).filter((m) => !!m)
  } catch {
    return []
  }
}

/** Model z obcego pliku albo ze starszego zapisu: tylko znane narzędzia i pola. Dokładnie sprawdza go Rust. */
function clean(v: unknown): Model | null {
  const m = v as Model
  if (m?.format !== 'pikieta-model' || m.version !== 1 || !Array.isArray(m.steps) || !Array.isArray(m.params) || !m.steps.length) return null
  if (!m.steps.every((s) => rawTool(s?.tool) && s.values && typeof s.values === 'object')) return null
  if (!m.params.every((p) => typeof p?.name === 'string' && typeof p.label === 'string' && typeof p.kind?.type === 'string')) return null
  return {
    id: typeof m.id === 'string' ? m.id : newId(),
    format: 'pikieta-model',
    version: 1,
    title: String(m.title ?? '') || T('Model'),
    about: String(m.about ?? ''),
    params: m.params,
    steps: m.steps,
  }
}
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** `draft`: model otwarty w edytorze. */
export const models = $state<{ list: Model[]; draft: Model | null }>({ list: stored(), draft: null })

function save(): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(models.list))
    return true
  } catch {
    notify(T('Brak miejsca na zapis modelu. Zapisz go do pliku.'), 'error')
    return false
  }
}

/** Model jako narzędzie: ten sam formularz, ta sama historia. */
export function modelTool(m: Model): Tool {
  return {
    name: `model:${m.id}`,
    group: T('Moje modele'),
    title: m.title,
    about: m.about || m.steps.map((s) => coreText(rawTool(s.tool)?.title ?? s.tool)).join(' → '),
    output: rawTool(m.steps[m.steps.length - 1].tool)?.output ?? 'vector',
    params: m.params.map((p) => ({
      ...p,
      label: coreText(p.label),
      help: p.help && coreText(p.help),
      kind: 'options' in p.kind ? { ...p.kind, options: p.kind.options.map(([v, l]): [string, string] => [v, coreText(l)]) } : p.kind,
    })),
    model: m,
  }
}
export const modelTools = () => models.list.map(modelTool)

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'dane'
/** Nazwy zajęte przez wiersz poleceń. */
const RESERVED = ['wynik', 'uklad', 'nadpisz']
function free(params: Param[], name: string): string {
  let out = name
  for (let k = 2; RESERVED.includes(out) || params.some((p) => p.name === out); k++) out = `${name}_${k}`
  return out
}

/**
 * Model z wpisów historii, od najstarszego. Warstwa, którą zrobił wcześniejszy z nich, staje się połączeniem
 * kroków, a pozostałe są danymi do podania. Reszta parametrów to stałe.
 */
export function fromHistory(entries: Entry[]): Model {
  const m: Model = { id: newId(), format: 'pikieta-model', version: 1, title: T('Mój model'), about: '', params: [], steps: [] }
  const made = new Map<string, number>()
  const given = new Map<string, Param>()
  for (const e of [...entries].sort((a, b) => a.at - b.at)) {
    const tool = rawTool(e.tool)
    if (!tool) continue
    const step: Step = { tool: e.tool, values: {} }
    let input = 0
    for (const p of tool.params) {
      const v = e.values[p.name]
      if (!isData(p.kind)) {
        if (v !== undefined && v !== null && v !== '') step.values[p.name] = v
        continue
      }
      const raster = p.kind.type === 'raster' || p.kind.type === 'rasters'
      const links = (Array.isArray(v) ? v : v ? [v] : []).map((x: LayerRef | string): Link => {
        const name = e.inputs[input++] ?? p.label
        const key = typeof x === 'string' ? `r:${x}` : `g:${x.layer}`
        const from = made.get(key)
        if (from) return { step: from }
        const full = typeof x === 'string' ? key : `${key}\n${x.cls}`
        const shape = p.kind.type === 'layer' ? p.kind.shape : 'any'
        let q = given.get(full)
        if (!q) {
          q = { name: free(m.params, slug(name.replace(/\.\w+$/, ''))), label: name, kind: raster ? { type: 'raster' } : { type: 'layer', shape }, default: null, optional: false }
          given.set(full, q)
          m.params.push(q)
        } else if (q.kind.type === 'layer' && q.kind.shape === 'any') q.kind = { type: 'layer', shape }
        return { param: q.name }
      })
      if (links.length) step.values[p.name] = p.kind.type === 'layers' || p.kind.type === 'rasters' ? links : links[0]
      if (p.kind.type === 'layers') step.names = [...e.inputs]
    }
    m.steps.push(step)
    if (e.layer) made.set(e.layer, m.steps.length)
  }
  return m
}

/** Stałe kroku, które można zamienić na pytanie przy uruchomieniu. */
export function settings(step: Step): Param[] {
  return (rawTool(step.tool)?.params ?? []).filter((p) => !isData(p.kind) && step.values[p.name] !== undefined)
}
export const stepTitle = (step: Step) => coreText(rawTool(step.tool)?.title ?? step.tool)

/** Zamienia stałą na parametr modelu. */
export function expose(m: Model, i: number, p: Param) {
  const step = m.steps[i]
  let kind = p.kind
  if ('of' in kind) {
    // Lista pól jest znana tylko dla danych podawanych przez użytkownika.
    const from = step.values[kind.of]
    kind = isLink(from) && from.param ? { ...kind, of: from.param } : { type: 'text' }
  }
  const same = m.params.some((q) => q.label === coreText(p.label))
  const v = step.values[p.name]
  const q: Param = {
    name: free(m.params, p.name),
    label: same ? T('{0}, krok {1}', coreText(p.label), i + 1) : coreText(p.label),
    kind,
    default: Array.isArray(v) && kind.type === 'text' ? v.join(', ') : v,
    optional: p.optional,
    ...(p.help ? { help: p.help } : {}),
  }
  m.params.push(q)
  step.values[p.name] = { param: q.name }
}
/** Zamienia parametr z powrotem na stałą. */
export function fix(m: Model, i: number, p: Param) {
  const link = m.steps[i].values[p.name] as Link
  const q = m.params.find((x) => x.name === link.param)
  m.steps[i].values[p.name] = q?.default
  m.params = m.params.filter((x) => x !== q)
}

export function keepModel(m: Model): boolean {
  const copy = $state.snapshot(m) as Model
  const at = models.list.findIndex((x) => x.id === m.id)
  if (at < 0) models.list.push(copy)
  else models.list[at] = copy
  return save()
}
export function removeModel(id: string) {
  models.list = models.list.filter((m) => m.id !== id)
  save()
}

export async function exportModel(m: Model) {
  const { id: _, ...file } = $state.snapshot(m) as Model
  const name = await saveText(`${slug(m.title)}.json`, JSON.stringify(file, null, 1), FILE)
  if (name) notify(T('Zapisano model {0}.', name))
}
export async function importModel(): Promise<Model | null> {
  const file = await openText(FILE)
  if (!file) return null
  let m: Model | null = null
  try {
    m = clean(JSON.parse(file.text))
  } catch {
    // Komunikat niżej.
  }
  if (!m) {
    notify(T('{0}: to nie jest model Pikiety albo używa narzędzi, których ta wersja nie ma.', file.name), 'error')
    return null
  }
  m.id = newId()
  keepModel(m)
  return m
}
