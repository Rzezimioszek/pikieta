// Wczytywanie stylów QGIS (QML) i OGC (SLD 1.0, SE 1.1). Odtwarzane są symbole proste, kategorie, przedziały,
// reguły i etykiety; każda rzecz, której nie da się odtworzyć, trafia do uwag z nazwą.
import { MAX_PARTS, newChart } from './chart'
import { T } from './i18n'
import { cleanSvg } from './symbolart'
import { hex, newStyle, scaleOf, SYMBOL, type Dash, type DataProps, type LayerStyle, type MapSymbol, type Shape, type StyleClass } from './style'

export interface Imported {
  style: LayerStyle
  notes: string[]
}

class Notes {
  private seen = new Map<string, number>()
  add(text: string) {
    this.seen.set(text, (this.seen.get(text) ?? 0) + 1)
  }
  list() {
    return [...this.seen].map(([t, n]) => (n > 1 ? `${t} (${n}×)` : t))
  }
}

const num = (v: string | null | undefined, alt: number) => {
  const n = Number.parseFloat(v ?? '')
  return Number.isFinite(n) ? n : alt
}
const kids = (e: Element, name: string) => [...e.children].filter((c) => c.localName === name)
const kid = (e: Element | null | undefined, ...path: string[]): Element | null => {
  let x: Element | null = e ?? null
  for (const p of path) x = x ? (kids(x, p)[0] ?? null) : null
  return x
}

export function importStyle(text: string): Imported {
  const doc = new DOMParser().parseFromString(text, 'text/xml')
  const root = doc.documentElement
  if (!root || doc.getElementsByTagName('parsererror').length) throw new Error(T('Plik stylu nie jest poprawnym dokumentem XML.'))
  if (root.localName === 'qgis') return qml(root)
  if (root.localName === 'StyledLayerDescriptor' || root.localName === 'FeatureTypeStyle') return sld(root)
  throw new Error(T('To nie jest styl QML ani SLD (element główny <{0}>).', root.localName))
}

/** Wygląd warstwy z projektu QGIS: `<maplayer>` ma te same znaczniki co plik QML. */
export const importStyleOf = (layer: Element): Imported => qml(layer, false)

// --- QML ---

/** Ustawienia warstwy symbolu: starsze `<prop k v>` albo nowsze `<Option name value>`. */
function props(layer: Element): Map<string, string> {
  const m = new Map<string, string>()
  for (const p of kids(layer, 'prop')) m.set(p.getAttribute('k') ?? '', p.getAttribute('v') ?? '')
  for (const o of kids(layer, 'Option')) for (const p of kids(o, 'Option')) if (p.hasAttribute('value')) m.set(p.getAttribute('name') ?? '', p.getAttribute('value') ?? '')
  return m
}

/** Kolor QGIS `r,g,b,a` (nowsze wersje dopisują zapis dokładny po przecinku) i krycie. */
function qColor(v: string | undefined): [string, number] | null {
  const n = (v ?? '').split(',').slice(0, 4).map(Number)
  return n.length >= 3 && n.slice(0, 3).every(Number.isFinite) ? [hex(n[0], n[1], n[2]), Number.isFinite(n[3]) ? n[3] / 255 : 1] : null
}

/** Wielkość w pikselach ekranu z jednostek QGIS. */
function qSize(v: string | undefined, unit: string | undefined, alt: number, notes: Notes): number {
  const n = num(v, alt)
  switch (unit) {
    case 'Pixel':
      return n
    case 'Point':
      return (n * 96) / 72
    case 'Inch':
      return n * 96
    case 'MapUnit':
    case 'RenderMetersInMapUnits':
      notes.add(T('wielkość w jednostkach mapy zamieniono na stałą na ekranie'))
      return Math.min(12, Math.max(1, n))
    default:
      return (n * 96) / 25.4
  }
}

/** Wzory pędzla Qt: rodzaj i kąt kresek. */
const Q_BRUSH: Record<string, ['lines' | 'cross' | 'dots', number]> = { horizontal: ['lines', 0], vertical: ['lines', 90], cross: ['cross', 0], b_diagonal: ['lines', 45], f_diagonal: ['lines', -45], diagonal_x: ['cross', 45] }

