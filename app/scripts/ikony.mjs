// Znak programu: tyczka geodezyjna z okrągłym lustrem, w kolorach interfejsu (`src/app.css`).
// Z jednego rysunku powstają: favicon, ikona strony na telefonie, ikony instalatorów i Androida.
// Uruchomienie po zmianie znaku: node scripts/ikony.mjs
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { MARK, MARK_COLORS } from '../src/lib/mark.ts'

const app = fileURLToPath(new URL('..', import.meta.url))
const { tile, pole, prism } = MARK_COLORS

/** Znak w kwadracie 512; `scale` to jego wielkość względem środka, `r` zaokrąglenie tła. */
function svg({ scale = 1, r = 112, bg = tile, ink = pole, dot = prism, round = false }) {
  const back = !bg ? '' : round ? `<circle cx="256" cy="256" r="256" fill="${bg}"/>` : `<rect width="512" height="512" rx="${r}" fill="${bg}"/>`
  const t = `translate(256 256) scale(${scale}) translate(-256 -256)`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${back}<g transform="${t}"><path fill="${ink}" fill-rule="evenodd" d="${MARK.pole}"/><circle cx="${MARK.prism[0]}" cy="${MARK.prism[1]}" r="${MARK.prism[2]}" fill="${dot}"/></g></svg>\n`
}

const tmp = mkdtempSync(join(tmpdir(), 'pikieta-ikony-'))
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const png = async (file, size, options) => {
    await page.setViewportSize({ width: size, height: size })
    await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${svg(options)}`)
    await page.screenshot({ path: file, omitBackground: true })
  }
  writeFileSync(join(app, 'public/favicon.svg'), svg({ r: 96 }))
  // iOS i Android same przycinają rogi, więc tło jest pełne.
  await png(join(app, 'public/ikona-180.png'), 180, { scale: 0.8, r: 0 })
  await png(join(app, 'public/ikona-512.png'), 512, { scale: 0.7, r: 0 })

  await png(join(tmp, 'app.png'), 1024, { scale: 0.86 })
  // Android pokazuje środkowe 66 ze 108 jednostek; reszta jest na ruch i kształt wybrany przez telefon.
  await png(join(tmp, 'fg.png'), 1024, { bg: null, scale: 0.54 })
  await png(join(tmp, 'bg.png'), 1024, { r: 0, ink: 'none', dot: 'none' })
  await png(join(tmp, 'mono.png'), 1024, { bg: null, scale: 0.54, ink: '#fff', dot: '#fff' })
  writeFileSync(
    join(tmp, 'ikony.json'),
    JSON.stringify({ default: 'app.png', bg_color: tile, android_fg: 'fg.png', android_bg: 'bg.png', android_monochrome: 'mono.png', android_fg_scale: 100 }),
  )
  // Pliki Androida trafiają do `icons/android`; do projektu Android kopiuje je `scripts/android.mjs`.
  const out = join(app, 'src-tauri/icons')
  execFileSync('npx', ['tauri', 'icon', join(tmp, 'ikony.json'), '-o', out], { cwd: app, stdio: 'inherit' })
  // Androidy sprzed wersji 8 biorą gotowe obrazki; narzędzie przycina je z pierwszego planu, więc powstają osobno.
  for (const [dpi, size] of [['m', 48], ['h', 72], ['xh', 96], ['xxh', 144], ['xxxh', 192]]) {
    const dir = join(out, `android/mipmap-${dpi}dpi`)
    await png(join(dir, 'ic_launcher.png'), size, { scale: 0.86 })
    await png(join(dir, 'ic_launcher_round.png'), size, { scale: 0.72, round: true })
  }
  for (const extra of ['ios', '64x64.png']) if (existsSync(join(out, extra))) rmSync(join(out, extra), { recursive: true })
} finally {
  await browser.close()
  rmSync(tmp, { recursive: true })
}
