// Edycja przez WFS-T na małym serwerze w teście: trzyma obiekty, odpowiada w GML i wykonuje Transaction.
import type { Page } from '@playwright/test'
import { App, expect, test } from './app'

interface Row {
  id: string
  numer: string
  pow: string
  /** Pierścień [wschód, północ]. */
  ring: [number, number][]
}
const E0 = 637200
const N0 = 486700
const square = (dx: number): [number, number][] => [[0, 0], [40, 0], [40, 40], [0, 40], [0, 0]].map(([x, y]) => [E0 + dx + x, N0 + y])

/** Serwer w wersji `version`; `north`: współrzędne w kolejności północ, wschód. */
async function server(page: Page, version: '1.1.0' | '2.0.0', north: boolean) {
  const rows: Row[] = [
    { id: 'dzialki.1', numer: '12/3', pow: '1600.5', ring: square(0) },
    { id: 'dzialki.2', numer: 'źdźbło & "x"', pow: '1600', ring: square(50) },
    { id: 'dzialki.3', numer: '14', pow: '', ring: square(100) },
  ]
  const posts: { body: string; auth: string | undefined }[] = []
  const v2 = version === '2.0.0'
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
  const pos = (r: [number, number][]) => r.map(([e, n]) => (north ? `${n} ${e}` : `${e} ${n}`)).join(' ')
  const [wfs, gml] = v2 ? ['http://www.opengis.net/wfs/2.0', 'http://www.opengis.net/gml/3.2'] : ['http://www.opengis.net/wfs', 'http://www.opengis.net/gml']
  const collection = (list: Row[]) =>
    `<?xml version="1.0"?><wfs:FeatureCollection xmlns:wfs="${wfs}" xmlns:gml="${gml}" xmlns:e="http://example.pl/e" numberMatched="${list.length}">` +
    list
      .map((r) => {
        const poly = `<gml:Polygon srsName="EPSG:2180"${v2 ? ` gml:id="p${r.id}"` : ''}><gml:exterior><gml:LinearRing><gml:posList>${pos(r.ring)}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon>`
        const f = `<e:dzialki gml:id="${r.id}"><e:numer>${esc(r.numer)}</e:numer>${r.pow ? `<e:pow>${r.pow}</e:pow>` : ''}<e:geom><gml:MultiSurface srsName="EPSG:2180"${v2 ? ` gml:id="m${r.id}"` : ''}><gml:surfaceMember>${poly}</gml:surfaceMember></gml:MultiSurface></e:geom></e:dzialki>`
        return v2 ? `<wfs:member>${f}</wfs:member>` : `<gml:featureMember>${f}</gml:featureMember>`
      })
      .join('') +
    '</wfs:FeatureCollection>'
  const schema = `<?xml version="1.0"?><xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:gml="${gml}" xmlns:e="http://example.pl/e" targetNamespace="http://example.pl/e">
    <xsd:complexType name="dzialkiType"><xsd:complexContent><xsd:extension base="gml:AbstractFeatureType"><xsd:sequence>
      <xsd:element minOccurs="1" name="numer" type="xsd:string"/><xsd:element minOccurs="0" name="pow" nillable="true" type="xsd:double"/>
      <xsd:element minOccurs="0" name="geom" nillable="true" type="gml:MultiSurfacePropertyType"/>
    </xsd:sequence></xsd:extension></xsd:complexContent></xsd:complexType>
    <xsd:element name="dzialki" type="e:dzialkiType"/></xsd:schema>`
  await page.route('https://wfs.example.pl/**', async (route) => {
    const rq = route.request()
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization, content-type' }
    if (rq.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    const xml = (body: string) => route.fulfill({ body, headers: { ...cors, 'content-type': 'text/xml' } })
    if (rq.method() === 'POST') {
      const body = rq.postData() ?? ''
      posts.push({ body, auth: rq.headers().authorization })
      if (!rq.headers().authorization) return route.fulfill({ status: 401, body: '', headers: cors })
      const count = (t: string) => body.split(`<wfs:${t}`).length - 1
      for (const u of body.matchAll(/<wfs:Update[\s\S]*?<\/wfs:Update>/g)) {
        const row = rows.find((r) => u[0].includes(`"${r.id}"`))!
        const v = /numer<\/wfs:\w+><wfs:Value>([^<]*)</.exec(u[0])
        if (v) row.numer = v[1]
        const g = /<gml:posList>([^<]*)</.exec(u[0])
        if (g) {
          const n = g[1].split(' ').map(Number)
          row.ring = Array.from({ length: n.length / 2 }, (_, i) => (north ? [n[2 * i + 1], n[2 * i]] : [n[2 * i], n[2 * i + 1]]))
        }
      }
      const gone = [...body.matchAll(/<wfs:Delete[\s\S]*?<\/wfs:Delete>/g)].flatMap((d) => rows.filter((r) => d[0].includes(`"${r.id}"`)))
      for (const r of gone) rows.splice(rows.indexOf(r), 1)
      return xml(`<wfs:TransactionResponse xmlns:wfs="${wfs}" version="${version}"><wfs:TransactionSummary><wfs:totalInserted>${count('Insert')}</wfs:totalInserted><wfs:totalUpdated>${count('Update')}</wfs:totalUpdated><wfs:totalDeleted>${gone.length}</wfs:totalDeleted></wfs:TransactionSummary></wfs:TransactionResponse>`)
    }
    const q = new URL(rq.url()).searchParams
    if (q.get('REQUEST') === 'DescribeFeatureType') return xml(schema)
    const ids = (q.get('RESOURCEID') ?? q.get('FEATUREID'))?.split(',')
    return xml(collection(ids ? rows.filter((r) => ids.includes(r.id)) : rows))
  })
  return { rows, posts }
}

for (const [version, north] of [['1.1.0', false], ['2.0.0', true]] as const) {
  test(`WFS ${version}${north ? ', osie północ, wschód' : ''}: zmiana, przesunięcie, usunięcie i wykrycie cudzej zmiany`, async ({ app, page }) => {
    const s = await server(page, version, north)
    const service = { id: 'u-1', user: true, kind: 'wfs', label: 'Działki', group: 'Moje', url: 'https://wfs.example.pl/ows', layers: 'e:dzialki', crs: ['EPSG:2180'], cors: true, attribution: '', version }
    await app.open({ crs: 'EPSG:2180', ui: { services: [service], layers: [{ id: 'u-1', visible: true, opacity: 1 }] } }, App.view(E0 + 70, N0 + 20, 0.5, 2180))
    page.on('dialog', (d) => d.accept())

    await (await app.layers()).getByTitle('Pokaż tabelę obiektów w widoku').click()
    await expect(page.getByText('wczytane w widoku: 3')).toBeVisible({ timeout: 15_000 })
    await page.getByTitle(/WFS-T/).click()
    await app.toast(/Pobrano do edycji 3 obiektów/)
    await expect(page.locator('strong.title')).toHaveText('Działki_edycja.geojson')

    // Zmiana atrybutu w tabeli.
    const table = page.locator('.tframe')
    const number = (row: number) => table.getByLabel(`numer, wiersz ${row}`)
    const edit = async (row: number, text: string) => {
      await number(row).fill(text)
      await number(row).press('Enter')
    }
    /** Pobranie od nowa wyłącza tryb edycji tabeli. */
    const editable = async () => {
      const b = page.getByTitle('Tryb edycji atrybutów')
      await expect(b).toBeVisible()
      await page.waitForTimeout(300)
      if (!(await number(1).isVisible())) await b.click()
    }
    await editable()
    await expect(number(2)).toHaveValue('źdźbło & "x"')
    await edit(1, '12/3 <a>')

    // Bez logowania serwer odmawia, a zmiany zostają.
    await app.layerTab('Warstwa')
    const panel = page.locator('details', { hasText: 'Usługa WFS' }).first()
    const send = () => panel.getByRole('button', { name: 'Wyślij zmiany' }).click()
    await send()
    await app.toast(/Nie wysłano zmian: Serwer wymaga logowania/)
    await panel.getByText('Logowanie do usługi').click()
    await panel.getByLabel('Użytkownik').fill('jan')
    await panel.getByLabel('Hasło').fill('żółć')
    await panel.getByRole('button', { name: 'Zaloguj' }).click()
    if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/wfst-${version}.png` })
    await send()
    await app.toast('Wysłano do usługi: zmienione 1, nowe 0, usunięte 0.')
    expect(s.rows[0].numer).toBe('12/3 &lt;a&gt;')
    const last = () => s.posts.at(-1)!
    expect(last().auth).toBe(`Basic ${Buffer.from('jan:żółć').toString('base64')}`)
    // Sam atrybut: bez geometrii i bez pól, których nikt nie ruszał.
    expect(last().body).not.toContain('posList')
    expect(last().body).not.toContain('pow')
    s.rows[0].numer = '12/3'
    await panel.getByRole('button', { name: 'Pobierz od nowa' }).click()
    await editable()
    await expect(number(1)).toHaveValue('12/3')

    // Nowy obiekt: wymagany numer, geometria wieloczęściowa w kolejności osi serwera.
    const C: [number, number] = [E0 + 70, N0 + 20]
    const search = page.getByPlaceholder(/Działka, adres/)
    await search.fill(App.view(C[0], C[1], 0.5, 2180))
    await search.press('Enter')
    await page.waitForTimeout(500)
    await page.getByRole('button', { name: 'Rysuj obiekty' }).click()
    const at = (e: number, n: number) => app.at(C, [E0 + e, N0 + n], 0.5)
    await page.mouse.click(...(await at(0, -40)))
    await page.mouse.click(...(await at(40, -40)))
    await page.mouse.dblclick(...(await at(40, -10)))
    await page.keyboard.press('Escape')
    await expect(number(4)).toBeVisible()
    await app.layerTab('Warstwa')
    await send()
    await app.toast(/Nowy obiekt nie ma wymaganych pól: numer/)
    await edit(4, 'nowa')
    await send()
    await app.toast('Wysłano do usługi: zmienione 0, nowe 1, usunięte 0.')
    expect(last().body).toMatch(/<e:dzialki[^>]*><e:numer>nowa<\/e:numer><e:geom><gml:MultiSurface/)
    const first = /<gml:posList>([\d.]+) ([\d.]+)/.exec(last().body)!.slice(1).map(Number)
    expect(first[north ? 1 : 0]).toBeGreaterThan(600000)
    expect(first[north ? 0 : 1]).toBeLessThan(500000)

    // Usunięcie obiektu; po pobraniu od nowa są numery z serwera (bez obiektu, którego ten serwer nie zapisał).
    await editable()
    await expect(number(4)).toHaveCount(0)
    await table.locator('tbody tr').filter({ has: page.getByLabel('numer, wiersz 3') }).locator('td').first().click()
    await page.getByRole('tab', { name: /^Obiekt/ }).click()
    await page.getByTitle(/Usuń zaznaczone obiekty/).or(page.getByTitle(/Usuń cały obiekt/)).first().click()
    await expect(number(3)).toHaveCount(0)
    await app.layerTab('Warstwa')
    await send()
    await app.toast('Wysłano do usługi: zmienione 0, nowe 0, usunięte 1.')
    expect(s.rows.map((r) => r.id)).toEqual(['dzialki.1', 'dzialki.2'])

    // Warstwa pamięta usługę po ponownym uruchomieniu, a cudza zmiana tego samego obiektu zatrzymuje wysłanie.
    await editable()
    await edit(1, '99')
    s.rows[0].pow = '7'
    await app.reload()
    await app.openLayer('Działki_edycja.geojson')
    await app.layerTab('Warstwa')
    const before = s.posts.length
    await send()
    await app.toast(/ktoś zmienił albo usunął w usłudze: dzialki\.1/)
    expect(s.posts.length).toBe(before)
  })
}
