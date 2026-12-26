"""Obserwacje do testów obliczeń, policzone ze znanych współrzędnych (niezależnie od rdzenia w Ruście).

Uruchomienie: python3 make_calcs.py > calcs.json. `truth` to napisy, które muszą być w pozycji raportu.
"""
import json, math

P = {
    'A': (5788400.00, 7500800.00, 101.50), 'B': (5788500.00, 7500800.00, 102.10),
    'C': (5788500.00, 7500900.00, 103.25), 'D': (5788400.00, 7500900.00, 100.80),
    'S': (5788437.35, 7500852.18, 101.90), 'N': (5788461.27, 7500833.64, None),
    'T1': (5788530.12, 7500957.43, None), 'T2': (5788581.66, 7501031.05, None),
    'E': (5788655.40, 7501068.90, None), 'F': (5788741.15, 7501120.37, None),
}
G = 200 / math.pi
def az(a, b): return math.atan2(P[b][1] - P[a][1], P[b][0] - P[a][0]) * G % 400
def dist(a, b): return math.hypot(P[b][0] - P[a][0], P[b][1] - P[a][1])
g = lambda v: f'{v % 400:.4f}'
m = lambda v: f'{v:.3f}'
xy = lambda i: [f'{P[i][0]:.2f}', f'{P[i][1]:.2f}']
KNOWN = lambda *ids: [{'id': i, 'x': P[i][0], 'y': P[i][1], 'h': P[i][2], 'code': ''} for i in ids]
SQ = KNOWN('A', 'B', 'C', 'D')
out = {}
def calc(name, type_, data, points, truth): out[name] = dict(type=type_, data=data, points=points, truth=truth)

calc('azymut', 'azimuth', {'rows': [{'from': 'A', 'to': 'S'}, {'from': 'S', 'to': 'C'}]}, KNOWN('A', 'S', 'C'),
     [f"{az('A','S'):.4f}", f"{dist('A','S'):.3f}", f"{az('S','C'):.4f}", f"{dist('S','C'):.3f}"])
calc('biegunowa', 'polar', {'station': 'S', 'ref': 'A', 'rows': [{'id': 'N', 'angle': g(az('S','N') - az('S','A')), 'dist': m(dist('S','N'))}]},
     KNOWN('S', 'A'), xy('N'))
calc('rzutowanie', 'offset', {'a': 'A', 'b': 'B', 'rows': [{'id': 'S'}, {'id': 'N'}]}, KNOWN('A', 'B', 'S', 'N'), ['37.35', '52.18', '61.27', '33.64'])
calc('domiary', 'fromOffset', {'a': 'A', 'b': 'B', 'rows': [{'id': 'N', 'along': '61.27', 'offset': '33.64'}]}, KNOWN('A', 'B'), xy('N'))
calc('wciecie-liniowe', 'distInt', {'a': 'A', 'b': 'B', 'ra': m(dist('A','S')), 'rb': m(dist('B','S')), 'side': 'right', 'id': 'S'}, KNOWN('A', 'B'), xy('S'))
calc('przeciecie', 'lineInt', {'a': 'A', 'b': 'C', 'c': 'B', 'd': 'D', 'id': 'X'}, SQ, ['5788450.00', '7500850.00'])
calc('prosta-okrag', 'construct', {'mode': 'lineCircle', 'a': 'A', 'b': 'B', 'c': 'S', 'd': '', 'value': '60', 'side': 'right', 'divideBy': 'parts', 'firstId': 'K1'},
     KNOWN('A', 'B', 'S'), [f"{P['S'][0] - math.sqrt(60**2 - 52.18**2):.2f}", f"{P['S'][0] + math.sqrt(60**2 - 52.18**2):.2f}"])
calc('rownolegla', 'construct', {'mode': 'parallel', 'a': 'A', 'b': 'B', 'c': 'A', 'd': 'C', 'value': '10', 'side': 'right', 'divideBy': 'parts', 'firstId': 'K1'},
     SQ, ['5788410.00', '7500810.00'])
