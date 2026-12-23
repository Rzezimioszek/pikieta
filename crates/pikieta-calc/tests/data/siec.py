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
json.dump(out, open('/dev/stdout', 'w'), indent=1)
