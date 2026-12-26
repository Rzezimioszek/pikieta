// Moduły WebAssembly: `npm run wasm`. Z PIKIETA_WASM=gotowe zostają te, które już są (CI buduje je raz dla wszystkich zadań).
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..')
/** Pakiet, katalog w `src/lib` i nazwa plików. */
const MODULES = [
  ['pikieta-wasm', 'wasm', 'pikieta'],
  ['pikieta-data-wasm', 'wasm-data', 'dane'],
  ['pikieta-geo-wasm', 'wasm-geo', 'uklady'],
  ['pikieta-print-wasm', 'wasm-print', 'wydruk'],
]
const ready = MODULES.every(([, dir, name]) => existsSync(resolve(app, 'src/lib', dir, `${name}_bg.wasm`)))
if (process.env.PIKIETA_WASM === 'gotowe') {
  if (!ready) throw new Error('PIKIETA_WASM=gotowe, a w src/lib brakuje modułów.')
  console.log('Moduły WebAssembly już są.')
} else {
  const cli = resolve(app, 'node_modules/wasm-pack/run.js')
  for (const [crate, dir, name] of MODULES) {
    // Profil „wasm” z Cargo.toml: mały plik zamiast największej szybkości.
    execFileSync(process.execPath, [cli, 'build', resolve(app, '../crates', crate), '--profile', 'wasm', '--target', 'web', '--out-dir', resolve(app, 'src/lib', dir), '--out-name', name], { stdio: 'inherit', cwd: app })
  }
}
