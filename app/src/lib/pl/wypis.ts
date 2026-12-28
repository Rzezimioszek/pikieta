// Wydruk informacyjny o działce z pliku EGiB: treść wypisu z rejestru gruntów i rysunek w skali, jako HTML.
// Dokument jest po polsku niezależnie od języka programu, bo opisuje polską ewidencję. Słowniki: schemat EGiB i rozporządzenie.

export interface Subject {
  i: number
  typ: string
  nazwa: string
  ojciec: string
  matka: string
  pesel: string
  regon: string
  status: string
  adresy: string[]
  czlonkowie: Subject[]
}
export interface Share {
  wladanie: boolean
  prawo: string
  licznik: string
  mianownik: string
  podmioty: Subject[]
}
export interface Unit {
  id: string
  grupa: string
  dzialki: string[]
  ile: number
  udzialy: Share[]
}
export interface Flat {
  id: string
  rodzaj: string
  pow: string
  kondygnacja: string
  kw: string
  adresy: string[]
  pomieszczenia: [string, string][]
  jednostka: string | null
}
export interface Building {
  id: string
  rodzaj: string
  pow: string
  nadziemne: string
  podziemne: string
  kw: string
  adresy: string[]
  lokale: Flat[]
  jednostka: Unit | null
}
/** Rodzaj, numer obiektu, opis i pierścienie [północ, wschód]. */
export type Thing = [string, number, string, [number, number][][]]
export interface Extract {
  i: number
  id: string
  kw: string
  dokument: string
  pole: number | null
  dokladnosc: string
  uzytki: { ofu: string; ozu: string; ozk: string; pole: number | null }[]
  obreb: { id: string; nazwa: string }
  jednostkaEwid: { id: string; nazwa: string }
  adresy: string[]
  jednostka: Unit | null
  budynki: Building[]
  brak: string[]
  rysunek: { bbox: [number, number, number, number]; rzeczy: Thing[] } | null
}
export interface ExtractOptions {
  /** Podmioty i numery ksiąg wieczystych. */
  owners: boolean
  pesel: boolean
  sketch: boolean
  /** Mianownik skali; 0 dobiera się do wielkości działki. */
  scale: number
  source: string
  crs: string
  date: Date
}

const USE: Record<string, string> = {
  R: 'grunty orne', S: 'sady', Ł: 'łąki trwałe', Ps: 'pastwiska trwałe', Br: 'grunty rolne zabudowane', Wsr: 'grunty pod stawami', W: 'grunty pod rowami',
  Lzr: 'grunty zadrzewione i zakrzewione na użytkach rolnych', Ls: 'lasy', Lz: 'grunty zadrzewione i zakrzewione', B: 'tereny mieszkaniowe', Ba: 'tereny przemysłowe',
  Bi: 'inne tereny zabudowane', Bp: 'zurbanizowane tereny niezabudowane lub w trakcie zabudowy', Bz: 'tereny rekreacyjno-wypoczynkowe', K: 'użytki kopalne', dr: 'drogi',
  Tk: 'tereny kolejowe', Ti: 'inne tereny komunikacyjne', Tp: 'grunty przeznaczone pod budowę dróg publicznych lub linii kolejowych', N: 'nieużytki',
  Wp: 'grunty pod wodami powierzchniowymi płynącymi', Ws: 'grunty pod wodami powierzchniowymi stojącymi', Wm: 'grunty pod morskimi wodami wewnętrznymi', Tr: 'tereny różne',
}
const GROUP = [
  '', 'Skarb Państwa', 'Skarb Państwa w zbiegu z użytkownikami wieczystymi', 'państwowe osoby prawne', 'gminy i związki międzygminne',
  'gminy i związki międzygminne w zbiegu z użytkownikami wieczystymi', 'samorządowe osoby prawne', 'osoby fizyczne', 'spółdzielnie', 'kościoły i związki wyznaniowe',
  'wspólnoty gruntowe', 'powiaty i związki powiatów', 'powiaty i związki powiatów w zbiegu z użytkownikami wieczystymi', 'województwa',
  'województwa w zbiegu z użytkownikami wieczystymi', 'spółki prawa handlowego', 'inne podmioty',
]
const OWN = ['', 'własność', 'władanie samoistne']
const HOLD = [
  '', 'użytkowanie wieczyste', 'trwały zarząd', 'zarząd', 'użytkowanie', 'inny rodzaj władania', 'wykonywanie prawa własności Skarbu Państwa i innych praw rzeczowych',
  'gospodarowanie zasobem nieruchomości', 'gospodarowanie gruntem Skarbu Państwa pokrytym wodami powierzchniowymi', 'wykonywanie zadań zarządcy dróg publicznych',
]
const KST: Record<string, string> = {
  m: 'mieszkalny', g: 'produkcyjny, usługowy i gospodarczy dla rolnictwa', t: 'transportu i łączności', k: 'oświaty, nauki i kultury oraz sportu', z: 'szpitala i inne budynki opieki zdrowotnej',
  b: 'biurowy', h: 'handlowo-usługowy', p: 'przemysłowy', s: 'zbiornik, silos i budynek magazynowy', i: 'inny niemieszkalny',
}
const FLAT = ['', 'mieszkalny', 'niemieszkalny']
const ROOM = ['', 'piwnica', 'garaż', 'miejsce postojowe w garażu', 'strych', 'komórka', 'inne']

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const named = (list: string[] | Record<string, string>, code: string) => {
  const name = (list as Record<string, string>)[code]
  return name ? `${esc(name)} (${esc(code)})` : esc(code)
}
const ha = (v: number | null) => (v === null ? '' : v.toFixed(4).replace('.', ','))
const dec = (v: string) => esc(v.replace('.', ','))
const useCode = (u: Extract['uzytki'][number]) => (!u.ozu || u.ozu === u.ofu ? u.ofu : `${u.ofu}-${u.ozu}`) + u.ozk
const row = (name: string, value: string) => (value ? `<tr><th>${name}</th><td>${value}</td></tr>` : '')

