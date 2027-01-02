// Opisy na mapie zapisane w pliku: obiekty `PrezentacjaGraficzna` z etykietami. Przesunięty opis automatyczny staje się
// takim obiektem, a opis z pliku zmienia miejsce i kąt, reszta jego treści zostaje.
import { epsgOf } from '../crs'
import { engine } from '../gml-engine'
import { addObjects, deleteFeatures, gmlSelection, setPart, type Fresh, type GmlLayer } from '../gml.svelte'
import { T } from '../i18n'
import { notify, project } from '../project.svelte'
import { workspace } from '../workspace.svelte'
import { esc, wrap } from './build'
import { signing } from './module.svelte'
import type { SignMap, SignText } from './signmap'
import type { Place, Sheet } from './signs'
import { baseOf, fieldsOf, STANDARD } from './standard'

const CLS = 'PrezentacjaGraficzna'
const epsg = () => epsgOf(project.crs)
const fail = (e: unknown) => notify(T('Nie udało się zapisać opisu: {0}', e instanceof Error ? e.message : String(e)), 'error')

/** Obiekty `PrezentacjaGraficzna` z podanymi opisami, po jednym na obiekt opisywany. `home`: skąd opis przesunięto. */
async function made(layer: GmlLayer, list: { text: SignText; home?: Place }[]): Promise<Fresh[]> {
  const by = new Map<number, typeof list>()
  for (const x of list) if (x.text.feature !== null) by.set(x.text.feature, [...(by.get(x.text.feature) ?? []), x])
  const nums = [...by.keys()]
  const ids = (await engine.cells(layer.doc, nums)).map((c) => c[2])
  const flat = [...by.values()].flat()
  const at = flat.flatMap(({ text: { mark: m }, home }) => [m.x, m.y, home?.x ?? m.x, home?.y ?? m.y])
  const { srs, pos } = await engine.filePoints(layer.doc, epsg(), at)
  let n = 0
  return nums.flatMap((num, i): Fresh[] => {
    const s = STANDARD[baseOf(layer.classOf(num)) ?? 'GESUT']
    const p = s.prefix
    const id = `opis_${crypto.randomUUID()}`
    const point = (name: string, k: number) => `<${p}:${name}><gml:Point gml:id="${id}_${k}" srsName="${esc(srs)}"><gml:pos>${pos[k]}</gml:pos></gml:Point></${p}:${name}>`
    // Treść opisu ma tylko EGiB; w pozostałych bazach wynika ze znaku i atrybutów.
    const withText = fieldsOf(s, 'Etykieta').some((f) => f[0] === 'tekst')
    const labels = by.get(num)!.map(({ text: { mark: m }, home }) => {
      const k = 2 * n++
      return `<${p}:etykieta><${p}:Etykieta>${point('geometria', k)}<${p}:justyfikacja>${m.j}</${p}:justyfikacja><${p}:katObrotu>${m.a.toFixed(6)}</${p}:katObrotu>${home ? point('odnosnik', k + 1) : ''}${withText ? `<${p}:tekst>${esc(m.s)}</${p}:tekst>` : ''}</${p}:Etykieta></${p}:etykieta>`
    })
    const code = layer.index?.codes[layer.index.code[num]] ?? ''
    if (!ids[i]) return []
    return [{ cls: CLS, geo: '', xml: wrap(s, `<${p}:${CLS} gml:id="${id}">${code ? `<${p}:kodObiektu>${esc(code)}</${p}:kodObiektu>` : ''}${labels.join('')}<${p}:obiektPrzedstawiany xlink:href="${esc(ids[i])}"/></${p}:${CLS}>`) }]
  })
}

/** Opis przeciągnięty na mapie z miejsca `from`; `reset`: opis z pliku znika i wraca automatyczny. */
export async function placed(map: SignMap, t: SignText, from: Place, reset: boolean) {
  const { layer, mark } = t
  try {
    if (t.f === undefined) {
      if (reset) return
      // Pozostałe opisy tego przewodu zostają tam, gdzie były.
      await addObjects(layer, await made(layer, map.siblings(t).map((x) => (x === t ? { text: x, home: from } : { text: x }))))
      return
    }
    const count = (await engine.signIndex(layer.doc, epsg())).texts.filter((x) => x.f === t.f).length
    if (reset && count < 2) return void (await deleteFeatures(layer, [t.f], true))
    const xml = await engine.movedLabel(layer.doc, epsg(), t.f, t.n!, reset ? null : [mark.x, mark.y], mark.a)
    await setPart(layer, t.f, 'etykieta', ['kodObiektu', 'geometria', 'katObrotu', 'parametrPrzeskalowania'], xml, true)
  } catch (e) {
    fail(e)
  }
}

/** Zapisuje w pliku automatyczne opisy zaznaczonych obiektów, a bez zaznaczenia całej warstwy. */
export async function saveLabels(layer: GmlLayer) {
  try {
    const own = [...gmlSelection].filter((k) => k.startsWith(`${layer.id}:`)).map((k) => Number(k.slice(layer.id.length + 1)))
    const texts = (await workspace.map?.signTexts(layer.id, (signing.sheet || 500) as Sheet, own.length ? new Set(own) : null)) ?? []
    if (!texts.length) return notify(T('Nie ma opisów do zapisania: obiekty nie mają opisu na mapie albo jest on już w pliku.'))
    const list = await made(layer, texts.map((text) => ({ text })))
    await addObjects(layer, list)
    notify(T('Opisy zapisane w pliku dla obiektów: {0}.', list.length))
  } catch (e) {
    fail(e)
  }
}
