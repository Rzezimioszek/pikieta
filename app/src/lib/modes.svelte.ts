// Tryby pracy na mapie (wskazywanie, rysowanie, pomiar, edycja): jeden opis dla podpowiedzi na mapie
// i dla telefonu, na którym na czas trybu panel się chowa, a klawisze zastępują przyciski.
import { T } from './i18n'
import { cad, editing, stopEditing } from './geomedit.svelte'
import { gugik } from './pl/gugik.svelte'
import { eziudp } from './pl/eziudp.svelte'
import { shapeTool } from './layers.svelte'
import { rasterTools } from './rastertools.svelte'
import { measure } from './measure.svelte'
import { placing, stopPlacing } from './placing.svelte'
import { coordPick } from './coordpick.svelte'
import { locate } from './pl/locate.svelte'
import { pin } from './portals.svelte'
import { mapDraw } from './mapdraw.svelte'
import { field } from './field.svelte'
import { labelMove } from './labelmove.svelte'
import { scanMap } from './scanmap.svelte'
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
  if (coordPick.on) return { text: T('{0} miejsce: jego współrzędne trafią do schowka', tap ? T('Dotknij') : T('Kliknij')), done: T('Anuluj') }
  if (placing.pair) return { text: T('{0} punkt warstwy {1}, który odpowiada punktowi {2}', tap ? T('Dotknij') : T('Kliknij'), placing.layer?.name ?? '', placing.pair.id || '?'), done: T('Anuluj') }
  if (mapDraw.now) return { text: mapDraw.now.text, vertices: mapDraw.now.kind !== 'Point', done: T('Anuluj') }
  if (labelMove.on) return { text: tap ? T('Przeciągnij etykietę w nowe miejsce') : T('Przeciągnij etykietę w nowe miejsce; Alt+klik przywraca automatyczne'), done: T('Gotowe') }
  if (scanMap.picking) return { text: T('{0} na mapie miejsce punktu {1} ze skanu', tap ? T('Dotknij') : T('Kliknij'), scanMap.number), done: T('Anuluj') }
  if (picker.fill) return { text: T('{0} na mapie: {1}', tap ? T('Dotknij punktu') : T('Kliknij punkt'), picker.label), done: T('Gotowe') }
  if (ui.addByClick) return { text: T('{0}, żeby dodać punkt {1}', tap ? T('Dotknij mapy') : T('Kliknij na mapie'), nextId()), done: T('Gotowe') }
  if (editing.draw && cad.op) return { text: T('Kliknij obiekt do zmiany'), done: T('Anuluj') }
  if (editing.draw) {
    const point = editing.draw === 'Point'
    return {
      text: editing.split ? T('Narysuj linię podziału przez obiekt, od granicy do granicy (dwuklik kończy)') : point ? T('Nowy obiekt: {0} miejsce', tap ? T('dotknij') : T('kliknij')) : tap ? T('Nowy obiekt: dotykaj kolejnych wierzchołków') : T('Narysuj nowy obiekt (dwuklik kończy); przyciąganie do punktów i wierzchołków'),
      vertices: !point,
      done: T('Anuluj'),
    }
  }
  if (editing.start)
    return {
      text: tap
        ? T('Przeciągnij wierzchołek albo krawędź (nowy wierzchołek)')
        : T('Edycja geometrii: przeciągnij wierzchołek albo krawędź (nowy wierzchołek), Alt+klik usuwa; Ctrl+Z cofa'),
      removal: true,
      done: T('Gotowe'),
    }
  if (measure.kind) {
    const what = measure.kind === 'area' ? T('wieloboku') : T('łamanej')
    return { text: tap ? T('Pomiar: dotykaj wierzchołków {0}', what) : T('Klikaj wierzchołki {0}, dwuklik kończy, Shift dokłada pomiar', what), vertices: true, done: tap ? T('Zamknij') : T('Gotowe') }
  }
  if (rasterTools.drawMask)
    return shapeTool.kind === 'box'
      ? { text: T('Maska rastra {0}: {1} dwa przeciwległe rogi', rasterTools.drawMask.name, tap ? T('dotknij') : T('kliknij')), done: T('Anuluj') }
      : { text: tap ? T('Maska rastra {0}: dotykaj wierzchołków', rasterTools.drawMask.name) : T('Maska rastra {0}: klikaj wierzchołki, dwuklik kończy', rasterTools.drawMask.name), vertices: true, done: T('Anuluj') }
  if (rasterTools.pickColor) return { text: T('{0} na rastrze {1} kolor, który ma być przezroczysty', tap ? T('Dotknij') : T('Kliknij'), rasterTools.pickColor.name), done: T('Anuluj') }
  if (shapeTool.kind)
    return shapeTool.kind === 'polygon'
      ? { text: tap ? T('Zaznaczanie: dotykaj wierzchołków obszaru') : T('Zaznaczanie obszarem: klikaj wierzchołki, dwuklik kończy'), vertices: true, done: T('Anuluj') }
      : { text: T('Zaznaczanie: {0} {1}', tap ? T('dotknij') : T('kliknij'), shapeTool.kind === 'box' ? T('dwa przeciwległe rogi') : T('środek, a potem brzeg okręgu')), done: T('Anuluj') }
  if (gugik.drawing) return { text: T('Przeciągnij {0}po mapie, żeby zaznaczyć obszar pobierania', tap ? 'palcem ' : ''), done: T('Anuluj') }
  if (pin.active) return { text: T('{0} miejsce, które otworzyć w portalu (przeciągnięcie wskazuje kierunek)', tap ? T('Dotknij') : T('Kliknij')), done: T('Anuluj') }
  if (locate.picking) return { text: T('{0} miejsce na mapie: co tu jest?', tap ? T('Dotknij') : T('Kliknij')), done: T('Anuluj') }
  if (eziudp.picking) return { text: T('{0} miejsce na mapie: gmina i powiat', tap ? T('Dotknij') : T('Kliknij')), done: T('Anuluj') }
  if (field.on) return { text: T('Zbieranie obiektów w terenie'), done: T('Zakończ') }
  return null
}

/** Czy tryb zajmuje mapę: na telefonie panel się wtedy chowa. Samo pole punktu jeszcze nie, bo numer można wpisać. */
export const mapBusy = () => !!currentMode() && (!picker.fill || phone.picking || !!placing.pair || !!scanMap.picking)

/** Kończy wszystkie tryby (Esc, przycisk na pasku). */
export function stopModes() {
  picker.fill = null
  phone.picking = false
  coordPick.on = false
  ui.addByClick = false
  pin.active = false
  stopPlacing()
  scanMap.picking = null
  mapDraw.now = null
  labelMove.on = false
  field.on = false
  eziudp.picking = false
  locate.picking = false
  gugik.drawing = false
  measure.kind = null
  shapeTool.kind = null
  rasterTools.drawMask = null
  rasterTools.pickColor = null
  if (editing.layer) stopEditing()
}
