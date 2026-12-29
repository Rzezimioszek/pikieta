// Informacja o GDAL w systemie, z podstawionym Tauri: brak, instalacja przy otwartym programie i wynik.
import { expect, test } from './app'

test('brak GDAL: informacja o osobnej instalacji, potem wersja i katalog', async ({ app, page }) => {
  await page.addInitScript(() => {
    let id = 0
    Object.assign(window, {
      isTauri: true,
      gdal: null,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
        transformCallback: () => ++id,
        unregisterCallback: () => {},
        invoke: async (cmd: string) => (cmd === 'gdal_info' ? (window as unknown as { gdal: unknown }).gdal : cmd === 'engine_list' ? [] : null),
      },
    })
  })
  await app.open()
  await app.tab('Projekt')
  await expect(page.getByRole('button', { name: 'Brak GDAL' })).toBeVisible()

  // Geobaza bez GDAL od razu tłumaczy, czego brakuje.
  await page.getByRole('button', { name: 'Geobaza' }).click()
  const dlg = page.getByRole('dialog', { name: 'GDAL na tym komputerze' })
  await expect(dlg.getByRole('status')).toContainText('wymaga osobnej instalacji')
  await expect(dlg.getByRole('button', { name: 'Strona pobierania QGIS' })).toBeVisible()

  await page.evaluate(() =>
    Object.assign(window, { gdal: { version: '3.11.4', folder: 'C:\\Program Files\\QGIS 3.44\\bin', postgres: false, vector: ['gdb'], raster: [] } }),
  )
  await dlg.getByRole('button', { name: 'Sprawdź ponownie' }).click()
  await expect(dlg.getByRole('status')).toContainText('Znaleziony: GDAL 3.11.4')
  await expect(dlg.getByRole('status')).toContainText('C:\\Program Files\\QGIS 3.44\\bin')
  await expect(dlg.getByRole('button', { name: 'Strona pobierania QGIS' })).toHaveCount(0)
  await dlg.getByRole('button', { name: 'Zamknij' }).click()
  await expect(page.getByRole('button', { name: 'GDAL 3.11.4' })).toBeVisible()

  // Ten GDAL nie ma sterownika PostgreSQL: okno bazy mówi o tym przed łączeniem.
  await app.tab('Usługi sieciowe')
  await page.getByRole('button', { name: 'PostGIS', exact: true }).click()
  await expect(page.getByText('GDAL na tym komputerze nie obsługuje baz PostgreSQL.')).toBeVisible()
  await page.getByRole('button', { name: 'Jak zainstalować' }).click()
  await expect(dlg.getByRole('status')).toContainText('brakuje sterownika PostgreSQL')
})
