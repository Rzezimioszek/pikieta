// Rodzaje obliczeń: opis, ikona, dane początkowe i automatyczny tytuł sesji.
import { T } from './i18n'
import type { IconName } from './icons'
import type { CalcSession } from './project.svelte'

export type CalcType =
  | 'azimuth'
  | 'polar'
  | 'offset'
  | 'fromOffset'
  | 'distInt'
  | 'lineInt'
  | 'area'
  | 'traverse'
  | 'network'
  | 'levelling'
  | 'tachy'
  | 'stakeout'
  | 'resection'
  | 'angleInt'
  | 'combinedInt'
  | 'construct'
  | 'transform'
  | 'areaAdjust'
  | 'division'
  | 'profile'
  | 'heights'
  | 'repeat'
  | 'hidden'
  | 'fieldbook'
  | 'changes'

export interface AzimuthData {
  rows: { from: string; to: string }[]
}
export interface PolarData {
  station: string
  ref: string
  rows: { id: string; angle: string; dist: string }[]
}
export interface OffsetData {
  a: string
  b: string
  rows: { id: string }[]
}
export interface FromOffsetData {
  a: string
  b: string
  rows: { id: string; along: string; offset: string }[]
}
export interface DistIntData {
  a: string
  b: string
  ra: string
  rb: string
  side: 'left' | 'right'
  id: string
}
export interface LineIntData {
  a: string
  b: string
  c: string
  d: string
  id: string
}
export interface AreaData {
  rows: { id: string }[]
}
export interface ConstructData {
  mode: 'lineCircle' | 'parallel' | 'divide' | 'foot'
  a: string
  b: string
  /** Środek okręgu, punkt rzutowany albo początek prostej przecinającej. */
  c: string
  /** Koniec prostej przecinającej (tryb równoległej). */
  d: string
  /** Promień, odsunięcie, liczba części albo krok [m]. */
  value: string
  side: 'left' | 'right'
  /** Podział: na części albo co krok. */
  divideBy: 'parts' | 'step'
  firstId: string
}
export interface AreaAdjustData {
  total: string
  /** Jednostka zaokrąglenia pól [m²]. */
  unit: '1' | '0.1' | '0.01'
  limit: string
  rows: { name: string; area: string }[]
}
export interface DivisionData {
  mode: 'parallel' | 'point'
  /** Wierzchołki działki w kolejności obejścia. */
  rows: { id: string }[]
  /** Kierunek linii podziału (podział równoległy). */
  a: string
  b: string
  /** Wierzchołek, z którego wychodzą linie podziału. */
  start: string
  split: 'areas' | 'equal'
  /** Pola kolejnych części [m², ewidencyjne]; ostatnia część to reszta. */
  parts: { area: string }[]
  n: string
  firstId: string
}
export interface TransformData {
  method: 'helmert' | 'affine'
  hausbrandt: 'yes' | 'no'
  /** Przedrostek numerów punktów przetransformowanych (np. „T”), żeby nie kolidowały z pierwotnymi. */
  prefix: string
  /** Punkty dostosowania: współrzędne pierwotne i wtórne; puste brane z projektu. */
  /** `skip: '1'` wyłącza punkt z dopasowania (zostaje w tabeli, nadal jest sprawdzany). */
  control: { id: string; xs: string; ys: string; xt: string; yt: string; skip?: string }[]
  rows: { id: string; x: string; y: string }[]
}
export interface CombinedIntData {
  id: string
  /** Błąd średni kąta [cc] i długości [mm]: wagi w wyrównaniu. */
  sigmaAngle: string
  sigmaDist: string
  /** Numer rozwiązania, gdy bez obserwacji nadliczbowych jest ich kilka. */
  pick: number
  rows: { at: string; ref: string; angle: string; dist: string }[]
}
export interface AngleIntData {
  a: string
  b: string
  alpha: string
  beta: string
  side: 'left' | 'right'
  id: string
}
export interface ResectionData {
  id: string
  rows: { id: string; hz: string }[]
}
export interface StakeoutData {
  station: string
  ref: string
  /** Odczyt koła poziomego na nawiązaniu [g]; puste = 0. */
  refReading: string
  /** Długości w terenie (odwrócenie redukcji odwzorowawczej i na elipsoidę). */
  reduce: 'yes' | 'no'
  rows: { id: string }[]
}
export interface TachyData {
  station: string
  /** Wysokość stanowiska; puste: z punktu w projekcie. */
  stationH: string
  instrument: string
  /** Poprawka na krzywiznę Ziemi i refrakcję. */
  curvature: 'yes' | 'no'
  /** Redukcja na elipsoidę i odwzorowawcza. */
  reduce: 'yes' | 'no'
  refs: { id: string; hz: string }[]
  rows: { id: string; code: string; hz: string; v: string; s: string; target: string }[]
}
export interface TraverseData {
  /** Dwustronnie nawiązany, zamknięty albo wiszący. */
  kind: 'connected' | 'closed' | 'open'
  /** Kąty lewe albo prawe. */
  angles: 'left' | 'right'
  back: string
  forward: string
  /** Redukcja odwzorowawcza długości (skala odwzorowania boku). */
  reduce: 'yes' | 'no'
  /** Błąd średni pomiaru kąta [cc] do odchyłki dopuszczalnej; puste: bez sprawdzania. */
  mAngle: string
  /** Dopuszczalna odchyłka względna 1 : N; puste: bez sprawdzania. */
  relLimit: string
  rows: { id: string; angle: string; dist: string }[]
}

