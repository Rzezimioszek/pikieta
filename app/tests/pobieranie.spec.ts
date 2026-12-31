// Pobieranie danych GUGiK: duży obszar częściami, podgląd na mapie w trakcie, paczki całego kraju i (z podstawionym
// Tauri) zapis porcjami do GeoPackage oraz paczki prosto na dysk.
import type { Page } from '@playwright/test'
import { App, expect, test } from './app'

/** Widok ok. 12 × 9 km w PL-1992. */
const VIEW = App.view(560000, 230000, 12, 2180)
const EGIB = /EGIB\/WFS\/UslugaZbiorcza/

const parcel = (id: string, n: number, e: number) =>
  `<wfs:member><ms:dzialki gml:id="dzialki.${id}"><ms:geom><gml:Polygon gml:id="g.${id}" srsName="urn:ogc:def:crs:EPSG::2180"><gml:exterior><gml:LinearRing><gml:posList srsDimension="2">${n} ${e} ${n + 40} ${e} ${n + 40} ${e + 40} ${n} ${e}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></ms:geom><ms:ID_DZIALKI>${id}</ms:ID_DZIALKI></ms:dzialki></wfs:member>`
const page1 = (list: string[]) =>
  `<?xml version='1.0' encoding="UTF-8" ?><wfs:FeatureCollection xmlns:ms="http://mapserver.gis.umn.edu/mapserver" xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:wfs="http://www.opengis.net/wfs/2.0" numberMatched="unknown" numberReturned="${list.length}">${list.join('')}</wfs:FeatureCollection>`

/** Usługa: pierwsza strona całego obszaru jest pełna, a każda część ma dwie działki, z czego jedna już była. */
function service() {
  const state = { asked: 0, failed: 0 }
  const first = Array.from({ length: 1000 }, (_, i) => parcel(`a${i}`, 227000 + 60 * Math.floor(i / 40), 557000 + 60 * (i % 40)))
  const answer = (url: string): string | null => {
    const corner = /lowerCorner>([\d.]+)[ +]([\d.]+)</.exec(url)!
    if (!state.asked++) return page1(first)
    // Pojedynczy błąd serwera nie przerywa pobierania.
    if (state.asked === 4 && !state.failed++) return null
    return page1([first[0], parcel(`b${corner[1]}-${corner[2]}`, Number(corner[1]) + 100, Number(corner[2]) + 100)])
  }
  return { state, answer }
}

/** Piksele w kolorze obrysów podglądu. */
const outlined = (page: Page) =>
  page.evaluate(() => {
    let n = 0
    for (const c of document.querySelectorAll<HTMLCanvasElement>('.map canvas')) {
      const d = c.getContext('2d')?.getImageData(0, 0, c.width, c.height).data
      for (let i = 0; d && i < d.length; i += 4) if (d[i + 3] > 60 && Math.abs(d[i] - 180) < 25 && Math.abs(d[i + 1] - 83) < 30 && d[i + 2] < 45) n++
    }
    return n
  })

test('duży obszar: części po kilka naraz, obiekty widać w trakcie, powtórzenia znikają', async ({ app, page }) => {
  const s = service()
  let open = () => {}
  const gate = new Promise<void>((r) => (open = r))
  await app.open({ crs: 'EPSG:2180', ui: { active: { kind: 'download' } } }, VIEW)
  await page.route(EGIB, async (route) => {
    const body = s.answer(decodeURIComponent(route.request().url()))
    if (s.state.asked > 5) await gate
    const headers = { 'access-control-allow-origin': '*' }
    return body ? route.fulfill({ body, headers }) : route.fulfill({ status: 502, body: '', headers })
  })
  page.on('dialog', (d) => d.accept())
  await page.getByRole('radio', { name: 'Bieżący widok mapy' }).check()
  await page.getByRole('button', { name: 'Pobierz do warstwy' }).click()
  const status = page.locator('.download .status')
  await expect(status).toContainText('części obszaru')
  // Serwer jeszcze nie skończył, a pierwszy tysiąc działek jest już na mapie.
  await expect.poll(() => outlined(page)).toBeGreaterThan(300)
  open()
  await app.toast(/egib-dzialki.*obiektów/)
  const tiles = Number(/z (\d+)\)/.exec((await status.textContent()) ?? '')?.[1] ?? 0)
  const count = Object.values(await app.classes())[0]
  // Tysiąc z pierwszej strony i po jednej nowej z każdej części.
  expect(count).toBe(s.state.asked - s.state.failed - 1 + 1000)
  expect(count).toBeGreaterThan(1004)
  expect(tiles === 0 || count === 1000 + tiles).toBe(true)
  await expect.poll(() => outlined(page)).toBeLessThan(50)
})

