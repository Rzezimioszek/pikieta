# Wzorzec tras z QGIS: sieć ulic z prędkościami i jednokierunkowymi, pięć punktów.
# Uruchomienie: jak zrob.py (QT_QPA_PLATFORM=offscreen PYTHONPATH=/usr/share/qgis/python:… /usr/bin/python3 sieci.py); tworzy sieci.geojson, punkty-sieci.geojson i sieci.json.
import json, math, os, random
from qgis.core import (QgsApplication, QgsCoordinateReferenceSystem, QgsProcessingException, QgsProcessingContext, QgsProject, QgsVectorLayer)
os.chdir(os.path.dirname(os.path.abspath(__file__)))
app = QgsApplication([], False)
app.initQgis()
import processing
from processing.core.Processing import Processing
Processing.initialize()
project = QgsProject.instance()
project.setCrs(QgsCoordinateReferenceSystem('EPSG:2180'))
project.setEllipsoid('NONE')
random.seed(7)
E0, N0 = 637000, 486000
crs = {'type': 'name', 'properties': {'name': 'urn:ogc:def:crs:EPSG::2180'}}
def save(name, features):
    json.dump({'type': 'FeatureCollection', 'crs': crs, 'features': features}, open(name, 'w'))
node = {(i, j): (round(E0 + i * 100 + random.uniform(-30, 30), 2), round(N0 + j * 100 + random.uniform(-30, 30), 2)) for i in range(8) for j in range(8)}
roads = []
def road(a, b):
    if random.random() < 0.15:
        return
    # Załamanie w środku: długość odcinka to nie odległość węzłów.
    m = ((a[0] + b[0]) / 2 + random.uniform(-15, 15), (a[1] + b[1]) / 2 + random.uniform(-15, 15))
    roads.append({'type': 'Feature', 'properties': {'v': random.choice([20, 30, 50, 90]), 'kier': random.choice(['obie', 'obie', 'obie', 'zgodnie', 'pod prąd'])},
                  'geometry': {'type': 'LineString', 'coordinates': [a, [round(m[0], 2), round(m[1], 2)], b]}})
for i in range(8):
    for j in range(8):
        if i < 7: road(node[i, j], node[i + 1, j])
        if j < 7: road(node[i, j], node[i, j + 1])
points = [(E0 + 13.5, N0 + 20.25), (E0 + 655.2, N0 + 610.7), (E0 + 320.1, N0 + 355.9), (E0 + 690.4, N0 + 33.3), (E0 + 45.6, N0 + 690.8)]
save('sieci.geojson', roads)
save('punkty-sieci.geojson', [{'type': 'Feature', 'properties': {'n': f'P{i}'}, 'geometry': {'type': 'Point', 'coordinates': p}} for i, p in enumerate(points)])
def run(alg, args):
    key = 'OUTPUT_LINES' if 'servicearea' in alg else 'OUTPUT'
    r = processing.run(alg, {'INPUT': QgsVectorLayer('sieci.geojson', 's', 'ogr'), 'DEFAULT_SPEED': 50, 'TOLERANCE': 0, **args, key: 'TEMPORARY_OUTPUT'})
    return list(r[key].getFeatures())
length = lambda f: f.geometry().length()
def reach(p, limit, step=0.02):
    """Długość sieci w zasięgu na gęsto pociętych odcinkach (QGIS liczy odcinki osiągnięte z obu stron podwójnie)."""
    import heapq
    segs = [(tuple(a), tuple(b)) for r in roads for a, b in zip(r['geometry']['coordinates'], r['geometry']['coordinates'][1:])]
    def near(s):
        (a, b), l = s, math.dist(*s)
        t = max(0, min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l ** 2))
        return a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])
    first = min(segs, key=lambda s: math.dist(near(s), p))
    start = near(first)
    graph = {}
    for a, b in [s for s in segs if s != first] + [(first[0], start), (start, first[1])]:
        n = max(1, int(math.dist(a, b) / step))
        w = math.dist(a, b) / n
        q = [a, *[(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(1, n)], b]
        for x, y in zip(q, q[1:]):
            graph.setdefault(x, []).append((y, w))
            graph.setdefault(y, []).append((x, w))
    best, heap = {start: 0}, [(0, start)]
    while heap:
        c, a = heapq.heappop(heap)
        for b, w in graph[a] if c == best[a] else ():
            if c + w < best.get(b, limit + 1):
                best[b] = c + w
                heapq.heappush(heap, (c + w, b))
    return sum(w for a in graph for b, w in graph[a] if max(best.get(a, limit + 1), best.get(b, limit + 1)) <= limit) / 2
pt = lambda p: f'{p[0]},{p[1]} [EPSG:2180]'
way = {'DIRECTION_FIELD': 'kier', 'VALUE_FORWARD': 'zgodnie', 'VALUE_BACKWARD': 'pod prąd', 'VALUE_BOTH': 'obie', 'DEFAULT_DIRECTION': 2}
res = {'dlugosc': {}, 'czas': {}, 'zasieg': {}}
for i in range(5):
    for j in range(5):
        if i == j: continue
        for kind, a in (('dlugosc', {'STRATEGY': 0}), ('czas', {'STRATEGY': 1, 'SPEED_FIELD': 'v', **way})):
            try:
                f = run('native:shortestpathpointtopoint', {**a, 'START_POINT': pt(points[i]), 'END_POINT': pt(points[j])})
                res[kind][f'P{i}-P{j}'] = [f[0]['cost'], length(f[0])]
            except QgsProcessingException as e:
                assert 'no route' in str(e).lower(), e
                res[kind][f'P{i}-P{j}'] = None
    res['zasieg'][f'P{i}'] = reach(points[i], 300)
json.dump(res, open('sieci.json', 'w'), indent=1)
