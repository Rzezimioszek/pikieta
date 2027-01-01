// Dostęp do usług: logowanie, brak zgody serwera (CORS) a brak odpowiedzi, limit obiektów i czas oczekiwania.
import type { Page, Route } from '@playwright/test'
import { App, expect, test } from './app'
import { corsRows } from '../src/lib/corsrows'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const open = { 'access-control-allow-origin': '*' }
const AUTH = `Basic ${Buffer.from('jan:tajne ł').toString('base64')}`
const CAPS = `<?xml version="1.0"?><WMS_Capabilities version="1.3.0" xmlns="http://www.opengis.net/wms"><Service><Title>Chroniona</Title></Service><Capability><Request><GetMap><Format>image/png</Format></GetMap></Request><Layer><Title>M</Title><CRS>EPSG:2178</CRS><Layer><Name>a</Name><Title>Warstwa A</Title></Layer></Layer></Capability></WMS_Capabilities>`

async function check(app: App, page: Page, url: string, kind = 'auto') {
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Z adresu' }).click()
  const d = page.getByRole('dialog')
  await d.getByLabel('Adres usługi').fill(url)
  await d.getByLabel('Rodzaj').selectOption(kind)
  await d.getByRole('button', { name: 'Sprawdź usługę' }).click()
  return d
}

test('usługa z hasłem: formularz po odmowie, obrazy z nagłówkiem, nic do innych serwerów', async ({ app, page }) => {
  const seen: { host: string; request: string | null; auth?: string }[] = []
  await page.route(/(chroniona|inny)\.test/, async (route: Route) => {
    const u = new URL(route.request().url())
    const auth = (await route.request().allHeaders()).authorization
    seen.push({ host: u.host, request: u.searchParams.get('REQUEST'), auth })
    if (auth !== AUTH) return route.fulfill({ status: 401, headers: open, body: '' })
    if (u.searchParams.get('REQUEST') === 'GetCapabilities') return u.searchParams.get('SERVICE') === 'WMS' ? route.fulfill({ headers: { ...open, 'content-type': 'text/xml' }, body: CAPS }) : route.fulfill({ status: 404, headers: open, body: '' })
    return route.fulfill({ headers: { ...open, 'content-type': 'image/png' }, body: PNG })
  })
  await app.open({}, App.view(7501000, 5788500, 1, 2178))
  const d = await check(app, page, 'https://chroniona.test/wms')
  await expect(d.getByRole('alert')).toHaveText('Usługa wymaga zalogowania (HTTP 401).')
  await d.getByLabel('Użytkownik').fill('jan')
  await d.getByLabel('Hasło').fill('tajne ł')
  await d.getByRole('button', { name: 'Zaloguj' }).click()
  await d.getByText('Warstwa A').waitFor()
  await expect(d.getByText('Logowanie do usługi: jan')).toBeVisible()
  await d.getByRole('button', { name: 'Dodaj jako nakładkę' }).click()
  await expect.poll(() => seen.filter((s) => s.request === 'GetMap').map((s) => s.auth)).toContain(AUTH)
  expect(seen.filter((s) => s.request === 'GetMap' && s.auth !== AUTH)).toEqual([])
  // Hasło nie trafia do zapisanych ustawień, a inny serwer go nie dostaje.
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/tajne|amFuOn/)
  await check(app, page, 'https://inny.test/wms', 'wms')
  await expect.poll(() => seen.filter((s) => s.host === 'inny.test').length).toBeGreaterThan(0)
  expect(seen.filter((s) => s.host === 'inny.test' && s.auth)).toEqual([])
})

test('brak zgody serwera i brak odpowiedzi to dwa różne komunikaty', async ({ app, page }) => {
  // Bez tego nagłówka Playwright sam dopisałby zgodę.
  await page.route(/bezzgody\.test/, (r) => r.fulfill({ headers: { 'content-type': 'text/xml', 'access-control-allow-origin': 'https://inna-strona.test' }, body: CAPS }))
  await page.route(/wylaczony\.test/, (r) => r.abort())
  await app.open()
  const d = await check(app, page, 'https://bezzgody.test/wms')
  await expect(d.getByRole('alert')).toContainText('Serwer działa, ale nie zezwala na odczyt z przeglądarki')
  await d.getByLabel('Adres usługi').fill('https://wylaczony.test/wms')
  await d.getByRole('button', { name: 'Sprawdź usługę' }).click()
  await expect(d.getByRole('alert')).toContainText('Serwer nie odpowiada')
})

test('karta na komputerze: nagłówek CORS, OPTIONS i logowanie ze strony', () => {
  const states = (r: ReturnType<typeof corsRows>) => r.map((x) => x.state ?? x.value)
  expect(states(corsRows(true))).toEqual(['yes'])
  expect(states(corsRows(false, { allow: '', options: null }))).toEqual(['no', 'brak nagłówka', 'no', 'no'])
  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'Content-Type' }
  expect(states(corsRows(true, { allow: '*', options: { ok: true, status: 200, headers } }))).toEqual(['yes', '*', 'yes', 'no'])
  expect(states(corsRows(true, { allow: '*', options: { ok: true, status: 200, headers: { ...headers, 'access-control-allow-headers': 'authorization' } } }))).toEqual(['yes', '*', 'yes', 'yes'])
})