calc('podzial-odcinka', 'construct', {'mode': 'divide', 'a': 'A', 'b': 'C', 'c': '', 'd': '', 'value': '4', 'side': 'right', 'divideBy': 'parts', 'firstId': 'K1'},
     SQ, ['5788425.00', '7500825.00', '5788475.00', '7500875.00'])
calc('prostopadla', 'construct', {'mode': 'foot', 'a': 'A', 'b': 'B', 'c': 'S', 'd': '', 'value': '', 'side': 'right', 'divideBy': 'parts', 'firstId': 'K1'},
     KNOWN('A', 'B', 'S'), ['5788437.35', '7500800.00'])
calc('pole', 'area', {'rows': [{'id': i} for i in 'ABCD']}, SQ, ['10000.00', '1.0000', '400.000'])
calc('wyrownanie-pol', 'areaAdjust', {'total': '1000', 'unit': '1', 'limit': '10', 'rows': [{'name': 'R', 'area': '601'}, {'name': 'B', 'area': '402'}]}, [], ['599', '401'])
calc('podzial-rownolegly', 'division', {'mode': 'parallel', 'rows': [{'id': i} for i in 'ABCD'], 'a': 'A', 'b': 'B', 'start': '', 'split': 'equal', 'parts': [{'area': ''}], 'n': '4', 'firstId': 'K1'},
     SQ, ['7500825.00', '7500850.00', '7500875.00'])
calc('podzial-z-punktu', 'division', {'mode': 'point', 'rows': [{'id': i} for i in 'ABCD'], 'a': '', 'b': '', 'start': 'A', 'split': 'equal', 'parts': [{'area': ''}], 'n': '4', 'firstId': 'K1'},
     SQ, ['5788500.00', '7500850.00', '5788450.00', '7500900.00'])
# Transformacja: układ lokalny obrócony o 30 g, przesunięty, skala 1.
def local(i):
    c, s = math.cos(30 / G), math.sin(30 / G); x, y = P[i][0] - 5788400, P[i][1] - 7500800
    return 1000 + x * c + y * s, 2000 - x * s + y * c
ctl = [dict(id=i, xs=f'{local(i)[0]:.4f}', ys=f'{local(i)[1]:.4f}', xt=f'{P[i][0]:.3f}', yt=f'{P[i][1]:.3f}') for i in 'ABCD']
for method in ('helmert', 'affine'):
    calc(f'transformacja-{method}', 'transform', {'method': method, 'hausbrandt': 'no', 'prefix': '', 'control': ctl,
         'rows': [{'id': 'S', 'x': f"{local('S')[0]:.4f}", 'y': f"{local('S')[1]:.4f}"}]}, [], xy('S'))
calc('wciecie-wyrownane', 'combinedInt', {'id': 'S', 'sigmaAngle': '10', 'sigmaDist': '5', 'pick': 0, 'rows': [
    {'at': 'A', 'ref': 'B', 'angle': g(az('A','S') - az('A','B')), 'dist': m(dist('A','S'))},
    {'at': 'C', 'ref': 'D', 'angle': g(az('C','S') - az('C','D')), 'dist': m(dist('C','S'))}]}, SQ, xy('S'))
calc('wciecie-katowe', 'angleInt', {'a': 'A', 'b': 'B', 'alpha': g(az('A','S') - az('A','B')), 'beta': g(az('B','A') - az('B','S')), 'side': 'right', 'id': 'S'}, KNOWN('A', 'B'), xy('S'))
for n, ids in ((3, 'ABC'), (4, 'ABCD')):
    calc(f'wciecie-wstecz-{n}', 'resection', {'id': 'S', 'rows': [{'id': i, 'hz': g(az('S', i) + 17.5)} for i in ids]}, SQ, xy('S'))
calc('tyczenie', 'stakeout', {'station': 'S', 'ref': 'A', 'refReading': '0', 'reduce': 'no', 'rows': [{'id': 'C'}]}, KNOWN('S', 'A', 'C'),
     [f"{dist('S','C'):.3f}", g(az('S','C') - az('S','A'))])
