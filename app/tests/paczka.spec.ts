// Paczka terenowa: droga z komputera na telefon i z powrotem, zmiany po obu stronach, konflikt, ponowne odesłanie.
import type { Browser } from '@playwright/test'
import { App, expect, file, test } from './app'
import { compare, compareLists, sameGeo, sameValue, type State } from '../src/lib/fieldpack/merge'
import { readZip } from '../src/lib/fieldpack/zip'

test('porównanie wartości i geometrii', () => {
  expect(sameValue('1.50', '1.5')).toBe(true)
  expect(sameValue('007', '7')).toBe(false)
  expect(sameValue('true', '1')).toBe(true)
  expect(sameValue('', 'null')).toBe(true)
  expect(sameValue('', '0')).toBe(false)
  const poly = (c: number[][], type = 'Polygon') => JSON.stringify({ type, coordinates: type === 'Polygon' ? [c] : [[c]] })
  const sq = [[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]]
  // Inny początek, przeciwny kierunek i zapis wieloczęściowy to nadal ten sam kwadrat.
  expect(sameGeo(poly(sq), poly([[10, 10], [0, 10], [0, 0], [10, 0], [10, 10]], 'MultiPolygon'))).toBe(true)
  expect(sameGeo(poly(sq), poly([[0, 0], [0, 10], [10, 10.01], [10, 0], [0, 0]]))).toBe(false)
  expect(sameGeo('', poly(sq))).toBe(false)
  const s = (a: string, b = '', x = 0): State => ({ props: { a, b }, geo: JSON.stringify({ type: 'Point', coordinates: [x, 0] }) })
  expect(compare(s('1'), s('1'), s('9'))).toBeNull()
  expect(compare(s('1'), s('2'), s('2'))).toBeNull()
  // Różne pola tego samego obiektu schodzą się bez konfliktu.
  expect(compare(s('1'), s('2'), s('1', 'biuro'))).toMatchObject({ kind: 'edit', conflict: false, fields: [{ key: 'a', field: '2' }] })
  expect(compare(s('1'), s('2'), s('3'))).toMatchObject({ conflict: true, fields: [{ base: '1', field: '2', pc: '3', conflict: true }] })
  expect(compare(s('1'), s('1', '', 5), s('1', '', 7))).toMatchObject({ geo: { conflict: true } })
  expect(compare(s('1'), null, s('1'))).toMatchObject({ kind: 'delete', conflict: false })
  expect(compare(s('1'), null, s('4'))).toMatchObject({ kind: 'delete', conflict: true })
  expect(compare(s('1'), null, null)).toBeNull()
  expect(compare(s('1'), s('2'), null)).toMatchObject({ gone: true, conflict: true })
  expect(compare(null, s('2'), null)).toMatchObject({ kind: 'new', conflict: false })
  const l = (...v: string[]) => v.map((x) => ({ id: x[0], v: x }))
  expect(compareLists(l('a1', 'b1', 'c1'), l('a2', 'b1', 'd1'), l('a1', 'b9', 'c1', 'd7')).map((x) => [x.id, x.kind, x.conflict])).toEqual([['a', 'edit', false], ['d', 'new', true], ['c', 'delete', false]])
})

/** Drugie urządzenie: osobna pamięć przeglądarki. */
async function phone(browser: Browser, baseURL: string) {
  const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 850 }, acceptDownloads: true, locale: 'pl-PL' })
  const page = await context.newPage()
  await page.addInitScript(() => delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker)
  await page.route(/^https?:\/\/(?!localhost)/, (r) => r.abort())
  const app = new App(page)
  page.on('pageerror', (e) => app.errors.push(e.message))
  return { app, page, context }
}
const ribbon = (app: App, name: string) => app.page.locator('#ribbon-panel').getByRole('button', { name, exact: true })
async function openFile(app: App, name: string, buffer: Buffer) {
  await app.tab('Projekt')
  const chooser = app.page.waitForEvent('filechooser')
  await ribbon(app, 'Otwórz').click()
  await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer })
}
/** Zmienia pole obiektu o podanej nazwie w formularzu panelu. */
async function edit(app: App, layer: string, row: string, key: string, value: string) {
  await app.openLayer(layer)
  await app.page.getByRole('cell', { name: row, exact: true }).first().click()
  const input = app.page.locator('.props .form').getByLabel(key, { exact: true })
  await input.fill(value)
  await input.blur()
  await expect(app.page.getByRole('cell', { name: value, exact: true }).first()).toBeVisible()
}

