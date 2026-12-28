// Menu podręczne mapy: obiekty pod kursorem, miejsce na mapie, a w czasie rysowania i pomiaru jego zakończenie.
import { tick } from 'svelte'
import type { XY } from './core'
import { editing, startGeometryEdit, stopEditing } from './geomedit.svelte'
import { deleteFeatures, findLayer, gmlSelection } from './gml.svelte'
import { T } from './i18n'
import type { InfoFeature } from './identify'
import { isAbove } from './tree.svelte'
import { measure } from './measure.svelte'
import { openMenu, type MenuItem, type MenuList } from './menu.svelte'
import { currentMode, stopModes } from './modes.svelte'
import { POLAND } from './poland'
import { currentPortal, openPointInPortal } from './portals.svelte'
import { isParcel, openExtract } from './pl/extract.svelte'
import { sheetPlace } from './pl/sheetplace.svelte'
import { notify, project, removePoints, selection, showSheets } from './project.svelte'
import { copyText } from './copy'
import { canvas } from './view3d.svelte'
import { addPointAt, chooseFeature, chooseOverlay, onLocatePick, pickOnly, workspace, zoomTo, zoomToGml } from './workspace.svelte'

export function finishShape() {
  const on = canvas()
  if (on && !on.finishDrawing()) notify(T('Za mało wierzchołków: linia potrzebuje dwóch, wielobok trzech.'), 'error')
}

