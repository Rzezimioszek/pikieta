// Karta graficzna: czy jest, jak się nazywa i czy użytkownik pozwolił jej używać. W przeglądarce program pyta przy
// pierwszym uruchomieniu i pamięta odpowiedź; na komputerze i telefonie używa jej od razu.
import { isTauri } from '@tauri-apps/api/core'

const KEY = 'pikieta.gpu'
const native = isTauri()
const phone = typeof navigator !== 'undefined' && /Android|iPhone|iPad/i.test(navigator.userAgent)

function stored(): boolean | null {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'on' ? true : v === 'off' ? false : null
  } catch {
    return null
  }
}

/** Nazwa karty z WebGL; `null`, gdy przeglądarka go nie udostępnia. */
const found = ((): string | null => {
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    if (!gl) return null
    const dbg = gl.getExtension('WEBGL_debug_renderer_info')
    const name = String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    // „ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002504) Direct3D11 vs_5_0 ps_5_0, D3D11)” → sama nazwa.
    const inner = /^ANGLE \([^,]+, (.+), [^,]*\)$/.exec(name)?.[1] ?? name
    return inner.replace(/ \(0x[0-9a-f]+\)| Direct3D.*$|\/PCIe.*$/gi, '').trim() || 'WebGL'
  } catch {
    return null
  }
})()

export const gpu = $state<{ allowed: boolean | null; name: string | null }>({ allowed: stored() ?? (native ? true : null), name: found })
/** Rysowanie bez karty: „karta” to program działający na procesorze. */
export const softwareGpu = /swiftshader|llvmpipe|basic render|software/i.test(found ?? '')

export const mustAskGpu = () => gpu.allowed === null && gpu.name !== null

export function allowGpu(on: boolean) {
  gpu.allowed = on
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off')
  } catch {
    // Bez pamięci strony pytanie wróci przy następnym uruchomieniu.
  }
}

/** Czy rysować kartą także to, co umie narysować procesor. */
export const gpuOn = () => gpu.name !== null && gpu.allowed === true
/** Która karta, gdy komputer ma dwie. */
export const gpuPower = (): WebGLPowerPreference => (gpu.allowed ? 'high-performance' : 'low-power')

/** Ile obiektów usługi mieści się na mapie: okno programu, tak jak karta przeglądarki, ma najwyżej 4 GB pamięci (250 tys. działek to ok. 0,9 GB). */
export const keepLimit = () => (phone ? 60_000 : native ? 600_000 : gpuOn() ? 300_000 : 50_000)
