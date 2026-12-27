// Rozpoznanie układu z rozmiaru okna i rodzaju wskaźnika. Bez stanu programu, więc da się sprawdzić w teście.

/** Telefon: wąskie okno, telefon trzymany poziomo albo tablet trzymany pionowo (trzy kolumny się tam nie mieszczą). */
export const isPhone = (w: number, h: number, coarse: boolean) => w <= 700 || (coarse && (h <= 500 || (w <= 1100 && h > w)))
/** Telefon trzymany poziomo: panel z lewej strony. */
export const isLandscape = (w: number, h: number, coarse: boolean) => coarse && h <= 500 && w >= 560

/** Mniejsza różnica wysokości to pasek przeglądarki, a nie klawiatura. */
const KEYBOARD = 120

export interface Size {
  w: number
  h: number
}

/**
 * Rozmiar okna bez klawiatury ekranowej. Klawiatura skraca okno, a zmiana układu usunęłaby pole, w którym się
 * pisze, i klawiatura od razu by się schowała. Dlatego skrócenie okna w czasie pisania się nie liczy, dopóki
 * wysokość nie wróci; `screenH` zastępuje wysokość po obrocie z otwartą klawiaturą.
 */
export function withoutKeyboard(first: Size) {
  let now = first
  let covered = false
  return (size: Size, typing: boolean, screenH: number): Size => {
    if (size.w !== now.w) {
      covered = typing || covered
      now = covered ? { w: size.w, h: Math.max(size.h, screenH - KEYBOARD) } : size
    } else if ((typing || covered) && size.h < now.h - KEYBOARD) covered = true
    else {
      covered = false
      now = size
    }
    return now
  }
}
