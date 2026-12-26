// Kopiowanie do schowka z potwierdzeniem.
import { T } from './i18n'
import { notify } from './project.svelte'

export const copyText = (text: string) =>
  navigator.clipboard.writeText(text).then(
    () => notify(T('Skopiowano: {0}', text.length > 60 ? `${text.slice(0, 60)}…` : text)),
    () => notify(T('Nie udało się skopiować do schowka.'), 'error'),
  )
