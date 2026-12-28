//! Azymut geometrii w stopniach: kierunek dłuższego boku najmniejszego prostokąta wokół wieloboku albo linii od
//! początku do końca. Punkty mają wschód na pierwszym miejscu, północ na drugim.

type P = [f64; 2];

/// Azymut od `a` do `b` w stopniach, od 0 do 360.
pub fn direction(a: P, b: P) -> Option<f64> {
    let (e, n) = (b[0] - a[0], b[1] - a[1]);
    // Zamknięta linia nie ma kierunku.
    (e.hypot(n) > 1e-6).then(|| e.atan2(n).to_degrees().rem_euclid(360.0) % 360.0)
}

fn hull(points: &[P]) -> Vec<P> {
    let mut p: Vec<P> = points.to_vec();
    p.sort_by(|a, b| a[0].total_cmp(&b[0]).then(a[1].total_cmp(&b[1])));
    p.dedup();
    let half = |it: &mut dyn Iterator<Item = P>| {
        let mut out: Vec<P> = Vec::new();
        for c in it {
            while let [.., a, b] = out[..] {
                let turn = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
                if turn > 0.0 {
                    break;
                }
                out.pop();
            }
            out.push(c);
        }
        out.pop();
        out
    };
    let mut out = half(&mut p.iter().copied());
    out.extend(half(&mut p.iter().rev().copied()));
    out
}

/// Prostokąt o najmniejszym polu wokół punktów: cztery narożniki po kolei. Przy równych polach (np. trójkąt)
/// wygrywa bardziej wydłużony. Bez wyniku, gdy punkty leżą na jednej prostej.
pub fn rectangle(points: &[P]) -> Option<[P; 4]> {
    let o = *points.first()?;
    let near: Vec<P> = points.iter().map(|p| [p[0] - o[0], p[1] - o[1]]).collect();
    let h = hull(&near);
    if h.len() < 3 {
        return None;
    }
    let mut best: Option<(f64, f64, [P; 4])> = None;
    for (i, a) in h.iter().enumerate() {
        let b = h[(i + 1) % h.len()];
        let d = (b[0] - a[0]).hypot(b[1] - a[1]);
        let u = [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
        let mut r = [
            f64::INFINITY,
            f64::NEG_INFINITY,
            f64::INFINITY,
            f64::NEG_INFINITY,
        ];
        for p in &h {
            let (s, t) = (p[0] * u[0] + p[1] * u[1], p[1] * u[0] - p[0] * u[1]);
            r = [r[0].min(s), r[1].max(s), r[2].min(t), r[3].max(t)];
        }
        let (along, across) = (r[1] - r[0], r[3] - r[2]);
        let (area, long) = (along * across, along.max(across));
        let better = best.is_none_or(|(k, l, _)| {
            area < k * (1.0 - 1e-9) || (area <= k * (1.0 + 1e-9) && long > l * (1.0 + 1e-9))
        });
        if better {
            let at = |s: f64, t: f64| [o[0] + s * u[0] - t * u[1], o[1] + s * u[1] + t * u[0]];
            best = Some((
                area,
                long,
                [
                    at(r[0], r[2]),
                    at(r[1], r[2]),
                    at(r[1], r[3]),
                    at(r[0], r[3]),
                ],
            ));
        }
    }
    best.map(|b| b.2)
}

/// Kierunek dłuższego boku prostokąta, od 0 do 180 stopni. Kwadrat ma dwa takie kierunki: wynikiem jest mniejszy.
pub fn long_side(r: &[P; 4]) -> f64 {
    let side = |a: P, b: P| {
        let (e, n) = (b[0] - a[0], b[1] - a[1]);
        let v = e.atan2(n).to_degrees().rem_euclid(180.0);
        // Zaokrąglenie: kierunek na północ to 0, a nie 180.
        (e.hypot(n), if v > 180.0 - 1e-6 { 0.0 } else { v })
    };
    let ((a, x), (b, y)) = (side(r[0], r[1]), side(r[1], r[2]));
    if (a - b).abs() <= 1e-6 * a {
        x.min(y)
    } else if a > b {
        x
    } else {
        y
    }
}

/// Azymut wieloboku: kierunek dłuższego boku prostokąta o najmniejszym polu.
pub fn main_direction(points: &[P]) -> Option<f64> {
    rectangle(points).map(|r| long_side(&r))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn directions() {
        let o = [7_500_000.0, 5_788_000.0];
        let at = |e: f64, n: f64| [o[0] + e, o[1] + n];
        assert_eq!(direction(at(0.0, 0.0), at(0.0, 5.0)), Some(0.0));
        assert_eq!(direction(at(0.0, 0.0), at(-5.0, 0.0)), Some(270.0));
        assert_eq!(direction(o, o), None);
        // Prostokąt 40 × 10 m obrócony do azymutu 30°, w obu kierunkach obejścia i z punktem na boku.
        let (s, c) = 30f64.to_radians().sin_cos();
        let p = |a: f64, b: f64| at(a * s + b * c, a * c - b * s);
        let mut r = vec![
            p(0.0, 0.0),
            p(40.0, 0.0),
            p(40.0, 10.0),
            p(20.0, 10.0),
            p(0.0, 10.0),
        ];
        assert!((main_direction(&r).unwrap() - 30.0).abs() < 1e-6);
        r.reverse();
        assert!((main_direction(&r).unwrap() - 30.0).abs() < 1e-6);
        let north = [at(0.0, 0.0), at(1.0, 0.0), at(1.0, 9.0), at(0.0, 9.0)];
        assert!(main_direction(&north).unwrap().abs() < 1e-6);
        let square = [at(0.0, 0.0), at(5.0, 0.0), at(5.0, 5.0), at(0.0, 5.0)];
        assert!(main_direction(&square).unwrap().abs() < 1e-6);
        assert_eq!(
            main_direction(&[at(0.0, 0.0), at(1.0, 1.0), at(2.0, 2.0)]),
            None
        );
        assert_eq!(main_direction(&[]), None);
        // Trójkąt: prostokąty na każdym boku mają to samo pole.
        let t = [at(0.0, 0.0), at(0.0, 10.0), at(3.0, 4.0)];
        assert!(main_direction(&t).unwrap().abs() < 1e-6);
    }
}
