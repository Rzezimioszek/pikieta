// Pobiera wykaz usług Geoportalu (https://www.geoportal.gov.pl/pl/usluga/wykaz-uslug/) do pliku wbudowanego
// w program: `node scripts/gugik.mjs`. Uruchamiane ręcznie; wersja na komputer odświeża wykaz sama.
import { writeFileSync } from 'node:fs'
import { CATALOGS, LIST_URL, readCatalog, unique } from '../src/lib/pl/register-read.js'

const out = []
for (const [name, kind] of CATALOGS) {
  const r = await fetch(LIST_URL(name))
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`)
  const list = readCatalog(await r.json(), kind)
  if (!list.length) throw new Error(`${name}: pusty wykaz`)
  console.log(name, list.length)
  out.push(...list)
}
const date = new Date().toISOString().slice(0, 10)
writeFileSync(new URL('../src/lib/pl/register.json', import.meta.url), `{"date":"${date}","list":[\n${unique(out).map((e) => JSON.stringify(e)).join(',\n')}\n]}\n`)