const Q_DASH: Record<string, Dash | null> = { solid: 'solid', dash: 'dash', dot: 'dot', 'dash dot': 'dashdot', 'dash dot dot': 'dashdot', no: null }
const Q_SHAPE: Record<string, Shape> = { circle: 'circle', square: 'square', rectangle: 'square', diamond: 'diamond', triangle: 'triangle', equilateral_triangle: 'triangle', cross: 'cross', cross_fill: 'cross', cross2: 'x', x: 'x' }

/** Jednostki terenowe QGIS: wielkość zostaje w metrach. */
const inMap = (unit: string | undefined) => unit === 'MapUnit' || unit === 'RenderMetersInMapUnits'

/** Właściwości sterowane danymi: nazwa w QGIS → nasza; `true`, gdy wszystkie dały się przenieść. */
function qData(l: Element, p: Map<string, string>, ground: boolean, data: DataProps): boolean {
  const list = [...(kid(l, 'data_defined_properties', 'Option')?.children ?? [])].find((o) => o.getAttribute('name') === 'properties')
  let all = true
  for (const o of list ? kids(list, 'Option') : []) {
    const q = new Map(kids(o, 'Option').map((x) => [x.getAttribute('name'), x.getAttribute('value') ?? '']))
    if (q.get('active') !== 'true') continue
    const field = q.get('field')
    const e = q.get('type') === '2' && field ? `"${field.replace(/"/g, '""')}"` : q.get('type') === '3' ? q.get('expression') : null
    const name = o.getAttribute('name') ?? ''
    const px = (unit: string | undefined) => Math.round(qSize('1', unit, 1, new Notes()) * 1000) / 1000
    if (!e) all = false
    else if (name === 'angle') data.turn = e
    else if (name === 'fillColor' || (name === 'outlineColor' && l.getAttribute('class') === 'SimpleLine')) data.color = e
    else if (name === 'size') data.size = ground ? e : `(${e}) * ${px(p.get('size_unit'))}`
    else if (name === 'outlineWidth' && l.getAttribute('class') === 'SimpleLine') data.width = ground ? e : `(${e}) * ${px(p.get('line_width_unit'))}`
    else all = false
  }
  return all
}