function person(s: Subject, o: ExtractOptions): string {
  if (s.typ === 'małżeństwo') return `małżeństwo: ${s.czlonkowie.map((c) => person(c, o)).join('<br>i ')}`
  const parents = [s.ojciec, s.matka].filter(Boolean).map(esc).join(', ')
  const more = [
    parents && `rodzice: ${parents}`,
    s.regon && `REGON ${esc(s.regon)}`,
    o.pesel && s.pesel && `PESEL ${esc(s.pesel)}`,
    ...s.adresy.map((a) => `adres: ${esc(a)}`),
  ].filter(Boolean)
  const members = s.czlonkowie.length ? `<br>w składzie: ${s.czlonkowie.map((c) => person(c, o)).join('; ')}` : ''
  return `<b>${esc(s.nazwa) || esc(s.typ)}</b>${more.length ? `<br><small>${more.join('; ')}</small>` : ''}${members}`
}

function sharesTable(u: Unit, o: ExtractOptions): string {
  if (!u.udzialy.length) return '<p class="note">Plik nie zawiera właścicieli ani władających tej jednostki rejestrowej.</p>'
  return `<table><thead><tr><th>Podmiot</th><th>Rodzaj prawa</th><th>Udział</th></tr></thead><tbody>${u.udzialy
    .map((s) => {
      const who = s.podmioty.map((p) => person(p, o)).join('<br>') || '<i>podmiotu nie ma w pliku</i>'
      return `<tr><td>${who}</td><td>${named(s.wladanie ? HOLD : OWN, s.prawo)}</td><td class="n">${s.licznik && s.mianownik ? `${esc(s.licznik)}/${esc(s.mianownik)}` : ''}</td></tr>`
    })
    .join('')}</tbody></table>`
}

// --- Rysunek ---

export const SCALES = [250, 500, 1000, 2000, 5000, 10000, 25000]
/** Rozmiar rysunku na papierze [mm]. */
const [W, H] = [178, 120]

/** Największa skala, w której działka z zapasem mieści się na rysunku. */
export const fitScale = ([n0, e0, n1, e1]: [number, number, number, number]) =>
  SCALES.find((s) => ((e1 - e0) * 1000) / s <= W * 0.85 && ((n1 - n0) * 1000) / s <= H * 0.85) ?? SCALES.at(-1)!

type Paper = [number, number][]
/** Miejsce na opis wewnątrz wieloboku: środek najdłuższego odcinka poziomego w widocznej części, z jego długością. */
function inside(rings: Paper[]): { x: number; y: number; room: number } | null {
  const all = rings.flat()
  const [top, bottom] = [Math.max(0, Math.min(...all.map((p) => p[1]))), Math.min(H, Math.max(...all.map((p) => p[1])))]
  let best: { x: number; y: number; room: number } | null = null
  for (const part of [0.5, 0.35, 0.65]) {
    const y = top + (bottom - top) * part
    const xs = rings
      .flatMap((r) =>
        r.flatMap((a, i) => {
          const b = r[(i + 1) % r.length]
          return a[1] > y !== b[1] > y ? [a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1])] : []
        }),
      )
      .sort((a, b) => a - b)
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const [l, r] = [Math.max(0, xs[i]), Math.min(W, xs[i + 1])]
      if (r > l && r - l > (best?.room ?? 0) * 1.15) best = { x: (l + r) / 2, y, room: r - l }
    }
  }
  return best
}