export interface NetworkData {
  /** Błędy średnie: kierunek [cc], długość [mm] i [mm/km]. */
  sigmaDir: string
  sigmaDist: string
  ppm: string
  reduce: 'yes' | 'no'
  /** Punkty projektu, które są wyznaczane, a nie stałe. */
  loose: string[]
  /** Obliczenia zapisane przed dodaniem GNSS nie mają pól niżej. */
  gnss?: {
    /** Dokładność wektora bez własnych błędów [mm], [mm/km], mnożnik podanych błędów i błąd pozycji [mm]. */
    mm: string
    ppm: string
    times: string
    pos: string
    /** Odstęp quasi-geoidy od elipsoidy [m]. */
    geoid: string
    fit: boolean
    /** `q`: 3 błędy średnie [m] albo 6 kowariancji [m²]. */
    vectors: { from: string; to: string; dx: string; dy: string; dz: string; q: string; skip?: string }[]
    positions: { id: string; x: string; y: string; mm: string; skip?: string }[]
  }
  /** `skipHz`, `skipDist`: '1' wyłącza obserwację z wyrównania. Puste stanowisko: jak w wierszu wyżej. */
  rows: { st: string; set: string; to: string; hz: string; dist: string; skipHz?: string; skipDist?: string }[]
}
export interface LevellingData {
  /** Błąd średni na kilometr [mm]. */
  sigma: string
  loose: string[]
  rows: { from: string; to: string; dh: string; km: string; skip?: string }[]
}

export interface ProfileData {
  /** Wierzchołki linii profilu (co najmniej dwa punkty). */
  rows: { id: string }[]
  /** Krok próbkowania [m]. */
  step: string
}

export interface HeightsData {
  /** `up`: Kronsztadt 86 → EVRF2007, `down`: odwrotnie. */
  dir: 'up' | 'down'
  /** Puste `h`: wysokość z punktu projektu. */
  rows: { id: string; h: string }[]
}

/** Pomierzony punkt z listy: współrzędne wpisane albo wczytane z pliku. */
export interface MeasuredRow {
  id: string
  x: string
  y: string
  h: string
  code: string
}
export interface RepeatData {
  mode: 'average' | 'compare'
  /** Dopuszczalne odchylenie położenia i wysokości [m]; puste: bez sprawdzania. */
  tol: string
  tolH: string
  /** Porównanie: pary według numeru albo najbliższego położenia w promieniu [m]. */
  by: 'id' | 'place'
  radius: string
  /** Z czym porównać listę: z punktami projektu albo z drugą listą. */
  with: 'project' | 'list'
  rows: MeasuredRow[]
  other: MeasuredRow[]
}

export interface HiddenData {
  mode: 'rod' | 'offset'
  station: string
  /** Tyczka: lustro dalsze `a` i bliższe `b`, odległość `b` od punktu, nominalna odległość luster. */
  rod: { id: string; a: string; b: string; dist: string; ab: string }[]
  /** Mimośród: pomierzony cel i przesunięcia do punktu, patrząc ze stanowiska. */
  offset: { id: string; target: string; along: string; right: string; up: string }[]
}