test('tam i z powrotem: zmiany z telefonu obok zmian z komputera', async ({ app, page, browser, baseURL }) => {
  test.setTimeout(90_000)
  const point = (i: number) => ({ type: 'Feature', properties: { nazwa: `obiekt ${i}`, stan: 'nieznany', uwagi: '', nr: i * 1.5 }, geometry: { type: 'Point', coordinates: [21 + i * 0.0001, 52.2363] } })
  await app.open({ points: [{ id: '1', x: 5789200, y: 7500100, h: null, code: '' }, { id: '2', x: 5789210, y: 7500100, h: null, code: '' }] }, App.view(7500020, 5789200, 0.2))
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'studnie.geojson', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ type: 'FeatureCollection', features: [1, 2, 3, 4, 5].map(point) })) })
  await app.openLayer('studnie.geojson')

  await app.tab('Projekt')
  await ribbon(app, 'Paczka w teren').click()
  const dialog = page.getByRole('dialog', { name: 'Paczka terenowa' })
  await expect(dialog.getByLabel(/studnie\.geojson/)).toBeChecked()
  const out = await app.save(() => dialog.getByRole('button', { name: 'Zapisz paczkę' }).click())
  expect(out.name).toMatch(/_teren\.pikteren$/)
  await expect(dialog.getByRole('status')).toContainText('Zapisano')
  await dialog.getByRole('button', { name: 'Zamknij' }).click()
  const names = [...(await readZip(new Blob([out.bytes as BlobPart]))).keys()]
  expect(names).toEqual(['paczka.json', 'warstwy/0.fgb'])

  // --- Telefon ---
  const tel = await phone(browser, baseURL!)
  await tel.app.open()
  await openFile(tel.app, out.name, out.bytes)
  await tel.app.toast(/Otwarto projekt/)
  expect((await tel.app.project()).points).toHaveLength(2)
  await edit(tel.app, 'studnie', 'obiekt 1', 'stan', 'dobry')
  await edit(tel.app, 'studnie', 'obiekt 2', 'stan', 'zły')
  // Usunięcie czwartego i nowy obiekt krzyżem.
  await tel.page.getByRole('cell', { name: 'obiekt 4', exact: true }).first().click()
  tel.page.on('dialog', (d) => void d.accept())
  await tel.page.getByRole('button', { name: /^Usuń/ }).filter({ visible: true }).first().click()
  await expect(tel.page.getByRole('cell', { name: 'obiekt 4', exact: true })).toHaveCount(0)
  await tel.app.tab('Mapa')
  await ribbon(tel.app, 'W terenie').click()
  const bar = tel.page.getByRole('region', { name: 'Zbieranie obiektów w terenie' })
  await bar.getByRole('button', { name: 'Postaw punkt' }).click()
  await bar.getByLabel('nazwa').fill('nowa studnia')
  await bar.getByLabel('Plik zdjęcia').setInputFiles(file('foto.png'))
  await expect(bar.getByLabel('zdjecie', { exact: true })).toHaveValue(/\.jpg$/)
  await bar.getByRole('button', { name: 'Gotowe' }).click()
  await bar.getByRole('button', { name: 'Zamknij' }).click()
  // Przeładowanie telefonu w trakcie pracy niczego nie gubi.
  await tel.app.reload()
  const sendBack = async () => {
    await tel.app.tab('Projekt')
    await ribbon(tel.app, 'Paczka w teren').click()
    const d = tel.page.getByRole('dialog', { name: 'Paczka terenowa' })
    await expect(d).toContainText('Pracujesz na paczce')
    const f = await tel.app.save(() => d.getByRole('button', { name: 'Zapisz zmiany do odesłania' }).click())
    await d.getByRole('button', { name: 'Zamknij' }).click()
    return f
  }
  const back = await sendBack()
  expect(back.name).toMatch(/_z_terenu\.pikteren$/)
  expect([...(await readZip(new Blob([back.bytes as BlobPart]))).keys()].filter((n) => n.startsWith('zdjecia/'))).toHaveLength(1)

  // --- Komputer zmienia w tym czasie dwa z tych samych obiektów ---
  await edit(app, 'studnie.geojson', 'obiekt 1', 'uwagi', 'sprawdzone w biurze')
  await edit(app, 'studnie.geojson', 'obiekt 2', 'stan', 'do remontu')

  await openFile(app, back.name, back.bytes)
  const review = page.getByRole('dialog', { name: /Zmiany z terenu/ })
  await expect(review.getByRole('button', { name: /Przyjmij wybrane/ })).toHaveText(/Przyjmij wybrane \(3\)/)
  await page.screenshot({ path: '../target/paczka.png' })
  const item = (t: string) => review.getByRole('listitem').filter({ hasText: t })
  await expect(item('nieznany → dobry').getByRole('checkbox')).toBeChecked()
  await expect(item('do remontu').getByRole('checkbox')).not.toBeChecked()
  await expect(item('do remontu')).toContainText('stan: z terenu „zły”, na komputerze „do remontu”')
  await expect(item('usunięty').getByRole('checkbox')).toBeChecked()
  await expect(item('nowa studnia').getByRole('checkbox')).toBeChecked()
  await review.getByRole('button', { name: /Przyjmij wybrane/ }).click()
  await expect(review.getByRole('status').filter({ hasText: 'Przyjęto zmian: 3' })).toBeVisible()
  await review.getByRole('button', { name: 'Zamknij' }).click()
  const table = async () => {
    await app.openLayer('studnie.geojson')
    return (await page.getByRole('row').evaluateAll((r) => r.map((x) => [...x.querySelectorAll('td')].map((c) => c.textContent!.trim()).join('|')))).filter((x) => /obiekt|studnia/.test(x))
  }
  const after = await table()
  expect(after).toHaveLength(5)
  expect(after.find((x) => x.includes('obiekt 1|'))).toContain('dobry|sprawdzone w biurze')
  expect(after.find((x) => x.includes('obiekt 2|'))).toContain('do remontu')
  expect(after.some((x) => x.includes('obiekt 4'))).toBe(false)
  // Pole na zdjęcie powstało w terenie; samo zdjęcie otwiera się na komputerze.
  expect(after.find((x) => x.includes('nowa studnia'))).toMatch(/_[0-9a-f]{8}\.jpg/)
  await page.getByRole('cell', { name: 'nowa studnia', exact: true }).first().click()
  await expect(page.locator('.props img[src^="blob:"]').first()).toBeVisible()

  // --- Drugie odesłanie: tylko to, co nowe; przyjęty wcześniej obiekt się nie powiela ---
  await edit(tel.app, 'studnie', 'nowa studnia', 'stan', 'sucha')
  const again = await sendBack()
  await openFile(app, again.name, again.bytes)
  await expect(review.getByRole('button', { name: /Przyjmij wybrane/ })).toHaveText(/\(1\)/)
  await expect(review.getByRole('listitem')).toHaveCount(2)
  await review.getByRole('button', { name: /Przyjmij wybrane/ }).click()
  await expect(review.getByRole('status').filter({ hasText: 'Przyjęto zmian: 1' })).toBeVisible()
  await review.getByRole('button', { name: 'Zamknij' }).click()
  const last = await table()
  expect(last).toHaveLength(5)
  expect(last.find((x) => x.includes('nowa studnia'))).toContain('sucha')
  expect(tel.app.errors).toEqual([])
  await tel.context.close()
})

