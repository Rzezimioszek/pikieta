// Moduł GML 2021: opis standardu, przełącznik i kontrola według schematu z przejściem do obiektu.
import { readFileSync } from 'node:fs'
import { expect, file, test } from './app'

const standard = JSON.parse(readFileSync(new URL('../src/lib/gml2021/standard.json', import.meta.url), 'utf8'))

test('opis standardu: każde odwołanie, słownik i klasa nadrzędna istnieją', () => {
  for (const [name, b] of Object.entries<any>(standard)) {
    for (const [cls, c] of Object.entries<any>(b.classes)) {
      if (c.base) expect(b.classes[c.base], `${name} ${cls}`).toBeTruthy()
      for (const [field, type] of c.fields) {
        const [kind, of] = type.split(':')
        if (kind === 'l') expect(Object.keys(b.lists[of] ?? {}).length, `${cls}.${field}`).toBeGreaterThan(0)
        if (kind === 'r' || kind === 'o') expect(b.classes[of], `${cls}.${field}`).toBeTruthy()
        expect(['s', 'i', 'd', 'b', 't', 'D', 'm', 'x', 'uuid', 'ns', 'g', 'l', 'r', 'o'], `${cls}.${field}`).toContain(kind)
      }
    }
  }
  expect(standard.EGiB.classes.EGB_DzialkaEwidencyjna.fields.find((f: string[]) => f[0] === 'punktGranicyDzialki').slice(1, 4)).toEqual(['r:EGB_PunktGraniczny', 3, 0])
})

test('kontrola według schematu po włączeniu modułu', async ({ app, page }) => {
  const seen: string[] = []
  page.on('request', (r) => seen.push(r.url()))
  await app.open()
  // Plik testowy ma przestrzeń nazw sprzed 2021 r.
  const old = readFileSync(file('gesut.gml'), 'utf8')
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'nowy.gml', mimeType: 'application/gml+xml', buffer: Buffer.from(old.replace('urn:gugik:specyfikacje:gmlas:', '')) })
  await expect(page.locator('strong.title')).toHaveText('nowy.gml')
  await app.layerTab('Kontrola')
  const section = page.getByRole('region', { name: 'Zgodność ze standardem 2021' })
  await expect(page.getByRole('region', { name: 'Kontrola przed oddaniem pliku' })).toBeVisible()
  await expect(section).toHaveCount(0)
  expect(seen.some((u) => /SchemaReport/.test(u))).toBe(false)
  await page.getByLabel('GML 2021').check()
  await section.getByRole('button', { name: 'Sprawdź według schematu' }).click()
  await expect(section).toContainText(/GESUT: sprawdzono obiektów \d+, schemat 1\.3/)
  const missing = section.locator('details').filter({ hasText: 'brak pola obowiązkowego' }).first()
  await missing.locator('summary').click()
  await missing.locator('.objects button').first().click()
  // Przejście do obiektu otwiera jego atrybuty.
  await expect(page.getByRole('tab', { name: /^Obiekt/ })).toHaveAttribute('aria-selected', 'true')
  // Wybór zostaje po ponownym uruchomieniu.
  await app.reload()
  await expect(page.getByLabel('GML 2021')).toBeChecked()
  // Oba przełączniki są obok siebie, a nie jeden na drugim.
  const [pl, std] = await Promise.all(['Polska', 'GML 2021'].map((n) => page.getByLabel(n, { exact: true }).boundingBox()))
  expect(Math.abs(pl!.y - std!.y)).toBeGreaterThan(10)
  await page.locator('.flags').screenshot({ path: '../target/gml2021.png' })
})
