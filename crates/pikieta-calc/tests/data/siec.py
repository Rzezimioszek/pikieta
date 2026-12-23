#!/usr/bin/env python3
"""Sieci testowe i ich wyrównanie w numpy, niezależnie od rdzenia: pochodne liczone numerycznie, sieć swobodna
przez pseudoodwrotność. Uruchomienie: python3 siec.py > siec.json"""
import json, math
import numpy as np

rng = np.random.default_rng(12)
G = 200 / math.pi
TRUE = {'A': (5788400.0, 7500800.0), 'B': (5788950.0, 7500870.0), 'C': (5788880.0, 7501500.0),
        '1': (5788610.0, 7501020.0), '2': (5788790.0, 7501190.0), '3': (5788480.0, 7501330.0), '4': (5788655.0, 7501450.0)}
az = lambda p, q: math.atan2(q[1] - p[1], q[0] - p[0])
dist = lambda p, q: math.hypot(q[0] - p[0], q[1] - p[1])
SC, SD, PPM = 10.0, 5.0, 2.0
sights = {'A': 'B13', 'B': 'A12C', '1': 'AB234', '2': 'B1C43', '3': 'A124', '4': '32C1', 'C': 'B24'}


def adjust(points, fixed, obs, free=False):
    """obs: (rodzaj, st, cel, wartość, sigma); kierunki w radianach."""
    unknown = [p for p in points if p not in fixed]
    sets = sorted({o[1] for o in obs if o[0] == 'k'})
    n = 2 * len(unknown) + len(sets)
    base = {p: np.array(points[p]) for p in points}
    x = np.zeros(n)

    def model(x):
        at = dict(base)
        for i, p in enumerate(unknown):
            at[p] = base[p] + x[2 * i:2 * i + 2]
        out = []
        for kind, s, t, v, _ in obs:
            if kind == 'k':
                r = az(at[s], at[t]) - x[2 * len(unknown) + sets.index(s)] - v
                out.append((r + math.pi) % (2 * math.pi) - math.pi)
            else:
                out.append(dist(at[s], at[t]) - v)
        return np.array(out)

    for i, s in enumerate(sets):
        o = next(o for o in obs if o[0] == 'k' and o[1] == s)
        x[2 * len(unknown) + i] = az(base[s], base[o[2]]) - o[3]
    w = np.array([1 / o[4] for o in obs])
    for _ in range(12):
        J = np.zeros((len(obs), n))
        for j in range(n):
            h = 1e-2 if j < 2 * len(unknown) else 1e-6
            d = np.zeros(n); d[j] = h
            J[:, j] = (model(x + d) - model(x - d)) / (2 * h)
        A = J * w[:, None]
        l = -model(x) * w
        if free:
            # Najmniejsza norma przesunięć punktów, orientacje dowolne: najpierw ich eliminacja.
            k = 2 * len(unknown)
            Ao = A[:, k:]
            P = np.eye(len(obs)) - Ao @ np.linalg.pinv(Ao)
            Ap = P @ A[:, :k]
            Np = np.linalg.pinv(Ap.T @ Ap, rcond=1e-9)
            dp = Np @ Ap.T @ l
            do = np.linalg.pinv(Ao) @ (l - A[:, :k] @ dp)
            dx = np.concatenate([dp, do]); Q = Np
        else:
            N = np.linalg.inv(A.T @ A); dx = N @ A.T @ l; Q = N
        x = x + dx
    v = model(x)
    dof = len(obs) - np.linalg.matrix_rank(A, tol=1e-6 * np.linalg.norm(A, 2))
    m0 = math.sqrt(float(np.sum((v * w) ** 2)) / dof)
    H = A @ np.linalg.pinv(A.T @ A, rcond=1e-12) @ A.T
    res = {}
    for i, p in enumerate(unknown):
        q = Q[2 * i:2 * i + 2, 2 * i:2 * i + 2]
        e = np.linalg.eigvalsh(q)
        res[p] = [*(base[p] + x[2 * i:2 * i + 2]), *(m0 * np.sqrt(np.diag(q))), m0 * math.sqrt(e[1]), m0 * math.sqrt(max(e[0], 0))]
    return {'punkty': res, 'm0': m0, 'dof': int(dof), 'v': [float(a) for a in v], 'r': [float(1 - h) for h in np.diag(H)]}


