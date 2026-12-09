//! CSV z geometrią w kolumnie WKT (np. eksport z QGIS „Jako WKT”) i zapis/odczyt WKT. Punkty
//! z samymi kolumnami X i Y wczytuje się jako wykaz współrzędnych, nie jako warstwę.

use crate::model::{Feature, Geom, P};

/// Rozdzielacz pól: najczęstszy z `;`, tabulatora i `,` w wierszu nagłówka (poza cudzysłowami).
fn delimiter(header: &str) -> char {
    [';', '\t', ',']
        .into_iter()
        .max_by_key(|d| header.matches(*d).count())
        .unwrap_or(';')
}

/// Wiersz CSV z polami w cudzysłowach (cudzysłów podwojony wewnątrz).
fn split(line: &str, d: char) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quoted = false;
    let mut it = line.chars().peekable();
    while let Some(c) = it.next() {
        match c {
            '"' if quoted && it.peek() == Some(&'"') => {
                cur.push('"');
                it.next();
            }
            '"' => quoted = !quoted,
            c if c == d && !quoted => out.push(std::mem::take(&mut cur)),
            c => cur.push(c),
        }
    }
    out.push(cur);
    out
}

/// Geometria z WKT (2D, Z, M, ZM; współrzędne „x y” = wschód, północ).
pub fn parse_wkt(s: &str) -> Option<Geom> {
    let s = s.trim();
    let open = s.find('(')?;
    let head = s[..open].trim().to_ascii_uppercase();
    let kind = head.split_whitespace().next()?;
    let body = &s[open..];
    let with_m = head.ends_with(" M") || head.ends_with("ZM");
    let pt = |t: &str| -> Option<P> {
        let v: Vec<f64> = t
            .split_whitespace()
            .map(|x| x.parse().ok())
            .collect::<Option<_>>()?;
        let z = if v.len() >= 3 && !(with_m && v.len() == 3) {
            v[2]
        } else {
            f64::NAN
        };
        Some([*v.first()?, *v.get(1)?, z])
    };
    // Grupy w nawiasach na danym poziomie zagnieżdżenia.
    fn groups(s: &str) -> Vec<&str> {
        let mut out = Vec::new();
        let (mut depth, mut start) = (0, 0);
        for (i, c) in s.char_indices() {
            match c {
                '(' => {
                    if depth == 0 {
                        start = i + 1;
                    }
                    depth += 1
                }
                ')' => {
                    depth -= 1;
                    if depth == 0 {
                        out.push(&s[start..i]);
                    }
                }
                _ => {}
            }
        }
        out
    }
    let list = |t: &str| {
        t.split(',')
            .map(|p| pt(p.trim().trim_matches(['(', ')'])))
            .collect::<Option<Vec<P>>>()
    };
    let inner = groups(body).into_iter().next()?;
    Some(match kind {
        "POINT" => Geom::Point(pt(inner)?),
        "MULTIPOINT" => Geom::MultiPoint(list(inner)?),
        "LINESTRING" => Geom::Lines(vec![list(inner)?]),
        "MULTILINESTRING" | "MULTICURVE" => {
            Geom::Lines(groups(inner).into_iter().map(list).collect::<Option<_>>()?)
        }
        // CURVEPOLYGON i MULTISURFACE (np. z GML przez GDAL): tylko z odcinkami prostymi.
        "POLYGON" | "CURVEPOLYGON" => Geom::Polygons(vec![groups(inner)
            .into_iter()
            .map(list)
            .collect::<Option<_>>()?]),
        "MULTIPOLYGON" | "MULTISURFACE" => Geom::Polygons(
            groups(inner)
                .into_iter()
                .map(|p| groups(p).into_iter().map(list).collect::<Option<Vec<_>>>())
                .collect::<Option<_>>()?,
        ),
        _ => return None,
    })
}