test('uszkodzona i obca paczka: zrozumiały komunikat', async ({ app }) => {
  await app.open()
  await openFile(app, 'a.pikteren', Buffer.from('to nie zip'))
  await app.toast('Nie udało się otworzyć paczki: Plik nie jest archiwum ZIP.')
})

test('GML, mapa offline i pusta warstwa', async ({ app, page, browser, baseURL }) => {
  test.setTimeout(90_000)
  await app.open()
  await app.loadLayer('egib.gml')
  await expect(page.locator('strong.title')).toHaveText('egib.gml')
  const panel = await app.layers()
  await app.pick(() => panel.getByRole('button', { name: 'Dodaj plik' }).click(), 'teren.tif')
  await expect(page.locator('strong.title')).toHaveText('teren.tif')
  await panel.getByRole('button', { name: 'Utwórz plik' }).click()
  await page.getByLabel('Nazwa', { exact: true }).fill('Słupy')
  await page.getByRole('dialog').getByLabel('Geometria').selectOption({ label: 'punkty' })
  await page.getByRole('button', { name: 'Utwórz i rysuj' }).click()
  await expect(panel.getByText('Słupy').first()).toBeVisible()
  await expect(page.getByRole('toolbar', { name: 'Narzędzia edycji' })).toBeVisible()
  await page.keyboard.press('Escape')
  await app.tab('Projekt')
  await ribbon(app, 'Paczka w teren').click()
  const dialog = page.getByRole('dialog', { name: 'Paczka terenowa' })
  await expect(dialog.getByLabel('teren.tif')).toBeChecked()
  const out = await app.save(() => dialog.getByRole('button', { name: 'Zapisz paczkę' }).click())
  await dialog.getByRole('button', { name: 'Zamknij' }).click()
  const names = [...(await readZip(new Blob([out.bytes as BlobPart]))).keys()].map((n) => n.replace(/\d+/, '#')).sort()
  expect(names).toEqual(['mapy/#.tif', 'paczka.json', 'warstwy/#.gml', 'warstwy/#.pikw'])

  const tel = await phone(browser, baseURL!)
  await tel.app.open()
  await openFile(tel.app, out.name, out.bytes)
  await tel.app.toast(/Otwarto projekt/)
  const there = await tel.app.layers()
  for (const n of ['egib.gml', 'Słupy', 'teren.tif']) await expect(there.getByText(n).first()).toBeVisible()
  // Jedna zmiana w GML i jeden obiekt w pustej warstwie.
  for (const n of [/^egib\.gml.*12 obiektów/, /^Słupy.*0 obiektów/]) await expect(there.getByRole('button', { name: n })).toBeVisible()
  await tel.app.openLayer('egib.gml')
  await tel.page.getByRole('tab', { name: 'egib.gml' }).click()
  await tel.page.locator('tbody tr').first().locator('td').nth(1).click()
  const input = tel.page.locator('.props .form input[type="text"], .props .form input:not([type])').first()
  const was = await input.inputValue()
  await input.fill(`${was}9`)
  await input.blur()
  await expect(there.getByText(/egib\.gml •/)).toBeVisible()
  await tel.app.tab('Mapa')
  await ribbon(tel.app, 'W terenie').click()
  const bar = tel.page.getByRole('region', { name: 'Zbieranie obiektów w terenie' })
  await bar.getByRole('button', { name: 'Postaw punkt' }).click()
  await bar.getByRole('button', { name: 'Gotowe' }).click()
  await bar.getByRole('button', { name: 'Zamknij' }).click()
  await tel.app.tab('Projekt')
  await ribbon(tel.app, 'Paczka w teren').click()
  const d = tel.page.getByRole('dialog', { name: 'Paczka terenowa' })
  const back = await tel.app.save(() => d.getByRole('button', { name: 'Zapisz zmiany do odesłania' }).click())
  expect([...(await readZip(new Blob([back.bytes as BlobPart]))).keys()].some((n) => n.startsWith('mapy/'))).toBe(false)

  await openFile(app, back.name, back.bytes)
  const review = page.getByRole('dialog', { name: /Zmiany z terenu/ })
  await expect(review.getByRole('button', { name: /Przyjmij wybrane/ })).toHaveText(/\(2\)/)
  await expect(review).toContainText(`${was} → ${was}9`)
  await review.getByRole('button', { name: /Przyjmij wybrane/ }).click()
  await expect(review.getByRole('status').filter({ hasText: 'Przyjęto zmian: 2' })).toBeVisible()
  await expect(review.getByRole('alert')).toHaveCount(0)
  expect(tel.app.errors).toEqual([])
  await tel.context.close()
})
