#!/usr/bin/env python3
"""Dane i wyniki wzorcowe narzędzi, policzone w QGIS i GDAL.

Uruchomienie: QT_QPA_PLATFORM=offscreen PYTHONPATH=/usr/share/qgis/python:/usr/share/qgis/python/plugins \
    /usr/bin/python3 zrob.py
"""
import json, math, os, random, sys
from osgeo import gdal, ogr, osr
from qgis.core import (QgsApplication, QgsFeature, QgsGeometry, QgsVectorLayer, QgsRasterLayer,
                       QgsVectorFileWriter, QgsCoordinateTransformContext, QgsProcessingFeedback)

here = os.path.dirname(os.path.abspath(__file__))
os.chdir(here)
app = QgsApplication([], False)
app.initQgis()
import processing
from processing.core.Processing import Processing
Processing.initialize()

random.seed(7)
E0, N0 = 637000, 486600


def save(name, kind, fields, rows):
    l = QgsVectorLayer(f'{kind}?crs=EPSG:2180&' + '&'.join(f'field={f}' for f in fields), name, 'memory')
    out = []
    for wkt, *v in rows:
        f = QgsFeature(l.fields())
        f.setGeometry(QgsGeometry.fromWkt(wkt))
        f.setAttributes(v)
        out.append(f)
    l.dataProvider().addFeatures(out)
    o = QgsVectorFileWriter.SaveVectorOptions()
    o.driverName = 'FlatGeobuf'
    o.layerOptions = ['SPATIAL_INDEX=NO']
    QgsVectorFileWriter.writeAsVectorFormatV3(l, f'{name}.fgb', QgsCoordinateTransformContext(), o)
    return QgsVectorLayer(f'{name}.fgb', name, 'ogr')


# Działki: siatka 12 × 8 po ok. 40 m z przesuniętymi narożnikami, wspólne granice mają te same wierzchołki.
node = {(i, j): (E0 + 40 * i + round(random.uniform(-9, 9), 2), N0 + 40 * j + round(random.uniform(-9, 9), 2))
        for i in range(13) for j in range(9)}
rows = []
for i in range(12):
    for j in range(8):
        c = [node[i, j], node[i + 1, j], node[i + 1, j + 1], node[i, j + 1], node[i, j]]
        k = i * 8 + j + 1
        rows.append(('Polygon((' + ','.join(f'{x} {y}' for x, y in c) + '))', k, f'{k}/{1 + k % 3}', 'ABC'[k % 3], round(random.uniform(10, 90), 1)))
dzialki = save('dzialki', 'Polygon', ['nr:integer', 'numer:string', 'obreb:string', 'cena:double'], rows)

# Strefy zachodzą na siebie; jedna ma otwór.
def circle(x, y, r, n=24):
    return ','.join(f'{x + r * math.cos(2 * math.pi * k / n):.3f} {y + r * math.sin(2 * math.pi * k / n):.3f}' for k in [*range(n), 0])
strefy = save('strefy', 'Polygon', ['kod:string', 'cena:double'], [
    (f'Polygon(({circle(637120, 486700, 75)}),({circle(637120, 486700, 30)}))', 'MN', 5),
    (f'Polygon(({circle(637210, 486760, 80)}))', 'U', 7),
    (f'Polygon(({circle(637400, 486820, 60)}))', 'ZP', 2)])
gaz = save('gaz', 'LineString', ['dn:integer', 'szer:double'], [
    (f'LineString({E0 - 20} {N0 + 60}, {E0 + 150} {N0 + 95}, {E0 + 260} {N0 + 210}, {E0 + 520} {N0 + 230})', 200, 6),
    (f'LineString({E0 + 300} {N0 - 10}, {E0 + 320} {N0 + 180})', 90, 2.5)])
punkty = save('punkty', 'Point', ['id:integer', 'nr_dz:string'], [
    (f'Point({E0 + random.uniform(-30, 520):.2f} {N0 + random.uniform(-30, 350):.2f})', k, str(random.randint(1, 120))) for k in range(150)])

raster = '../../../pikieta-grid/tests/data/teren.tif'
klasy = '../../../pikieta-grid/tests/data/klasy.tif'
out = {}


def run(alg, **p):
    p.setdefault('OUTPUT', 'memory:')
    return processing.run(alg, p, feedback=QgsProcessingFeedback())['OUTPUT']


def total(l):
    f = list(l.getFeatures())
    g = [x.geometry() for x in f if not x.geometry().isNull()]
    return {'n': len(f), 'pole': sum(x.area() for x in g), 'dlugosc': sum(x.length() for x in g)}


