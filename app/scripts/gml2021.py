#!/usr/bin/env python3
"""Opis standardu baz danych z 2021 r. ze schematów GUGiK (`isap/*.xsd`) do `src/lib/gml2021/standard.json`.

Uruchomienie z katalogu `app`: python3 scripts/gml2021.py

Typ pola to krótki zapis: `s` tekst, `i` liczba całkowita, `d` liczba, `b` tak/nie, `t` data i czas, `D` data,
`m` liczba z jednostką, `uuid` i `ns` części identyfikatora, `g:P|L|A|MA|ML|*` geometria, `l:Nazwa` słownik,
`o:Nazwa` obiekt wpisany w środku, `r:Klasa` odwołanie, `x` opis z innego schematu.
Pole: [nazwa, typ, najmniej, najwięcej (0: bez ograniczeń), opis].
"""
import json
import re
import xml.etree.ElementTree as E
from pathlib import Path

X = '{http://www.w3.org/2001/XMLSchema}'
GML = '{http://www.opengis.net/gml/3.2}'
APP = Path(__file__).resolve().parent.parent
BASES = {
    'BDOT500': ('BDOT500_13.xsd', 'Dz.U. 2021 poz. 1385'),
    'GESUT': ('GESUT_13.xsd', 'Dz.U. 2021 poz. 1374'),
    'EGiB': ('EGIB_111.xsd', 'Dz.U. 2024 poz. 219'),
}
SIMPLE = {'string': 's', 'integer': 'i', 'double': 'd', 'boolean': 'b', 'dateTime': 't', 'date': 'D', 'gml:AreaType': 'm', 'gmd:CI_OnlineResource_Type': 'x'}
GEOMETRY = {'Point': 'P', 'Curve': 'L', 'Surface': 'A', 'MultiSurface': 'MA', 'MultiCurve': 'ML', 'Geometry': '*'}
PATTERNS = {
    '[A-Za-z0-9]{8}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{12}': 'uuid',
    r'PL\.[A-Za-z]{1,6}\.\d{1,6}\.[A-Za-z0-9]{1,8}': 'ns',
}


def local(name):
    return name.split(':')[-1]


def doc(node):
    d = node.find(f'{X}annotation/{X}documentation')
    return ' '.join((d.text or '').split()) if d is not None else ''


def kind(e, lists, props):
    t = e.get('type')
    if t is None:
        pattern = e.find(f'{X}simpleType/{X}restriction/{X}pattern')
        if pattern is not None:
            return PATTERNS[pattern.get('value')]
        ref = e.findall(f'{X}complexType//{X}element')
        assert len(ref) == 1 and ref[0].get('ref'), E.tostring(e)
        return 'o:' + local(ref[0].get('ref'))
    if t in SIMPLE:
        return SIMPLE[t]
    if local(t) in lists:
        return 'l:' + local(t)
    g = re.fullmatch(r'gml:(\w+)PropertyType', t)
    if g:
        return 'g:' + GEOMETRY[g[1]]
    return 'r:' + props[local(t)]


def base(name):
    file, law = BASES[name]
    text = (APP.parent / 'isap' / file).read_text('utf-8')
    root = E.fromstring(text.encode('utf-8'))
    lists = {}
    for s in root.findall(f'{X}simpleType'):
        lists[s.get('name')] = {
            v.get('value'): ' '.join((getattr(v.find(f'.//{GML}description'), 'text', None) or '').split())
            for v in s.iter(f'{X}enumeration')
        }
    types = {t.get('name'): t for t in root.findall(f'{X}complexType')}
    # Typ `…PropertyType` to odwołanie: wskazuje klasę.
    props = {n: local(t.find(f'{X}sequence/{X}element').get('ref')) for n, t in types.items() if n.endswith('PropertyType')}
    classes = {}
    for e in root.findall(f'{X}element'):
        t = types[local(e.get('type'))]
        ext = t.find(f'{X}complexContent/{X}extension')
        seq = (ext if ext is not None else t).find(f'{X}sequence')
        fields = []
        for f in seq if seq is not None else []:
            assert f.tag == f'{X}element', f.tag
            most = f.get('maxOccurs', '1')
            fields.append([f.get('name'), kind(f, lists, props), int(f.get('minOccurs', '1')), 0 if most == 'unbounded' else int(most), doc(f)])
        up = local(e.get('substitutionGroup', ''))
        c = {'fields': fields}
        if up.startswith('Abstract'):
            c['object' if up == 'AbstractObject' else 'top'] = True
        else:
            c['base'] = up
        if e.get('abstract'):
            c['abstract'] = True
        if doc(e) or doc(t):
            c['doc'] = doc(e) or doc(t)
        classes[e.get('name')] = c
    # Klasa, po której dziedziczą inne, grupuje pola; sama w plikach nie występuje.
    for c in list(classes.values()):
        if 'base' in c:
            classes[c['base']]['abstract'] = True
    date = re.search(r'GUGiK (\d\d)\.(\d\d)\.(\d{4})', text)
    return {
        'namespace': root.get('targetNamespace'),
        'prefix': {'BDOT500': 'ot', 'GESUT': 'ges', 'EGiB': 'egb'}[name],
        'version': root.get('version'),
        'date': f'{date[3]}-{date[2]}-{date[1]}',
        'law': law,
        'classes': classes,
        'lists': lists,
    }


if __name__ == '__main__':
    out = APP / 'src/lib/gml2021/standard.json'
    data = {n: base(n) for n in BASES}
    out.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n', 'utf-8')
    for n, b in data.items():
        made = [c for c in b['classes'].values() if not c.get('abstract') and not c.get('object')]
        print(f"{n} {b['version']} ({b['date']}): klas {len(made)}, słowników {len(b['lists'])}, wartości {sum(map(len, b['lists'].values()))}")
    print(f'{out.stat().st_size // 1024} kB')
