// Odbiornik GNSS na porcie szeregowym: port podstawia test, zdania NMEA są liczone na miejscu.
import { App, expect, test } from './app'

const LAT = 52.2363817970362
const LON = 21.0175668633567
/** Wysokość normalna tego miejsca dla 150 m nad elipsoidą (cs2cs z siatką PL-geoid-2021). */
const HEIGHT = 118.99466

/** Udawany `navigator.serial`: `gnss(text)` nadaje, `gnss()` odłącza odbiornik. */
function fakeSerial() {
  let out: ReadableStreamDefaultController<Uint8Array> | undefined
  const port = {
    readable: null as ReadableStream | null,
    async open() {
      this.readable = new ReadableStream({ start: (c) => void (out = c) })
    },
    async close() {
      this.readable = null
    },
  }
  Object.defineProperty(navigator, 'serial', { value: { requestPort: async () => port }, configurable: true })
  Object.assign(window, {
    gnss: (text?: string) => {
      if (text !== undefined) return out!.enqueue(new TextEncoder().encode(text))
      port.readable = null
      out!.error(new Error('The device has been lost.'))
    },
  })
}
const sentence = (body: string) => `$${body}*${[...body].reduce((s, c) => s ^ c.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0')}\r\n`
const dm = (v: number, w: number) => `${String(Math.floor(v)).padStart(w, '0')}${((v % 1) * 60).toFixed(7).padStart(10, '0')}`
let tick = 0
/** Jedna epoka; `quality` 4 = fixed, 5 = float. Wysokość nad geoidą odbiornika 115,5, odstęp 34,5 (elipsoidalna 150). */
function epoch(quality: number, north = 0) {
  const t = `1200${String(tick++ % 60).padStart(2, '0')}.00`
  const lat = LAT + north / 111267
  return (
    sentence(`GNGGA,${t},${dm(lat, 2)},N,${dm(LON, 3)},E,${quality},18,0.7,115.500,M,34.500,M,1.2,0042`) +
    sentence('GNGSA,A,3,01,02,03,04,05,06,07,08,09,10,11,12,1.3,0.7,1.1') +
    sentence(`GNGST,${t},0.01,0.01,0.01,0,${quality === 4 ? '0.008,0.006,0.015' : '0.300,0.400,0.700'}`)
  )
}