out['bufor'] = total(run('native:buffer', INPUT=gaz, DISTANCE=50, SEGMENTS=16))
out['bufor_ujemny'] = total(run('native:buffer', INPUT=dzialki, DISTANCE=-5, SEGMENTS=16))
out['bufor_polaczony'] = total(run('native:buffer', INPUT=punkty, DISTANCE=25, SEGMENTS=16, DISSOLVE=True))
from qgis.core import QgsProperty
out['bufor_pole'] = total(run('native:buffer', INPUT=gaz, DISTANCE=QgsProperty.fromField('szer'), SEGMENTS=16))
out['przytnij'] = total(run('native:clip', INPUT=dzialki, OVERLAY=strefy))
out['przytnij_linie'] = total(run('native:clip', INPUT=gaz, OVERLAY=strefy))
out['czesc_wspolna'] = total(run('native:intersection', INPUT=dzialki, OVERLAY=strefy))
out['czesc_wspolna_linie'] = total(run('native:intersection', INPUT=gaz, OVERLAY=dzialki))
out['roznica'] = total(run('native:difference', INPUT=dzialki, OVERLAY=strefy))
out['roznica_symetryczna'] = total(run('native:symmetricaldifference', INPUT=dzialki, OVERLAY=strefy))
out['suma'] = total(run('native:union', INPUT=dzialki, OVERLAY=run('native:dissolve', INPUT=strefy)))
out['rozpusc'] = total(run('native:dissolve', INPUT=dzialki, FIELD=['obreb']))
out['otoczka'] = total(run('native:convexhull', INPUT=run('native:collect', INPUT=punkty)))
out['centroidy'] = [[f.geometry().asPoint().x(), f.geometry().asPoint().y()] for f in run('native:centroids', INPUT=dzialki).getFeatures()]
for name, code in (('przecina', 0), ('wewnatrz', 6)):
    sel = run('native:extractbylocation', INPUT=dzialki, INTERSECT=strefy, PREDICATE=[code])
    out[f'wybierz_{name}'] = sorted(f['nr'] for f in sel.getFeatures())
out['wybierz_zawiera'] = sorted(f['nr'] for f in run('native:extractbylocation', INPUT=dzialki, INTERSECT=punkty, PREDICATE=[1]).getFeatures())
out['wybierz_odleglosc'] = sorted(f['nr'] for f in run('native:extractwithindistance', INPUT=dzialki, REFERENCE=gaz, DISTANCE=50).getFeatures())
j = run('native:joinattributesbylocation', INPUT=punkty, JOIN=dzialki, PREDICATE=[0], METHOD=1, DISCARD_NONMATCHING=False)
out['zlacz_punkty'] = {str(f['id']): (f['numer'] if f['numer'] else None) for f in j.getFeatures()}
j = run('native:joinattributesbylocation', INPUT=dzialki, JOIN=strefy, PREDICATE=[0], METHOD=2, DISCARD_NONMATCHING=False)
out['zlacz_najwiekszy'] = {str(f['nr']): (f['kod'] if f['kod'] else None) for f in j.getFeatures()}
# QGIS nie łączy tekstu z liczbą, więc numer działki zamieniamy tu na tekst.
tekst = run('native:fieldcalculator', INPUT=dzialki, FIELD_NAME='nrt', FIELD_TYPE=2, FIELD_LENGTH=20, FORMULA='to_string("nr")')
j = run('native:joinattributestable', INPUT=punkty, FIELD='nr_dz', INPUT_2=tekst, FIELD_2='nrt', METHOD=1)
out['zlacz_tabele'] = {str(f['id']): (f['numer'] if f['numer'] else None) for f in j.getFeatures()}
j = run('native:joinbynearest', INPUT=punkty, INPUT_2=dzialki, NEIGHBORS=1)
out['najblizszy'] = {str(f['id']): f['distance'] for f in j.getFeatures()}
z = run('native:zonalstatisticsfb', INPUT=dzialki, INPUT_RASTER=raster, RASTER_BAND=1, COLUMN_PREFIX='r_', STATISTICS=[0, 1, 2, 5, 6])
out['strefowe'] = {str(f['nr']): [f['r_count'], f['r_sum'], f['r_mean'], f['r_min'], f['r_max']] for f in z.getFeatures()}
p = run('native:rastersampling', INPUT=punkty, RASTERCOPY=raster, COLUMN_PREFIX='v')
out['probkuj'] = {str(f['id']): (float(f['v1']) if f['v1'] not in (None,) and str(f['v1']) != 'NULL' else None) for f in p.getFeatures()}

# Narzędzia z etapu 9. `KIER` to linia przez kilka działek.
kier = save('ciecia', 'LineString', ['nr:integer'], [
    (f'LineString({E0 - 50} {N0 + 130}, {E0 + 600} {N0 + 175})', 1),
    (f'LineString({E0 + 205} {N0 - 50}, {E0 + 230} {N0 + 400})', 2)])