function qSymbol(symbol: Element | undefined, notes: Notes, data: DataProps = {}): MapSymbol {
  const out: MapSymbol = { ...SYMBOL, fill: null, stroke: null }
  if (!symbol) return { ...SYMBOL }
  const alpha = num(symbol.getAttribute('alpha'), 1)
  let used = 0
  for (const l of kids(symbol, 'layer')) {
    if (l.getAttribute('enabled') === '0') continue
    const cls = l.getAttribute('class') ?? ''
    const p = props(l)
    const ground = (cls === 'SimpleMarker' || cls === 'SvgMarker') ? inMap(p.get('size_unit')) : cls === 'SimpleLine' && inMap(p.get('line_width_unit'))
    if (!qData(l, p, ground, data)) notes.add(T('właściwość sterowana danymi'))
    // Stały obrót znaku.
    if (cls.endsWith('Marker') && num(p.get('angle'), 0) && !data.turn) data.turn = String(num(p.get('angle'), 0))
    if (kids(l, 'effect').some((e) => e.getAttribute('enabled') === '1')) notes.add(T('efekt rysowania'))
    if (cls === 'SimpleFill') {
      const fill = qColor(p.get('color'))
      const style = p.get('style') ?? 'solid'
      const brush = Q_BRUSH[style]
      if (fill && brush) out.hatch = { kind: brush[0], angle: brush[1], gap: 8, width: 1, color: fill[0] }
      else {
        if (style !== 'solid' && style !== 'no') notes.add(T('wzór wypełnienia „{0}” zamieniono na jednolity', style))
        if (fill && style !== 'no') [out.fill, out.fillOpacity] = [fill[0], fill[1] * alpha]
      }
      line(p, 'outline_color', 'outline_width', 'outline_width_unit', 'outline_style')
    } else if (cls === 'SimpleLine') {
      // Druga linia na szerszej to droga z obwódką.
      const under = out.stroke ? { color: out.stroke, width: out.width } : null
      line(p, p.has('line_color') ? 'line_color' : 'color', p.has('line_width') ? 'line_width' : 'width', 'line_width_unit', p.has('line_style') ? 'line_style' : 'penstyle')
      if (ground) [out.ground, out.width] = [true, num(p.get('line_width'), 1)]
      if (p.get('use_custom_dash') === '1') {
        const v = (p.get('customdash') ?? '').split(';').map((x) => qSize(x, p.get('customdash_unit'), 0, notes)).filter((x) => x > 0)
        const even = v.length >= 4 ? v.slice(0, 4) : v.slice(0, 2)
        if (even.length >= 2) out.pattern = even.map((x) => Math.round(x * 10) / 10)
        else out.dash = 'dash'
        if (v.length !== even.length) notes.add(T('własny wzór kresek skrócono do dwóch par'))
      }
      if (num(p.get('offset'), 0)) notes.add(T('odsunięcie linii'))
      if (under && under.width > out.width) {
        out.casing = { color: under.color, width: Math.round(((under.width - out.width) / 2) * 10) / 10 }
        continue
      }
    } else if (cls === 'LinePatternFill' || cls === 'PointPatternFill') {
      const inner = qSymbol(kids(l, 'symbol')[0], new Notes())
      const dots = cls === 'PointPatternFill'
      const gap = qSize(p.get(dots ? 'distance_x' : 'distance'), p.get(dots ? 'distance_x_unit' : 'distance_unit'), 2, notes)
      const angle = num(p.get('angle') ?? p.get('lineangle'), dots ? 0 : 45)
      const color = (dots ? inner.fill : inner.stroke) ?? inner.stroke ?? inner.fill ?? '#000000'
      const round = (v: number) => Math.round(v * 10) / 10
      // Dwa szrafy prostopadłe to krata.
      const before = out.hatch
      if (before && !dots && before.kind === 'lines' && Math.abs(Math.abs(before.angle - angle) - 90) < 1) out.hatch = { ...before, kind: 'cross' }
      else out.hatch = { kind: dots ? 'dots' : 'lines', angle, gap: round(Math.max(2, gap)), width: round(Math.max(0.5, dots ? inner.size : inner.width)), color }
      continue
    } else if (cls === 'MarkerLine' || cls === 'HashLine') {
      const hash = cls === 'HashLine'
      const inner = kids(l, 'symbol')[0]
      const mark = inner && kids(inner, 'layer')[0]
      const q = mark ? props(mark) : new Map<string, string>()
      if (hash || ['line', 'half_line', 'cross', 'x'].includes(q.get('name') ?? '')) {
        const long = hash ? qSize(p.get('hash_length'), p.get('hash_length_unit'), 3, notes) : qSize(q.get('size'), q.get('size_unit'), 3, notes)
        const c = qColor(q.get(hash ? 'line_color' : 'outline_color'))
        const side = Math.sign(num(p.get('offset'), 0)) as -1 | 0 | 1
        out.ticks = { every: Math.max(2, Math.round(qSize(p.get('interval'), p.get('interval_unit'), 3, notes))), length: Math.max(1, Math.round(side ? long : long / 2)), width: 1, side, alternate: false }
        if (c && !out.stroke) [out.stroke, out.strokeOpacity, out.width] = [c[0], c[1] * alpha, 0.5]
        continue
      }
      notes.add(T('warstwa symbolu {0}', cls))
      continue
    } else if (cls === 'SvgMarker') {
      const name = p.get('name') ?? ''
      try {
        if (!name.startsWith('base64:')) throw new Error()
        out.image = cleanSvg(new TextDecoder().decode(Uint8Array.from(atob(name.slice(7)), (c) => c.charCodeAt(0))))
      } catch {
        notes.add(T('znak SVG „{0}” nie jest zapisany w pliku stylu; wskaż go w edycji symbolu', name.split(/[\\/]/).pop()!.slice(0, 60)))
      }
      out.size = ground ? num(p.get('size'), 2) : qSize(p.get('size'), p.get('size_unit'), 4, notes)
      if (ground) out.ground = true
      const fill = qColor(p.get('color'))
      if (fill) [out.fill, out.fillOpacity] = [fill[0], fill[1] * alpha]
      line(p, 'outline_color', 'outline_width', 'outline_width_unit', 'outline_style')
    } else if (cls === 'SimpleMarker') {
      const name = p.get('name') ?? 'circle'
      if (!Q_SHAPE[name]) notes.add(T('kształt „{0}” zamieniono na koło', name))
      out.shape = Q_SHAPE[name] ?? 'circle'
      out.size = ground ? num(p.get('size'), 2) : qSize(p.get('size'), p.get('size_unit'), 2, notes)
      if (ground) out.ground = true
      const fill = qColor(p.get('color'))
      if (fill) [out.fill, out.fillOpacity] = [fill[0], fill[1] * alpha]
      line(p, 'outline_color', 'outline_width', 'outline_width_unit', 'outline_style')
      if (out.shape === 'cross' || out.shape === 'x') out.stroke ??= out.fill
      // QGIS rysuje obrys o grubości zero jako najcieńszą linię.
      if (out.stroke && !out.width) out.width = 1
    } else {
      notes.add(T('warstwa symbolu {0}', cls))
      const c = qColor(p.get('color'))
      if (c && !out.fill && !out.stroke) [out.fill, out.fillOpacity] = [c[0], c[1] * alpha]
      continue
    }
    if (used++) notes.add(T('symbol z kilku warstw połączono w jedną'))
  }
  if (!out.fill && !out.stroke) notes.add(T('symbol bez wypełnienia i linii'))
  return out

  function line(p: Map<string, string>, color: string, width: string, unit: string, style: string) {
    const c = qColor(p.get(color))
    const d = Q_DASH[p.get(style) ?? 'solid']
    if (d === null || !c) return
    ;[out.stroke, out.strokeOpacity] = [c[0], c[1] * alpha]
    out.width = Math.max(0.5, Math.round(qSize(p.get(width), p.get(unit), 0.26, notes) * 10) / 10)
    if (d) out.dash = d
  }
}

