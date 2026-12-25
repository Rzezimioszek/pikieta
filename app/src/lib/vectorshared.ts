import { LOCALE, T } from './i18n'
// Stałe i teksty warstw wektorowych potrzebne przy starcie. Sam moduł warstw (`vectorlayers.ts`,
// z WebGL i formatami WFS/GML z OpenLayers) ładuje się dopiero przy pierwszej takiej warstwie.

/** Obiekty są pobierane dopiero od tej skali (m na piksel, ok. 1:150 000). */
export const VECTOR_MAX_RES = 40

/** Układy, w których EPSG podaje najpierw północ. */
export const NORTH_FIRST = ['EPSG:2176', 'EPSG:2177', 'EPSG:2178', 'EPSG:2179', 'EPSG:2180', 'EPSG:4326', 'EPSG:4258']

const plural = (n: number) =>
  n === 1 ? T('obiekt') : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? T('obiekty') : T('obiektów')
export const countText = (n: number) => `${n.toLocaleString(LOCALE)} ${plural(n)}`
