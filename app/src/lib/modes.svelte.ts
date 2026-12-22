// Tryby pracy na mapie (wskazywanie, rysowanie, pomiar, edycja): jeden opis dla podpowiedzi na mapie
// i dla telefonu, na którym na czas trybu panel się chowa, a klawisze zastępują przyciski.
import { editing, stopEditing } from './geomedit.svelte'
import { gugik } from './gugik.svelte'
import { eziudp } from './eziudp.svelte'
import { shapeTool } from './layers.svelte'
import { measure } from './measure.svelte'
import { pin } from './portals.svelte'
import { env, nextId, phone, picker, ui } from './project.svelte'

export interface Mode {
  text: string
  /** Wielowierzchołkowe rysowanie: przyciski „Cofnij punkt” i „Zakończ”. */
  vertices?: boolean
  /** Edycja wierzchołków: przełącznik usuwania. */
  removal?: boolean
  /** Napis przycisku kończącego tryb. */
  done: string
}

export function currentMode(): Mode | null {
  const tap = env.touch || env.phone
  if (picker.fill) return { text: `${tap ? 'Dotknij punktu' : 'Kliknij punkt'} na mapie: ${picker.label}`, done: 'Gotowe' }
  if (ui.addByClick) return { text: `${tap ? 'Dotknij mapy' : 'Kliknij na mapie'}, żeby dodać punkt ${nextId()}`, done: 'Gotowe' }
  if (editing.draw) {
    const point = editing.draw === 'Point'
    return {
      text: point ? `Nowy obiekt: ${tap ? 'dotknij' : 'kliknij'} miejsce` : tap ? 'Nowy obiekt: dotykaj kolejnych wierzchołków' : 'Narysuj nowy obiekt (dwuklik kończy); przyciąganie do punktów i wierzchołków',
      vertices: !point,
      done: 'Anuluj',
    }
  }
  if (editing.start)
    return {
      text: tap
        ? 'Przeciągnij wierzchołek albo krawędź (nowy wierzchołek)'
        : 'Edycja geometrii: przeciągnij wierzchołek albo krawędź (nowy wierzchołek), Alt+klik usuwa; Ctrl+Z cofa',
      removal: true,
      done: 'Gotowe',
    }
  if (measure.kind) {
    const what = measure.kind === 'area' ? 'wieloboku' : 'łamanej'
    return { text: tap ? `Pomiar: dotykaj wierzchołków ${what}` : `Klikaj wierzchołki ${what}, dwuklik kończy, Shift dokłada pomiar`, vertices: true, done: tap ? 'Zamknij' : 'Gotowe' }
  }
  if (shapeTool.kind)
    return shapeTool.kind === 'polygon'
      ? { text: tap ? 'Zaznaczanie: dotykaj wierzchołków obszaru' : 'Zaznaczanie obszarem: klikaj wierzchołki, dwuklik kończy', vertices: true, done: 'Anuluj' }
      : { text: `Zaznaczanie: ${tap ? 'dotknij' : 'kliknij'} ${shapeTool.kind === 'box' ? 'dwa przeciwległe rogi' : 'środek, a potem brzeg okręgu'}`, done: 'Anuluj' }
  if (gugik.drawing) return { text: `Przeciągnij ${tap ? 'palcem ' : ''}po mapie, żeby zaznaczyć obszar pobierania`, done: 'Anuluj' }
  if (pin.active) return { text: `${tap ? 'Dotknij' : 'Kliknij'} miejsce, które otworzyć w portalu (przeciągnięcie wskazuje kierunek)`, done: 'Anuluj' }
  if (eziudp.picking) return { text: `${tap ? 'Dotknij' : 'Kliknij'} miejsce na mapie: gmina i powiat`, done: 'Anuluj' }
  return null
}

/** Czy tryb zajmuje mapę: na telefonie panel się wtedy chowa. Samo pole punktu jeszcze nie, bo numer można wpisać. */
export const mapBusy = () => !!currentMode() && (!picker.fill || phone.picking)

/** Kończy wszystkie tryby (Esc, przycisk na pasku). */
export function stopModes() {
  picker.fill = null
  phone.picking = false
  ui.addByClick = false
  pin.active = false
  eziudp.picking = false
  gugik.drawing = false
  measure.kind = null
  shapeTool.kind = null
  if (editing.layer) stopEditing()
}
