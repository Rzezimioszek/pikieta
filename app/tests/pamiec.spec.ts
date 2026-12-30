// Za duży GML i awaria strony w trakcie wczytywania: program nie może zamykać się w kółko.
import { readFileSync } from 'node:fs'
import { App, expect, file, test } from './app'

/** Upuszcza GML, który podaje się za plik o rozmiarze `size` bajtów. */
async function dropSized(app: App, name: string, size: number) {
  await app.page.locator('.map').evaluate(
    (map, [name, text, size]) => {
      const f = new File([text], name)
      Object.defineProperty(f, 'size', { value: size })
      const e = new Event('drop', { bubbles: true, cancelable: true })
      Object.assign(e, { dataTransfer: { files: [f], items: [], types: ['Files'] } })
      map.dispatchEvent(e)
    },
    [name, readFileSync(file('egib.gml'), 'utf8'), size] as [string, string, number],
  )
}

test('za duży GML: powód zamiast awarii, warstwy nie ma na liście', async ({ app, page }) => {
  await app.open()
  await dropSized(app, 'duzy.gml', 800 * 2 ** 20)
  await app.toast(/duzy\.gml: Plik ma 800 MB, a w tej przeglądarce wczyta się GML do \d+ MB/)
  await expect((await app.layers()).getByText('duzy.gml')).toHaveCount(0)
})

test('awaria w trakcie wczytywania: po powrocie warstwa czeka na decyzję, a zwykłe odświeżenie ją wczytuje', async ({ app, page, context }) => {
  await app.open()
  await app.loadLayer('egib.gml')
  await app.classes()
  await app.reload()
  await app.openLayer('egib.gml')
  await app.classes()

  // Druga karta otwarta w trakcie wczytywania w pierwszej to nie awaria.
  const other = await context.newPage()
  await other.goto('/')
  const second = new App(other)
  await second.ready()
  await second.openLayer('egib.gml')
  await second.classes()
  await other.close()

  // Ślad, jaki zostaje po awarii: bez blokady, bo strony już nie ma.
  await page.close()
  const crash = await context.newPage()
  await crash.addInitScript(() => {
    if (sessionStorage.getItem('slad')) return
    sessionStorage.setItem('slad', '1')
    const open = indexedDB.open('pikieta', 2)
    open.onsuccess = () => {
      const all = open.result.transaction('gml').objectStore('gml').getAllKeys()
      all.onsuccess = () => {
        for (const id of all.result) localStorage.setItem(`pikieta.wczytywanie.${id}`, '1')
        location.reload()
      }
    }
  })
  await crash.goto('/').catch(() => {})
  const back = new App(crash)
  await back.toast(/egib\.gml: poprzednim razem program zamknął się/)
  await back.openLayer('egib.gml')
  await expect(crash.locator('.layerdoc .error')).toContainText('Poprzednim razem program zamknął się')
  await crash.getByRole('button', { name: 'Wczytaj do pamięci', exact: true }).last().click()
  expect(Object.values(await back.classes()).reduce((a, b) => a + b)).toBe(12)
})