const coords = (p: XY) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`

/** Trwa rysowanie, pomiar albo wskazywanie. */
function modeMenu(x: number, y: number) {
  const mode = currentMode()
  if (!mode) return
  const map = workspace.map
  const drawing = !!editing.draw
  openMenu(x, y, [
    ...(mode.vertices
      ? [
          { icon: 'check', label: drawing ? T('Zakończ obiekt') : T('Zakończ'), run: finishShape } as MenuItem,
          { icon: 'undo', label: T('Cofnij wierzchołek'), run: () => map?.undoVertex() } as MenuItem,
          null,
        ]
      : []),
    { icon: 'x', label: drawing ? T('Koniec rysowania') : editing.start ? T('Zakończ edycję') : mode.done, run: stopModes },
  ])
}

/** Co można zrobić z miejscem na mapie. */
function placeItems(p: XY): MenuList {
  const portal = currentPortal()
  return [
    { icon: 'copy', label: T('Kopiuj współrzędne'), run: () => copyText(coords(p)) },
    { icon: 'pointAdd', label: T('Dodaj tu punkt'), run: () => addPointAt(p) },
    {
      icon: 'ruler',
      label: T('Mierz odległość stąd'),
      run: async () => {
        measure.kind = 'line'
        await tick()
        workspace.map?.startAt(p)
      },
    },
    ...(POLAND ? [{ icon: 'search', label: T('Co tu jest?'), run: () => onLocatePick({ p0: [p.y, p.x], p1: [p.y, p.x], extent: [], resolution: 1, crs: project.crs }) } as MenuItem,
          { icon: 'grid', label: T('Godła arkuszy'), run: () => ((sheetPlace.at = [p.y, p.x]), showSheets()) } as MenuItem,
          { icon: 'dots', label: T('Chmura punktów stąd'), run: () => void import('./pl/cloudhere.svelte').then((m) => m.openCloudHere([p.y, p.x])) } as MenuItem] : []),
    {
      icon: 'pin',
      label: T('Otwórz w: {0}', portal.name),
      run: () => openPointInPortal(p.x, p.y, project.crs).catch((e: Error) => notify(T('Nie udało się otworzyć adresu: {0}', e.message), 'error')),
    },
    ...(portal.id === 'streetview' ? [] : [{ icon: 'eye', label: 'Street View', run: () => openPointInPortal(p.x, p.y, project.crs, 'streetview').catch((e: Error) => notify(T('Nie udało się otworzyć adresu: {0}', e.message), 'error')) } as MenuItem]),
  ]
}

export function pointItems(id: string): MenuList {
  const p = project.points.find((q) => q.id === id)
  if (!p) return []
  return [
    { icon: 'cursor', label: T('Zaznacz tylko ten'), run: () => (selection.clear(), selection.add(id)) },
    { icon: 'fit', label: T('Przybliż'), run: () => zoomTo([p]) },
    { icon: 'copy', label: T('Kopiuj numer i współrzędne'), run: () => copyText(`${p.id} ${coords(p)}${p.h === null ? '' : ` ${p.h.toFixed(2)}`}`) },
    { icon: 'trash', label: T('Usuń punkt'), danger: true, run: () => removePoints([id]) },
  ]
}

/** Czynności na obiekcie warstwy z pliku (`warstwa:numer`): te same na mapie i w tabeli. */
export function featureItems(key: string): MenuList {
  const [id, n] = key.split(':')
  const [layer, i] = [findLayer(id), Number(n)]
  if (!layer) return []
  const mine = [...gmlSelection].filter((k) => k.startsWith(`${id}:`))
  const many = mine.length > 1 && mine.includes(key)
  return [
    { icon: 'info', label: T('Atrybuty'), run: () => chooseFeature(key) },
    { icon: 'cursor', label: T('Zaznacz tylko ten'), run: () => pickOnly(key) },
    { icon: 'fit', label: T('Przybliż'), run: () => zoomToGml([key]) },
    ...(isParcel(layer, i) ? [{ icon: 'report', label: T('Wypis z pliku'), run: () => openExtract(layer, many ? mine.map((k) => Number(k.split(':')[1])) : [i]) } as MenuItem] : []),
    { icon: 'pencil', label: T('Edytuj geometrię'), disabled: !layer.index?.geom[i], run: () => (chooseFeature(key), startGeometryEdit(layer, i)) },
    {
      icon: 'trash',
      label: many ? T('Usuń zaznaczone ({0})', mine.length) : T('Usuń obiekt'),
      danger: true,
      run: () => {
        if (editing.layer === id) stopEditing()
        return deleteFeatures(layer, many ? mine.map((k) => Number(k.split(':')[1])) : [i])
      },
    },
  ]
}

/** Najwięcej obiektów wymienionych w menu. */
const SHOWN = 8

export async function openMapMenu(x: number, y: number, p: XY, touch: boolean, busy: boolean) {
  // Palec przytrzymany w czasie rysowania stawia wierzchołek; zakończenie jest na karcie „Edycja” i na pasku trybu.
  if (busy) return touch ? undefined : modeMenu(x, y)
  const map = workspace.map
  if (!map) return
  const title = `X ${p.x.toFixed(2)}  Y ${p.y.toFixed(2)}`
  const point = map.pickPoint(p, touch)
  if (point !== null) return openMenu(x, y, [...pointItems(point), null, ...placeItems(p)], T('Punkt {0}', point))

  const found: { ref: string; label: string; items: () => MenuList; direct?: () => void }[] = []
  for (const key of map.pickGml(p, touch, null, false)) {
    const [id, n] = key.split(':')
    const layer = findLayer(id)
    if (layer) found.push({ ref: `g:${id}`, label: `${layer.index?.label[Number(n)] || `${layer.classOf(Number(n))} ${Number(n) + 1}`} · ${layer.name}`, items: () => featureItems(key) })
  }
  for (const o of map.overlaysAt(p, touch)) {
    const list = await map.overlayInfo(o.layer, o.ids.slice(0, SHOWN))
    for (const f of list as InfoFeature[]) found.push({ ref: `s:${o.layer}`, label: `${f.title} · ${o.label}`, items: () => [], direct: () => chooseOverlay(o.label, f) })
  }
  found.sort((a, b) => (a.ref === b.ref ? 0 : isAbove(a.ref, b.ref) ? -1 : 1))
  if (found.length === 1 && !found[0].direct) return openMenu(x, y, [...found[0].items(), null, ...placeItems(p)], found[0].label)
  // Kilka obiektów: najpierw wybór, potem menu wybranego. Obiekt usługi ma tylko atrybuty.
  const pick = found.slice(0, SHOWN).map((f): MenuItem => ({ icon: f.direct ? 'globe' : 'layers', label: f.label, more: !f.direct, run: f.direct ?? (() => openMenu(x, y, f.items(), f.label)) }))
  openMenu(x, y, [...pick, null, ...placeItems(p)], title)
}
