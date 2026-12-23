#!/usr/bin/env python3
"""Przykładowe projekty w app/public/przyklady (dane zmyślone). Uruchomienie: python3 app/scripts/przyklady.py"""
import base64, json, os

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = f'{ROOT}/app/public/przyklady'
WHEN = 1798000000000


def calc(i, kind, data):
    return {'id': f'c{i}', 'type': kind, 'name': None, 'open': i == 0, 'created': WHEN, 'updated': WHEN, 'data': data}


def text(x, y, w, h, t, size, bold=False, align='left'):
    return {'type': 'text', 'x': x, 'y': y, 'w': w, 'h': h, 'text': t, 'size': size, 'bold': bold, 'align': align, 'color': '#111111'}


def save(name, crs, points, calcs, layers, layouts, view, tree):
    doc = {
        'format': 'pikieta-projekt', 'version': 2, 'saved': '2026-12-23T12:00:00.000Z', 'crs': crs, 'points': points,
        'calcs': calcs, 'report': [], 'precision': {'coord': 2, 'length': 3, 'angle': 4, 'area': 2}, 'layouts': layouts, 'gml': layers,
        'map': {'basemap': 'none', 'pointsVisible': True, 'layers': [], 'services': [], 'rasters': [], 'tree': tree,
                'view': {'center': view[:2], 'resolution': view[2], 'crs': crs}},
    }
    with open(f'{OUT}/{name}.pikieta', 'w', encoding='utf-8') as f:
        json.dump(doc, f, ensure_ascii=False, separators=(',', ':'))


# Działka z budynkiem i osnową, PL-2000 strefa 7.
P = [('OS1', 5788402.18, 7500812.44, 112.31, 'osnowa'), ('OS2', 5788536.92, 7500958.07, 113.02, 'osnowa'),
     ('1', 5788421.35, 7500835.10, None, 'granica'), ('2', 5788472.80, 7500828.64, None, 'granica'),
     ('3', 5788479.12, 7500879.95, None, 'granica'), ('4', 5788427.06, 7500886.41, None, 'granica'),
     ('5', 5788440.10, 7500848.20, 112.85, 'budynek'), ('6', 5788452.02, 7500846.75, 112.87, 'budynek'),
     ('7', 5788453.09, 7500855.56, 112.84, 'budynek'), ('8', 5788441.17, 7500857.01, 112.86, 'budynek')]
points = [{'id': i, 'x': x, 'y': y, 'h': h, 'code': c} for i, x, y, h, c in P]
card = [text(15, 11, 267, 8, 'Pomiar działki', 15, True),
        {'type': 'map', 'x': 15, 'y': 22, 'w': 170, 'h': 158, 'center': [7500868, 5788460], 'crs': 'EPSG:2178', 'scale': 1000, 'grid': 'cross', 'step': 50, 'coords': True},
        {'type': 'points', 'x': 190, 'y': 22, 'w': 92, 'h': 120, 'size': 8, 'columns': 1, 'selected': False},
        {'type': 'north', 'x': 172, 'y': 30, 'w': 9, 'h': 15}, {'type': 'scalebar', 'x': 15, 'y': 183, 'w': 70, 'h': 9},
        {'type': 'table', 'x': 190, 'y': 148, 'w': 92, 'h': 32, 'columns': 2, 'cells': [
            {'label': 'Układ współrzędnych', 'value': '{uklad}'}, {'label': 'Skala', 'value': '{skala}'},
            {'label': 'Wykonał', 'value': ''}, {'label': 'Data', 'value': '{data}'}]}]
save('dzialka', 'EPSG:2178', points,
     [calc(0, 'area', {'rows': [{'id': n} for n in '1234'] + [{'id': ''}]}),
      calc(1, 'azimuth', {'rows': [{'from': 'OS1', 'to': 'OS2'}, {'from': '', 'to': ''}]}),
      calc(2, 'stakeout', {'station': 'OS1', 'ref': 'OS2', 'refReading': '0', 'reduce': 'no', 'rows': [{'id': n} for n in '5678'] + [{'id': ''}]})],
     [], [{'id': 'karta', 'name': 'Mapa z wykazem', 'width': 297, 'height': 210, 'dpi': 200, 'items': card}], [7500868, 5788462, 0.3], [{'ref': 'p'}])

