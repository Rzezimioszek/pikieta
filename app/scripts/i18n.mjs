// Kompletność słownika angielskiego: każdy tekst w `T('…')` ma tłumaczenie z tymi samymi miejscami na
// wartości, w słowniku nie ma zbędnych wpisów, a w kodzie nie ma polskich napisów poza `T`.
// Uruchomienie: `npm run i18n`; wynik różny od zera przerywa CI.
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const ts = createRequire(import.meta.url)('typescript')

const en = JSON.parse(readFileSync('src/lib/i18n/en.json', 'utf8'))
const core = JSON.parse(readFileSync('src/lib/i18n/en-core.json', 'utf8'))
const files = readdirSync('src', { recursive: true })
  .filter((f) => /\.(ts|svelte)$/.test(f) && !/wasm|i18n|(gml|grid)\.worker/.test(f))
  .map((f) => `src/${f}`)

// Windows nie rozróżnia wielkości liter: `CoordBar.svelte` i `coordbar.svelte.ts` byłyby tam tym samym modułem.
const twins = files.map((f) => f.replace(/\.ts$/, '').toLowerCase()).filter((f, i, all) => all.indexOf(f) !== i)
if (twins.length) {
  console.error(`Nazwy różniące się tylko wielkością liter: ${twins.join(', ')}`)
  process.exit(1)
}

// Napisy widoczne tylko w dzienniku pomiarów i dla programisty.
const INTERNAL = /^(timed|note|untilFrame)$/
// Wybór języka, komentarze w shaderze, nazwy własne, rodzaje wyników wyszukiwania (dane) i wątek roboczy,
// którego komunikaty tłumaczy `coreText` w wątku głównym.
const ALLOWED = /^(Język \/ Language|#version|© GDOŚ|działka$|miejscowość$)|^$/
const POLISH = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/
// Wydruk o działce z polskiej ewidencji jest po polsku w każdym języku programu.
const POLISH_ONLY = /(pl\/wypis|gml2021\/signs)\.ts$/
const used = new Map()
const loose = []

function scan(code, file) {
  const sf = ts.createSourceFile('a.ts', code, 99, true)
  const visit = (n) => {
    if (ts.isTypeNode(n)) return
    if (ts.isPropertyAssignment(n)) return visit(n.initializer)
    if (ts.isCallExpression(n)) {
      const name = n.expression.getText()
      if (INTERNAL.test(name)) return n.arguments.slice(1).forEach(visit)
      if (name === 'T') {
        const [key, ...args] = n.arguments
        if (ts.isStringLiteralLike(key)) used.set(key.text, file)
        else loose.push(`${file}: T() z tekstem niestałym`)
        return args.forEach(visit)
      }
    }
    if ((ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n)) && POLISH.test(n.text) && !POLISH_ONLY.test(file) && !ALLOWED.test(n.text) && !/etapy wczytania/.test(n.text)) loose.push(`${file}: ${n.text.slice(0, 80)}`)
    ts.forEachChild(n, visit)
  }
  visit(sf)
}

const { parse } = await import(new URL('../node_modules/svelte/src/compiler/index.js', import.meta.url))
for (const file of files) {
  const src = readFileSync(file, 'utf8')
  if (file.endsWith('.ts')) {
    scan(src, file)
    continue
  }
  const ast = parse(src, { modern: true })
  for (const s of [ast.module, ast.instance]) if (s) scan(src.slice(s.content.start, s.content.end), file)
  const walk = (n) => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) return n.forEach(walk)
    if (n.type === 'Text' && POLISH.test(n.data) && !ALLOWED.test(n.data)) loose.push(`${file}: ${n.data.trim().slice(0, 80)}`)
    // Wyrażenia w znacznikach: całe jako kod.
    if (/Expression$|^Identifier$|^Literal$|^TemplateLiteral$/.test(n.type ?? '')) return scan(`(${src.slice(n.start, n.end)})`, file)
    for (const k in n) if (!['parent', 'metadata', 'loc', 'name_loc'].includes(k)) walk(n[k])
  }
  walk(ast.fragment)
}

const places = (s) => [...new Set(s.match(/\{\d/g) ?? [])].sort().join()
// Opisy narzędzi analizy tłumaczy `coreText`; rejestr jest w `crates/pikieta-tools`.
const tools = JSON.parse(readFileSync('src/lib/tools.json', 'utf8'))
const shown = tools.flatMap((t) => [t.group, t.title, t.about, ...t.params.flatMap((p) => [p.label, p.help, ...(p.kind.options ?? []).map((o) => o[1])])]).filter(Boolean)

const problems = [
  ...[...new Set(shown)].filter((k) => !(k in core) && !(k in en)).map((k) => `brak tłumaczenia (narzędzia): ${k}`),
  ...[...used].filter(([k]) => !(k in en)).map(([k, f]) => `brak tłumaczenia (${f}): ${k}`),
  ...Object.keys(en).filter((k) => !used.has(k)).map((k) => `zbędny wpis: ${k}`),
  ...[...Object.entries(en), ...Object.entries(core)].filter(([k, v]) => places(k) !== places(v)).map(([k]) => `inne miejsca na wartości: ${k}`),
  ...loose.map((l) => `tekst poza T(): ${l}`),
]
for (const p of problems) console.log(p)
console.log(`${used.size} tekstów, ${problems.length} uwag`)
process.exitCode = problems.length ? 1 : 0
