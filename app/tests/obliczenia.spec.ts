// Każde obliczenie: znane współrzędne muszą wyjść z obserwacji (calcs.json z make_calcs.py), a cała pozycja
// raportu nie może się zmienić względem wzorca.
import { readFileSync } from 'node:fs'
import { expect, test, type TestPoint } from './app'

const CASES: Record<string, { type: string; data: unknown; points: TestPoint[]; truth: string[] }> = JSON.parse(
  readFileSync(new URL('./data/calcs.json', import.meta.url), 'utf8'),
)

for (const [name, c] of Object.entries(CASES)) {
  test(`obliczenie: ${name}`, async ({ app, page }) => {
    await app.open({ points: c.points, calcs: [{ type: c.type, data: c.data }] })
    await page.getByRole('button', { name: 'Zapisz w raporcie' }).click()
    const { report } = await app.project()
    expect(report).toHaveLength(1)
    const text = JSON.stringify(report[0], null, 1)
    for (const t of c.truth) expect(text, `brak ${t}`).toContain(t)
    expect(text + '\n').toMatchSnapshot(`${name}.json`)
  })
}

test('każdy rodzaj obliczenia ma test', async () => {
  const src = readFileSync(new URL('../src/lib/calcs.ts', import.meta.url), 'utf8')
  const types = [...src.slice(src.indexOf('export type CalcType'), src.indexOf('export interface AzimuthData')).matchAll(/'(\w+)'/g)].map((m) => m[1])
  const tested = new Set([...Object.values(CASES).map((c) => c.type), 'profile' /* rastry.spec.ts */, 'changes' /* wykaz.spec.ts */])
  expect(types.filter((t) => !tested.has(t))).toEqual([])
})
