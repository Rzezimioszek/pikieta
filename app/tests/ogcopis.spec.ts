// Karta „O usłudze” zgodna z wtyczką Power OGC (wzorzec `wzor.json` zrobiła sama wtyczka z tych samych odpowiedzi serwerów)
// i lista „Moje usługi”.
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { expect, test, type App } from './app'
import { cleanAddress, isSame, listText, readList } from '../src/lib/addresslist'

const DIR = 'tests/data/uslugi/opisy'
const doc = (n: string) => gunzipSync(readFileSync(`${DIR}/${n}.gz`))
type Gold = Record<string, { kind: string; sections: [string, [string, string, string][]][] }>
const gold = JSON.parse(readFileSync(`${DIR}/wzor.json`, 'utf8')) as Gold
const HOST = 'https://usluga.test/ogc'

async function openDialog(app: App, english = false) {
  await app.tab(english ? 'Map' : 'Mapa')
  await app.page.locator('#ribbon-panel').getByRole('button', { name: english ? 'From address' : 'Z adresu' }).click()
}

for (const [name, g] of Object.entries(gold))
  test(`opis usługi jak w Power OGC: ${name}`, async ({ app, page }) => {
    await page.addInitScript(() => localStorage.setItem('pikieta.lang', 'en'))
    await page.route(/usluga\.test/, (route) => {
      const u = new URL(route.request().url())
      const reply = (n: string) => route.fulfill({ body: doc(n), headers: { 'access-control-allow-origin': '*' } })
      if (g.kind !== 'oapif') return u.searchParams.get('SERVICE')?.toLowerCase() === g.kind ? reply(`${name}.xml`) : route.fulfill({ status: 404, body: '' })
      if (u.pathname.endsWith('/conformance')) return reply(`${name}-conformance.json`)
      if (u.pathname.endsWith('/collections')) return name === 'pygeoapi' ? reply(`${name}-collections.json`) : route.fulfill({ body: '{"collections":[{"id":"a"}]}', headers: { 'access-control-allow-origin': '*' } })
      if (/openapi|api/.test(u.pathname)) return reply(`${name}-api.json`)
      return reply(`${name}-landing.json`)
    })
    // Adres OpenAPI ze strony startowej prowadzi do prawdziwego serwera.
    await page.route(/demo\.(pygeoapi|ldproxy)/, (route) => route.fulfill({ body: doc(`${name}-api.json`), headers: { 'access-control-allow-origin': '*' } }))
    await app.open()
    await openDialog(app, true)
    const d = page.getByRole('dialog')
    await d.getByLabel('Service address').fill(HOST)
    await d.getByLabel('Type').selectOption(g.kind)
    await d.getByRole('button', { name: 'Check the service' }).click()
    await d.getByRole('button', { name: 'About the service' }).click()
    await expect(d.locator('.about section').first()).toBeVisible({ timeout: 20_000 })
    while (await d.locator('.about .link', { hasText: 'show all' }).count()) await d.locator('.about .link', { hasText: 'show all' }).first().click()
    const got = await d.locator('.about section').evaluateAll((list) =>
      list.map((s) => [
        s.querySelector('h4')!.textContent,
        [...s.querySelectorAll('.row')].map((r) => {
          const state = ['yes', 'no', 'warn', 'unknown'].find((c) => r.classList.contains(c)) ?? ''
          const label = [...r.querySelector('dt')!.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('')
          return [label.trim(), (r.querySelector('dd')?.textContent ?? '').trim(), state]
        }),
      ]),
    )
    // Długie adresy i listy zawijają się w karcie.
    expect(await d.locator('.about').evaluate((e) => [e, ...e.querySelectorAll('section, dd, button')].every((x) => x.scrollWidth <= x.clientWidth + 1 || getComputedStyle(x).display === 'inline'))).toBe(true)
    // Pikieta nazywa kartę dostawcy inaczej, a dostęp z przeglądarki sprawdza sama.
    const title = (t: string) => (t === 'About the service' ? 'Description and provider' : t)
    const mine = new Map(got.map(([t, r]) => [t as string, r as string[][]]))
    if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/opis-${name}.png` })
    for (const [t, rows] of g.sections) {
      const norm = (r: string[]) => [r[0], r[1].replace(/\s+/g, ' ').trim(), r[2]]
      const skip = name === 'ldproxy' && t === 'Limits and formats'
      if (!skip) expect((mine.get(title(t)) ?? []).map(norm), t).toEqual(rows.map(norm))
    }
    expect(mine.get('Access from web pages (CORS)')?.[0][2]).toBe('yes')
  })

test('lista adresów: hasła, klucze, plik własny, QGIS i wiersze', () => {
  expect(cleanAddress('https://jan:tajne@serwer.pl/wfs?map=a&password=x')).toEqual({ url: 'https://serwer.pl/wfs?map=a', secret: true, key: false })
  expect(cleanAddress('https://serwer.pl/wms?token=abc')).toEqual({ url: 'https://serwer.pl/wms?token=abc', secret: false, key: true })
  expect(cleanAddress('https://t.pl/{z}/{x}/{y}.png')!.url).toBe('https://t.pl/{z}/{x}/{y}.png')
  expect(cleanAddress('https://a:b@t.pl/{z}/{x}/{y}.png')!.url).toBe('https://t.pl/{z}/{x}/{y}.png')
  expect(cleanAddress('ftp://x')).toBeNull()
  const a = { id: '1', url: 'https://serwer.pl/wms', kind: 'wms', name: 'Powiat', group: 'EGiB', note: 'n' }
  expect(isSame(a, 'http://SERWER.pl/wms/', 'wms')).toBe(true)
  expect(isSame(a, 'https://serwer.pl/wms', 'wfs')).toBe(false)
  const { id: _, ...plain } = a
  expect(readList(listText([a]), () => null)).toEqual([plain])
  expect(readList('Orto; https://a.pl/wmts\n\nhttps://b.pl/wfs', () => null)).toEqual([
    { url: 'https://a.pl/wmts', kind: 'auto', name: 'Orto', group: '', note: '' },
    { url: 'https://b.pl/wfs', kind: 'auto', name: '', group: '', note: '' },
  ])
  expect(readList('nic tu nie ma', () => null)).toBeNull()
  expect(readList('{"a":1}', () => null)).toBeNull()
})

test('Moje usługi: zapis bez dodawania warstwy, otwarcie, zmiana, plik i połączenia z QGIS', async ({ app, page }) => {
  await page.route(/usluga\.test/, (route) =>
    /SERVICE=WMS/i.test(route.request().url()) ? route.fulfill({ body: doc('wms-prg.xml'), headers: { 'access-control-allow-origin': '*' } }) : route.fulfill({ status: 404, body: '' }),
  )
  await app.open()
  await openDialog(app)
  const d = page.getByRole('dialog')
  await d.getByLabel('Adres usługi').fill('https://jan:tajne@usluga.test/ogc')
  await d.getByLabel('Rodzaj').selectOption('wms')
  // Przeglądarka nie wyśle zapytania z hasłem w adresie, więc sprawdzamy adres bez niego.
  await d.getByLabel('Adres usługi').fill(HOST)
  await d.getByRole('button', { name: 'Sprawdź usługę' }).click()
  await d.getByRole('button', { name: 'Zapisz adres' }).click()
  await expect(d.getByRole('button', { name: 'Adres zapisany' })).toBeDisabled()
  await d.getByRole('tab', { name: 'Moje usługi (1)' }).click()
  const row = d.locator('.mine li')
  await expect(row).toHaveCount(1)
  // Zmiana nazwy, grupy i adresu z hasłem: hasło nie zostaje.
  await row.getByRole('button', { name: /^Zmień/ }).click()
  await d.locator('.edit').getByLabel('Nazwa').fill('Granice')
  await d.locator('.edit').getByLabel('Grupa').fill('GUGiK')
  await d.locator('.edit').getByLabel('Adres usługi').fill('https://jan:tajne@usluga.test/ogc')
  await d.locator('.edit').getByRole('button', { name: 'Zapisz', exact: true }).click()
  await expect(row).toContainText('Granice')
  await expect(d.locator('.mine .group')).toHaveText('GUGiK')
  const file = await app.save(() => d.getByRole('button', { name: 'Zapisz do pliku' }).click())
  expect(file.bytes.toString()).not.toContain('tajne')
  expect(JSON.parse(file.bytes.toString()).services[0]).toEqual({ url: HOST, kind: 'wms', name: 'Granice', group: 'GUGiK', note: '' })
  // Połączenia zapisane w QGIS; jedno już jest na liście pod innym rodzajem.
  const qgis = `<!DOCTYPE connections><qgsWFSConnections version="1.0"><wfs name="Powiat" url="https://powiat.test/wfs" version="auto" username="u" password="p"/><wfs name="API" url="https://powiat.test/api" version="OGC_API_FEATURES"/></qgsWFSConnections>`
  const chooser = page.waitForEvent('filechooser')
  await d.getByRole('button', { name: 'Wczytaj z pliku' }).click()
  await (await chooser).setFiles({ name: 'qgis.xml', mimeType: 'text/xml', buffer: Buffer.from(qgis) })
  await expect(row).toHaveCount(3)
  await expect(d.locator('.mine')).toContainText('OGC API Features · https://powiat.test/api')
  // Zostaje po ponownym uruchomieniu, a kliknięcie od razu sprawdza usługę.
  await app.reload()
  await openDialog(app)
  await d.getByRole('tab', { name: 'Moje usługi (3)' }).click()
  await d.getByRole('button', { name: /^Granice/ }).click()
  await expect(d.locator('.offer').first()).toBeVisible()
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/uslugi.png` })
})
