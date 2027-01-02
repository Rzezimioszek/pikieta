// Opcje WFS przy dodawaniu (zakres, stronicowanie, wersja) i pobieranie, które nie staje na pojedynczych błędach.
import type { Page, Route } from '@playwright/test'
import { App, expect, test } from './app'

/** Siatka `SIDE` × `SIDE` działek 20×20 m od (6420000, 5650000) w PL-2000 strefa 6: osie rozpoznaje program. */
const [E0, N0, STEP, SIDE] = [6420000, 5650000, 20, 110]
const ALL = SIDE * SIDE
interface Server {
  urls: URLSearchParams[]
  /** Odpowiedź zamiast obiektów, np. błąd. */
  spoil?: (q: URLSearchParams, n: number) => number | undefined
  /** Limit serwera na odpowiedź. */
  limit: number
}
const member = (i: number, j: number) => {
  const [e, n] = [E0 + i * STEP, N0 + j * STEP]
  const at = [[n, e], [n, e + 18], [n + 18, e + 18], [n, e]].flat().join(' ')
  return `<wfs:member><e:dz gml:id="dz.${i}.${j}"><e:nr>${i}/${j}</e:nr><e:geom><gml:Polygon srsName="EPSG:2177"><gml:exterior><gml:LinearRing><gml:posList>${at}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></e:geom></e:dz></wfs:member>`
}
const caps = (version: string) => `<?xml version="1.0"?><wfs:WFS_Capabilities version="${version}" xmlns:wfs="http://www.opengis.net/wfs/2.0" xmlns:ows="http://www.opengis.net/ows/1.1">
<ows:ServiceIdentification><ows:Title>EGiB testowa</ows:Title><ows:ServiceTypeVersion>1.0.0</ows:ServiceTypeVersion><ows:ServiceTypeVersion>1.1.0</ows:ServiceTypeVersion><ows:ServiceTypeVersion>2.0.0</ows:ServiceTypeVersion></ows:ServiceIdentification>
<ows:OperationsMetadata><ows:Constraint name="ImplementsResultPaging"><ows:NoValues/><ows:DefaultValue>TRUE</ows:DefaultValue></ows:Constraint><ows:Constraint name="CountDefault"><ows:NoValues/><ows:DefaultValue>500</ows:DefaultValue></ows:Constraint></ows:OperationsMetadata>
<wfs:FeatureTypeList><wfs:FeatureType><wfs:Name>e:dz</wfs:Name><wfs:Title>Działki</wfs:Title><wfs:DefaultCRS>urn:ogc:def:crs:EPSG::2177</wfs:DefaultCRS><ows:WGS84BoundingBox><ows:LowerCorner>16.8 50.9</ows:LowerCorner><ows:UpperCorner>17.2 51.1</ows:UpperCorner></ows:WGS84BoundingBox></wfs:FeatureType></wfs:FeatureTypeList></wfs:WFS_Capabilities>`

