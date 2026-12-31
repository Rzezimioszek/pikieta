// Wspólne dla testów: aplikacja bez sieci, wstrzyknięty projekt, wybór i zapis plików, kontrola błędów strony.
import { test as base, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export { expect }
export const file = (name: string) => fileURLToPath(new URL(`./data/formats/${name}`, import.meta.url))

export interface TestPoint {
  id: string
  x: number
  y: number
  h: number | null
  code: string
}
export interface Seed {
  crs?: string
  points?: TestPoint[]
  calcs?: { type: string; data: unknown }[]
  ui?: Record<string, unknown>
}

const PROJECT = 'pikieta.project.v1'
const UI = 'pikieta.ui.v1'

export class App {
  readonly errors: string[] = []
  readonly page: Page
  constructor(page: Page) {
    this.page = page
  }

  /** Otwiera aplikację z podanym projektem; pierwsze obliczenie jest otwarte. */
  async open(seed: Seed = {}, query = '') {
    const now = Date.UTC(2026, 0, 2)
    const calcs = (seed.calcs ?? []).map((c, i) => ({ id: `c${i}`, name: null, open: true, created: now, updated: now, ...c }))
    const project = { crs: seed.crs ?? 'EPSG:2178', points: seed.points ?? [], calcs, report: [] }
    const ui = { basemap: 'none', mapShare: 0.7, sideSplit: 0.7, side: 'history', ...(calcs.length ? { active: { kind: 'calc', id: 'c0' } } : {}), ...seed.ui }
    // Tylko przy pierwszym otwarciu: przeładowanie w teście ma czytać to, co zapisała aplikacja.
    await this.page.addInitScript(
      ([p, u, pk, uk]) => {
        // Ramka skryptu nie ma pamięci strony.
        if (window !== top) return
        if (sessionStorage.getItem('test')) return
        sessionStorage.setItem('test', '1')
        localStorage.setItem(pk, p)
        localStorage.setItem(uk, u)
        // Pytanie o kartę graficzną sprawdza osobny test.
        localStorage.setItem('pikieta.gpu', 'on')
      },
      [JSON.stringify(project), JSON.stringify(ui), PROJECT, UI],
    )
    await this.page.goto('/' + query)
    await this.ready()
  }
  async ready() {
    await expect(this.page.locator('.ol-viewport canvas').first()).toBeAttached()
    await expect(this.page.getByText('Ładowanie rdzenia')).toHaveCount(0)
  }
  async reload() {
    await this.saved()
    await this.page.reload()
    await this.ready()
  }
  /** Zapis stanu jest odroczony (400 ms); czekamy, aż się wykona. */
  async saved() {
    await this.page.waitForTimeout(700)
  }
  async project() {
    await this.saved()
    return JSON.parse((await this.page.evaluate((k) => localStorage.getItem(k), PROJECT)) ?? '{}')
  }
  async ui() {
    await this.saved()
    return JSON.parse((await this.page.evaluate((k) => localStorage.getItem(k), UI)) ?? '{}')
  }

  /** Otwiera kartę wstążki (drugie kliknięcie otwartej karty zwinęłoby wstążkę). */
  async tab(name: string) {
    const t = this.page.getByRole('tab', { name, exact: true })
    if (!(await t.getAttribute('class'))?.split(' ').includes('on')) await t.click()
  }
  /** Narzędzie analizy z wyszukiwarki na karcie „Analiza”. */
  async tool(name: string) {
    await this.tab('Analiza')
    await this.page.getByLabel('Szukaj narzędzia').fill(name)
    await this.page.locator('.toollist button.item').first().click()
    await expect(this.page.locator('.analysis h3').first()).toHaveText(name)
  }
  toast(text: string | RegExp) {
    return expect(this.page.locator('.toast').filter({ hasText: text }).first()).toBeVisible({ timeout: 15_000 })
  }
  /** Kliknięcie otwierające okno wyboru pliku i wskazanie plików testowych. */
  async pick(click: () => Promise<void>, ...names: string[]) {
    const chooser = this.page.waitForEvent('filechooser')
    await click()
    await (await chooser).setFiles(names.map(file))
  }
  async save(click: () => Promise<unknown>): Promise<{ name: string; bytes: Buffer }> {
    const dl = this.page.waitForEvent('download')
    await click()
    const d = await dl
    return { name: d.suggestedFilename(), bytes: readFileSync((await d.path())!) }
  }
  async loadLayer(...names: string[]) {
    await this.tab('Projekt')
    await this.pick(() => this.page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click(), ...names)
  }
  /** Liczby obiektów według klas z panelu warstwy. */
  /** Karta właściwości warstwy: Obiekt, Warstwa, Styl, Kontrola. */
  async layerTab(name: string) {
    const t = this.page.getByRole('tab', { name: new RegExp(`^${name}`) })
    if ((await t.getAttribute('aria-selected')) !== 'true') await t.click()
  }
  /** Wybór z listy obiektów pod kliknięciem, gdy jest ich kilka. */
  async chooseFirst() {
    const first = this.page.locator('.choose button').first()
    if (await first.waitFor({ timeout: 1500 }).then(() => true, () => false)) await first.click()
  }
  async classes(): Promise<Record<string, number>> {
    await this.layerTab('Warstwa')
    const rows = this.page.locator('.classes li')
    await expect(rows.first()).toBeVisible({ timeout: 15_000 })
    return Object.fromEntries(
      await rows.evaluateAll((els) => els.map((e) => [e.querySelector('label span')!.textContent!.trim(), Number(e.querySelector('.n')!.textContent!.replace(/\D/g, ''))])),
    )
  }
  /** Otwiera panel warstw na komputerze. */
  async layers() {
    const panel = this.page.locator('section.layers')
    if (!(await panel.isVisible())) {
      await this.tab('Mapa')
      await this.page.locator('#ribbon-panel').getByRole('button', { name: 'Warstwy', exact: true }).click()
    }
    return panel
  }
  async openLayer(name: string) {
    await (await this.layers()).getByTitle('Pokaż tabelę i właściwości warstwy').filter({ hasText: name }).click()
    await expect(this.page.locator('strong.title')).toHaveText(name)
  }
  /** Ustawia widok: środek [wschód, północ] i rozdzielczość w m na piksel. */
  static view(e: number, n: number, res = 1, epsg = 2178) {
    return `?widok=${e},${n},${res},${epsg}&podklad=none`
  }
  /** Koniec trwających animacji (okna, panele): przed pomiarem położenia elementów. */
  async settled() {
    await this.page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))))
    await expect(this.page.locator('[data-flying]')).toHaveCount(0)
  }
  /** Położenie punktu na ekranie, gdy środek mapy to `center`. */
  async at(center: [number, number], p: [number, number], res = 1): Promise<[number, number]> {
    const b = (await this.page.locator('.map').boundingBox())!
    return [b.x + b.width / 2 + (p[0] - center[0]) / res, b.y + b.height / 2 - (p[1] - center[1]) / res]
  }
}

export const test = base.extend<{ app: App; answers: Record<string, string | Buffer> }>({
  /** Odpowiedzi usług: fragment adresu → treść. Reszta sieci jest zablokowana. */
  answers: [{}, { option: true }],
  app: async ({ page, answers }, use) => {
    const app = new App(page)
    page.on('pageerror', (e) => app.errors.push(e.message))
    await page.addInitScript(() => {
      // Bez systemowego okna zapisu: plik trafia do pobranych.
      delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker
    })
    await page.route(/^https?:\/\/(?!localhost)/, (route) => {
      const url = decodeURIComponent(route.request().url())
      const hit = Object.entries(answers).find(([k]) => url.includes(k))
      if (!hit) return route.abort()
      return route.fulfill({ body: hit[1], headers: { 'access-control-allow-origin': '*' } })
    })
    await use(app)
    expect(app.errors, 'błędy JavaScript na stronie').toEqual([])
  },
})
