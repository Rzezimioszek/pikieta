// Chmura punktów ze wskazanego miejsca: arkusze ze skorowidza, w przeglądarce cały plik, na komputerze wycinek.
import { App, expect, test } from './app'

const member = (o: { year: number; godlo: string; xy: string; id: string; dens: string }) =>
  `<wfs:member><gugik:Sk${o.year} gml:id="a"><gugik:godlo>${o.godlo}</gugik:godlo><gugik:akt_rok>${o.year}</gugik:akt_rok><gugik:char_przestrz>${o.dens}</gugik:char_przestrz><gugik:uklad_xy>${o.xy}</gugik:uklad_xy><gugik:uklad_h>PL-EVRF2007-NH</gugik:uklad_h><gugik:url_do_pobrania>https://opendata.geoportal.gov.pl/NumDaneWys/DanePomiaroweLAZ/1/${o.id}.laz</gugik:url_do_pobrania></gugik:Sk${o.year}></wfs:member>`
const caps = (years: number[]) => `<WFS_Capabilities>${years.map((y) => `<Name>gugik:SkorowidzDanychPomiarowychLIDAR${y}</Name>`).join('')}</WFS_Capabilities>`
test.use({
  answers: {
    'LidarEVRF2007/WFS/Skorowidze?SERVICE=WFS&REQUEST=GetCapabilities': caps([2022, 2023]),
    'LidarKRON86/WFS/Skorowidze?SERVICE=WFS&REQUEST=GetCapabilities': caps([2012]),
    'LidarEVRF2007/WFS/Skorowidze?SERVICE=WFS&VERSION': `<wfs:FeatureCollection>${member({ year: 2022, godlo: '7.173.21.11.1', xy: 'PL-2000:S7', id: 'a22', dens: '15 p/m2' })}${member({ year: 2023, godlo: 'N-34-139-A-c-1-3-1-2', xy: 'PL-1992', id: 'b23', dens: '12 p/m2' })}</wfs:FeatureCollection>`,
    'LidarKRON86/WFS/Skorowidze?SERVICE=WFS&VERSION': '<wfs:FeatureCollection></wfs:FeatureCollection>',
  },
})

async function fromMenu(app: App) {
  const b = (await app.page.locator('.map').boundingBox())!
  await app.page.mouse.click(b.x + b.width / 2, b.y + b.height / 2, { button: 'right' })
  await app.page.getByRole('menuitem', { name: 'Chmura punktów stąd' }).click()
  return app.page.locator('.tool')
}

test('przeglądarka: arkusze od najnowszego i odnośnik do całego pliku', async ({ app }) => {
  await app.open({ crs: 'EPSG:2178' }, App.view(7500600, 5788400, 1))
  const tool = await fromMenu(app)
  await expect(tool.locator('li strong')).toHaveText(['2023', '2022'])
  await expect(tool.getByRole('button', { name: 'Wczytaj wycinek' })).toHaveCount(0)
  await expect(tool.getByRole('link', { name: 'Cały arkusz' }).first()).toHaveAttribute('href', /b23\.laz$/)
})

test('komputer: prostokąt w układzie arkusza, postęp i błąd', async ({ app, page }) => {
  await page.addInitScript(() => {
    const calls: { cmd: string; args: Record<string, unknown> }[] = []
    let id = 0
    // Skorowidz pobiera wtyczka HTTP; tu odpowiada zwykłe zapytanie strony.
    const http = new Map<number, Response>()
    Object.assign(window, {
      isTauri: true,
      calls,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
        transformCallback: () => ++id,
        unregisterCallback: () => {},
        invoke: async (cmd: string, args: Record<string, unknown>, o?: { headers?: Record<string, string> }) => {
          calls.push({ cmd, args: JSON.parse(JSON.stringify(args ?? {})) })
          if (cmd === 'engine_list') return []
          if (cmd === 'plugin:dialog|save') return '/tmp/wycinek'
          if (cmd === 'laz_cut') throw 'W tym miejscu arkusz nie ma punktów.'
          if (cmd === 'plugin:http|fetch') {
            const c = JSON.parse(decodeURIComponent(o!.headers!['client-config'])) as { url: string }
            const rid = ++id
            http.set(rid, await fetch(c.url))
            return rid
          }
          if (cmd === 'plugin:http|fetch_send') {
            const r = http.get(args.rid as number)!
            return { status: r.status, statusText: 'OK', url: r.url, headers: [...r.headers], rid: args.rid }
          }
          if (cmd === 'plugin:http|fetch_read_body') {
            const r = http.get(args.rid as number)!
            if (r.bodyUsed) return new Uint8Array([1]).buffer
            return new Uint8Array([...new Uint8Array(await r.arrayBuffer()), 0]).buffer
          }
          return null
        },
      },
    })
  })
  await app.open({ crs: 'EPSG:2178' }, App.view(7500600, 5788400, 1))
  const tool = await fromMenu(app)
  await expect(tool.locator('li')).toHaveCount(2)
  await tool.getByLabel('Wycinek wokół wskazanego miejsca').selectOption({ label: '50 × 50 m' })
  await tool.locator('li').nth(1).getByRole('button', { name: 'Wczytaj wycinek' }).click()
  await expect(tool.getByRole('alert')).toHaveText('W tym miejscu arkusz nie ma punktów.')
  const cut = await page.evaluate(() => (window as unknown as { calls: { cmd: string; args: { area: number[]; out: string; url: string } }[] }).calls.find((c) => c.cmd === 'laz_cut')!.args)
  expect(cut.out).toBe('/tmp/wycinek.laz')
  expect(cut.url).toMatch(/a22\.laz$/)
  // Arkusz w PL-2000 jak projekt: kwadrat 50 m wokół miejsca.
  expect(cut.area[2] - cut.area[0]).toBeCloseTo(50, 6)
  expect(Math.abs((cut.area[0] + cut.area[2]) / 2 - 7500600)).toBeLessThan(2)
})