hi, ht, zen = 1.55, 1.70, 98.5
s = dist('S', 'N') / math.sin(zen / G)
calc('tachimetria', 'tachy', {'station': 'S', 'stationH': '', 'instrument': str(hi), 'curvature': 'no', 'reduce': 'no',
     'refs': [{'id': 'A', 'hz': g(az('S','A') + 12)}, {'id': 'C', 'hz': g(az('S','C') + 12)}],
     'rows': [{'id': 'N', 'code': 'dr', 'hz': g(az('S','N') + 12), 'v': f'{zen:.4f}', 's': f'{s:.4f}', 'target': str(ht)}]},
     KNOWN('S', 'A', 'C'), xy('N') + [f"{P['S'][2] + hi + s * math.cos(zen / G) - ht:.2f}"])
def trav(kind, ids, back, fwd):
    rows = []
    for k, i in enumerate(ids):
        prev = back if k == 0 else ids[k - 1]
        nxt = ids[k + 1] if k + 1 < len(ids) else fwd
        rows.append({'id': i, 'angle': g(az(i, nxt) - az(i, prev)) if nxt else '', 'dist': m(dist(i, ids[k + 1])) if k + 1 < len(ids) else ''})
    return {'kind': kind, 'angles': 'left', 'back': back, 'forward': fwd or '', 'reduce': 'no', 'mAngle': '10', 'relLimit': '2000', 'rows': rows}
calc('ciag-nawiazany', 'traverse', trav('connected', ['C', 'T1', 'T2', 'E'], 'A', 'F'), KNOWN('A', 'C', 'E', 'F'), xy('T1') + xy('T2'))
calc('ciag-wiszacy', 'traverse', trav('open', ['C', 'T1', 'T2'], 'A', None), KNOWN('A', 'C'), xy('T1') + xy('T2'))
# Sieć: S i N ze stałych A, B, C; obserwacje bez błędów, więc wynik to prawdziwe współrzędne.
def direction(st, to, z): return {'st': st, 'set': '', 'to': to, 'hz': g(az(st, to) + z), 'dist': m(dist(st, to))}
net = [direction('A', 'B', 10), direction('A', 'S', 10), direction('A', 'N', 10), direction('B', 'A', 77), direction('B', 'S', 77), direction('B', 'N', 77),
       direction('S', 'A', 300), direction('S', 'N', 300), direction('S', 'C', 300)]
for r in net[1:3] + net[4:6] + net[7:]: r['st'] = ''
calc('siec-pozioma', 'network', {'sigmaDir': '10', 'sigmaDist': '5', 'ppm': '2', 'reduce': 'no', 'loose': [], 'rows': net}, KNOWN('A', 'B', 'C'), xy('S') + xy('N'))
# Niwelacja: do T dwa odcinki, 1 km daje 102,000, 4 km daje 102,010; średnia ważona 102,002, poprawki 2 i -8 mm.
calc('siec-niwelacyjna', 'levelling', {'sigma': '5', 'loose': [], 'rows': [
    {'from': 'A', 'to': 'T', 'dh': '0.500', 'km': '1'}, {'from': 'B', 'to': 'T', 'dh': '-0.090', 'km': '4'}]}, KNOWN('A', 'B'), ['102.0020', '-8.0'])
# Różnica w punkcie S z usługi GUGiK RozniceWysokosci_Kronsztad86_EVRF2007 (26.12.2026): 0,1799 m.
calc('zmiana-wysokosci', 'heights', {'dir': 'up', 'rows': [{'id': 'S', 'h': ''}, {'id': 'S', 'h': '100'}]}, KNOWN('S'), ['+0.1799', '102.0799', '100.1799'])
def measured(i, dx, dy, dh, code=''): return {'id': i, 'x': f"{P[i][0] + dx:.3f}", 'y': f"{P[i][1] + dy:.3f}", 'h': f"{P[i][2] + dh:.3f}", 'code': code}
# Odchylenia X: −4, −2, +6 cm od średniej; błąd średni średniej 30,55 mm.
dev = [0.00, 0.02, 0.10]
mx = math.sqrt(sum((d - 0.04) ** 2 for d in dev) / 2 / 3) * 1000
calc('srednie', 'repeat', {'mode': 'average', 'tol': '0.05', 'tolH': '', 'by': 'id', 'radius': '0.5', 'with': 'project',
     'rows': [measured('S', d, 0, 0.01 * k) for k, d in enumerate(dev)], 'other': []}, [], [f"{P['S'][0] + 0.04:.3f}", f'{mx:.1f}', '60.0', 'poza tolerancją: 1'])
