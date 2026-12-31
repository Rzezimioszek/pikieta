// Ograniczenia zależne od miejsca: strona i telefon mają mało pamięci, wersja na komputer nie.
import { isTauri } from '@tauri-apps/api/core'

const desktop = isTauri() && !/Android|iPhone|iPad/i.test(navigator.userAgent)
export const limit = (web: number, pc: number) => (desktop ? pc : web)

/** Tyle obiektów da się zaznaczyć jednym poleceniem. */
export const MAX_SELECT = limit(50_000, 500_000)
