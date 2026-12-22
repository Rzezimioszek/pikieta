import './app.css'
import { loadLanguage } from './lib/i18n'

// Teksty w stałych modułów tłumaczą się przy wczytaniu modułu, więc słownik musi być pierwszy.
loadLanguage().finally(() => import('./start'))
