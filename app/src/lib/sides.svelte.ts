// Pliki towarzyszące Shapefile i MapInfo w przeglądarce. Strona widzi tylko pliki wskazane przez użytkownika,
// więc gdy brakuje np. DBF, pyta o folder i sama wybiera z niego pliki o tej samej nazwie.
import type { NamedFile } from './gml-engine'

const ext = (name: string) => name.split('.').pop()?.toLowerCase() ?? ''
export const stem = (name: string) => name.replace(/\.[^.\\/]+$/, '').toLowerCase()

/** Plik główny: bez którego towarzyszącego nie ma atrybutów (albo nic się nie wczyta) i co jeszcze go uzupełnia. */
const SETS: Record<string, { need: string; all: string[] }> = {
  shp: { need: 'dbf', all: ['dbf', 'prj', 'cpg', 'shx'] },
  tab: { need: 'dat', all: ['dat', 'map', 'id'] },
  mif: { need: 'mid', all: ['mid'] },
}

export interface Lacking {
  name: string
  /** Najważniejszy brakujący plik, np. `dzialki.dbf`. */
  need: string
}

/** Pliki główne, przy których nie wskazano najważniejszego pliku towarzyszącego. */
export function lacking(names: string[]): Lacking[] {
  const have = new Set(names.map((n) => `${stem(n)}.${ext(n)}`))
  return names.flatMap((name) => {
    const set = SETS[ext(name)]
    return set && !have.has(`${stem(name)}.${set.need}`) ? [{ name, need: `${name.replace(/\.[^.]+$/, '')}.${set.need}` }] : []
  })
}

/** Czy plik uzupełnia któryś z podanych plików głównych. */
export const belongs = (file: string, list: Lacking[]) => list.some((l) => stem(l.name) === stem(file) && SETS[ext(l.name)].all.includes(ext(file)))

/** Okno z prośbą o pliki (otwarte, gdy nie `null`); `done(null)` rezygnuje z wczytania. */
export const sidesDraft = new (class {
  draft = $state.raw<{ list: Lacking[]; done: (files: NamedFile[] | null) => void } | null>(null)
})()

export function askSides(list: Lacking[]): Promise<NamedFile[] | null> {
  sidesDraft.draft?.done(null)
  return new Promise((resolve) => {
    const draft = {
      list,
      done: (files: NamedFile[] | null) => {
        if (sidesDraft.draft === draft) sidesDraft.draft = null
        resolve(files)
      },
    }
    sidesDraft.draft = draft
  })
}

type Dir = { values(): AsyncIterable<{ kind: string; name: string; getFile(): Promise<File> }> }
type Picker = (o: { id: string; mode: 'read' }) => Promise<Dir>
const picker = () => (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker

/** Czy przeglądarka pozwala wskazać folder. */
export const canPickFolder = () => !!picker() || 'webkitdirectory' in HTMLInputElement.prototype

/** Pasujące pliki z wskazanego folderu (bez podfolderów); `null`, gdy użytkownik zrezygnował. */
export async function fromFolder(list: Lacking[]): Promise<NamedFile[] | null> {
  const show = picker()
  if (!show) {
    const files = await choose((i) => (i.webkitdirectory = true))
    // Ta droga oddaje też podfoldery: w ścieżce „folder/plik” jest wtedy więcej ukośników.
    return files && matching(files.filter((f) => f.webkitRelativePath.split('/').length <= 2), list)
  }
  let dir: Dir
  try {
    dir = await show.call(window, { id: 'warstwy', mode: 'read' })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return null
    throw e
  }
  const out: NamedFile[] = []
  for await (const h of dir.values()) if (h.kind === 'file' && belongs(h.name, list)) out.push({ name: h.name, file: await h.getFile() })
  return out
}

/** Pasujące pliki wskazane pojedynczo. */
export async function fromFiles(list: Lacking[]): Promise<NamedFile[] | null> {
  const files = await choose((i) => {
    i.multiple = true
    i.accept = [...new Set(list.flatMap((l) => SETS[ext(l.name)].all))].map((e) => `.${e}`).join(',')
  })
  return files && matching(files, list)
}

const matching = (files: File[], list: Lacking[]): NamedFile[] => files.filter((f) => belongs(f.name, list)).map((file) => ({ name: file.name, file }))

function choose(set: (i: HTMLInputElement) => void): Promise<File[] | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    set(input)
    input.onchange = () => resolve([...(input.files ?? [])])
    input.oncancel = () => resolve(null)
    input.click()
  })
}