/// Geometria jako WKT (wschód, północ; Z, gdy jest).
pub fn to_wkt(g: &Geom) -> String {
    let z = g.vertices().iter().any(|q| q[2].is_finite());
    let n = |v: f64| {
        let s = format!("{v:.4}");
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    };
    let p = |q: &P| {
        if z {
            format!(
                "{} {} {}",
                n(q[0]),
                n(q[1]),
                n(if q[2].is_finite() { q[2] } else { 0.0 })
            )
        } else {
            format!("{} {}", n(q[0]), n(q[1]))
        }
    };
    let l = |v: &[P]| format!("({})", v.iter().map(p).collect::<Vec<_>>().join(", "));
    let ring = |v: &Vec<P>| {
        let mut r = v.clone();
        if r.len() > 1 && (r[0][0] != r[r.len() - 1][0] || r[0][1] != r[r.len() - 1][1]) {
            r.push(r[0]);
        }
        l(&r)
    };
    let poly = |r: &Vec<Vec<P>>| format!("({})", r.iter().map(ring).collect::<Vec<_>>().join(", "));
    let zz = if z { " Z" } else { "" };
    match g {
        Geom::Point(q) => format!("POINT{zz} ({})", p(q)),
        Geom::MultiPoint(v) => format!("MULTIPOINT{zz} {}", l(v)),
        Geom::Lines(ls) if ls.len() == 1 => format!("LINESTRING{zz} {}", l(&ls[0])),
        Geom::Lines(ls) => format!(
            "MULTILINESTRING{zz} ({})",
            ls.iter().map(|x| l(x)).collect::<Vec<_>>().join(", ")
        ),
        Geom::Polygons(ps) if ps.len() == 1 => format!("POLYGON{zz} {}", poly(&ps[0])),
        Geom::Polygons(ps) => format!(
            "MULTIPOLYGON{zz} ({})",
            ps.iter().map(poly).collect::<Vec<_>>().join(", ")
        ),
    }
}

/// Warstwa z CSV z kolumną WKT (nazwa `wkt`, `geometry`, `geom`, `the_geom`, wielkość liter dowolna).
pub fn read(text: &str, class: &str) -> Result<Vec<Feature>, String> {
    let mut lines = text.lines().filter(|l| !l.trim().is_empty());
    let header = lines
        .next()
        .ok_or("Pusty plik CSV.")?
        .trim_start_matches('\u{feff}');
    let d = delimiter(header);
    let names: Vec<String> = split(header, d)
        .into_iter()
        .map(|s| s.trim().to_string())
        .collect();
    let geom_col = names
        .iter()
        .position(|n| ["wkt", "geometry", "geom", "the_geom", "geometria"].contains(&n.to_ascii_lowercase().as_str()))
        .ok_or("CSV nie ma kolumny WKT (wkt, geometry, geom); punkty z kolumnami X i Y wczytasz jako wykaz współrzędnych.")?;
    let mut out = Vec::new();
    for line in lines {
        let cells = split(line, d);
        let geom = cells.get(geom_col).and_then(|w| parse_wkt(w));
        let attrs = names
            .iter()
            .zip(&cells)
            .enumerate()
            .filter(|(i, _)| *i != geom_col)
            .map(|(_, (k, v))| (k.clone(), v.trim().to_string()))
            .collect();
        out.push(Feature {
            class: class.into(),
            geom,
            attrs,
        });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wkt_round_trip() {
        for w in [
            "POINT (7500000.5 5500000.25)",
            "POINT Z (1 2 3)",
            "LINESTRING (0 0, 1 1, 2 0)",
            "MULTILINESTRING ((0 0, 1 1), (2 2, 3 3))",
            "POLYGON ((0 0, 10 0, 10 10, 0 0), (1 1, 2 1, 2 2, 1 1))",
            "MULTIPOLYGON (((0 0, 1 0, 1 1, 0 0)), ((5 5, 6 5, 6 6, 5 5)))",
        ] {
            assert_eq!(to_wkt(&parse_wkt(w).unwrap()), w, "{w}");
        }
        assert!(parse_wkt("CIRCULARSTRING (0 0, 1 1, 2 0)").is_none());
    }

    #[test]
    fn csv_with_quoted_wkt() {
        let csv = "id;nazwa;WKT\n1;\"Działka; 12/3\";\"POLYGON ((0 0, 10 0, 10 10, 0 0))\"\n";
        let f = read(csv, "dz").unwrap();
        assert_eq!(
            f[0].attrs,
            vec![
                ("id".into(), "1".into()),
                ("nazwa".into(), "Działka; 12/3".into())
            ]
        );
        assert!(matches!(f[0].geom, Some(Geom::Polygons(_))));
        assert!(read("x;y\n1;2\n", "p").unwrap_err().contains("wykaz"));
    }
}