/** Serwer w kolejności osi EPSG: północ, wschód w zapytaniu i w odpowiedzi. */
async function serve(page: Page, limit = 1000) {
  const s: Server = { urls: [], limit }
  await page.route(/wfs\.example\.pl/, (route: Route) => {
    const q = new URL(route.request().url()).searchParams
    const xml = (body: string, status = 200) => route.fulfill({ status, headers: { 'access-control-allow-origin': '*', 'content-type': 'text/xml' }, body })
    if (q.get('REQUEST') === 'GetCapabilities') return (s.urls.push(q), xml(caps(q.get('VERSION') ?? '1.1.0')))
    if (q.get('REQUEST') !== 'GetFeature') return xml('<x/>')
    const box = q.get('BBOX')?.split(',').slice(0, 4).map(Number) ?? [0, 0, 9e6, 9e6]
    const clamp = (v: number) => Math.max(0, Math.min(SIDE - 1, v))
    const outside = box[2] < N0 || box[3] < E0 || box[0] > N0 + SIDE * STEP || box[1] > E0 + SIDE * STEP
    const [j0, i0, j1, i1] = [box[0] - N0, box[1] - E0, box[2] - N0, box[3] - E0].map((v) => clamp(Math.floor(v / STEP)))
    const [w, h] = outside ? [0, 0] : [i1 - i0 + 1, j1 - j0 + 1]
    const head = (n: number | string, body = '') => `<?xml version="1.0"?><wfs:FeatureCollection xmlns:wfs="http://www.opengis.net/wfs/2.0" xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:e="urn:e" numberMatched="${n}">${body}</wfs:FeatureCollection>`
    if (q.get('RESULTTYPE') === 'hits') return xml(head(w * h))
    s.urls.push(q)
    const bad = s.spoil?.(q, w * h)
    if (bad) return xml('błąd', bad)
    const from = Number(q.get('STARTINDEX') ?? 0)
    const n = Math.min(s.limit, Number(q.get('COUNT') ?? 1e9), Math.max(0, w * h - from))
    let body = ''
    for (let k = from; k < from + n; k++) body += member(i0 + (k % w), j0 + Math.floor(k / w))
    return xml(head('unknown', body))
  })
  return s
}
const asked = (s: Server) => s.urls.filter((q) => q.get('REQUEST') === 'GetFeature')
const service = { id: 'u-1', user: true, kind: 'wfs', label: 'Siatka', group: 'Moje', url: 'https://wfs.example.pl/ows', layers: 'e:dz', crs: ['EPSG:2177'], cors: true, attribution: '', version: '2.0.0', color: '#e11d48', bbox: [16.8, 50.9, 17.2, 51.1] }
const whole = (more: object = {}, bbox: number[] | undefined = service.bbox) => ({ crs: 'EPSG:2177', ui: { services: [{ ...service, ...more }], layers: [{ id: 'u-1', visible: true, opacity: 1, whole: { total: ALL, bbox } }], side: 'layers' } })
const view = App.view(E0 + 1100, N0 + 1100, 1, 2177)
const sub = (page: Page) => page.locator('section.layers').getByText(/w widoku|wczytywanie|Cała usługa|Fragmenty|Błąd|HTTP/)
const FULL = /^Cała usługa: 12\s100 obiektów · GPU$/

test('cała usługa w PL-2000 z rozpoznawaniem osi: pola zamiast coraz dalszych stron', async ({ app, page }) => {
  const s = await serve(page)
  await app.open(whole(), view)
  await app.layers()
  await expect(sub(page)).toHaveText(FULL, { timeout: 30_000 })
  expect(asked(s).every((q) => q.get('BBOX'))).toBe(true)
})

test('bez zasięgu w opisie usługi: strona po stronie do końca', async ({ app, page }) => {
  const s = await serve(page)
  await app.open(whole({ bbox: [0, 0, 1, 1] }, [0, 0, 1, 1]), view)
  await app.layers()
  await expect(sub(page)).toHaveText(FULL, { timeout: 30_000 })
  expect(asked(s).some((q) => q.get('STARTINDEX') === '12000')).toBe(true)
})

test('zasięg w opisie za mały: brakujące obiekty dochodzą', async ({ app, page }) => {
  await serve(page)
  const small = [16.86, 50.98, 16.87, 50.99]
  await app.open(whole({ bbox: small }, small), view)
  await app.layers()
  await expect(sub(page)).toHaveText(FULL, { timeout: 30_000 })
})

test('błąd jednego pola nie zatrzymuje reszty, a po ustąpieniu dochodzi tylko ono', async ({ app, page }) => {
  test.setTimeout(90_000)
  const s = await serve(page)
  let broken = ''
  s.spoil = (q, n) => {
    if (!broken && n > 0 && n < 1000 && asked(s).length > 6) broken = q.get('BBOX')!
    // HTTP 400 nie minie samo, więc program odkłada pole od razu.
    return broken && q.get('BBOX') === broken ? 400 : undefined
  }
  await app.open(whole(), view)
  const panel = await app.layers()
  await expect(sub(page)).toContainText('Fragmenty obszaru, których serwer nie oddał mimo kilku prób: 1', { timeout: 30_000 })
  s.spoil = undefined
  const before = asked(s).length
  await panel.getByRole('button', { name: /Siatka/ }).last().click()
  await page.getByRole('button', { name: 'Spróbuj dalej' }).click()
  await expect(sub(page)).toHaveText(FULL, { timeout: 30_000 })
  expect(asked(s).length - before).toBeLessThan(12)
})

