// Zdjęcia przy obiektach: pomniejszone kopie w pamięci programu. Pole obiektu trzyma nazwę kopii
// (`IMG_0001_1a2b3c4d.jpg`): część po podkreśleniu to skrót treści, więc dwa różne zdjęcia o tej samej
// nazwie się nie pomylą, a to samo wczytane drugi raz nie zajmie miejsca.
import { T } from './i18n'

const NAME = /_[0-9a-f]{8}\.jpg$/
export const isPhoto = (value: string) => NAME.test(value)

function db(): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    const r = indexedDB.open('pikieta-zdjecia', 1)
    r.onupgradeneeded = () => r.result.createObjectStore('zdjecia')
    r.onsuccess = () => ok(r.result)
    r.onerror = () => no(r.error)
  })
}
async function run<R>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<R>): Promise<R> {
  const d = await db()
  try {
    return await new Promise<R>((ok, no) => {
      const t = d.transaction('zdjecia', mode)
      const r = work(t.objectStore('zdjecia'))
      t.oncomplete = () => ok(r.result)
      t.onerror = t.onabort = () => no(t.error ?? new Error('IndexedDB'))
    })
  } finally {
    d.close()
  }
}
export const readPhoto = (name: string) => run('readonly', (s) => s.get(name) as IDBRequest<Blob | undefined>)

/** Zapisuje kopię odebraną w paczce; nazwa zawiera skrót treści, więc ta sama nazwa to to samo zdjęcie. */
export async function putPhoto(name: string, b: Blob) {
  if (isPhoto(name) && !(await run('readonly', (s) => s.getKey(name)))) await run('readwrite', (s) => s.put(b, name))
}

/** Zdjęcie pomniejszone do 2000 px: czytelne, a sto zdjęć mieści się w pamięci przeglądarki. */
export async function shrink(file: Blob): Promise<Blob> {
  const img = await createImageBitmap(file)
  const k = Math.min(1, 2000 / Math.max(img.width, img.height))
  const c = document.createElement('canvas')
  c.width = Math.round(img.width * k)
  c.height = Math.round(img.height * k)
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  img.close()
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error(T('Nie udało się odczytać zdjęcia.')))), 'image/jpeg', 0.85))
}

/** Zapisuje kopię i zwraca jej nazwę do pola obiektu. */
export async function keepPhoto(name: string, file: Blob): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))
  const key = `${name.replace(/\.[^.]+$/, '')}_${[...hash.subarray(0, 4)].map((x) => x.toString(16).padStart(2, '0')).join('')}.jpg`
  if (!(await run('readonly', (s) => s.getKey(key)))) {
    const small = await shrink(file)
    await run('readwrite', (s) => s.put(small, key))
  }
  return key
}
