// Sam plik SHP w przeglądarce: program prosi o folder i dobiera z niego resztę.
import { cpSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { App, expect, test } from './app'

const DIR = resolve('../crates/pikieta-data/tests/data/pliki')

async function pickShp(app: App, page: Page) {
  await app.open()
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles(join(DIR, 'obiekty.shp'))
  const dlg = page.getByRole('dialog', { name: 'Brakuje plików warstwy' })
  await expect(dlg).toContainText('obiekty.dbf')
  return dlg
}
/** Nazwy kolumn i układ widać tylko, gdy wczytały się DBF i PRJ. */
async function complete(page: Page) {
  await expect(page.locator('strong.title')).toHaveText(/obiekty/)
  await expect(page.getByText('Brak pliku DBF', { exact: false })).toHaveCount(0)
}

test('Shapefile: folder wskazany w Chrome', async ({ app, page }) => {
  const names = ['obiekty.dbf', 'obiekty.prj', 'obiekty.shx', 'utf.dbf']
  const files = names.map((name) => ({ name, b64: readFileSync(join(DIR, name)).toString('base64') }))
  await page.addInitScript((files) => {
    const w = window as unknown as { read: string[]; empty: boolean; showDirectoryPicker: unknown }
    w.read = []
    w.empty = true
    w.showDirectoryPicker = async () => ({
      async *values() {
        yield { kind: 'directory', name: 'obiekty.dbf' }
        if (w.empty) return
        for (const f of files)
          yield {
            kind: 'file',
            name: f.name,
            getFile: async () => {
              w.read.push(f.name)
              return new File([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], f.name)
            },
          }
      },
    })
  }, files)
  const dlg = await pickShp(app, page)
  await dlg.getByRole('button', { name: 'Wskaż folder' }).click()
  await expect(dlg.getByRole('alert')).toContainText('obiekty.dbf')
  await page.evaluate(() => ((window as unknown as { empty: boolean }).empty = false))
  await dlg.getByRole('button', { name: 'Wskaż folder' }).click()
  await expect(dlg).toBeHidden()
  await complete(page)
  // Z folderu czytają się tylko pliki tej warstwy.
  expect(await page.evaluate(() => (window as unknown as { read: string[] }).read)).toEqual(['obiekty.dbf', 'obiekty.prj', 'obiekty.shx'])
})

test('Shapefile: folder w przeglądarce bez okna folderów', async ({ app, page }, info) => {
  await page.addInitScript(() => delete (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker)
  const dir = info.outputPath('mapy')
  mkdirSync(join(dir, 'stare'), { recursive: true })
  for (const e of ['shp', 'dbf', 'prj', 'shx']) cpSync(join(DIR, `obiekty.${e}`), join(dir, `obiekty.${e}`))
  cpSync(join(DIR, 'linie.dbf'), join(dir, 'stare', 'obiekty.dbf'))
  const dlg = await pickShp(app, page)
  const chooser = page.waitForEvent('filechooser')
  await dlg.getByRole('button', { name: 'Wskaż folder' }).click()
  await (await chooser).setFiles(dir)
  await expect(dlg).toBeHidden()
  await complete(page)
})

test('Shapefile: wczytanie bez pozostałych plików i rezygnacja', async ({ app, page }) => {
  const dlg = await pickShp(app, page)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/shp.png` })
  await dlg.getByRole('button', { name: 'Wczytaj bez nich' }).click()
  await expect(page.locator('strong.title')).toHaveText(/obiekty/)
  await expect(page.getByText('Brak pliku DBF', { exact: false }).first()).toBeVisible()
  await app.open()
  const again = await pickShp(app, page)
  await again.getByRole('button', { name: 'Anuluj' }).click()
  await expect(again).toBeHidden()
})
