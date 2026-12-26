import './app.css'
import { loadLanguage } from './lib/i18n'

// Teksty w stałych modułów tłumaczą się przy wczytaniu modułu, więc słownik musi być pierwszy.
loadLanguage()
  .finally(() => import('./start'))
  .then(
    () => sessionStorage.removeItem('pikieta.reload'),
    (e) => {
      // Strona z pamięci przeglądarki po publikacji nowej wersji wskazuje pliki, których już nie ma: jedno przeładowanie.
      if (sessionStorage.getItem('pikieta.reload')) throw e
      sessionStorage.setItem('pikieta.reload', '1')
      location.reload()
    },
  )