# Działki i gazociąg z danych testowych, PL-1992.
DATA = f'{ROOT}/crates/pikieta-tools/tests/data'


def layer(i, name, file, style):
    with open(f'{DATA}/{file}', 'rb') as f:
        data = base64.b64encode(f.read()).decode()
    cls = file.split('.')[0]
    return {'id': i, 'name': name, 'visible': True, 'opacity': 1, 'styles': {cls: style}, 'hidden': [], 'dirty': False, 'epsg': 2180, 'files': [{'name': file, 'data': data}], 'edits': []}


def symbol(fill, stroke, width=1, opacity=0.55):
    return {'fill': fill, 'fillOpacity': opacity, 'stroke': stroke, 'strokeOpacity': 1, 'width': width, 'dash': 'solid', 'size': 8, 'shape': 'circle'}


label = {'on': True, 'expr': '"numer"', 'size': 11, 'color': '#0f172a', 'bold': False, 'halo': 1.5, 'haloColor': '#ffffff', 'maxScale': 5000}
plots = {'kind': 'values', 'expr': '"obreb"', 'base': symbol('#4e79a7', '#475569'), 'breaks': [], 'filter': '', 'minScale': 0, 'maxScale': 0, 'label': label,
         'other': {'on': True, 'symbol': symbol('#cbd5e1', '#64748b')},
         'classes': [{'label': f'Obręb {v}', 'on': True, 'value': v, 'symbol': symbol(c, '#475569')} for v, c in (('A', '#fde68a'), ('B', '#bbf7d0'), ('C', '#bfdbfe'))]}
gas = {'kind': 'one', 'expr': '', 'base': symbol(None, '#ca8a04', 3), 'classes': [], 'breaks': [], 'filter': '', 'minScale': 0, 'maxScale': 0, 'label': {**label, 'on': False},
       'other': {'on': True, 'symbol': symbol('#cbd5e1', '#64748b')}}
sheet = [text(15, 12, 180, 9, 'Działka {nazwa}', 16, True),
         {'type': 'map', 'x': 15, 'y': 24, 'w': 180, 'h': 190, 'center': [637240, 486760], 'crs': 'EPSG:2180', 'scale': 500, 'grid': 'cross', 'step': 0, 'coords': True},
         {'type': 'scalebar', 'x': 15, 'y': 217, 'w': 62, 'h': 9}, {'type': 'north', 'x': 178, 'y': 32, 'w': 9, 'h': 15},
         {'type': 'legend', 'x': 125, 'y': 218, 'w': 70, 'h': 36, 'title': 'Legenda', 'size': 8, 'columns': 1, 'hidden': []},
         {'type': 'table', 'x': 15, 'y': 258, 'w': 180, 'h': 22, 'columns': 3, 'cells': [
             {'label': 'Działka', 'value': '{numer}'}, {'label': 'Obręb', 'value': '{obreb}'}, {'label': 'Cena', 'value': '{cena}'},
             {'label': 'Skala', 'value': '{skala}'}, {'label': 'Układ współrzędnych', 'value': '{uklad}'}, {'label': 'Data', 'value': '{data}'}]}]
save('gazociag', 'EPSG:2180', [], [], [layer('gaz', 'Gazociąg', 'gaz.fgb', gas), layer('dzialki', 'Działki', 'dzialki.fgb', plots)],
     [{'id': 'karty', 'name': 'Karty działek', 'width': 210, 'height': 297, 'dpi': 200, 'items': sheet,
       'series': {'kind': 'features', 'area': 'view', 'layer': '', 'selected': False, 'overlap': 5, 'fit': False}}],
     [637240, 486760, 0.8], [{'ref': 'p'}, {'ref': 'g:gaz'}, {'ref': 'g:dzialki'}])
for n in sorted(os.listdir(OUT)):
    print(n, os.path.getsize(f'{OUT}/{n}'))
