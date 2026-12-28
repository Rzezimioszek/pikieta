// Dopisuje do projektu Android uprawnienia, których potrzebuje program, i podmienia ikonę szablonu na znak Pikiety.
// Projekt (`src-tauri/gen/android`)
// tworzy `tauri android init` i nie ma go w repozytorium, więc skrypt trzeba uruchomić po każdym utworzeniu.
import { cpSync, readFileSync, writeFileSync } from 'node:fs'

const file = new URL('../src-tauri/gen/android/app/src/main/AndroidManifest.xml', import.meta.url)
const WANTED = [
  // Pozycja na mapie i zapisy terenowe.
  '<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />',
  '<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />',
  '<uses-feature android:name="android.hardware.location.gps" android:required="false" />',
]
let text = readFileSync(file, 'utf8')
const missing = WANTED.filter((w) => !text.includes(/name="([^"]+)"/.exec(w)[1]))
if (missing.length) {
  if (!/<application\b/.test(text)) throw new Error('AndroidManifest.xml bez <application>')
  text = text.replace(/(\n[ \t]*)<application\b/, (all, indent) => missing.map((m) => indent + m).join('') + all)
  writeFileSync(file, text)
}
console.log(`AndroidManifest.xml: dopisano ${missing.length}, było ${WANTED.length - missing.length}`)

// Ikony tworzy `scripts/ikony.mjs`.
cpSync(new URL('../src-tauri/icons/android', import.meta.url), new URL('../src-tauri/gen/android/app/src/main/res', import.meta.url), { recursive: true })
console.log('Ikona Androida: skopiowana')
