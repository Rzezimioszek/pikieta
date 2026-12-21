//! Geometria WKB (OGC, ISO i rozszerzenia EWKB z flagami Z/M/SRID), używana przez GeoPackage
//! i GeoParquet. Współrzędne „x y” jak w pliku (wschód, północ albo długość, szerokość).

use crate::model::{Geom, P};

struct Reader<'a> {
    b: &'a [u8],
    at: usize,
}

impl Reader<'_> {
    fn u8(&mut self) -> Option<u8> {
        let v = *self.b.get(self.at)?;
        self.at += 1;
        Some(v)
    }
    fn u32(&mut self, le: bool) -> Option<u32> {
        let s: [u8; 4] = self.b.get(self.at..self.at + 4)?.try_into().ok()?;
        self.at += 4;
        Some(if le {
            u32::from_le_bytes(s)
        } else {
            u32::from_be_bytes(s)
        })
    }
    fn f64(&mut self, le: bool) -> Option<f64> {
        let s: [u8; 8] = self.b.get(self.at..self.at + 8)?.try_into().ok()?;
        self.at += 8;
        Some(if le {
            f64::from_le_bytes(s)
        } else {
            f64::from_be_bytes(s)
        })
    }
}

/// Jedna geometria WKB; `None` dla nieobsługiwanych typów (krzywe) albo uszkodzonych danych.
fn geometry(r: &mut Reader<'_>, depth: u8) -> Option<Geom> {
    if depth > 8 {
        return None;
    }
    let le = r.u8()? == 1;
    let raw = r.u32(le)?;
    // EWKB: flagi w najstarszych bitach; ISO: tysiące (1000 Z, 2000 M, 3000 ZM).
    let (mut z, mut m) = (raw & 0x8000_0000 != 0, raw & 0x4000_0000 != 0);
    if raw & 0x2000_0000 != 0 {
        r.u32(le)?; // SRID
    }
    let code = raw & 0x0FFF_FFFF;
    let (kind, iso) = (code % 1000, code / 1000);
    z |= iso == 1 || iso == 3;
    m |= iso == 2 || iso == 3;
    let dims = 2 + z as usize + m as usize;
    let point = |r: &mut Reader<'_>| -> Option<P> {
        let x = r.f64(le)?;
        let y = r.f64(le)?;
        let zz = if z { r.f64(le)? } else { f64::NAN };
        for _ in 0..dims - 2 - z as usize {
            r.f64(le)?;
        }
        Some([x, y, zz])
    };
    let count = |r: &mut Reader<'_>, item: usize| -> Option<usize> {
        let n = r.u32(le)? as usize;
        // Liczba elementów nie może przekraczać pozostałych bajtów.
        (n.saturating_mul(item) <= r.b.len().saturating_sub(r.at)).then_some(n)
    };
    let line = |r: &mut Reader<'_>| -> Option<Vec<P>> {
        let n = count(r, dims * 8)?;
        (0..n).map(|_| point(r)).collect()
    };
    Some(match kind {
        1 => {
            let p = point(r)?;
            if p[0].is_nan() {
                return None;
            }
            Geom::Point(p)
        }
        2 => Geom::Lines(vec![line(r)?]),
        // Łuki (CircularString): odcinki co ok. 5°.
        8 => Geom::Lines(vec![densify_arcs(&line(r)?)]),
        // CompoundCurve: części (odcinki i łuki) sklejone w jedną linię.
        9 => {
            let n = count(r, 9)?;
            let mut pts: Vec<P> = Vec::new();
            for _ in 0..n {
                for l in curve_points(geometry(r, depth + 1)?) {
                    if pts
                        .last()
                        .is_some_and(|q| q[0] == l[0][0] && q[1] == l[0][1])
                    {
                        pts.extend_from_slice(&l[1..]);
                    } else {
                        pts.extend(l);
                    }
                }
            }
            Geom::Lines(vec![pts])
        }
        // CurvePolygon: pierścienie jako osobne geometrie (odcinki, łuki, krzywe złożone).
        10 => {
            let n = count(r, 9)?;
            let rings: Vec<Vec<P>> = (0..n)
                .map(|_| geometry(r, depth + 1).map(|g| curve_points(g).concat()))
                .collect::<Option<_>>()?;
            Geom::Polygons(vec![rings])
        }
        3 => {
            let n = count(r, 4)?;
            Geom::Polygons(vec![(0..n).map(|_| line(r)).collect::<Option<_>>()?])
        }
        4..=7 | 11 | 12 => {
            let n = count(r, 9)?;
            let parts: Vec<Geom> = (0..n).filter_map(|_| geometry(r, depth + 1)).collect();
            let mut pts = Vec::new();
            let mut lines = Vec::new();
            let mut polys = Vec::new();
            for g in parts {
                match g {
                    Geom::Point(p) => pts.push(p),
                    Geom::MultiPoint(v) => pts.extend(v),
                    Geom::Lines(l) => lines.extend(l),
                    Geom::Polygons(p) => polys.extend(p),
                }
            }
            if !polys.is_empty() {
                Geom::Polygons(polys)
            } else if !lines.is_empty() {
                Geom::Lines(lines)
            } else {
                Geom::MultiPoint(pts)
            }
        }
        _ => return None,
    })
}