const wfs = { id: 'u-1', user: true, kind: 'oapif', label: 'Punkty', group: 'Moje', url: 'https://punkty.test/ogc', layers: 'p', crs: ['EPSG:4326'], cors: true, attribution: '', color: '#e11d48', page: 100 }
const project = (more: object) => ({ crs: 'EPSG:2178', ui: { services: [{ ...wfs, ...more }], layers: [{ id: 'u-1', visible: true, opacity: 1, whole: { total: 500 } }], side: 'layers' } })
/** 500 punktów po 100 na stronie. */
const points = (from: number) => ({
  type: 'FeatureCollection', numberMatched: 500,
  features: Array.from({ length: 100 }, (_, i) => ({ type: 'Feature', id: from + i, properties: { nr: from + i }, geometry: { type: 'Point', coordinates: [21 + (from + i) * 1e-5, 52.2] } })),
  links: from < 400 ? [{ rel: 'next', href: `https://punkty.test/ogc/collections/p/items?offset=${from + 100}` }] : [],
})

test('limit obiektów dla usługi', async ({ app, page }) => {
  await page.route(/punkty\.test/, (r) => r.fulfill({ headers: open, contentType: 'application/json', body: JSON.stringify(points(Number(new URL(r.request().url()).searchParams.get('offset') ?? 0))) }))
  await app.open(project({ limit: 250 }), App.view(7500000, 5785000, 1, 2178))
  const panel = await app.layers()
  await expect(panel).toContainText('Wczytano 250 obiektów: tyle wynosi limit ustawiony dla tej usługi.')
})

test('czas oczekiwania dla usługi', async ({ app, page }) => {
  await page.route(/punkty\.test/, () => {})
  await app.open(project({ timeout: 1 }), App.view(7500000, 5785000, 1, 2178))
  await expect(await app.layers()).toContainText('Serwer nie odpowiedział w ciągu 1 s', { timeout: 30_000 })
})

test('komputer: hasło w magazynie systemu, po ponownym uruchomieniu użyte bez pytania', async ({ app, page }) => {
  await page.exposeFunction('answer', (url: string, auth: string | null) => ({ status: auth === AUTH ? 200 : 401, body: auth === AUTH && /SERVICE=WMS/.test(url) ? CAPS : '' }))
  await page.addInitScript(() => {
    let id = 0
    const open = new Map<number, { url: string; auth: string | null; parts: Uint8Array[] }>()
    const store = () => JSON.parse(sessionStorage.getItem('magazyn') ?? '{}') as Record<string, string>
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
        transformCallback: () => ++id,
        unregisterCallback: () => {},
        invoke: async (cmd: string, a: { rid?: number; key: string; password: string }, options?: { headers?: Record<string, string> }) => {
          if (cmd === 'login_write') return sessionStorage.setItem('magazyn', JSON.stringify({ ...store(), [a.key]: a.password }))
          if (cmd === 'login_read') return store()[a.key] ?? null
          if (cmd === 'login_forget') return sessionStorage.setItem('magazyn', '{}')
          if (cmd === 'plugin:http|fetch') {
            const c = JSON.parse(decodeURIComponent(options!.headers!['client-config'])) as { url: string; headers: [string, string][] }
            open.set(++id, { url: c.url, auth: c.headers.find(([n]) => n.toLowerCase() === 'authorization')?.[1] ?? null, parts: [] })
            return id
          }
          if (cmd === 'plugin:http|fetch_send') {
            const { url, auth } = open.get(a.rid!)!
            const r = await (window as unknown as { answer(u: string, a: string | null): Promise<{ status: number; body: string }> }).answer(url, auth)
            open.set(++id, { url, auth, parts: [new Uint8Array([...new TextEncoder().encode(r.body), 0]), new Uint8Array([1])] })
            return { status: r.status, statusText: '', url, headers: [['content-type', 'text/xml']], rid: id }
          }
          if (cmd === 'plugin:http|fetch_read_body') return open.get(a.rid!)!.parts.shift()!.buffer
          return null
        },
      },
    })
  })
  await app.open()
  let d = await check(app, page, 'https://chroniona.test/wms', 'wms')
  await d.getByLabel('Użytkownik').fill('jan')
  await d.getByLabel('Hasło').fill('tajne ł')
  await expect(d.getByLabel('Zapamiętaj w systemowym magazynie haseł')).toBeChecked()
  await d.getByRole('button', { name: 'Zaloguj' }).click()
  await expect(d.getByText('Warstwa A')).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem('magazyn'))).toBe('{"jan@https://chroniona.test":"tajne ł"}')
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('tajne')
  await app.reload()
  d = await check(app, page, 'https://chroniona.test/wms', 'wms')
  await expect(d.getByText('Warstwa A')).toBeVisible()
  await d.getByText('Logowanie do usługi: jan').click()
  await d.getByRole('button', { name: 'Wyloguj i usuń hasło' }).click()
  await expect(d.getByRole('alert')).toContainText('HTTP 401')
  expect(await page.evaluate(() => sessionStorage.getItem('magazyn'))).toBe('{}')
})