test('chwilowy błąd 503 program ponawia sam', async ({ app, page }) => {
  const s = await serve(page)
  let left = 2
  s.spoil = () => (asked(s).length > 5 && left-- > 0 ? 503 : undefined)
  await app.open(whole(), view)
  await app.layers()
  await expect(sub(page)).toHaveText(FULL, { timeout: 30_000 })
})

test('503 na pierwsze zapytania o obiekty nie przerywa pobierania', async ({ app, page }) => {
  const s = await serve(page)
  let left = 2
  s.spoil = () => (left-- > 0 ? 503 : undefined)
  await app.open(whole(), view)
  await app.layers()
  await expect(sub(page)).toHaveText(FULL, { timeout: 30_000 })
})

test('bez stronicowania: jedno zapytanie, a uciętą odpowiedź uzupełniają mniejsze pola', async ({ app, page }) => {
  const s = await serve(page, 1e9)
  await app.open(whole({ paging: false }), view)
  await app.layers()
  await expect(sub(page)).toHaveText(FULL, { timeout: 30_000 })
  expect(asked(s)).toHaveLength(1)
  s.limit = 1000
  s.urls = []
  await app.reload()
  await app.layers()
  await expect(sub(page)).toHaveText(FULL, { timeout: 30_000 })
  expect(asked(s).every((q) => !q.has('COUNT') && !q.has('STARTINDEX'))).toBe(true)
})

test('okno dodawania: najnowsza wersja, limit serwera, wszystkie obiekty od razu', async ({ app, page }) => {
  const s = await serve(page, 500)
  await app.open({ crs: 'EPSG:2177', ui: { side: 'layers' } }, view)
  const panel = await app.layers()
  await panel.getByRole('button', { name: 'Dodaj usługę' }).click()
  const d = page.getByRole('dialog')
  await d.getByRole('tab', { name: 'Usługa z adresu' }).click()
  await d.getByLabel('Adres usługi').fill('https://wfs.example.pl/ows?service=WFS')
  await d.getByRole('button', { name: 'Sprawdź usługę' }).click()
  // Serwer sam odpowiada wersją 1.1.0, ale wymienia też 2.0.0.
  const version = d.getByLabel('Wersja WFS')
  await expect(version).toHaveValue('2.0.0')
  await expect(version.locator('option')).toHaveText(['2.0.0 (najnowsza)', '1.1.0', '1.0.0'])
  await expect(d.getByLabel('Obiektów na stronie')).toHaveValue('500')
  await expect(d.getByText('Serwer oddaje najwyżej 500 naraz.')).toBeVisible()
  await expect(d.getByLabel('Tylko w zasięgu mapy')).toBeChecked()
  if (process.env.SHOT) await d.screenshot({ path: `${process.env.SHOT}/add.png` })
  await version.selectOption('1.1.0')
  await expect.poll(() => s.urls.filter((q) => q.get('REQUEST') === 'GetCapabilities').at(-1)?.get('VERSION')).toBe('1.1.0')
  await expect(version).toHaveValue('1.1.0')
  await expect(version.locator('option')).toHaveCount(3)
  await version.selectOption('2.0.0')
  await expect(version).toHaveValue('2.0.0')
  await d.getByLabel('Obiektów na stronie').fill('250')
  await d.getByLabel('Wszystkie obiekty').check()
  await d.getByRole('button', { name: 'Dodaj jako nakładkę' }).click()
  await expect(sub(page)).toHaveText(FULL, { timeout: 30_000 })
  expect(asked(s).every((q) => q.get('VERSION') === '2.0.0' && q.get('COUNT') === '250')).toBe(true)
  await panel.getByRole('button', { name: /Działki/ }).last().click()
  await expect(panel.getByLabel('Obiektów na stronie')).toHaveValue('250')
  if (process.env.SHOT) await panel.screenshot({ path: `${process.env.SHOT}/panel.png` })
})
