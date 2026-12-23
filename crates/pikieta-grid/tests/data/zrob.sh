#!/bin/sh
# Pliki testowe i wartości wzorcowe z GDAL. Uruchomienie: sh zrob.sh (w tym katalogu).
set -e
python3 - <<'P'
import math
from osgeo import gdal, osr
gdal.UseExceptions()
s = osr.SpatialReference(); s.ImportFromEPSG(2180)
import struct
W, H = 300, 200
z = [100 + 0.05*c + 8*math.sin(c/25) + 5*math.cos(r/18) for r in range(H) for c in range(W)]
for r in range(20, 30):
    for c in range(40, 60): z[r*W + c] = -9999.0
m = gdal.GetDriverByName('MEM').Create('', W, H, 1, gdal.GDT_Float32)
m.SetGeoTransform([637000, 2, 0, 487000, 0, -2]); m.SetProjection(s.ExportToWkt())
m.GetRasterBand(1).WriteRaster(0, 0, W, H, struct.pack(f'{W*H}f', *z)); m.GetRasterBand(1).SetNoDataValue(-9999)
gdal.Translate('teren.tif', m, format='COG', creationOptions=['COMPRESS=DEFLATE', 'PREDICTOR=YES', 'BLOCKSIZE=128', 'OVERVIEW_COUNT=2'])
rgb = gdal.GetDriverByName('MEM').Create('', 40, 30, 4, gdal.GDT_Byte)
rgb.SetGeoTransform([637000, 10, 0, 487000, 0, -10]); rgb.SetProjection(s.ExportToWkt())
for b, v in enumerate((200, 100, 50)): rgb.GetRasterBand(b + 1).Fill(v)
rgb.GetRasterBand(4).SetColorInterpretation(gdal.GCI_AlphaBand)
rgb.GetRasterBand(4).WriteRaster(0, 0, 40, 30, bytes(0 if c < 20 else 255 for r in range(30) for c in range(40)))
gdal.GetDriverByName('GTiff').CreateCopy('zdjecie.tif', rgb, options=['COMPRESS=DEFLATE', 'PHOTOMETRIC=RGB', 'ALPHA=YES'])
p = gdal.GetDriverByName('MEM').Create('', 10, 10, 1, gdal.GDT_Byte)
p.SetGeoTransform([637000, 10, 0, 487000, 0, -10]); p.SetProjection(s.ExportToWkt())
t = gdal.ColorTable(); t.SetColorEntry(0, (0, 0, 0, 0)); t.SetColorEntry(1, (10, 20, 30, 255)); t.SetColorEntry(2, (200, 0, 0, 255))
p.GetRasterBand(1).SetColorTable(t); p.GetRasterBand(1).WriteRaster(0, 0, 10, 10, bytes(1 if c < 5 else 2 for r in range(10) for c in range(10)))
gdal.GetDriverByName('GTiff').CreateCopy('klasy.tif', p)
P
python3 - <<'P'
# LAS 1.2, format 2 (RGB), bez układu: grunt to płaszczyzna H = 100 + 0,1·x, nad nią dach (klasa 6) na H = 110.
import struct
pts = []
for i in range(60):
    for j in range(60):
        x, y = 0.5 + i, 0.5 + j
        pts.append((x, y, 100 + 0.1 * x, 2, (90, 60, 30)))
        if 20 <= i < 30 and 20 <= j < 30: pts.append((x, y, 110.0, 6, (255, 0, 0)))
E0, N0 = 637000, 487000
h = b'LASF' + struct.pack('<HH', 0, 0) + bytes(16) + struct.pack('<BB', 1, 2) + b'Pikieta'.ljust(32, b'\0') * 2
h += struct.pack('<HHHIIBHI', 1, 2026, 227, 227, 0, 2, 26, len(pts)) + struct.pack('<5I', len(pts), 0, 0, 0, 0)
xs, ys, zs = zip(*[(E0 + p[0], N0 + p[1], p[2]) for p in pts])
h += struct.pack('<12d', 0.01, 0.01, 0.01, E0, N0, 0, max(xs), min(xs), max(ys), min(ys), max(zs), min(zs))
assert len(h) == 227
b = b''.join(struct.pack('<iiiHBBbBHHHH', round(x*100), round(y*100), round(z*100), 1000, 0b00001001, c, 0, 0, 1, *[v*257 for v in rgb]) for x, y, z, c, rgb in pts)
open('chmura.las', 'wb').write(h + b)
P
echo "--- wartości wzorcowe"
for d in "slope" "aspect" "TRI" "TPI" "roughness"; do gdaldem $d -compute_edges -q teren.tif /tmp/pikieta-$d.tif; echo "$d $(gdallocationinfo -valonly /tmp/pikieta-$d.tif 150 100) $(gdallocationinfo -valonly /tmp/pikieta-$d.tif 0 0)"; rm /tmp/pikieta-$d.tif; done
gdalwarp -q -overwrite -t_srs EPSG:2178 -tr 2 2 -r bilinear teren.tif /tmp/pikieta-w.tif; gdalinfo -stats /tmp/pikieta-w.tif | grep -E "Size is|Origin|STATISTICS_(MAX|MIN|MEAN)"; rm -f /tmp/pikieta-w.tif*
gdal_contour -q -a H -i 2.5 teren.tif /tmp/pikieta-c.gpkg; ogrinfo -q /tmp/pikieta-c.gpkg -dialect sqlite -sql "select count(*) n, min(H) a, max(H) b, sum(st_length(geom)) l from contour"; rm /tmp/pikieta-c.gpkg