test('odbiornik RTK: rozwiązanie, wysokość normalna, pomiar fixed, kontrola i dziennik', async ({ app, page }) => {
  await page.addInitScript(fakeSerial)
  await app.open({ points: [{ id: '7', x: 5789200.02, y: 7501200, h: 116.3, code: 'reper' }] }, App.view(7501000, 5789000, 2))
  await page.getByRole('button', { name: 'GPS', exact: true }).click()
  const gps = page.locator('.gps')
  // Wejście w okno włącza pozycję urządzenia; najpierw trzeba ją wyłączyć, żeby zmienić źródło.
  // Bez zgody na położenie program sam ją wyłącza, więc przycisk może zniknąć przed kliknięciem.
  const off = gps.getByRole('button', { name: 'Wyłącz GPS' })
  if (await off.isVisible()) await off.click({ timeout: 2000 }).catch(() => {})
  await expect(off).toHaveCount(0)
  await gps.getByLabel('Odbiornik GNSS (RTK)').check()
  await gps.getByLabel('Antena nad punktem [m]').fill('2,000')
  await gps.getByRole('button', { name: 'Połącz odbiornik' }).click()
  await expect(gps).toContainText('odbiornik nie nadaje zdań NMEA')
  const send = (text?: string) => page.evaluate((t) => (window as unknown as { gnss(t?: string): void }).gnss(t), text)

  // Zdanie przecięte w połowie i z błędną sumą nie przeszkadzają.
  const one = epoch(5)
  await send('śmieci$GNGGA,1,2*00\r\n' + one.slice(0, 40))
  await send(one.slice(40))
  await expect(gps.locator('.solution')).toContainText('float')
  await expect(gps).toContainText('± 0,500 m, H ± 0,700 m')
  await expect(gps.getByRole('button', { name: 'Zmierz tutaj' })).toBeDisabled()

  await send(epoch(4))
  await expect(gps.locator('.solution')).toContainText('fixed satelitów: 18 · PDOP 1,3 · poprawki sprzed 1 s')
  const dd = gps.locator('dl dd')
  const [x, y] = [Number(await dd.nth(0).innerText()), Number(await dd.nth(1).innerText())]
  expect(Math.hypot(x - 5789200, y - 7501200)).toBeLessThan(0.002)
  // Elipsoidalna 150 m, geoida 2021 (cs2cs: 118,3xx), minus antena 2 m.
  await expect(dd.nth(2)).toHaveText(/^116\.\d{3} PL-EVRF2007-NH$/)
  const h = Number((await dd.nth(2).innerText()).split(' ')[0])
  expect(Math.abs(h - HEIGHT + 2)).toBeLessThan(0.0015)

  // Prowadzenie z dokładnością milimetrową i różnicą wysokości.
  await gps.getByRole('combobox', { name: 'Punkt projektu' }).fill('7')
  await expect(gps.locator('.way')).toContainText('0,020 m')
  await expect(gps.locator('.way')).toContainText(/m w (górę|dół)/)

  // Epoka float w środku pomiaru jest pomijana.
  await gps.getByLabel('uśredniaj').selectOption('5')
  await gps.getByRole('button', { name: 'Zmierz tutaj' }).click()
  for (const q of [4, 5, 4]) {
    await send(epoch(q))
    await page.waitForTimeout(200)
  }
  await expect(gps).toContainText('Pomiarów: 3, pominiętych bez fixed: 1')
  await expect(gps.getByRole('button', { name: 'Zapisz punkt' })).toBeVisible({ timeout: 8000 })
  await gps.getByLabel('Numer').fill('7')
  await expect(gps).toContainText(/Punkt 7 już jest w projekcie. Różnica: dX -0,0(19|20|21)/)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/rtk.png` })
  await gps.getByRole('button', { name: 'Zapisz jako kontrolę' }).click()
  await app.toast('Zapisano pomiar kontrolny punktu 7.')
  expect((await app.project()).points[0].x).toBe(5789200.02)

  // Nowy punkt, potem drugi pomiar 4 cm dalej: punkt jest średnią.
  await gps.getByLabel('uśredniaj').selectOption('0')
  for (const north of [0, 0.04]) {
    await send(epoch(4, north))
    await page.waitForTimeout(200)
    await gps.getByRole('button', { name: 'Zmierz tutaj' }).click()
    await gps.getByLabel('Numer').fill('100')
    await gps.getByRole('button', { name: north ? 'Uśrednij z poprzednim' : 'Zapisz punkt' }).click()
  }
  await app.toast('Punkt 100 jest średnią z 2 pomiarów.')
  const p = (await app.project()).points.find((p: { id: string }) => p.id === '100')
  expect(Math.abs(p.x - 5789200.02)).toBeLessThan(0.003)
  expect(Math.abs(p.h - h)).toBeLessThan(0.002)

  await gps.getByRole('button', { name: 'Dziennik GNSS do raportu' }).click()
  const report = (await app.project()).report.at(-1)
  expect(report.title).toBe('Dziennik pomiaru GNSS')
  expect(report.table.rows.map((r: string[]) => r[0])).toEqual(['7 (kontrola)', '100', '100'])
  expect(report.results[0][1]).toMatch(/^dX -0\.0(19|20|21) {2}dY/)
  const zip = await app.save(() => gps.getByRole('button', { name: /Zapisz wykaz/ }).click())
  expect(zip.bytes.toString('latin1')).toContain(';PL-EVRF2007-NH;0.015;fixed;18;1.3;1.2;0042;2.000;')

  // Odłączenie kabla.
  await send()
  await expect(gps.getByRole('alert')).toContainText('Utracono połączenie z odbiornikiem')
  await expect(gps.getByRole('button', { name: 'Połącz odbiornik' })).toBeVisible()
})