out['podziel'] = total(run('native:splitwithlines', INPUT=dzialki, LINES=kier))
out['pierscienie'] = total(run('native:multiringconstantbuffer', INPUT=gaz, RINGS=3, DISTANCE=20))
v = run('qgis:voronoipolygons' if app.processingRegistry().algorithmById('qgis:voronoipolygons') else 'native:voronoipolygons', INPUT=punkty, BUFFER=10)
out['voronoi'] = {str(f['id']): f.geometry().area() for f in v.getFeatures()}
d = run('qgis:delaunaytriangulation' if app.processingRegistry().algorithmById('qgis:delaunaytriangulation') else 'native:delaunaytriangulation', INPUT=punkty)
out['delaunay'] = total(d)
w = run('native:pointsalonglines', INPUT=gaz, DISTANCE=70, START_OFFSET=0, END_OFFSET=0)
out['punkty_wzdluz'] = [[f['dn'], f['distance'], f['angle'], f.geometry().asPoint().x(), f.geometry().asPoint().y()] for f in w.getFeatures()]
out['podziel_linie'] = total(run('native:splitlinesbylength', INPUT=gaz, LENGTH=70))
linie = run('native:boundary', INPUT=dzialki)
out['wieloboki_na_linie'] = total(linie)
out['linie_na_wieloboki'] = total(run('native:polygonize', INPUT=run('native:mergevectorlayers', LAYERS=[run('native:splitwithlines', INPUT=linie, LINES=kier), run('native:splitwithlines', INPUT=kier, LINES=linie)])))
out['zageszczenie'] = sum(f.geometry().constGet().nCoordinates() for f in run('native:densifygeometriesgivenaninterval', INPUT=dzialki, INTERVAL=7).getFeatures())
out['prostokat'] = total(run('native:orientedminimumboundingbox', INPUT=dzialki))
out['usun_otwory'] = total(run('native:deleteholes', INPUT=strefy, MIN_AREA=0))
out['wygladz'] = total(run('native:smoothgeometry', INPUT=gaz, ITERATIONS=2, OFFSET=0.25, MAX_ANGLE=180))
out['wygladz_wieloboki'] = total(run('native:smoothgeometry', INPUT=dzialki, ITERATIONS=2, OFFSET=0.25, MAX_ANGLE=180))
p = run('native:lineintersections', INPUT=gaz, INTERSECT=kier)
out['przeciecia'] = sorted([f.geometry().asPoint().x(), f.geometry().asPoint().y()] for f in p.getFeatures())
e = dzialki.extent()
out['siatka_szesciokaty'] = total(run('native:extractbylocation', INPUT=run('native:creategrid', TYPE=2, EXTENT=e, HSPACING=30, VSPACING=30, CRS='EPSG:2180'), INTERSECT=dzialki, PREDICATE=[0]))
t = run('native:reprojectlayer', INPUT=dzialki, TARGET_CRS='EPSG:2178')
out['zmien_uklad'] = total(t)
out['filtruj'] = sorted(f['nr'] for f in run('native:extractbyexpression', INPUT=dzialki, EXPRESSION='"cena" > 50 AND "obreb" <> \'A\' OR $area > 2000').getFeatures())
# Interpolacja: wartość to numer punktu.
i = gdal.Grid('', 'punkty.fgb', format='MEM', zfield='id', outputBounds=[637000, 486900, 637400, 486600], width=100, height=75, outputType=gdal.GDT_Float32, algorithm='linear:radius=0:nodata=-9999')
a = i.ReadAsArray()
out['tin'] = {'liczba': int((a != -9999).sum()), 'suma': float(a[a != -9999].sum())}

# GDAL: wektoryzacja i rasteryzacja.
ds = gdal.Open(klasy)
mem = ogr.GetDriverByName('MEM').CreateDataSource('m')
lay = mem.CreateLayer('p', osr.SpatialReference(ds.GetProjection()))
lay.CreateField(ogr.FieldDefn('v', ogr.OFTInteger))
b = ds.GetRasterBand(1)
gdal.Polygonize(b, b.GetMaskBand(), lay, 0, [])
by = {}
for f in lay:
    v = by.setdefault(str(f['v']), [0, 0.0])
    v[0] += 1
    v[1] += f.geometry().Area()
out['wektoryzuj'] = by
r = gdal.Rasterize('', 'dzialki.fgb', format='MEM', attribute='nr', xRes=2, yRes=2, targetAlignedPixels=True, outputType=gdal.GDT_Float32, noData=-9999, initValues=[-9999])
a = r.ReadAsArray()
out['rasteryzuj'] = {'rozmiar': [r.RasterXSize, r.RasterYSize], 'suma': float(a[a != -9999].sum()), 'liczba': int((a != -9999).sum())}

with open('wzor.json', 'w') as f:
    json.dump(out, f, indent=1, ensure_ascii=False, sort_keys=True)
# Pliki uboczne QGIS i GDAL, także przy rastrach.
for d in ('.', os.path.dirname(raster)):
    for f in os.listdir(d):
        if f.endswith('.qmd') or f.endswith('.aux.xml'):
            os.remove(os.path.join(d, f))
print({k: v for k, v in out.items() if isinstance(v, dict) and 'n' in v})
os._exit(0)