/// Linie z geometrii krzywej (części linii).
fn curve_points(g: Geom) -> Vec<Vec<P>> {
    match g {
        Geom::Lines(l) => l,
        Geom::Polygons(p) => p.into_iter().flatten().collect(),
        Geom::Point(p) => vec![vec![p]],
        Geom::MultiPoint(v) => vec![v],
    }
}

/// Łuki przez trójki punktów (początek, punkt na łuku, koniec) zamienione na odcinki.
pub(crate) fn densify_arcs(pts: &[P]) -> Vec<P> {
    let mut out = vec![*pts.first().unwrap_or(&[0.0, 0.0, f64::NAN])];
    for w in pts.windows(3).step_by(2) {
        let [a, b, c] = [w[0], w[1], w[2]];
        // Środek okręgu przez trzy punkty.
        let d = 2.0 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
        if d.abs() < 1e-12 {
            out.extend([b, c]);
            continue;
        }
        let sq = |p: P| p[0] * p[0] + p[1] * p[1];
        let ux = (sq(a) * (b[1] - c[1]) + sq(b) * (c[1] - a[1]) + sq(c) * (a[1] - b[1])) / d;
        let uy = (sq(a) * (c[0] - b[0]) + sq(b) * (a[0] - c[0]) + sq(c) * (b[0] - a[0])) / d;
        let r = ((a[0] - ux).powi(2) + (a[1] - uy).powi(2)).sqrt();
        let ang = |p: P| (p[1] - uy).atan2(p[0] - ux);
        let (t0, t1, t2) = (ang(a), ang(b), ang(c));
        let tau = std::f64::consts::TAU;
        // Kierunek łuku: przez punkt środkowy.
        let ccw = (t1 - t0).rem_euclid(tau) < (t2 - t0).rem_euclid(tau);
        let sweep = if ccw {
            (t2 - t0).rem_euclid(tau)
        } else {
            -((t0 - t2).rem_euclid(tau))
        };
        let n = ((sweep.abs() / (std::f64::consts::PI / 36.0)).ceil() as usize).clamp(2, 360);
        for i in 1..=n {
            let t = t0 + sweep * i as f64 / n as f64;
            out.push(if i == n {
                c
            } else {
                [ux + r * t.cos(), uy + r * t.sin(), a[2]]
            });
        }
    }
    out
}

/// Geometria z WKB.
pub fn read(bytes: &[u8]) -> Option<Geom> {
    geometry(&mut Reader { b: bytes, at: 0 }, 0)
}

/// Geometria z bloba GeoPackage (nagłówek `GP`, SRID, opcjonalny zasięg, potem WKB). Zwraca też SRID.
pub fn read_gpkg(blob: &[u8]) -> Option<(Geom, i32)> {
    if blob.get(..2)? != b"GP" {
        return read(blob).map(|g| (g, 0));
    }
    let flags = *blob.get(3)?;
    let le = flags & 1 == 1;
    let srid_bytes: [u8; 4] = blob.get(4..8)?.try_into().ok()?;
    let srid = if le {
        i32::from_le_bytes(srid_bytes)
    } else {
        i32::from_be_bytes(srid_bytes)
    };
    let envelope = match (flags >> 1) & 7 {
        0 => 0,
        1 => 32,
        2 | 3 => 48,
        4 => 64,
        _ => return None,
    };
    // Pusta geometria (bit 4).
    if flags & 0x10 != 0 {
        return None;
    }
    read(blob.get(8 + envelope..)?).map(|g| (g, srid))
}

