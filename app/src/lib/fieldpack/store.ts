// Pamięć paczek: na telefonie oryginał otwartej paczki (bez map), na komputerze to, co już przyjęto z terenu.
const STORE = 'paczki'
function run<R>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<R>): Promise<R> {
  return new Promise((ok, no) => {
    const r = indexedDB.open('pikieta-paczki', 1)
    r.onupgradeneeded = () => r.result.createObjectStore(STORE)
    r.onerror = () => no(r.error)
    r.onsuccess = () => {
      const db = r.result
      const t = db.transaction(STORE, mode)
      const q = work(t.objectStore(STORE))
      t.oncomplete = () => (db.close(), ok(q.result))
      t.onerror = t.onabort = () => (db.close(), no(t.error ?? new Error('IndexedDB')))
    }
  })
}
export const put = (key: string, value: unknown) => run('readwrite', (s) => s.put(value, key))
export const get = <R>(key: string) => run('readonly', (s) => s.get(key) as IDBRequest<R | undefined>)
export const drop = (key: string) => run('readwrite', (s) => s.delete(key))