obs, rows = [], []
for s, targets in sights.items():
    turn = rng.uniform(0, 2 * math.pi)
    for t in targets:
        k = (az(TRUE[s], TRUE[t]) - turn + rng.normal(0, SC / 1e4 / G)) % (2 * math.pi)
        d = dist(TRUE[s], TRUE[t])
        sd = (SD + PPM * d / 1000) / 1000
        k, d = round(k * G, 4), round(d + rng.normal(0, sd), 4)
        obs += [('k', s, t, k / G, SC / 1e4 / G), ('d', s, t, d, (SD + PPM * d / 1000) / 1000)]
        rows.append({'st': s, 'cel': t, 'kierunek': k, 'dlugosc': d})
errors = {'kierunek_cc': SC, 'dlugosc_mm': SD, 'ppm': PPM}
fix = [{'id': p, 'x': TRUE[p][0], 'y': TRUE[p][1], 'staly': True} for p in 'ABC']
out = {'nawiazana': {'dane': {'punkty': fix, 'obserwacje': rows, 'bledy': errors}, 'wynik': adjust(TRUE, 'ABC', obs)}}
near = {p: (round(x + float(rng.normal(0, 0.05)), 3), round(y + float(rng.normal(0, 0.05)), 3)) for p, (x, y) in TRUE.items()}
out['swobodna'] = {'dane': {'punkty': [{'id': p, 'x': x, 'y': y, 'staly': False} for p, (x, y) in near.items()], 'obserwacje': rows, 'bledy': errors},
                   'wynik': adjust(near, '', obs, free=True)}
# --- GNSS: współrzędne geocentryczne z PROJ, model nieliniowy, pełne macierze wag ---
from pyproj import Transformer
ell = Transformer.from_pipeline('+proj=pipeline +step +inv +proj=tmerc +lat_0=0 +lon_0=21 +k=0.999923 +x_0=7500000 +y_0=0 +ellps=GRS80 +step +proj=cart +ellps=GRS80')
UND = 34.0
H = {'A': 120.0, 'B': 131.0, 'C': 118.0, '1': 125.0, '2': 122.0, '3': 128.0, '4': 119.0}


def ecef(p, h):
    return np.array(ell.transform(p[1], p[0], h))


def plane(v3, start):
    y, x, _ = ell.transform(*(start + v3), direction='INVERSE')
    return np.array([x, y])