test('paczka całej Polski z zakładki działek i z grupy paczek', async ({ app, page }) => {
  await app.open({ ui: { active: { kind: 'download' } } })
  await page.evaluate(() => Object.assign(window, { opened: [], open: (u: string) => ((window as unknown as { opened: string[] }).opened.push(u), null) }))
  const status = page.locator('.download .status')
  const get = async (text: string) => {
    await page.getByRole('button', { name: 'Pobierz paczkę' }).click()
    await expect(status).toContainText(text)
  }
  const all = page.getByRole('radio', { name: 'Cała Polska (gotowa paczka)' })
  await all.check()
  await get('Przeglądarka pobiera Działki EGiB, cała Polska (GeoParquet)')
  const set = page.locator('.download select').first()
  await set.selectOption('pkg-egib-bu')
  await get('Budynki EGiB, cała Polska (GeoParquet)')
  await set.selectOption('pkg-bdot-gpkg')
  await get('BDOT10k całej Polski (GeoPackage)')
  // Ten zbiór nie ma paczki krajowej: obszar wraca do jednostki, a kod województwa wystarcza.
  await set.selectOption('pkg-egib')
  await expect(all).toBeDisabled()
  await page.getByRole('textbox', { name: 'Kod TERYT' }).fill('12')
  await get('Działki i budynki EGiB, województwo 12 (GeoPackage)')
  // Granice są tylko dla całego kraju.
  await set.selectOption('pkg-prg')
  await expect(all).toBeChecked()
  const base = 'https://opendata.geoportal.gov.pl'
  expect(await page.evaluate(() => (window as unknown as { opened: string[] }).opened)).toEqual([
    `${base}/InneDane/latest_exports/eziudp_wfs/PARQUET/0_dzialki.parquet`,
    `${base}/InneDane/latest_exports/eziudp_wfs/PARQUET/0_budynki.parquet`,
    `${base}/bdot10k/schemat2021/GPKG/Polska_GPKG.zip`,
    `${base}/InneDane/latest_exports/eziudp_wfs/GPKG/12.gpkg.zip`,
  ])
})

type Call = { cmd: string; args: Record<string, unknown>; meta: { path: string; table: string; epsg: number; first: boolean } | null; objects: number }
type Win = { calls: Call[]; layerCount: number }

/** Silnik na komputerze: `gpkg_part` liczy obiekty, a otwarta warstwa ma tyle, ile było w pliku w chwili otwarcia. */
async function desktop(page: Page) {
  const s = service()
  await page.exposeFunction('gugikAnswer', (url: string) => s.answer(url))
  await page.addInitScript(() => {
    const w = window as unknown as Win & { gugikAnswer(url: string): Promise<string | null> }
    let [id, saved] = [0, 0]
    const docs: Record<string, number> = {}
    const bodies: Record<number, Uint8Array[]> = {}
    const urls: Record<number, string> = {}
    const head = (o: unknown, name: string) => {
      const h = (o as { headers?: Record<string, string> } | undefined)?.headers?.[name]
      return h ? JSON.parse(decodeURIComponent(h)) : null
    }
    const answer = async (cmd: string, args: Record<string, unknown>, options: unknown): Promise<unknown> => {
      switch (cmd) {
        case 'plugin:dialog|save':
          return (args.options as { defaultPath: string }).defaultPath.replace(/^/, '/dane/')
        case 'plugin:http|fetch':
          urls[++id] = head(options, 'client-config').url
          return id
        case 'plugin:http|fetch_send': {
          const url = decodeURIComponent(urls[args.rid as number])
          const body = url.includes('UslugaZbiorcza') ? await w.gugikAnswer(url) : ''
          bodies[++id] = [new Uint8Array([...new TextEncoder().encode(body ?? ''), 0]), new Uint8Array([1])]
          return { status: body === null ? 502 : 200, statusText: '', url, headers: [['content-type', 'text/xml']], rid: id }
        }
        case 'plugin:http|fetch_read_body':
          return bodies[args.rid as number].shift()!.buffer
        case 'gpkg_part':
          return (saved += w.calls.at(-1)!.objects)
        case 'download_file':
          return 52_000_000
        case 'engine_list':
          return [{ table: 'dzialki', count: 5, geom_type: 'POLYGON', epsg: 2180 }]
        case 'engine_open':
          docs[`g${++id}`] = saved
          return { id: `g${id}`, size: saved, mtime: id }
        case 'engine_call': {
          const n = docs[args.id as string]
          if (args.op === 'index') {
            w.layerCount = n
            const all = <T>(v: T) => Array.from({ length: n }, () => v)
            return { classes: ['dzialki'], cls: all(0), label: all('x'), id: Array.from({ length: n }, (_, i) => String(i)), geom: all(3), variant: all(0), codes: [], code: all(0), epsg: 2180, errors: {}, count: n }
          }
          if (args.op === 'render') return new Uint32Array([n, n, 0, 0, ...Array.from({ length: n }, () => 0)]).buffer
          if (args.op === 'fields') return { keys: [], kinds: [] }
          if (args.op === 'rows') return new ArrayBuffer(0)
          return args.op === 'extent' || args.op === 'look' ? null : []
        }
      }
      return null
    }
    Object.assign(window, {
      isTauri: true,
      calls: [],
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
        transformCallback: () => ++id,
        unregisterCallback: () => {},
        invoke: async (cmd: string, args: Record<string, unknown> | Uint8Array, options: unknown) => {
          const raw = args instanceof Uint8Array
          const objects = raw && cmd === 'gpkg_part' ? new TextDecoder().decode(args).split('<wfs:member>').length - 1 : 0
          w.calls.push({ cmd, args: raw ? {} : JSON.parse(JSON.stringify(args ?? {})), meta: cmd === 'gpkg_part' ? head(options, 'meta') : null, objects })
          return answer(cmd, raw ? {} : (args ?? {}), options)
        },
      },
    })
  })
  const calls = async (cmd: string) => (await page.evaluate(() => (window as unknown as Win).calls)).filter((c) => c.cmd === cmd)
  return { ...s, calls }
}