export interface FieldbookData {
  /** Puste stanowisko, seria i wysokości: jak w wierszu wyżej. */
  rows: { st: string; set: string; hi: string; to: string; hc: string; hz: string; v: string; s: string; code: string }[]
}

export interface ChangesData {
  /** Warstwa ze stanem dotychczasowym albo `source`: plik warstwy `next` przed zmianami. */
  old: string
  next: string
  filter: string
}

export interface CalcInfo {
  label: string
  icon: IconName
  hint: string
  init: () => object
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  title: (data: any) => string
}

const filled = (...v: string[]) => v.every((s) => s.trim() !== '')

export const CALCS: Record<CalcType, CalcInfo> = {
  azimuth: {
    label: T('Azymut i długość'),
    icon: 'azimuth',
    hint: T('Azymuty i długości odcinków, z redukcją na elipsoidę.'),
    init: (): AzimuthData => ({ rows: [{ from: '', to: '' }] }),
    title: (d: AzimuthData) => {
      const rows = d.rows.filter((r) => filled(r.from, r.to))
      if (rows.length === 0) return T('Azymut i długość')
      const first = `${rows[0].from.trim()}→${rows[0].to.trim()}`
      return rows.length === 1 ? T('Azymut {0}', first) : T('Azymuty {0} +{1}', first, rows.length - 1)
    },
  },
  polar: {
    label: T('Metoda biegunowa'),
    icon: 'polar',
    hint: T('Nowe punkty ze stanowiska po kącie od nawiązania i długości.'),
    init: (): PolarData => ({ station: '', ref: '', rows: [{ id: '', angle: '', dist: '' }] }),
    title: (d: PolarData) => (filled(d.station) ? T('Biegunowe ze st. {0}', d.station.trim()) : T('Metoda biegunowa')),
  },
  offset: {
    label: T('Rzutowanie na linię'),
    icon: 'offset',
    hint: T('Miary bieżące i domiary istniejących punktów względem linii.'),
    init: (): OffsetData => ({ a: '', b: '', rows: [{ id: '' }] }),
    title: (d: OffsetData) => (filled(d.a, d.b) ? T('Rzutowanie na {0}–{1}', d.a.trim(), d.b.trim()) : T('Rzutowanie na linię')),
  },
  fromOffset: {
    label: T('Punkty z domiarów'),
    icon: 'fromOffset',
    hint: T('Nowe punkty z miar bieżących i domiarów względem linii.'),
    init: (): FromOffsetData => ({ a: '', b: '', rows: [{ id: '', along: '', offset: '' }] }),
    title: (d: FromOffsetData) => (filled(d.a, d.b) ? T('Domiary od {0}–{1}', d.a.trim(), d.b.trim()) : T('Punkty z domiarów')),
  },
  distInt: {
    label: T('Wcięcie liniowe'),
    icon: 'distInt',
    hint: T('Punkt z długości od dwóch punktów znanych.'),
    init: (): DistIntData => ({ a: '', b: '', ra: '', rb: '', side: 'left', id: '' }),
    title: (d: DistIntData) => (filled(d.a, d.b) ? T('Wcięcie liniowe {0}, {1}', d.a.trim(), d.b.trim()) : T('Wcięcie liniowe')),
  },
  lineInt: {
    label: T('Przecięcie prostych'),
    icon: 'lineInt',
    hint: T('Punkt przecięcia dwóch prostych zadanych parami punktów.'),
    init: (): LineIntData => ({ a: '', b: '', c: '', d: '', id: '' }),
    title: (d: LineIntData) =>
      filled(d.a, d.b, d.c, d.d)
        ? T('Przecięcie {0}–{1} × {2}–{3}', d.a.trim(), d.b.trim(), d.c.trim(), d.d.trim())
        : T('Przecięcie prostych'),
  },
  construct: {
    label: T('Konstrukcje'),
    icon: 'construct',
    hint: T('Przecięcie prostej z okręgiem, prosta równoległa, podział odcinka, spodek prostopadłej.'),
    init: (): ConstructData => ({
      mode: 'lineCircle',
      a: '',
      b: '',
      c: '',
      d: '',
      value: '',
      side: 'right',
      divideBy: 'parts',
      firstId: '',
    }),
    title: (d: ConstructData) => {
      const names = { lineCircle: T('Prosta i okrąg'), parallel: T('Równoległa'), divide: T('Podział'), foot: T('Prostopadła') }
      return filled(d.a, d.b) ? `${names[d.mode]} ${d.a.trim()}–${d.b.trim()}` : T('Konstrukcje')
    },
  },
  areaAdjust: {
    label: T('Wyrównanie pól'),
    icon: 'areaAdjust',
    hint: T('Rozrzucenie odchyłki między polem działki a sumą pól użytków lub części.'),
    init: (): AreaAdjustData => ({ total: '', unit: '1', limit: '', rows: [{ name: '', area: '' }] }),
    title: (d: AreaAdjustData) => (d.total.trim() ? T('Wyrównanie pól do {0} m²', d.total.trim()) : T('Wyrównanie pól')),
  },
  division: {
    label: T('Podział działki'),
    icon: 'division',
    hint: T('Podział na części o zadanych polach albo równe: równolegle do boku lub z punktu.'),
    init: (): DivisionData => ({
      mode: 'parallel',
      rows: [{ id: '' }],
      a: '',
      b: '',
      start: '',
      split: 'areas',
      parts: [{ area: '' }],
      n: '',
      firstId: '',
    }),
    title: (d: DivisionData) => {
      const ids = d.rows.map((r) => r.id.trim()).filter(Boolean)
      return ids.length >= 3 ? T('Podział {0}{1}', ids.slice(0, 4).join('-'), ids.length > 4 ? '…' : '') : T('Podział działki')
    },
  },
  transform: {
    label: T('Transformacja płaska'),
    icon: 'transform',
    hint: T('Helmerta albo afiniczna z punktów dostosowania, z korektą Hausbrandta i raportem odchyłek.'),
    init: (): TransformData => ({
      method: 'helmert',
      hausbrandt: 'yes',
      prefix: '',
      control: [{ id: '', xs: '', ys: '', xt: '', yt: '' }],
      rows: [{ id: '', x: '', y: '' }],
    }),
    title: (d: TransformData) => {
      const n = d.control.filter((r) => r.id.trim()).length
      const name = d.method === 'helmert' ? 'Helmert' : T('Afiniczna')
      return n >= 2 ? T('{0} na {1} punktach', name, n) : T('Transformacja płaska')
    },
  },
  combinedInt: {
    label: T('Wcięcie z wyrównaniem'),
    icon: 'combinedInt',
    hint: T('Punkt z dowolnych kątów i długości do punktów znanych, z wyrównaniem przy obserwacjach nadliczbowych.'),
    init: (): CombinedIntData => ({
      id: '',
      sigmaAngle: '10',
      sigmaDist: '5',
      pick: 0,
      rows: [{ at: '', ref: '', angle: '', dist: '' }],
    }),
    title: (d: CombinedIntData) => {
      const ids = [...new Set(d.rows.map((r) => r.at.trim()).filter(Boolean))]
      return ids.length ? T('Wcięcie z {0}', ids.slice(0, 3).join(', ')) : T('Wcięcie z wyrównaniem')
    },
  },
  angleInt: {
    label: T('Wcięcie kątowe w przód'),
    icon: 'angleInt',
    hint: T('Punkt z kątów pomierzonych na dwóch punktach znanych (kąty wewnętrzne trójkąta).'),
    init: (): AngleIntData => ({ a: '', b: '', alpha: '', beta: '', side: 'left', id: '' }),
    title: (d: AngleIntData) =>
      filled(d.a, d.b) ? T('Wcięcie kątowe {0}, {1}', d.a.trim(), d.b.trim()) : T('Wcięcie kątowe w przód'),
  },
  resection: {
    label: T('Wcięcie wstecz'),
    icon: 'resection',
    hint: T('Stanowisko z kierunków na co najmniej trzy punkty znane; przy większej liczbie z wyrównaniem.'),
    init: (): ResectionData => ({ id: '', rows: [{ id: '', hz: '' }] }),
    title: (d: ResectionData) => {
      const ids = d.rows.map((r) => r.id.trim()).filter(Boolean)
      return ids.length >= 3 ? T('Wcięcie wstecz na {0}', ids.slice(0, 4).join(', ')) : T('Wcięcie wstecz')
    },
  },
  stakeout: {
    label: T('Tyczenie'),
    icon: 'stakeout',
    hint: T('Elementy tyczenia biegunowego: odczyt koła, kąt od nawiązania i długość do odmierzenia.'),
    init: (): StakeoutData => ({ station: '', ref: '', refReading: '', reduce: 'no', rows: [{ id: '' }] }),
    title: (d: StakeoutData) => (d.station.trim() ? T('Tyczenie ze st. {0}', d.station.trim()) : T('Tyczenie')),
  },
  tachy: {
    label: T('Tachimetria'),
    icon: 'tachy',
    hint: T('Orientacja stanowiska na nawiązania i pikiety z kierunku, kąta zenitalnego i odległości skośnej.'),
    init: (): TachyData => ({
      station: '',
      stationH: '',
      instrument: '',
      curvature: 'yes',
      reduce: 'no',
      refs: [{ id: '', hz: '' }],
      rows: [{ id: '', code: '', hz: '', v: '', s: '', target: '' }],
    }),
    title: (d: TachyData) => (d.station.trim() ? T('Tachimetria ze st. {0}', d.station.trim()) : T('Tachimetria')),
  },
  traverse: {
    label: T('Ciąg poligonowy'),
    icon: 'traverse',
    hint: T('Ciąg dwustronnie nawiązany, zamknięty lub wiszący z wyrównaniem przybliżonym.'),
    init: (): TraverseData => ({
      kind: 'connected',
      angles: 'left',
      back: '',
      forward: '',
      reduce: 'no',
      mAngle: '',
      relLimit: '',
      rows: [{ id: '', angle: '', dist: '' }],
    }),
    title: (d: TraverseData) => {
      const ids = d.rows.map((r) => r.id.trim()).filter(Boolean)
      return ids.length >= 2 ? T('Ciąg {0}–{1}', ids[0], ids.at(-1)) : T('Ciąg poligonowy')
    },
  },
  network: {
    label: T('Wyrównanie sieci'),
    icon: 'network',
    hint: T('Sieć kierunków, długości i pomiarów GNSS wyrównana ściśle: współrzędne, błędy średnie, elipsy, wykrywanie błędów grubych.'),
    init: (): NetworkData => ({
      sigmaDir: '10',
      sigmaDist: '5',
      ppm: '2',
      reduce: 'no',
      loose: [],
      rows: [{ st: '', set: '', to: '', hz: '', dist: '' }],
    }),
    title: (d: NetworkData) => {
      const ids = [...new Set([...d.rows.map((r) => r.st.trim()), ...(d.gnss?.vectors ?? []).map((v) => v.from.trim())].filter(Boolean))]
      return ids.length ? T('Sieć {0}{1}', ids.slice(0, 4).join(', '), ids.length > 4 ? '…' : '') : T('Wyrównanie sieci')
    },
  },
  levelling: {
    label: T('Sieć niwelacyjna'),
    icon: 'levelling',
    hint: T('Wysokości z różnic wysokości między punktami, wyrównane ściśle z wagami od długości odcinków.'),
    init: (): LevellingData => ({ sigma: '5', loose: [], rows: [{ from: '', to: '', dh: '', km: '' }] }),
    title: (d: LevellingData) => {
      const ids = [...new Set(d.rows.flatMap((r) => [r.from.trim(), r.to.trim()]).filter(Boolean))]
      return ids.length ? T('Niwelacja {0}{1}', ids.slice(0, 4).join(', '), ids.length > 4 ? '…' : '') : T('Sieć niwelacyjna')
    },
  },
  area: {
    label: T('Pole powierzchni'),
    icon: 'area',
    hint: T('Pole i obwód wieloboku ze współrzędnych wierzchołków.'),
    init: (): AreaData => ({ rows: [{ id: '' }] }),
    title: (d: AreaData) => {
      const ids = d.rows.map((r) => r.id.trim()).filter(Boolean)
      if (ids.length < 3) return T('Pole powierzchni')
      return T('Pole {0}{1}', ids.slice(0, 4).join('-'), ids.length > 4 ? '…' : '')
    },
  },
  profile: {
    label: T('Profil terenu'),
    icon: 'mountain',
    hint: T('Wysokości z NMT wzdłuż linii przez punkty: wykres, tabela, spadki.'),
    init: (): ProfileData => ({ rows: [{ id: '' }], step: '1' }),
    title: (d: ProfileData) => {
      const ids = d.rows.map((r) => r.id.trim()).filter(Boolean)
      return ids.length >= 2 ? T('Profil {0}–{1}', ids[0], ids[ids.length - 1]) : T('Profil terenu')
    },
  },
  heights: {
    label: T('Zmiana układu wysokości'),
    icon: 'rise',
    hint: T('Przeliczenie wysokości między PL-KRON86-NH a PL-EVRF2007-NH według modelu różnic GUGiK.'),
    init: (): HeightsData => ({ dir: 'up', rows: [{ id: '', h: '' }] }),
    title: (d: HeightsData) => (d.dir === 'up' ? T('Wysokości: Kronsztadt 86 → EVRF2007') : T('Wysokości: EVRF2007 → Kronsztadt 86')),
  },
  repeat: {
    label: T('Średnie i porównanie'),
    icon: 'sigma',
    hint: T('Średnia z powtórzonych pomiarów z błędami średnimi albo różnice dwóch zbiorów punktów (pomiar kontrolny).'),
    init: (): RepeatData => {
      const row = { id: '', x: '', y: '', h: '', code: '' }
      return { mode: 'average', tol: '0.05', tolH: '0.05', by: 'id', radius: '0.5', with: 'project', rows: [row], other: [{ ...row }] }
    },
    title: (d: RepeatData) => (d.mode === 'average' ? T('Średnie z pomiarów') : T('Porównanie punktów')),
  },
  hidden: {
    label: T('Punkt ukryty'),
    icon: 'target',
    hint: T('Punkt niedostępny dla lustra: z tyczki z dwoma lustrami albo z pomiaru mimośrodowego.'),
    init: (): HiddenData => ({ mode: 'rod', station: '', rod: [{ id: '', a: '', b: '', dist: '', ab: '' }], offset: [{ id: '', target: '', along: '', right: '', up: '' }] }),
    title: (d: HiddenData) => (d.mode === 'rod' ? T('Punkt ukryty z tyczki') : T('Pomiar mimośrodowy')),
  },
  changes: {
    label: T('Wykaz zmian'),
    icon: 'table',
    hint: T('Wykaz zmian danych ewidencyjnych: działki, księgi i klasoużytki z dwóch stanów GML EGiB, z rozpoznaniem podziałów i połączeń.'),
    init: (): ChangesData => ({ old: '', next: '', filter: '' }),
    title: () => T('Wykaz zmian danych ewidencyjnych'),
  },
  fieldbook: {
    label: T('Dziennik pomiarów'),
    icon: 'list',
    hint: T('Odczyty z pliku instrumentu (Leica GSI, Sokkia SDR) albo wpisane: średnie z dwóch położeń lunety i serii, kolimacja, błąd indeksu.'),
    init: (): FieldbookData => ({ rows: [{ st: '', set: '', hi: '', to: '', hc: '', hz: '', v: '', s: '', code: '' }] }),
    title: (d: FieldbookData) => {
      const ids = [...new Set(d.rows.map((r) => r.st.trim()).filter(Boolean))]
      return ids.length ? T('Dziennik: {0}{1}', ids.slice(0, 4).join(', '), ids.length > 4 ? '…' : '') : T('Dziennik pomiarów')
    },
  },
}

export const CALC_GROUPS: { label: string; types: CalcType[] }[] = [
  { label: T('Podstawowe'), types: ['azimuth', 'polar'] },
  { label: T('Osnowa'), types: ['traverse', 'network'] },
  { label: T('Pomiary'), types: ['fieldbook', 'tachy', 'stakeout', 'hidden', 'repeat'] },
  { label: T('Domiary'), types: ['offset', 'fromOffset'] },
  { label: T('Wcięcia'), types: ['distInt', 'angleInt', 'combinedInt', 'lineInt', 'resection'] },
  { label: T('Konstrukcje'), types: ['construct'] },
  { label: T('Transformacje'), types: ['transform'] },
  { label: T('Pola'), types: ['area', 'areaAdjust', 'division', 'changes'] },
  { label: T('Wysokości'), types: ['levelling', 'profile', 'heights'] },
]

export const calcTitle = (s: CalcSession) => s.name ?? CALCS[s.type].title(s.data)