const within = (rings: Paper[], x: number, y: number) =>
  rings.flatMap((r) => r.filter((a, i) => {
    const b = r[(i + 1) % r.length]
    return a[1] > y !== b[1] > y && x < a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1])
  })).length % 2 === 1

export function sketchSvg(x: Extract, scale: number): string {
  const d = x.rysunek!
  const [n0, e0, n1, e1] = d.bbox
  const k = 1000 / scale
  const at = ([n, e]: [number, number]): [number, number] => [(e - (e0 + e1) / 2) * k + W / 2, H / 2 - (n - (n0 + n1) / 2) * k]
  const f = (v: number) => v.toFixed(2)
  const seen = (r: Paper) => r.some((p) => p[0] >= 0 && p[0] <= W && p[1] >= 0 && p[1] <= H) || (Math.min(...r.map((p) => p[0])) < W && Math.max(...r.map((p) => p[0])) > 0 && Math.min(...r.map((p) => p[1])) < H && Math.max(...r.map((p) => p[1])) > 0)
  const path = (rings: Paper[]) => rings.map((r) => `M${r.map((p) => p.map(f).join(' ')).join('L')}Z`).join('')
  const layers: Record<string, string[]> = { tło: [], użytek: [], klasa: [], działka: [], budynek: [], punkt: [], opis: [] }
  const own = new Set(d.rzeczy.find((t) => t[1] === x.i)?.[3].flat().map((p) => p.map((v) => v.toFixed(2)).join()))
  const taken: { x: number; y: number; half: number; size: number }[] = []
  const label = (rings: Paper[], text: string, cls: string, size: number) => {
    const p = text && inside(rings)
    // Opis szerszy niż miejsce zasłoniłby sąsiadów.
    const half = (text.length * size * 0.55) / 2
    if (!p || p.room < half * 1.8) return
    // Opis, który trafiłby na inny, przesuwa się w dół albo w górę, a gdy i tam nie ma miejsca, wypada.
    const y = [0, 1, -1, 2, -2].map((s) => p.y + s * size * 1.3).find((y) => taken.every((t) => Math.abs(t.x - p.x) > t.half + half || Math.abs(t.y - y) > (t.size + size) * 0.75) && within(rings, p.x, y))
    if (y === undefined) return
    taken.push({ x: p.x, y, half, size })
    layers.opis.push(`<text class="${cls}" x="${f(p.x)}" y="${f(y + size * 0.35)}" font-size="${size}">${esc(text)}</text>`)
  }
  // Numery działek mają pierwszeństwo przed opisami budynków i użytków.
  const order = ['działka', 'budynek', 'użytek', 'klasa', 'punkt']
  for (const [kind, i, name, lines] of [...d.rzeczy].sort((a, b) => Number(b[1] === x.i) - Number(a[1] === x.i) || order.indexOf(a[0]) - order.indexOf(b[0]))) {
    const rings = lines.map((l) => l.map(at))
    if (kind === 'punkt') {
      const [a, b] = rings[0][0]
      if (own.has(lines[0][0].map((v) => v.toFixed(2)).join())) layers.punkt.push(`<circle cx="${f(a)}" cy="${f(b)}" r="0.7"/>`)
      continue
    }
    if (!rings.some(seen)) continue
    if (i === x.i) layers.tło.push(`<path class="fill" d="${path(rings)}"/>`)
    layers[kind].push(`<path class="${i === x.i ? 'own' : kind === 'działka' ? 'dz' : kind === 'budynek' ? 'bud' : kind === 'klasa' ? 'kl' : 'uz'}" d="${path(rings)}"/>`)
    if (kind === 'działka') label(rings, name, i === x.i ? 'main' : 'dzn', i === x.i ? 4 : 2.8)
    else label(rings, name, kind === 'budynek' ? 'budn' : 'uzn', 2)
  }
  // Podziałka: okrągła liczba metrów, ok. 4 cm na papierze.
  const step = [5, 10, 20, 50, 100, 200, 500, 1000].findLast((m) => m * k <= 45) ?? 5
  const bar = step * k
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H + 9}" width="${W}mm" height="${H + 9}mm" role="img" aria-label="Rysunek działki ${esc(x.id)} w skali 1:${scale}">
<clipPath id="okno${x.i}"><rect width="${W}" height="${H}"/></clipPath>
<g clip-path="url(#okno${x.i})" stroke-linejoin="round" fill-rule="evenodd">${['tło', 'użytek', 'klasa', 'działka', 'budynek', 'punkt', 'opis'].map((g) => layers[g].join('')).join('\n')}</g>
<rect class="frame" width="${W}" height="${H}"/>
<g transform="translate(${W - 9} 11)"><rect class="back" x="-5" y="-9" width="10" height="18"/><path class="north" d="M0 -7L2.6 3L0 1.2L-2.6 3Z"/><text class="dzn" y="7" font-size="3">N</text></g>
<g transform="translate(2 ${H + 3.5})"><path class="bar" d="M0 0V2H${f(bar)}V0M${f(bar / 2)} 0V2"/><text font-size="2.6" x="0" y="5">0</text><text font-size="2.6" x="${f(bar)}" y="5">${step} m</text></g>
<text font-size="3.4" x="${W}" y="${H + 6}" style="text-anchor:end">Skala 1:${scale}</text></svg>`
}

// --- Całość ---

function flatRow(f: Flat, b: Building, o: ExtractOptions): string {
  // Początek numeru lokalu powtarza numer budynku z nagłówka.
  const short = f.id.startsWith(`${b.id}.`) ? f.id.slice(b.id.length + 1) : f.id
  const rooms = f.pomieszczenia.map(([k, p]) => `${named(ROOM, k)}${Number(p) ? ` ${dec(p)} m²` : ''}`).join(', ')
  return `<tr><td>${esc(short)}${f.adresy.map((a) => `<br><small>${esc(a)}</small>`).join('')}</td><td>${named(FLAT, f.rodzaj)}</td><td class="n">${esc(f.kondygnacja)}</td><td class="n">${dec(f.pow)}</td><td>${rooms}</td><td>${esc(f.jednostka ?? '')}${o.owners && f.kw ? `<br>${esc(f.kw)}` : ''}</td></tr>`
}

function buildingPart(b: Building, o: ExtractOptions): string {
  return `<h3>Budynek ${esc(b.id)}</h3><table class="kv">
