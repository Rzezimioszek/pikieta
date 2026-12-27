// Zapisane adresy usług („Moje usługi”): lista na tym urządzeniu, przenoszona plikiem.
import { cleanAddress, isSame, listText, readList, type SavedAddress } from './addresslist'
import { openText, saveText } from './files.svelte'
import { T } from './i18n'
import { notify, ui } from './project.svelte'

const FILE = { name: T('Lista usług'), extensions: ['json'], mime: 'application/json' }
const newId = () => `a-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

export const savedAs = (url: string, kind: string) => {
  const c = cleanAddress(url)
  return c ? ui.addresses.find((a) => isSame(a, c.url, kind)) : undefined
}

/** Zapisuje adres (bez hasła); ten sam już zapisany zostaje, zmieniają się tylko podane pola. */
export function saveAddress(a: { url: string; kind: string; name: string; group?: string; note?: string }, id?: string): SavedAddress | null {
  const c = cleanAddress(a.url)
  if (!c) {
    notify(T('To nie jest poprawny adres (np. https://…).'), 'error')
    return null
  }
  const old = ui.addresses.find((x) => (id ? x.id === id : isSame(x, c.url, a.kind)))
  const next = { url: c.url, kind: a.kind, name: a.name.trim() || new URL(c.url.replace(/[{}]/g, '')).hostname, group: a.group?.trim() ?? old?.group ?? '', note: a.note?.trim() ?? old?.note ?? '' }
  if (old) Object.assign(old, next)
  else ui.addresses.push({ id: newId(), ...next })
  if (c.secret) notify(T('Adres zapisany bez użytkownika i hasła. Pikieta nie przechowuje haseł na tej liście.'))
  else if (c.key) notify(T('Adres zawiera klucz dostępu: zapisał się razem z nim i trafi też do pliku z listą.'))
  return old ?? ui.addresses[ui.addresses.length - 1]
}

export const forgetAddress = (id: string) => void (ui.addresses = ui.addresses.filter((a) => a.id !== id))

export async function exportAddresses() {
  const name = await saveText('uslugi.json', listText($state.snapshot(ui.addresses) as SavedAddress[]), FILE)
  if (name) notify(T('Zapisano {0} adresów.', ui.addresses.length))
}

export async function importAddresses() {
  const f = await openText({ name: T('Lista usług albo połączenia z QGIS'), extensions: ['json', 'xml', 'txt', 'csv'], mime: '' })
  if (!f) return
  const list = readList(f.text, (t) => {
    const doc = new DOMParser().parseFromString(t, 'text/xml')
    return doc.querySelector('parsererror') ? null : doc
  })
  if (!list) return notify(T('{0}: nie ma w nim listy usług. Wczytasz listę z Pikiety, połączenia z QGIS (XML) albo adresy w wierszach.', f.name), 'error')
  let [added, had, bad] = [0, 0, 0]
  for (const a of list) {
    const c = cleanAddress(a.url)
    if (!c) bad++
    else if (ui.addresses.some((x) => isSame(x, c.url, a.kind))) had++
    else {
      ui.addresses.push({ ...a, id: newId(), url: c.url, name: a.name || new URL(c.url.replace(/[{}]/g, '')).hostname })
      added++
    }
  }
  notify([T('Dodano adresów: {0}', added), ...(had ? [T('już były: {0}', had)] : []), ...(bad ? [T('pominięte błędne: {0}', bad)] : [])].join(', ') + '.')
}
