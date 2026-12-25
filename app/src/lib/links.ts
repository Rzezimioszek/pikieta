// Powiązanie dwóch warstw po wspólnej wartości pola: jeden do wielu. Zapisuje się przy warstwie, z której wychodzi.

export interface Link {
  id: string
  /** Klasa i pole tej warstwy. */
  cls: string
  key: string
  /** Druga warstwa, jej klasa i pole. */
  layer: string
  toCls: string
  to: string
  /** Pola drugiej warstwy widoczne jak własne (z pierwszego pasującego obiektu); puste: tylko lista w formularzu. */
  fields: string[]
  /** Początek nazw dołączonych pól. */
  prefix: string
}

/** Powiązania z projektu bez niepełnych wpisów; `layer` zamienia dawny identyfikator warstwy na nowy. */
export function readLinks(v: unknown, layer: (id: string) => string | undefined = (id) => id): Link[] {
  const text = (x: unknown): x is string => typeof x === 'string'
  return (Array.isArray(v) ? v : []).flatMap((k: Partial<Link> | null) => {
    if (!k || !text(k.cls) || !text(k.key) || !text(k.layer) || !text(k.toCls) || !text(k.to)) return []
    const to = layer(k.layer)
    if (!to) return []
    return [{ id: text(k.id) ? k.id : `l-${Math.random().toString(36).slice(2, 9)}`, cls: k.cls, key: k.key, layer: to, toCls: k.toCls, to: k.to, fields: Array.isArray(k.fields) ? k.fields.filter(text) : [], prefix: text(k.prefix) ? k.prefix : '' }]
  })
}

/** Warunek: pole ma jedną z wartości. */
export const oneOf = (field: string, values: string[]) => `"${field.replaceAll('"', '""')}" IN (${values.map((v) => `'${v.replaceAll("'", "''")}'`).join(', ')})`
