// Ciężar strony startowej: limit z planu przebudowy (najwyżej 10% ponad stan z 22.12.2026).
import { gzipSync } from 'node:zlib'
import { expect, test } from './app'

/** Zmierzone 22.12.2026 [kB po gzip]: wszystko, co strona pobiera do gotowości z pustym projektem. */
const BASELINE = 818

test('strona startowa nie tyje', async ({ app, page }) => {
  const seen = new Map<string, number>()
  page.on('response', async (r) => {
    if (r.url().startsWith('http://localhost')) seen.set(r.url().split('/').pop()!, gzipSync(await r.body().catch(() => Buffer.alloc(0))).length / 1024)
  })
  await app.open()
  await page.waitForLoadState('networkidle')
  // Moduł WASM czyta strona i wątek roboczy; liczony raz.
  const sizes = [...seen]
  const total = sizes.reduce((a, [, n]) => a + n, 0)
  console.log(`start: ${total.toFixed(0)} kB gzip\n` + sizes.sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n, k]) => `  ${n} ${k.toFixed(0)}`).join('\n'))
  expect(total).toBeLessThan(BASELINE * 1.1)
})
