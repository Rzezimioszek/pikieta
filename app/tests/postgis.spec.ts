// Okno bazy PostGIS z podstawionym Tauri: łączenie, wybór tabeli i to, że hasło nie zostaje w interfejsie.
// Rozmowę z prawdziwą bazą sprawdza `pikieta-gdal` (w CI na serwerze PostGIS).
import { expect, test } from './app'

type Call = { cmd: string; args: Record<string, unknown> }

test('w przeglądarce przycisk PostGIS odsyła do wersji na komputer', async ({ app, page }) => {
  await app.open()
  await app.tab('Usługi sieciowe')
  const b = page.getByRole('button', { name: 'PostGIS', exact: true })
  await expect(b).toBeDisabled()
  await expect(b).toHaveAttribute('title', 'Bazę PostGIS otworzysz w wersji na komputer.')
})

test('połączenie, tabela i część danych', async ({ app, page }) => {
  await page.addInitScript(() => {
    const calls: Call[] = []
    const table = { schema: 'egib', name: 'dzialki', column: 'geom', kind: 'MULTIPOLYGON', srid: 2178, count: 1234 }
    const answer = (cmd: string, args: Record<string, unknown>): unknown => {
      if (cmd === 'postgis_tables') {
        if (args.password === 'zle') throw 'Baza odrzuciła użytkownika albo hasło.'
        return { tables: [table, { ...table, name: 'szkice', srid: 0, count: null }], saved: true, problem: null }
      }
      if (cmd === 'postgis_copy') return []
      if (cmd === 'engine_list') return []
      if (cmd === 'plugin:dialog|save') return '/tmp/dzialki.gpkg'
      return null
    }
    let id = 0
    Object.assign(window, {
      isTauri: true,
      calls,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
        transformCallback: () => ++id,
        unregisterCallback: () => {},
        invoke: async (cmd: string, args: Record<string, unknown>) => {
          calls.push({ cmd, args: JSON.parse(JSON.stringify(args ?? {})) })
          return answer(cmd, args)
        },
      },
    })
  })
  await app.open()
  const calls = async (cmd: string) => (await page.evaluate(() => (window as unknown as { calls: Call[] }).calls)).filter((c) => c.cmd === cmd)
  await app.tab('Usługi sieciowe')
  await page.getByRole('button', { name: 'PostGIS', exact: true }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByRole('textbox', { name: 'Serwer' }).fill(' baza.example.com ')
  await dlg.getByLabel('Baza danych').fill('gis')
  await dlg.getByLabel('Użytkownik').fill('geodeta')
  await dlg.getByLabel('Hasło', { exact: true }).fill('zle')
  await dlg.getByRole('button', { name: 'Połącz' }).click()
  await expect(dlg.getByRole('alert')).toHaveText('Baza odrzuciła użytkownika albo hasło.')
  await expect(dlg.getByLabel('Hasło', { exact: true })).toHaveValue('')
  await dlg.getByLabel('Hasło', { exact: true }).fill('tajne-haslo')
  await dlg.getByLabel(/Zapamiętaj hasło/).check()
  await dlg.getByRole('button', { name: 'Połącz' }).click()

  // Tabela bez układu nie ma ograniczenia do widoku.
  await dlg.getByRole('radio', { name: /egib.szkice/ }).check()
  await expect(dlg.getByLabel('Tylko obiekty z widocznej części mapy')).toBeDisabled()
  await dlg.getByLabel('Szukaj tabeli').fill('DZIA')
  await expect(dlg.getByRole('radio')).toHaveCount(1)
  await dlg.getByRole('radio', { name: /egib.dzialki.*EPSG:2178 · ok. 1234 obiektów/ }).check()
  await dlg.getByLabel(/Warunek SQL/).fill('pow > 1000')
  await dlg.getByRole('button', { name: 'Wczytaj' }).click()
  // Pusty wynik: komunikat i okno z powrotem, z tym samym warunkiem.
  await app.toast(/dzialki: żaden obiekt nie spełnia warunków/)
  await expect(dlg.getByLabel(/Warunek SQL/)).toHaveValue('pow > 1000')

  const copy = (await calls('postgis_copy'))[0].args
  expect(copy.connection).toEqual({ host: 'baza.example.com', port: 5432, database: 'gis', user: 'geodeta', ssl: 'prefer' })
  expect(copy.out).toBe('/tmp/dzialki.gpkg')
  const part = copy.part as { bbox: number[]; epsg: number; filter: string }
  expect([part.bbox.length, part.epsg, part.filter]).toEqual([4, 2178, 'pow > 1000'])

  // Hasło trafia do Rusta raz i nie zostaje w przeglądarce ani w ustawieniach.
  expect((await calls('postgis_tables')).map((c) => c.args.password)).toEqual(['zle', 'tajne-haslo'])
  expect(JSON.stringify(copy)).not.toContain('tajne-haslo')
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain('tajne-haslo')
  // Zapisane połączenie łączy się bez pytania o hasło.
  await dlg.getByRole('button', { name: 'Inne połączenie' }).click()
  await dlg.getByRole('button', { name: 'geodeta@baza.example.com:5432/gis', exact: true }).click()
  await expect(dlg.getByRole('radiogroup')).toBeVisible()
  expect((await calls('postgis_tables')).at(-1)!.args).toMatchObject({ password: '', remember: true })
})