const quote = (name: string) => (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) ? `"${name}"` : name.includes('"') || /[()+*/|]/.test(name) ? name : `"${name}"`)

function qml(root: Element, file = true): Imported {
  const notes = new Notes()
  const r = kid(root, 'renderer-v2')
  if (!r) throw new Error(T('Styl QML nie ma opisu symboli warstwy wektorowej.'))
  const symbols = new Map(kids(kid(r, 'symbols') ?? r, 'symbol').map((s) => [s.getAttribute('name') ?? '', s]))
  // Właściwości z danych dotyczą całego stylu: bierze się je z pierwszego symbolu, który je ma.
  const data: DataProps = {}
  const sym = (name: string | null) => {
    const own: DataProps = {}
    const m = qSymbol(symbols.get(name ?? ''), notes, own)
    if (Object.keys(data).length && JSON.stringify(own) !== JSON.stringify(data)) notes.add(T('klasy mają różne właściwości z danych: użyto pierwszych'))
    else Object.assign(data, own)
    return m
  }
  const s = newStyle('one')
  const type = r.getAttribute('type')
  if (type === 'singleSymbol') s.base = sym('0')
  else if (type === 'categorizedSymbol') {
    s.kind = 'values'
    s.expr = quote(r.getAttribute('attr') ?? '')
    s.other.on = false
    for (const c of kids(kid(r, 'categories') ?? r, 'category')) {
      const value = c.getAttribute('value') ?? ''
      const symbol = sym(c.getAttribute('symbol'))
      const on = c.getAttribute('render') !== 'false'
      // Kategoria z pustą wartością obejmuje w QGIS wszystkie pozostałe obiekty.
      const none = c.getAttribute('type') === 'NULL' || (value === 'NULL' && !c.hasAttribute('type'))
      if (none) s.classes.push({ label: c.getAttribute('label') || T('brak wartości'), on, symbol, value: '' })
      else if (value === '' && !kids(c, 'val').length) s.other = { on, symbol }
      // Kategoria łącząca kilka wartości: osobna klasa z tym samym symbolem dla każdej.
      else for (const v of kids(c, 'val').length ? kids(c, 'val').map((x) => x.getAttribute('value') ?? '') : [value]) s.classes.push({ label: c.getAttribute('label') || v, on, symbol, value: v })
    }
  } else if (type === 'graduatedSymbol') {
    s.kind = 'ranges'
    s.expr = quote(r.getAttribute('attr') ?? '')
    s.other.on = false
    const list = kids(kid(r, 'ranges') ?? r, 'range').map((x) => ({ x, lo: num(x.getAttribute('lower'), 0), hi: num(x.getAttribute('upper'), 0) }))
    list.sort((a, b) => a.lo - b.lo)
    for (const { x, lo, hi } of list) {
      if (s.breaks.length && Math.abs(s.breaks[s.breaks.length - 1] - lo) > 1e-9 * Math.max(1, Math.abs(lo))) notes.add(T('przedziały z przerwami połączono'))
      if (!s.breaks.length) s.breaks.push(lo)
      s.breaks.push(hi)
      s.classes.push({ label: x.getAttribute('label') || `${lo} – ${hi}`, on: x.getAttribute('render') !== 'false', symbol: sym(x.getAttribute('symbol')) })
    }
  } else if (type === 'RuleRenderer') {
    s.kind = 'rules'
    s.other.on = false
    const walk = (e: Element, parent: string) => {
      const rules = kids(e, 'rule')
      const siblings: string[] = []
      for (const x of rules) {
        const own = x.getAttribute('filter') ?? ''
        const other = own.trim().toUpperCase() === 'ELSE'
        const cond = other ? siblings.map((c) => `NOT coalesce(${c}, false)`).join(' AND ') : own
        if (own && !other) siblings.push(`(${own})`)
        const filter = [parent, cond]
          .filter(Boolean)
          .map((c, _, all) => (all.length > 1 ? `(${c})` : c))
          .join(' AND ')
        if (x.hasAttribute('scalemindenom') || x.hasAttribute('scalemaxdenom')) notes.add(T('zakres skal pojedynczej reguły'))
        if (x.hasAttribute('symbol')) s.classes.push({ label: x.getAttribute('label') || own || T('reguła'), on: x.getAttribute('checkstate') !== '0', symbol: sym(x.getAttribute('symbol')), filter })
        walk(x, filter)
      }
    }
    walk(kid(r, 'rules') ?? r, '')
    // W QGIS obiekt rysują wszystkie pasujące reguły, późniejsze na wierzchu; tu pierwsza na liście.
    s.classes.reverse()
    if (s.classes.length > 1) notes.add(T('obiekt pasujący do kilku reguł dostaje symbol pierwszej'))
  } else throw new Error(T('Styl QML rodzaju „{0}” nie jest obsługiwany.', type))

  if (root.getAttribute('hasScaleBasedVisibilityFlag') === '1') {
    // W QGIS `maxScale` to mianownik największej skali, a `minScale` najmniejszej.
    s.minScale = num(root.getAttribute('maxScale'), 0)
    s.maxScale = num(root.getAttribute('minScale'), 0)
  }
  if (Object.keys(data).length) s.data = data
  qLabels(root, s, notes)
  qChart(root, s, notes)
  const blend = num(kid(root, 'layerOpacity')?.textContent, 1)
  if (file && blend < 1) notes.add(T('krycie całej warstwy ustaw w panelu Warstwy ({0}%)', Math.round(blend * 100)))
  return { style: s, notes: notes.list() }
}