def gnss(points, fixed, tach, vectors, positions, fit):
    """vectors: (a, b, d, C 3×3, h elipsoidalna początku); positions: (p, x, y, sigma)."""
    unknown = [p for p in points if p not in fixed]
    sets = sorted({o[1] for o in tach if o[0] == 'k'})
    k0 = 2 * len(unknown); k1 = k0 + len(sets)
    n = k1 + (2 if fit else 0)
    x = np.zeros(n)
    at0 = {p: np.array(points[p], float) for p in points}

    def coords(x):
        at = dict(at0)
        for i, p in enumerate(unknown):
            at[p] = at0[p] + x[2 * i:2 * i + 2]
        return at

    def model(x):
        at = coords(x); out = []
        for kind, s, t, v, _ in tach:
            if kind == 'k':
                r = az(at[s], at[t]) - x[k0 + sets.index(s)] - v
                out.append((r + math.pi) % (2 * math.pi) - math.pi)
            else:
                out.append(dist(at[s], at[t]) - v)
        for a, b, d, _, h in vectors:
            o = plane(d, ecef(at[a], h)) - at[a]
            m = at[b] - at[a]
            if fit:
                t, s = x[k1], x[k1 + 1]
                m = m - np.array([o[0] * s - o[1] * t, o[1] * s + o[0] * t])
            out += list(m - o)
        for p, px, py, _ in positions:
            out += [at[p][0] - px, at[p][1] - py]
        return np.array(out)

    for i, s in enumerate(sets):
        o = next(o for o in tach if o[0] == 'k' and o[1] == s)
        x[k0 + i] = az(at0[s], at0[o[2]]) - o[3]
    m = len(model(x))
    C = np.zeros((m, m)); i = 0
    for o in tach:
        C[i, i] = o[4] ** 2; i += 1
    for a, b, d, c3, h in vectors:
        s = ecef(at0[a], h)
        J = np.array([(plane(d + e, s) - plane(d - e, s)) / 2 for e in np.eye(3)]).T
        C[i:i + 2, i:i + 2] = J @ c3 @ J.T; i += 2
    for *_, sg in positions:
        C[i, i] = C[i + 1, i + 1] = sg ** 2; i += 2
    P = np.linalg.inv(C)
    for _ in range(10):
        J = np.zeros((m, n))
        for j in range(n):
            h = 1e-2 if j < k0 else 1e-6
            d = np.zeros(n); d[j] = h
            J[:, j] = (model(x + d) - model(x - d)) / (2 * h)
        Q = np.linalg.inv(J.T @ P @ J)
        x = x - Q @ J.T @ P @ model(x)
    v = model(x); dof = m - n
    m0 = math.sqrt(v @ P @ v / dof)
    Qv = C - J @ Q @ J.T
    at = coords(x); res = {}
    for i, p in enumerate(unknown):
        q = Q[2 * i:2 * i + 2, 2 * i:2 * i + 2]
        e = np.linalg.eigvalsh(q)
        res[p] = [*at[p], *(m0 * np.sqrt(np.diag(q))), m0 * math.sqrt(e[1]), m0 * math.sqrt(e[0])]
    out = {'punkty': res, 'm0': m0, 'dof': dof, 'v': list(v), 'r': list(np.diag(P @ Qv)),
           'w': list(np.abs(P @ v) / np.sqrt(np.diag(P @ Qv @ P)))}
    if fit:
        out |= {'obrot_cc': x[k1] * G * 1e4, 'skala_ppm': x[k1 + 1] * 1e6}
    return out


def vectors(turn=0.0, scale=0.0):
    out, js = [], []
    for a, b in ['A1', 'A3', '13', '34', '4C', '24', 'B2']:
        # Osnowa bywa obrócona i przeskalowana względem układu pomiaru GNSS.
        d = np.array(TRUE[b]) - np.array(TRUE[a])
        o = np.array([d[0] * (1 - scale) + d[1] * turn, d[1] * (1 - scale) - d[0] * turn])
        v = ecef(np.array(TRUE[a]) + o, H[b] + UND) - ecef(TRUE[a], H[a] + UND)
        L = np.array([[4e-3, 0, 0], [1.5e-3, 2e-3, 0], [3e-3, 1e-3, 4e-3]]) * rng.uniform(0.7, 1.4)
        c = np.round(L @ L.T, 9)
        v = np.round(v + np.linalg.cholesky(c) @ rng.normal(size=3), 4)
        out.append((a, b, v, c, H[a] + UND))
        js.append({'od': a, 'do': b, 'd': list(v), 'cov': [c[0, 0], c[0, 1], c[0, 2], c[1, 1], c[1, 2], c[2, 2]]})
    return out, js


tach = [o for o in obs if o[1] in '12']
rows12 = [r for r in rows if r['st'] in '12']
pts = [{'id': p, 'x': TRUE[p][0], 'y': TRUE[p][1], 'h': H[p], 'staly': p in 'ABC'} for p in TRUE]
pos = [('2', round(TRUE['2'][0] + .011, 3), round(TRUE['2'][1] - .008, 3), .02)]
jpos = [{'id': '2', 'x': pos[0][1], 'y': pos[0][2], 'mm': 20}]
for name, turn, scale, fit in [('gnss', 0, 0, False), ('gnss_dopasowany', 4e-5, 2e-5, True)]:
    vs, js = vectors(turn, scale)
    data = {'punkty': pts, 'obserwacje': rows12, 'bledy': errors, 'wektory': js, 'pozycje': jpos, 'geoida': UND, 'gnss_dopasuj': fit}
    out[name] = {'dane': data, 'wynik': gnss(TRUE, 'ABC', tach, vs, pos, fit)}
json.dump(out, open('/dev/stdout', 'w'), indent=1)
