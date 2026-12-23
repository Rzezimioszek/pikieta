#!/usr/bin/env python3
"""Kroje pisma wydruków: podzbiór znaków Liberation Sans i DejaVu Sans Mono pod własną nazwą.

Licencje (OFL 1.1 i licencja DejaVu) pozwalają na zmiany pod warunkiem zmiany nazwy, stąd „Pikieta”.
Uruchomienie: python3 zrob.py (pakiet fonttools, kroje z systemu Linux)."""
import os
from fontTools import subset
from fontTools.ttLib import TTFont

SRC = '/usr/share/fonts/truetype'
RANGES = [(0x20, 0x7E), (0xA0, 0x17F), (0x218, 0x21B), (0x391, 0x3C9), (0x400, 0x45F), (0x490, 0x491), (0x2010, 0x2027),
          (0x2030, 0x203A), (0x2070, 0x2089), (0x20AC, 0x20AC), (0x2116, 0x2122), (0x2190, 0x2195), (0x2200, 0x2265), (0x2500, 0x257F), (0x25A0, 0x25CF)]
UNICODES = [c for a, b in RANGES for c in range(a, b + 1)]
os.chdir(os.path.dirname(os.path.abspath(__file__)))
for src, family, style, out in [
    ('liberation/LiberationSans-Regular.ttf', 'Pikieta Sans', 'Regular', 'sans.ttf'),
    ('liberation/LiberationSans-Bold.ttf', 'Pikieta Sans', 'Bold', 'sans-bold.ttf'),
    ('dejavu/DejaVuSansMono.ttf', 'Pikieta Mono', 'Regular', 'mono.ttf'),
]:
    o = subset.Options()
    o.layout_features = ['kern', 'mark', 'mkmk', 'ccmp', 'locl']
    o.hinting = False
    o.name_IDs = ['*']
    f = TTFont(f'{SRC}/{src}')
    s = subset.Subsetter(o)
    s.populate(unicodes=UNICODES)
    s.subset(f)
    ps = f"{family.replace(' ', '')}-{style}"
    for n in list(f['name'].names):
        new = {1: family, 2: style, 3: ps, 4: f'{family} {style}', 6: ps, 16: family, 17: style}.get(n.nameID)
        if new:
            f['name'].setName(new, n.nameID, n.platformID, n.platEncID, n.langID)
        elif n.nameID not in (0, 13, 14):
            f['name'].removeNames(n.nameID)
    f.save(out)
    print(out, os.path.getsize(out))
