// Chmura punktów ze wskazanego miejsca: arkusze GUGiK, które je obejmują, i pobranie samego wycinka.
import { Channel, invoke } from '@tauri-apps/api/core'
import { transform, transformExtent } from 'ol/proj'
import { coreText, LOCALE, T } from '../i18n'
import { notify, project, showCloudHere } from '../project.svelte'
import { addRaster } from '../raster.svelte'
import { cloudsAt, type Sheet } from './gugik.svelte'
import { nextJob } from '../jobs'

export const cloudHere = $state({
  /** Miejsce (wschód, północ) w układzie `crs`. */
  at: null as [number, number] | null,
  crs: '',
  sheets: [] as Sheet[],
  busy: false,
  error: '',
  /** Trwające pobieranie: opis i część [0–1]. */
  stage: '',
  part: 0,
  cancel: null as (() => void) | null,
})

let ctrl: AbortController | null = null

/** Otwiera narzędzie dla miejsca z mapy i szuka arkuszy. */
export async function openCloudHere(at: [number, number]) {
  Object.assign(cloudHere, { at, crs: project.crs, sheets: [], error: '', busy: true })
  showCloudHere()
  ctrl?.abort()
  const mine = (ctrl = new AbortController())
  try {
    const [e, n] = transform(at, project.crs, 'EPSG:2180')
    const sheets = await cloudsAt(e, n, mine.signal)
    if (mine.signal.aborted) return
    cloudHere.sheets = sheets
    if (!sheets.length) cloudHere.error = T('W tym miejscu GUGiK nie udostępnia chmury punktów.')
  } catch (e) {
    if (!mine.signal.aborted) cloudHere.error = e instanceof Error ? e.message : String(e)
  } finally {
    if (!mine.signal.aborted) cloudHere.busy = false
  }
}

const mb = (b: number) => (b / 1048576).toLocaleString(LOCALE, { maximumFractionDigits: b < 10485760 ? 1 : 0 })
const STAGE: Record<string, string> = { opis: T('Czytam opis arkusza'), spis: T('Szukam miejsca w arkuszu'), punkty: T('Pobieram punkty') }

/** Pobiera kwadrat o boku `side` metrów wokół miejsca, zapisuje jako LAZ i wczytuje. */
export async function cutCloud(s: Sheet, side: number) {
  if (!cloudHere.at || cloudHere.cancel) return
  const epsg = s.epsg ?? 2180
  const [e, n] = transform(cloudHere.at, cloudHere.crs, project.crs)
  const area = transformExtent([e - side / 2, n - side / 2, e + side / 2, n + side / 2], project.crs, `EPSG:${epsg}`)
  const { save } = await import('@tauri-apps/plugin-dialog')
  const out = await save({ defaultPath: `chmura_${s.godlo}_${s.year}.laz`, filters: [{ name: 'LAZ', extensions: ['laz'] }] })
  if (!out) return
  const path = /\.laz$/i.test(out) ? out : `${out}.laz`
  const job = nextJob()
  const progress = new Channel<[number, number, string]>()
  progress.onmessage = ([done, total, stage]) => {
    cloudHere.stage = STAGE[stage] ?? stage
    cloudHere.part = total ? done / total : 0
  }
  Object.assign(cloudHere, { error: '', stage: STAGE.opis, part: 0, cancel: () => void invoke('engine_cancel', { job }) })
  try {
    const r = await invoke<{ points: number; bytes: [number, number] }>('laz_cut', { url: s.url, area, out: path, job, progress })
    await addRaster(path.split(/[\\/]/).pop()!, { path }, { crs: `EPSG:${epsg}` })
    notify(T('Pobrano {0} MB zamiast {1} MB całego arkusza.', mb(r.bytes[0]), mb(r.bytes[1])))
  } catch (e) {
    cloudHere.error = coreText(e instanceof Error ? e.message : String(e))
  } finally {
    Object.assign(cloudHere, { stage: '', part: 0, cancel: null })
  }
}
