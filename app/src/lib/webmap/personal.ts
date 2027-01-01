// Pola, które mogą zawierać dane osobowe: domyślnie nie trafiają do pliku.
const SUSPECT = /imi[eęo]|nazwisk|pesel|regon|e[_-]?mail|telefon|phone|w[lł]a[sś]ci|owner|adres|address|podmiot|osob|person|ksi[eę]g|dow[oó]d|uwag|notat|urodz|klient|kontakt/i
const SHORT = /(^|[^a-z])(nip|kw|tel|nr_?kw)([^a-z]|$)/i
export const suspect = (field: string) => SUSPECT.test(field) || SHORT.test(field) || /(numer|nr)KW/i.test(field)

/** Pola użyte w wyrażeniu, których nie ma wśród `allowed`. */
export function leaks(expr: string, fields: string[], allowed: Set<string>): string[] {
  const words = new Set([...expr.matchAll(/"((?:[^"]|"")+)"|([\p{L}_][\p{L}\p{N}_.:]*)/gu)].map((m) => m[1]?.replaceAll('""', '"') ?? m[2]))
  return fields.filter((f) => words.has(f) && !allowed.has(f))
}