/// Geometria jako WKB (little endian, ISO: Z jako typ 1000+).
pub fn write(g: &Geom) -> Vec<u8> {
    let z = g.vertices().iter().any(|p| p[2].is_finite());
    let mut out = Vec::new();
    let head = |out: &mut Vec<u8>, t: u32| {
        out.push(1);
        out.extend((t + if z { 1000 } else { 0 }).to_le_bytes());
    };
    let pt = |out: &mut Vec<u8>, p: &P| {
        out.extend(p[0].to_le_bytes());
        out.extend(p[1].to_le_bytes());
        if z {
            out.extend((if p[2].is_finite() { p[2] } else { 0.0 }).to_le_bytes());
        }
    };
    let line = |out: &mut Vec<u8>, v: &[P]| {
        out.extend((v.len() as u32).to_le_bytes());
        v.iter().for_each(|p| pt(out, p));
    };
    let closed = |r: &Vec<P>| {
        let mut r = r.clone();
        if r.len() > 1 && (r[0][0] != r[r.len() - 1][0] || r[0][1] != r[r.len() - 1][1]) {
            r.push(r[0]);
        }
        r
    };
    let polygon = |out: &mut Vec<u8>, p: &Vec<Vec<P>>| {
        head(out, 3);
        out.extend((p.len() as u32).to_le_bytes());
        p.iter().for_each(|r| line(out, &closed(r)));
    };
    match g {
        Geom::Point(p) => {
            head(&mut out, 1);
            pt(&mut out, p);
        }
        Geom::MultiPoint(v) => {
            head(&mut out, 4);
            out.extend((v.len() as u32).to_le_bytes());
            for p in v {
                head(&mut out, 1);
                pt(&mut out, p);
            }
        }
        Geom::Lines(ls) if ls.len() == 1 => {
            head(&mut out, 2);
            line(&mut out, &ls[0]);
        }
        Geom::Lines(ls) => {
            head(&mut out, 5);
            out.extend((ls.len() as u32).to_le_bytes());
            for l in ls {
                head(&mut out, 2);
                line(&mut out, l);
            }
        }
        Geom::Polygons(ps) if ps.len() == 1 => polygon(&mut out, &ps[0]),
        Geom::Polygons(ps) => {
            head(&mut out, 6);
            out.extend((ps.len() as u32).to_le_bytes());
            ps.iter().for_each(|p| polygon(&mut out, p));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::csv::{parse_wkt, to_wkt};

    #[test]
    fn round_trip_through_wkb() {
        for w in [
            "POINT (7500000.5 5500000.25)",
            "POINT Z (1 2 3)",
            "MULTILINESTRING ((0 0, 1 1), (2 2, 3 3))",
            "POLYGON ((0 0, 10 0, 10 10, 0 0), (1 1, 2 1, 2 2, 1 1))",
            "MULTIPOLYGON (((0 0, 1 0, 1 1, 0 0)), ((5 5, 6 5, 6 6, 5 5)))",
        ] {
            let g = parse_wkt(w).unwrap();
            assert_eq!(to_wkt(&read(&write(&g)).unwrap()), w);
        }
    }

    #[test]
    fn gpkg_header_with_envelope() {
        let wkb = write(&parse_wkt("POINT (1 2)").unwrap());
        let mut blob = b"GP\x00\x03".to_vec(); // little endian, zasięg XY (32 bajty)
        blob.extend(2180i32.to_le_bytes());
        blob.extend([0u8; 32]);
        blob.extend(wkb);
        let (g, srid) = read_gpkg(&blob).unwrap();
        assert_eq!(srid, 2180);
        assert_eq!(to_wkt(&g), "POINT (1 2)");
        assert!(read(&[1, 1, 0, 0, 0, 0xff, 0xff]).is_none());
    }

    #[test]
    fn circular_arc_is_densified() {
        // Półokrąg z (0,0) przez (1,1) do (2,0): środek (1,0), promień 1.
        let pts = densify_arcs(&[
            [0.0, 0.0, f64::NAN],
            [1.0, 1.0, f64::NAN],
            [2.0, 0.0, f64::NAN],
        ]);
        assert!(pts.len() > 10);
        assert!(pts
            .iter()
            .all(|p| (((p[0] - 1.0).powi(2) + p[1].powi(2)).sqrt() - 1.0).abs() < 1e-9));
        assert!(pts.iter().all(|p| p[1] >= -1e-12));
        assert_eq!(pts.last().unwrap()[0], 2.0);
    }
}
