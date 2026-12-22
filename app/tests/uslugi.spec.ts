// Usługi GUGiK z zapisanymi odpowiedziami: bez sieci, więc test nie zależy od serwerów.
import { readFileSync } from 'node:fs'
import { App, expect, test } from './app'

const data = (n: string) => readFileSync(new URL(`./data/uslugi/${n}`, import.meta.url))

test.use({
  answers: {
    'eziudp/api.php': data('eziudp-1209.json'),
    'request=GetParcelById&': data('uldk-dzialka.txt'),
    'EGIB/WFS/UslugaZbiorcza': data('egib-dzialki.xml'),
  },
})

test('EZiUDP: wyszukiwanie i adresy usług', async ({ app, page }) => {
  await app.open()
  await app.tab('Usługi sieciowe')
  await page.getByRole('button', { name: 'EZiUDP', exact: true }).click()
  await page.locator('.ez input').first().fill('1209')
  await page.getByRole('button', { name: 'Szukaj', exact: true }).click()
  await expect(page.locator('.ez')).toContainText('Zbiory: 3')
  await expect(page.locator('.ez')).toContainText('Starosta Powiatu Myślenickiego')
  await expect(page.getByTitle('Dodaj warstwę z https://wms.myslenicki.pl/iip/ows?service=WMS&request=GetCapabilities')).toBeVisible()
})

test('pobranie działek EGiB z listy identyfikatorów', async ({ app, page }) => {
  await app.open({ ui: { active: { kind: 'download' }, view: 'split' } })
  await page.getByRole('radio', { name: 'Lista identyfikatorów' }).check()
  await page.locator('.download textarea').fill('120907_4.0001.1')
  const f = await app.save(() => page.getByRole('button', { name: 'Pobierz i zapisz GML' }).click())
  expect(f.bytes.toString('utf8')).toContain('120907_4.0001.1')
  expect(Object.values(await app.classes())).toEqual([1])
})

test('wyszukiwarka: działka po identyfikatorze', async ({ app, page }) => {
  await app.open({}, App.view(7500850, 5788450))
  const s = page.getByPlaceholder(/Działka, adres/)
  await s.fill('120907_4.0001.374/3')
  await s.press('Enter')
  await expect(page.getByText('374/3').first()).toBeVisible()
})

test('usługa bez odpowiedzi: komunikat, bez zawieszenia', async ({ app, page }) => {
  await app.open({ ui: { active: { kind: 'eziudp' }, view: 'split' } })
  await page.unrouteAll()
  await page.route(/^https?:\/\/(?!localhost)/, (r) => r.abort())
  await page.getByRole('button', { name: 'Szukaj', exact: true }).click()
  await expect(page.locator('.ez').getByRole('alert')).toContainText(/Brak odpowiedzi/)
})
