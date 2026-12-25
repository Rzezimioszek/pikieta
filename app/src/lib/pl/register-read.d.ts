// Typy `register-read.js` dla testów (program sprawdza sam plik przez JSDoc).
export type Entry = [kind: string, group: string, name: string, url: string]
export const CATALOGS: readonly (readonly [string, string])[]
export const LIST_URL: (name: string) => string
export const unique: (list: Entry[]) => Entry[]
export function readCatalog(root: unknown, kind: string): Entry[]
