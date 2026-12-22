#!/bin/sh
# Pliki do testów zgodności, zrobione przez GDAL: ten sam zbiór w wielu formatach i dla każdego
# odczyt GDAL jako GeoJSON w układzie pliku (*.gdal.json).
set -e
cd "$(dirname "$0")"
rm -rf pliki; mkdir pliki; cd pliki
cat > w.vrt.geojson <<'J'
{"type":"FeatureCollection","name":"obiekty","crs":{"type":"name","properties":{"name":"urn:ogc:def:crs:EPSG::2180"}},"features":[
{"type":"Feature","properties":{"numer":"12/1","teryt":"0412","liczba":7,"pole_m2":1234.5,"data":"2024-02-29","opis":"Łąka „żyzna” & <mokra>"},"geometry":{"type":"Polygon","coordinates":[[[637000,487000],[637100,487000],[637100,487100],[637000,487100],[637000,487000]],[[637020,487020],[637020,487040],[637040,487040],[637040,487020],[637020,487020]]]}},
{"type":"Feature","properties":{"numer":"12/2","teryt":"0412","liczba":-3,"pole_m2":0.25,"data":null,"opis":null},"geometry":{"type":"MultiPolygon","coordinates":[[[[637200,487000],[637300,487000],[637300,487100],[637200,487000]]],[[[637400.123,487000.456],[637500,487000],[637500,487100],[637400.123,487000.456]]]]}},
{"type":"Feature","properties":{"numer":"źdźbło; \"x\"","teryt":"3061","liczba":null,"pole_m2":null,"data":"1999-12-31","opis":""},"geometry":{"type":"Polygon","coordinates":[[[638000,487000],[638100,487000],[638050,487100],[638000,487000]]]}}
]}
J
cat > l.vrt.geojson <<'J'
{"type":"FeatureCollection","name":"linie","crs":{"type":"name","properties":{"name":"urn:ogc:def:crs:EPSG::25832"}},"features":[
{"type":"Feature","properties":{"name":"Straße","n":1},"geometry":{"type":"LineString","coordinates":[[500000,5600000,101.5],[500100,5600050,102.25],[500200,5600000,103]]}},
{"type":"Feature","properties":{"name":"Weg","n":2},"geometry":{"type":"LineString","coordinates":[[500000,5600100,1],[500100,5600150,2]]}}
]}
J
o() { ogr2ogr "$@"; }
o obiekty.gpkg w.vrt.geojson -nlt PROMOTE_TO_MULTI
o obiekty.fgb w.vrt.geojson -nlt PROMOTE_TO_MULTI
o obiekty.geojson w.vrt.geojson -lco RFC7946=NO
o wgs.geojson w.vrt.geojson -lco RFC7946=YES
o obiekty.kml w.vrt.geojson
o obiekty.csv w.vrt.geojson -lco GEOMETRY=AS_WKT -lco SEPARATOR=SEMICOLON
o obiekty.mif w.vrt.geojson
o obiekty.shp w.vrt.geojson -lco ENCODING=CP1250
rm obiekty.cpg
o utf.shp w.vrt.geojson -lco ENCODING=UTF-8
o linie.gpkg l.vrt.geojson
o linie.shp l.vrt.geojson
o linie.fgb l.vrt.geojson
o -f GPX punkty.gpx l.vrt.geojson -t_srs EPSG:4326 -dsco GPX_USE_EXTENSIONS=YES -nlt LINESTRING
rm w.vrt.geojson l.vrt.geojson
for f in obiekty.gpkg obiekty.fgb obiekty.geojson wgs.geojson obiekty.kml obiekty.csv obiekty.mif obiekty.shp utf.shp linie.gpkg linie.shp linie.fgb; do
  extra=""; [ $f = obiekty.shp ] && extra="--config SHAPE_ENCODING CP1250"
  [ $f = obiekty.csv ] && extra="-oo GEOM_POSSIBLE_NAMES=WKT -oo KEEP_GEOM_COLUMNS=NO"
  o -f GeoJSON $f.gdal.json $f $extra -lco COORDINATE_PRECISION=9 -lco RFC7946=NO
done
