// Jedna lista warstw z kilku usług pod tym samym adresem: ta sama warstwa jako obraz (WMS, WMTS) i jako obiekty (WFS, OGC API).
import type { Offer, Probe } from './offertypes'

export interface Joined {
  key: string
  title: string
  /** Ta warstwa w kolejnych usługach. */
  items: { probe: Probe; offer: Offer }[]
}

const fold = (t: string) =>
  t
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s_-]+/g, ' ')
    .trim()
/** Nazwa bez przedrostka przestrzeni nazw: WFS `ms:dzialki` to ta sama warstwa, co WMS `dzialki`. */
const local = (name: string) => fold(name.replace(/^.*:/, ''))

/** Usługi, których warstwy można połączyć (kafle XYZ i wektorowe to osobne mapy). */
export const joinable = (p: Probe) => ['wms', 'wmts', 'wfs', 'oapif', 'oapim'].includes(p.kind) && p.offers.length > 0

/** Warstwy o tej samej nazwie albo tytule jako jeden wpis; tytuł powtórzony w jednej usłudze niczego nie łączy. */
export function joinOffers(probes: Probe[]): Joined[] {
  const out: Joined[] = []
  const names = new Map<string, Joined>()
  const titles = new Map<string, Joined | null>()
  for (const probe of probes) {
    const count = new Map<string, number>()
    for (const o of probe.offers) count.set(fold(o.title), (count.get(fold(o.title)) ?? 0) + 1)
    const fresh: [string, Joined][] = []
    for (const offer of probe.offers) {
      const [n, t] = [local(offer.name), fold(offer.title)]
      const free = (j: Joined | null | undefined) => (j && !j.items.some((i) => i.probe === probe) ? j : undefined)
      const j = free(names.get(n)) ?? (count.get(t) === 1 ? free(titles.get(t)) : undefined)
      if (j) {
        j.items.push({ probe, offer })
        // Serwery często powtarzają w tytule nazwę techniczną: lepszy jest opis z drugiej usługi.
        if (fold(j.title) === local(j.items[0].offer.name) && t !== n) j.title = offer.title
        continue
      }
      const made: Joined = { key: `${probe.kind}/${offer.name}`, title: offer.title, items: [{ probe, offer }] }
      out.push(made)
      if (!names.has(n)) names.set(n, made)
      fresh.push([t, made])
    }
    for (const [t, j] of fresh) titles.set(t, titles.has(t) ? null : j)
  }
  return out
}

/** Adres bliźniaczej usługi: `…/wms/…` → `…/wfs/…` i odwrotnie, z zachowaniem wielkości liter; `null`, gdy adres nie ma takiej części. */
export function twinUrl(url: string, to: 'wms' | 'wfs'): string | null {
  const from = to === 'wms' ? 'wfs' : 'wms'
  const out = url.replace(new RegExp(`(^|[^a-z])(${from})(?![a-z])`, 'gi'), (_, before: string, m: string) => before + (m === m.toUpperCase() ? to.toUpperCase() : to))
  return out === url ? null : out
}
