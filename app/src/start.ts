import { mount } from 'svelte'
import App from './App.svelte'
import { T } from './lib/i18n'
import { restoreCorrection } from './lib/correction.svelte'
import { ensureCrs } from './lib/crs'
import { project } from './lib/project.svelte'

// Start programu, po wczytaniu słownika (`main.ts`).
// Projekt w układzie spoza polskich: mapa potrzebuje jego przeliczeń od pierwszego rysowania.
async function start() {
  const wanted = project.crs
  await restoreCorrection()
  try {
    await ensureCrs(wanted)
  } catch (e) {
    // Bez zmiany układu zapisanego projektu punkty trafiłyby w inne miejsce, więc program nie rusza dalej sam.
    document.getElementById('app')!.innerHTML =
      `<p style="padding:24px;font-family:sans-serif">${T('Nie udało się wczytać układu współrzędnych projektu. Sprawdź połączenie i odśwież stronę.')}</p>`
    console.error(e)
    return
  }
  mount(App, { target: document.getElementById('app')! })
}
start()