test('na komputerze: porcje prosto do GeoPackage, bez limitu, i warstwa z całością', async ({ app, page }) => {
  const d = await desktop(page)
  await app.open({ crs: 'EPSG:2180', ui: { active: { kind: 'download' } } }, VIEW)
  page.on('dialog', (x) => x.accept())
  // Domyślnie bez pliku, także na komputerze.
  await expect(page.getByLabel('Format wyniku')).toHaveValue('temp')
  await page.getByLabel('Format wyniku').selectOption('gpkg')
  await page.getByRole('radio', { name: 'Bieżący widok mapy' }).check()
  await expect(page.locator('.download')).toContainText('Bez limitu liczby obiektów')
  await page.getByRole('button', { name: 'Pobierz i zapisz' }).click()
  await expect(page.locator('.download .status')).toContainText(/Zapisano egib-dzialki.*\.gpkg/, { timeout: 30_000 })
  const parts = await d.calls('gpkg_part')
  const total = d.state.asked - d.state.failed - 1 + 1000
  expect(parts.reduce((n, p) => n + p.objects, 0)).toBe(total)
  expect(parts.map((p) => p.meta!.first)).toEqual(parts.map((_, i) => i === 0))
  expect(parts[0].meta).toMatchObject({ epsg: 2180, path: expect.stringMatching(/^\/dane\/egib-dzialki.*\.gpkg$/) })
  // Jedna warstwa z pliku, ze wszystkimi obiektami.
  expect(await page.evaluate(() => (window as unknown as Win).layerCount)).toBe(total)
  await expect((await app.layers()).getByText(/^egib-dzialki.*\.gpkg$/)).toHaveCount(1)
})

test('na komputerze: paczka prosto na dysk, rozpakowana i wczytana', async ({ app, page }) => {
  const d = await desktop(page)
  await app.open({ crs: 'EPSG:2180', ui: { active: { kind: 'download' } } }, VIEW)
  await page.getByRole('textbox', { name: 'Kod TERYT' }).fill('1208')
  await page.getByRole('button', { name: /Działki i budynki EGiB, powiat 1208/ }).click()
  await expect(page.locator('.download .status')).toContainText('Zapisano 1208.gpkg (52 MB)')
  expect((await d.calls('download_file'))[0].args).toMatchObject({ out: '/dane/1208.gpkg', unpack: 'gpkg', url: expect.stringMatching(/1208\.gpkg\.zip$/) })
  await expect.poll(async () => (await d.calls('engine_open')).at(-1)?.args.path).toBe('/dane/1208.gpkg')
  // Plik krajowy zostaje na dysku, bo nie zmieści się w pamięci.
  await page.getByRole('radio', { name: 'Cała Polska (gotowa paczka)' }).check()
  await page.getByRole('button', { name: 'Pobierz paczkę' }).click()
  await expect(page.locator('.download .status')).toContainText('Zapisano 0_dzialki.parquet')
  expect((await d.calls('download_file'))[1].args).toMatchObject({ out: '/dane/0_dzialki.parquet', unpack: null })
})