/** Wykres na obiektach: koło i słupki; pozostałe rodzaje trafiają do uwag. */
function qChart(root: Element, s: LayerStyle, notes: Notes) {
  const r = kid(root, 'SingleCategoryDiagramRenderer') ?? kid(root, 'LinearlyInterpolatedDiagramRenderer') ?? kid(root, 'StackedDiagramRenderer')
  const d = kid(r, 'DiagramCategory')
  if (!r || !d || d.getAttribute('enabled') === '0') return
  const type = r.getAttribute('diagramType')
  const parts = kids(d, 'attribute').slice(0, MAX_PARTS)
  if (!parts.length) return
  if (type !== 'Pie' && type !== 'Histogram') return notes.add(T('wykresy na obiektach'))
  const unit = d.getAttribute('sizeType') ?? 'MM'
  const top = num(r.getAttribute('upperValue'), 0)
  const scaled = r.localName.startsWith('Linearly') && top > 0
  s.chart = {
    ...newChart(),
    kind: type === 'Pie' ? 'pie' : 'bars',
    parts: parts.map((p) => {
      const expr = p.getAttribute('field') ?? ''
      return { expr, label: p.getAttribute('label') || expr.replace(/^"|"$/g, ''), color: /^#[0-9a-f]{6}/i.exec(p.getAttribute('color') ?? '')?.[0] ?? '#64748b' }
    }),
    size: Math.round(qSize((scaled ? r.getAttribute('upperWidth') : d.getAttribute('width')) ?? undefined, unit, 12, notes)),
    bySum: scaled,
    max: scaled ? top : 0,
    maxScale: d.getAttribute('scaleBasedVisibility') === '1' ? num(d.getAttribute('minScaleDenominator'), 0) : 0,
  }
  if (scaled) notes.add(T('wielkość wykresu liczy się z sumy jego części'))
}

function qLabels(root: Element, s: LayerStyle, notes: Notes) {
  const l = kid(root, 'labeling')
  if (!l || root.getAttribute('labelsEnabled') === '0') return
  let set = kid(l, 'settings')
  if (l.getAttribute('type') === 'rule-based') {
    set = l.querySelector('settings')
    notes.add(T('etykiety z reguł: użyto pierwszej'))
  }
  const t = kid(set, 'text-style')
  if (!set || !t) return
  const field = t.getAttribute('fieldName') ?? ''
  if (!field) return
  const c = qColor(t.getAttribute('textColor') ?? undefined)
  const b = kid(t, 'text-buffer')
  const halo = b?.getAttribute('bufferDraw') === '1' ? qSize(b.getAttribute('bufferSize') ?? undefined, b.getAttribute('bufferSizeUnits') ?? 'MM', 1, notes) : 0
  const r = kid(set, 'rendering')
  s.label = {
    on: true,
    expr: t.getAttribute('isExpression') === '1' ? field : `"${field.replace(/"/g, '""')}"`,
    size: Math.round(qSize(t.getAttribute('fontSize') ?? undefined, t.getAttribute('fontSizeUnit') ?? 'Point', 9, notes)),
    color: c?.[0] ?? '#000000',
    bold: num(t.getAttribute('fontWeight'), 50) > 60 || /bold/i.test(t.getAttribute('namedStyle') ?? ''),
    halo: Math.round(halo * 10) / 10,
    haloColor: qColor(b?.getAttribute('bufferColor') ?? undefined)?.[0] ?? '#ffffff',
    maxScale: r?.getAttribute('scaleVisibility') === '1' ? num(r.getAttribute('scaleMin') ?? r.getAttribute('scaleMax'), 0) : 0,
  }
}

// --- SLD ---

/** Mianownik skali SLD (piksel 0,28 mm) w skali programu (piksel 1/96 cala). */
const sldScale = (v: number) => Math.round(scaleOf(v * 0.00028))

function sParams(e: Element | null): Map<string, string> {
  const m = new Map<string, string>()
  for (const c of e ? [...e.children] : []) if (c.localName === 'CssParameter' || c.localName === 'SvgParameter') m.set(c.getAttribute('name') ?? '', c.textContent?.trim() ?? '')
  return m
}
const sColor = (v: string | undefined, alt: string) => (/^#[0-9a-f]{6}$/i.test(v ?? '') ? v!.toLowerCase() : alt)

const CMP: Record<string, string> = { PropertyIsEqualTo: '=', PropertyIsNotEqualTo: '<>', PropertyIsLessThan: '<', PropertyIsLessThanOrEqualTo: '<=', PropertyIsGreaterThan: '>', PropertyIsGreaterThanOrEqualTo: '>=' }

function sFilter(e: Element, notes: Notes): string {
  const value = (x: Element | undefined): string => {
    if (!x) return 'NULL'
    const t = x.textContent?.trim() ?? ''
    if (x.localName === 'PropertyName' || x.localName === 'ValueReference') return `"${t.replace(/"/g, '""')}"`
    if (x.localName === 'Literal') return t !== '' && Number.isFinite(Number(t)) && !/^0\d/.test(t) ? t : `'${t.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`
    notes.add(T('działanie {0} w filtrze', x.localName))
    return 'NULL'
  }
  const c = [...e.children]
  if (CMP[e.localName]) return `${value(c[0])} ${CMP[e.localName]} ${value(c[1])}`
  switch (e.localName) {
    case 'And':
    case 'Or':
      return c.map((x) => `(${sFilter(x, notes)})`).join(e.localName === 'And' ? ' AND ' : ' OR ')
    case 'Not':
      return `NOT (${sFilter(c[0], notes)})`
    case 'PropertyIsNull':
      return `${value(c[0])} IS NULL`
    case 'PropertyIsBetween':
      return `${value(c[0])} BETWEEN ${value(c[1]?.children[0])} AND ${value(c[2]?.children[0])}`
    case 'PropertyIsLike': {
      const [wild, one] = [e.getAttribute('wildCard') ?? '*', e.getAttribute('singleChar') ?? '?']
      const p = [...(c[1]?.textContent ?? '')].map((ch) => (ch === wild ? '%' : ch === one ? '_' : ch === '%' || ch === '_' ? `\\\\${ch}` : ch === "'" ? "''" : ch)).join('')
      return `${value(c[0])} LIKE '${p}'`
    }
  }
  notes.add(T('warunek {0} w filtrze', e.localName))
  return 'false'
}

function sSymbol(rule: Element, notes: Notes): MapSymbol | null {
  const out: MapSymbol = { ...SYMBOL, fill: null, stroke: null, fillOpacity: 1 }
  let n = 0
  const fill = (e: Element | null, alt: string) => {
    if (!e) return
    const p = sParams(e)
    const graphic = kid(e, 'GraphicFill', 'Graphic')
    const well = kid(graphic, 'Mark', 'WellKnownName')?.textContent?.trim().toLowerCase() ?? ''
    const brush = ({ 'shape://slash': ['lines', 45], 'shape://backslash': ['lines', -45], 'shape://vertline': ['lines', 90], 'shape://horline': ['lines', 0], 'shape://plus': ['cross', 0], 'shape://times': ['cross', 45], 'shape://dot': ['dots', 0] } as Record<string, ['lines' | 'cross' | 'dots', number]>)[well]
    if (brush) {
      const s = sParams(kid(graphic, 'Mark', 'Stroke'))
      out.hatch = { kind: brush[0], angle: brush[1], gap: Math.max(2, num(kid(graphic, 'Size')?.textContent, 8)), width: num(s.get('stroke-width'), brush[0] === 'dots' ? 2 : 1), color: sColor(s.get('stroke'), '#000000') }
      return
    }
    if (kid(e, 'GraphicFill')) notes.add(T('wypełnienie grafiką zamieniono na jednolite'))
    ;[out.fill, out.fillOpacity] = [sColor(p.get('fill'), alt), num(p.get('fill-opacity'), 1)]
  }
  const stroke = (e: Element | null) => {
    if (!e) return
    const p = sParams(e)
    ;[out.stroke, out.strokeOpacity, out.width] = [sColor(p.get('stroke'), '#000000'), num(p.get('stroke-opacity'), 1), num(p.get('stroke-width'), 1)]
    const d = p.get('stroke-dasharray')?.trim().split(/[\s,]+/).map(Number)
    if (d && (d.length === 2 || d.length === 4) && d.every((v) => v > 0)) out.pattern = d
    if (d?.length) out.dash = d.length >= 4 ? 'dashdot' : d[0] <= 2 * out.width ? 'dot' : 'dash'
  }
  for (const e of [...rule.children]) {
    if (e.localName === 'PolygonSymbolizer') {
      fill(kid(e, 'Fill'), '#808080')
      stroke(kid(e, 'Stroke'))
    } else if (e.localName === 'LineSymbolizer') stroke(kid(e, 'Stroke'))
    else if (e.localName === 'PointSymbolizer') {
      const g = kid(e, 'Graphic')
      const m = kid(g, 'Mark')
      if (!m) notes.add(T('symbol graficzny zamieniono na koło'))
      const name = kid(m, 'WellKnownName')?.textContent?.trim().toLowerCase() ?? 'square'
      if (m && !Q_SHAPE[name]) notes.add(T('kształt „{0}” zamieniono na koło', name))
      out.shape = m ? (Q_SHAPE[name] ?? 'circle') : 'circle'
      out.size = num(kid(g, 'Size')?.textContent, 6)
      fill(kid(m, 'Fill'), '#808080')
      stroke(kid(m, 'Stroke'))
      if (!m) [out.fill, out.fillOpacity] = ['#808080', 1]
    } else {
      if (e.localName.endsWith('Symbolizer') && e.localName !== 'TextSymbolizer') notes.add(e.localName)
      continue
    }
    if (n++) notes.add(T('symbol z kilku warstw połączono w jedną'))
  }
  return n ? out : null
}

function sld(root: Element): Imported {
  const notes = new Notes()
  const s = newStyle('rules')
  s.other.on = false
  const styles = [...root.getElementsByTagNameNS('*', 'FeatureTypeStyle')]
  if (root.localName === 'FeatureTypeStyle') styles.push(root)
  const rules = styles.flatMap((f) => kids(f, 'Rule'))
  if (!rules.length) throw new Error(T('Styl SLD nie ma reguł dla obiektów.'))
  if (styles.length > 1) notes.add(T('obiekt pasujący do kilku reguł dostaje symbol pierwszej'))
  const plain: string[] = []
  const ranges = new Set<string>()
  for (const r of rules) {
    const f = kid(r, 'Filter')
    const own = f?.children[0] ? sFilter(f.children[0], notes) : ''
    const filter = kid(r, 'ElseFilter') ? plain.map((c) => `NOT coalesce(${c}, false)`).join(' AND ') : own
    if (own) plain.push(`(${own})`)
    const [lo, hi] = ['MinScaleDenominator', 'MaxScaleDenominator'].map((k) => num(kid(r, k)?.textContent, 0))
    const symbol = sSymbol(r, notes)
    // Reguła z samą etykietą ma w plikach QGIS osobny zakres skal.
    if (symbol) ranges.add(`${lo}|${hi}`)
    const name = kid(r, 'Title')?.textContent?.trim() || kid(r, 'Description', 'Title')?.textContent?.trim() || kid(r, 'Name')?.textContent?.trim()
    if (symbol) s.classes.push({ label: name || filter || T('reguła'), on: true, symbol, filter } satisfies StyleClass)
    const t = kid(r, 'TextSymbolizer')
    if (t && !s.label.on) {
      const p = kid(t, 'Label', 'PropertyName')
      if (!p) notes.add(T('etykieta złożona z działań'))
      else {
        const font = sParams(kid(t, 'Font'))
        const h = kid(t, 'Halo')
        s.label = {
          ...s.label,
          on: true,
          expr: `"${(p.textContent?.trim() ?? '').replace(/"/g, '""')}"`,
          size: num(font.get('font-size'), 10),
          bold: font.get('font-weight') === 'bold',
          color: sColor(sParams(kid(t, 'Fill')).get('fill'), '#000000'),
          halo: h ? num(kid(h, 'Radius')?.textContent, 1) : 0,
          haloColor: sColor(sParams(kid(h, 'Fill')).get('fill'), '#ffffff'),
        }
      }
    }
  }
  // Późniejsza reguła rysuje się na wierzchu, a tu decyduje pierwsza na liście.
  s.classes.reverse()
  if (ranges.size === 1) {
    const [lo, hi] = [...ranges][0].split('|').map(Number)
    ;[s.minScale, s.maxScale] = [lo ? sldScale(lo) : 0, hi ? sldScale(hi) : 0]
  } else notes.add(T('zakres skal pojedynczej reguły'))
  // Jedna reguła bez warunku to po prostu jeden symbol.
  if (s.classes.length === 1 && !s.classes[0].filter) {
    s.kind = 'one'
    s.base = s.classes[0].symbol
    s.classes = []
  }
  return { style: s, notes: notes.list() }
}