${row('Rodzaj według KŚT', named(KST, b.rodzaj))}${row('Kondygnacje nadziemne i podziemne', [b.nadziemne, b.podziemne].map((v) => esc(v) || '–').join(' i '))}${row('Pole zabudowy', b.pow && `${dec(b.pow)} m²`)}
${row('Adres', b.adresy.map(esc).join('<br>'))}${o.owners ? row('Księga wieczysta', esc(b.kw)) : ''}${b.jednostka ? row('Jednostka rejestrowa budynków', esc(b.jednostka.id)) : ''}</table>
${b.jednostka && o.owners ? sharesTable(b.jednostka, o) : ''}
${b.lokale.length ? `<table><thead><tr><th>Lokal</th><th>Rodzaj</th><th>Kondygnacja</th><th>Pow. użytkowa [m²]</th><th>Pomieszczenia przynależne</th><th>Jednostka rejestrowa${o.owners ? ' i KW' : ''}</th></tr></thead><tbody>${b.lokale.map((f) => flatRow(f, b, o)).join('')}</tbody></table>` : ''}`
}

function page(x: Extract, o: ExtractOptions): string {
  const place = (p: { id: string; nazwa: string }) => [p.id, p.nazwa].filter(Boolean).map(esc).join(' ')
  const sum = x.uzytki.reduce((s, u) => s + (u.pole ?? 0), 0)
  // Suma użytków inna niż pole działki to błąd w pliku, a nie zaokrąglenie: oba pola mają tę samą dokładność.
  const differs = x.pole !== null && x.uzytki.length > 0 && Math.abs(sum - x.pole) > 5e-5
  const u = x.jednostka
  return `<article>
