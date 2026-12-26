#!/usr/bin/env python3
"""Siatka różnic PL-EVRF2007-NH minus PL-KRON86-NH z modeli PL-geoid-2011 (GUGiK, CC BY 4.0).

Wynik: `app/src/lib/kron-evrf.bin`: strumień deflate (zlib) z nagłówkiem 6 × float64 (zachód, północ, krok
długości, krok szerokości, kolumny, wiersze) i różnicami int16 w 0,1 mm, każda jako przyrost względem poprzedniej
w wierszu; -32768 to brak danych. Wymaga GDAL i numpy.
"""
import struct
import sys
import zlib
from pathlib import Path

import numpy as np
from osgeo import gdal

gdal.UseExceptions()
ROOT = Path(__file__).resolve().parent.parent
GRIDS = ROOT / "crates/pikieta-geo/grids"


def read(name):
    d = gdal.Open(str(GRIDS / name))
    a = d.ReadAsArray().astype("f8")
    a[a == d.GetRasterBand(1).GetNoDataValue()] = np.nan
    return a, d.GetGeoTransform()


a, g = read("pl_gugik_geoid2011-PL-KRON86-NH.tif")
b, h = read("pl_gugik_geoid2011-PL-EVRF2007-NH.tif")
assert g == h and a.shape == b.shape
d = np.round((a - b) * 10000)
v = np.where(np.isfinite(d), d, -32768).astype("i4")
delta = np.diff(v, axis=1, prepend=0)
delta = ((delta + 32768) % 65536 - 32768).astype("<i2")
head = struct.pack("<6d", g[0] + g[1] / 2, g[3] + g[5] / 2, g[1], -g[5], a.shape[1], a.shape[0])
# Młodsze i starsze bajty osobno: pakują się wyraźnie lepiej.
raw = delta.tobytes()
out = zlib.compress(head + raw[::2] + raw[1::2], 9)
to = ROOT / "app/src/lib/kron-evrf.bin"
to.write_bytes(out)
print(to, len(out), "bajtów", file=sys.stderr)