rep = {'A': (0.03, -0.04, 0.02), 'B': (0.00, 0.01, -0.01), 'C': (-0.02, 0.0, 0.0)}
calc('porownanie', 'repeat', {'mode': 'compare', 'tol': '0.045', 'tolH': '0.05', 'by': 'id', 'radius': '0.5', 'with': 'project',
     'rows': [measured(i, *d) for i, d in rep.items()] + [{'id': 'Z', 'x': '0', 'y': '0', 'h': '', 'code': ''}], 'other': []}, SQ,
     ['50.0', f"{math.sqrt(sum(a * a + b * b for a, b, _ in rep.values()) / 3) * 1000:.1f}", '50.0 mm (punkt A)', 'poza tolerancją'])
# Tyczka: punkt 0,65 m za bliższym lustrem, lustra co 1,3 m; prawdziwy punkt to S.
u = (0.3 / 1.3, 0.4 / 1.3, -1.2 / 1.3)
rod = [{'id': n, 'x': P['S'][0] - u[0] * d, 'y': P['S'][1] - u[1] * d, 'h': P['S'][2] - u[2] * d, 'code': ''} for n, d in (('L1', 1.95), ('L2', 0.65))]
calc('punkt-ukryty', 'hidden', {'mode': 'rod', 'station': '', 'rod': [{'id': '', 'a': 'L1', 'b': 'L2', 'dist': '0.65', 'ab': '1.302'}], 'offset': []}, rod, xy('S') + ['101.90', '-2.0'])
# Mimośród: ze stanowiska A cel przesunięty o 0,20 m bliżej i 0,35 m w lewo od punktu S.
t = az('A', 'S') / G
eks = {'id': 'E1', 'x': P['S'][0] - 0.20 * math.cos(t) + 0.35 * math.sin(t), 'y': P['S'][1] - 0.20 * math.sin(t) - 0.35 * math.cos(t), 'h': 101.4, 'code': ''}
calc('mimosrod', 'hidden', {'mode': 'offset', 'station': 'A', 'rod': [], 'offset': [{'id': '', 'target': 'E1', 'along': '0.2', 'right': '0.35', 'up': '0.5'}]}, KNOWN('A') + [eks], xy('S') + ['101.90'])
# Dziennik: S na A i C, dwie serie w dwóch położeniach; kolimacja 2c = 16 cc, indeks 25 cc, druga seria z kołem przestawionym o 50 g.
rows = []
for k, turn in enumerate((12, 62)):
    for face in (0, 1):
        for to in ('A', 'C') if not face else ('C', 'A'):
            hz, z = az('S', to) + turn, 99.0
            rows.append({'st': 'S', 'set': str(k + 1), 'hi': '1.500', 'to': to, 'hc': '1.600', 'hz': f"{(hz - 0.0008 if not face else hz + 200.0008) % 400:.4f}",
                         'v': f"{z + 0.0025 if not face else 400 - z + 0.0025:.4f}", 's': f"{dist('S', to) / math.sin(z / G):.3f}", 'code': ''})
calc('dziennik', 'fieldbook', {'rows': rows}, KNOWN('S', 'A', 'C'), [g(az('S', 'A') + 12), g(az('S', 'C') + 12), '99.0000', '16.0', '25.0', m(dist('S', 'A'))])
print(json.dumps(out, ensure_ascii=False, indent=1))