<header><h1>Działka ewidencyjna ${esc(x.id)}</h1><p class="law">Wydruk informacyjny z pliku GML ewidencji gruntów i budynków${o.owners ? '' : ', bez danych osobowych'}. Nie jest wypisem ani wyrysem w rozumieniu § 36 rozporządzenia w sprawie ewidencji gruntów i budynków. Dokument urzędowy wydaje starosta.</p></header>
<table class="kv">${row('Jednostka ewidencyjna', place(x.jednostkaEwid))}${row('Obręb', place(x.obreb))}${row('Adres', x.adresy.map(esc).join('<br>'))}
${row('Pole ewidencyjne', x.pole === null ? '' : `<b>${ha(x.pole)} ha</b>${x.dokladnosc === '2' ? ' (z dokładnością do ara)' : ''}`)}${o.owners ? row('Księga wieczysta', esc(x.kw)) + row('Dokument własności', esc(x.dokument)) : ''}</table>
${x.uzytki.length ? `<h2>Użytki gruntowe i klasy</h2><table><thead><tr><th>Oznaczenie</th><th>Rodzaj użytku</th><th>Pole [ha]</th></tr></thead><tbody>${x.uzytki.map((k) => `<tr><td>${esc(useCode(k))}</td><td>${esc(USE[k.ofu] ?? '')}</td><td class="n">${ha(k.pole)}</td></tr>`).join('')}</tbody><tfoot><tr><td colspan="2">Razem</td><td class="n">${ha(sum)}</td></tr></tfoot></table>${differs ? '<p class="note">Suma pól użytków różni się od pola ewidencyjnego działki.</p>' : ''}` : ''}
<h2>Jednostka rejestrowa gruntów</h2>${
    u
      ? `<table class="kv">${row('Numer', esc(u.id))}${row('Grupa rejestrowa', named(GROUP, u.grupa))}${row(`Działki jednostki (${u.ile})`, u.dzialki.map(esc).join(', ') + (u.ile > u.dzialki.length ? '…' : ''))}</table>${o.owners ? sharesTable(u, o) : ''}`
      : '<p class="note">Działka nie wskazuje jednostki rejestrowej, która byłaby w pliku.</p>'
  }
${x.budynki.length ? `<h2>Budynki i lokale</h2>${x.budynki.map((b) => buildingPart(b, o)).join('')}` : ''}
${o.sketch && x.rysunek ? `<section class="map"><h2>Położenie działki</h2>${sketchSvg(x, o.scale || fitScale(x.rysunek.bbox))}<p class="note">Układ ${esc(o.crs)}. Skala jest zachowana przy wydruku w 100%.</p></section>` : ''}
<footer>Źródło: ${esc(o.source)}. Sporządzono ${o.date.toLocaleDateString('pl-PL')} w programie Pikieta.</footer></article>`
}

const CSS = `@page{size:A4;margin:14mm 16mm}*{box-sizing:border-box}body{margin:0;font:10pt/1.35 'Noto Sans','Segoe UI',Arial,sans-serif;color:#000;background:#fff}
article{max-width:178mm;margin:0 auto}article+article{break-before:page}h1{margin:0 0 1mm;font-size:15pt}h2{margin:5mm 0 1.5mm;font-size:11.5pt;break-after:avoid}h3{margin:3mm 0 1mm;font-size:10pt;break-after:avoid}
.law,.note,footer,small{font-size:8.5pt;color:#333}.law{margin:0 0 3mm;padding:1.5mm 2.5mm;border:0.3mm solid #000}.note{margin:1mm 0}footer{margin-top:5mm;padding-top:1.5mm;border-top:0.2mm solid #888}
table{width:100%;margin:1mm 0 2mm;border-collapse:collapse}th,td{padding:0.8mm 1.6mm;border:0.2mm solid #888;text-align:left;vertical-align:top;overflow-wrap:break-word}td:first-child{overflow-wrap:anywhere}thead th{background:#eee}tr{break-inside:avoid}.kv th{width:52mm;font-weight:400;color:#333}.n{text-align:right;white-space:nowrap}
.map{break-inside:avoid}svg{display:block;max-width:100%}svg text{text-anchor:middle;font-family:inherit}svg path{fill:none;stroke:#000;stroke-width:0.18}svg .fill{fill:#fff3c4;stroke:none}svg .own{stroke-width:0.6}svg .bud{fill:#ddd;stroke-width:0.25}svg .uz{stroke:#1d7a1d;stroke-dasharray:1.4 0.7}svg .kl{stroke:#8a5a00;stroke-dasharray:0.5 0.7}svg .uzn{fill:#1d6a1d}svg .main{font-weight:700}svg circle{fill:#fff;stroke:#000;stroke-width:0.2}svg .frame{fill:none;stroke:#000;stroke-width:0.3}svg .back{fill:#fff}svg text{paint-order:stroke;stroke:#fff;stroke-width:0.5;stroke-linejoin:round}svg .north{fill:#000}
@media screen{body{padding:6mm}}@media print{*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}`

export const extractHtml = (list: Extract[], o: ExtractOptions) =>
  `<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${list.length === 1 ? `Działka ${esc(list[0].id)}` : `Działki (${list.length})`}</title><style>${CSS}</style></head><body>${list.map((x) => page(x, o)).join('\n')}</body></html>`
