// Adresy stron w wartościach atrybutów.

/** Adres kończy odstęp, cudzysłów, nawias kątowy albo przecinek lub średnik przed następnym adresem. */
const URLS = /(?:https?:\/\/|www\.)(?:(?![,;|]+\s*(?:https?:\/\/|www\.))[^\s<>"„”])+/gi

export interface Part {
  text: string
  href?: string
}

/** Dzieli tekst na zwykłe fragmenty i adresy; znaki końca zdania nie należą do adresu. */
export function webParts(text: string): Part[] {
  const out: Part[] = []
  let from = 0
  for (const m of text.matchAll(URLS)) {
    // „www.” w środku słowa nie jest adresem.
    if (m.index > 0 && /[\p{L}\d@/.]/u.test(text[m.index - 1])) continue
    let url = m[0].replace(/[.,;:!?'|]+$/, '')
    while (url.endsWith(')') && url.split(')').length > url.split('(').length) url = url.slice(0, -1)
    const href = /^www\./i.test(url) ? `https://${url}` : url
    if (!URL.canParse(href)) continue
    if (m.index > from) out.push({ text: text.slice(from, m.index) })
    out.push({ text: url, href })
    from = m.index + url.length
  }
  if (from < text.length) out.push({ text: text.slice(from) })
  return out
}

export const firstUrl = (text: string) => webParts(text).find((p) => p.href)?.href
