// Wzory wydruków do polskich opracowań. To punkt wyjścia do uzupełnienia: pola tabelki trzeba sprawdzić
// z wymaganiami ośrodka i rodzajem pracy.
import { T } from '../i18n'
import { newId, parts, type Template } from '../print/layout'

const { text, map, table, legend, plain } = parts

const place = (): [string, string][] => [
  [T('Województwo'), ''],
  [T('Powiat'), ''],
  [T('Jednostka ewidencyjna'), ''],
  [T('Obręb'), ''],
]

export const TEMPLATES: Template[] = [
  {
    id: 'mdcp',
    name: T('Mapa do celów projektowych'),
    about: T('Mapa z krzyżami siatki co 10 cm i tabelką: położenie, układy, identyfikator zgłoszenia, wykonawca'),
    make(w, h) {
      const [m, foot] = [10, 42]
      return [
        text({ x: m, y: 8, w: w - 2 * m, h: 8 }, T('Mapa do celów projektowych'), 14, true, 'center'),
        map({ x: m, y: 18, w: w - 2 * m, h: h - 18 - foot - 14 }),
        plain('scalebar', { x: m, y: h - foot - 11, w: 62, h: 9 }),
        plain('north', { x: w - m - 18, y: 26, w: 10, h: 16 }),
        table({ x: m, y: h - foot + 1, w: w - 2 * m, h: foot - 10 }, 4, [
          ...place(),
          [T('Numery działek'), ''],
          [T('Skala'), '{skala}'],
          [T('Układ współrzędnych'), '{uklad}'],
          [T('Układ wysokości'), 'PL-EVRF2007-NH'],
          [T('Identyfikator zgłoszenia pracy'), ''],
          [T('Wykonawca'), ''],
          [T('Kierownik prac, nr uprawnień'), ''],
          [T('Data i podpis'), '{data}'],
        ]),
        text({ x: m, y: h - 7, w: w - 2 * m, h: 4 }, '{zrodla}', 6),
      ]
    },
  },
  {
    id: 'dzialka',
    name: T('Karta działki'),
    about: T('Jeden arkusz na działkę: mapa, numer i pola z warstwy. Ustaw serię „osobny arkusz dla każdego obiektu”'),
    make: (w, h) => [
      text({ x: 15, y: 12, w: w - 30, h: 9 }, T('Działka {0}', '{nazwa}'), 16, true),
      map({ x: 15, y: 24, w: w - 30, h: h - 24 - 58 }),
      plain('scalebar', { x: 15, y: h - 54, w: 62, h: 9 }),
      plain('north', { x: w - 32, y: 32, w: 9, h: 15 }),
      table({ x: 15, y: h - 40, w: w - 30, h: 24 }, 3, [
        [T('Działka'), '{nazwa}'],
        [T('Skala'), '{skala}'],
        [T('Układ współrzędnych'), '{uklad}'],
        [T('Jednostka ewidencyjna'), ''],
        [T('Obręb'), ''],
        [T('Data'), '{data}'],
      ]),
      text({ x: 15, y: h - 12, w: w - 30, h: 4 }, '{zrodla}', 6.5),
    ],
  },
  {
    id: 'szkic',
    name: T('Szkic tyczenia'),
    about: T('Mapa z punktami i wykaz współrzędnych obok'),
    make(w, h) {
      const wide = w > h
      const box = wide ? { x: w - 10 - w * 0.36, y: 20, w: w * 0.36, h: h - 54 } : { x: 10, y: h * 0.6, w: w - 20, h: h * 0.4 - 36 }
      const area = wide ? { x: 10, y: 20, w: w * 0.64 - 24, h: h - 54 } : { x: 10, y: 20, w: w - 20, h: h * 0.6 - 34 }
      return [
        text({ x: 10, y: 9, w: w - 20, h: 8 }, T('Szkic tyczenia'), 14, true),
        map(area),
        plain('scalebar', { x: 10, y: area.y + area.h + 2, w: 62, h: 9 }),
        plain('north', { x: area.x + area.w - 17, y: area.y + 8, w: 9, h: 15 }),
        { type: 'points', id: newId(), ...box, size: 7.5, columns: 1, selected: false },
        table({ x: 10, y: h - 21, w: w - 20, h: 13 }, wide ? 6 : 3, [
          [T('Obiekt'), '{projekt}'],
          [T('Układ współrzędnych'), '{uklad}'],
          [T('Skala'), '{skala}'],
          [T('Wykonał'), ''],
          [T('Data'), '{data}'],
          [T('Podpis'), ''],
        ]),
      ]
    },
  },
  {
    id: 'ewidencja',
    name: T('Mapa ewidencyjna'),
    about: T('Mapa z legendą i położeniem: województwo, powiat, jednostka, obręb'),
    make: (w, h) => [
      text({ x: 10, y: 8, w: w - 20, h: 8 }, T('Mapa ewidencyjna'), 14, true),
      map({ x: 10, y: 18, w: w - 20, h: h - 18 - 58 }),
      plain('north', { x: w - 27, y: 26, w: 9, h: 15 }),
      legend({ x: 10, y: h - 53, w: (w - 20) * 0.45, h: 42 }, 2),
      plain('scalebar', { x: 10 + (w - 20) * 0.5, y: h - 54, w: 62, h: 9 }),
      table({ x: 10 + (w - 20) * 0.5, y: h - 41, w: (w - 20) * 0.5, h: 30 }, 2, [...place(), [T('Skala'), '{skala}'], [T('Układ współrzędnych'), '{uklad}']]),
      text({ x: 10, y: h - 8, w: w - 20, h: 4 }, '{zrodla}', 6),
    ],
  },
]
