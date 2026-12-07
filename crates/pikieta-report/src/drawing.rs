//! Rysunek obliczenia w raporcie: szkic z łamanymi i punktami jako SVG w skali.
//!
//! Wymiary SVG są w milimetrach, więc przy druku w 100 % podana skala się zgadza.
//! Na górze rysunku jest północ siatki układu (oś X).

use serde::{Deserialize, Serialize};
use std::fmt::Write;

/// Szkic do raportu. Współrzędne geodezyjne w metrach: `[x, y]`, x na północ, y na wschód.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Drawing {
    /// Łamane, np. celowe ze stanowiska albo boki działki.
    pub paths: Vec<Vec<[f64; 2]>>,
    /// Pierwsza łamana jest wielobokiem.
    pub closed: bool,
    /// Punkty z opisami.
    pub points: Vec<DrawPoint>,
    /// Nazwa układu współrzędnych w chwili zapisu.
    pub crs: String,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct DrawPoint {
    pub x: f64,
    pub y: f64,
    pub label: String,
    /// Punkt wyznaczony w obliczeniu (rysowany innym kolorem).
    pub result: bool,
}

/// Szerokość rysunku w mm (mieści się w polu zadruku A4).
const WIDTH: f64 = 170.0;
const MAX_HEIGHT: f64 = 120.0;
const MIN_HEIGHT: f64 = 60.0;
/// Margines na opisy punktów i strzałkę północy.
const MARGIN: f64 = 14.0;
/// Pas na dole na podziałkę.
const BAND: f64 = 10.0;
/// Najmniejszy zasięg terenu w metrach (pojedynczy punkt albo krótki odcinek).
const MIN_EXTENT: f64 = 5.0;

/// Najmniejsza wartość z szeregu 1, 2, 2,5, 5 × 10ⁿ nie mniejsza od `v`.
fn nice_up(v: f64) -> f64 {
    let e = v.log10().floor();
    let base = 10f64.powf(e);
    for m in [1.0, 2.0, 2.5, 5.0, 10.0] {
        if m * base >= v * (1.0 - 1e-9) {
            return m * base;
        }
    }
    10.0 * base
}

/// Największa wartość z szeregu 1, 2, 5 × 10ⁿ nie większa od `v`.
fn nice_down(v: f64) -> f64 {
    let e = v.log10().floor();
    let base = 10f64.powf(e);
    for m in [5.0, 2.0, 1.0] {
        if m * base <= v * (1.0 + 1e-9) {
            return m * base;
        }
    }
    base
}

/// Liczba bez zbędnych zer, z przecinkiem dziesiętnym.
fn num_pl(v: f64) -> String {
    let s = format!("{v:.2}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    s.replace('.', ",")
}

/// Mianownik skali, np. 500 dla 1:500.
fn scale_denominator(ext_x: f64, ext_y: f64) -> f64 {
    let plot_w = WIDTH - 2.0 * MARGIN;
    let plot_h = MAX_HEIGHT - 2.0 * MARGIN - BAND;
    let needed = (ext_y / plot_w).max(ext_x / plot_h) * 1000.0;
    nice_up(needed.max(100.0))
}

impl Drawing {
    fn coords(&self) -> impl Iterator<Item = [f64; 2]> + '_ {
        self.paths
            .iter()
            .flatten()
            .copied()
            .chain(self.points.iter().map(|p| [p.x, p.y]))
            .filter(|c| c[0].is_finite() && c[1].is_finite())
    }

    pub fn is_empty(&self) -> bool {
        self.coords().next().is_none()
    }

    /// Mianownik skali rysunku albo `None` dla pustego szkicu.
    pub fn scale(&self) -> Option<f64> {
        let (min, max) = self.extent()?;
        Some(scale_denominator(
            (max[0] - min[0]).max(MIN_EXTENT),
            (max[1] - min[1]).max(MIN_EXTENT),
        ))
    }

    fn extent(&self) -> Option<([f64; 2], [f64; 2])> {
        let mut it = self.coords();
        let first = it.next()?;
        Some(it.fold((first, first), |(lo, hi), c| {
            (
                [lo[0].min(c[0]), lo[1].min(c[1])],
                [hi[0].max(c[0]), hi[1].max(c[1])],
            )
        }))
    }

    /// Rysunek jako element `<svg>` z wymiarami w mm. Pusty szkic daje pusty napis.
    pub fn to_svg(&self) -> String {
        let Some((min, max)) = self.extent() else {
            return String::new();
        };
        let ext_x = (max[0] - min[0]).max(MIN_EXTENT);
        let ext_y = (max[1] - min[1]).max(MIN_EXTENT);
        let denom = scale_denominator(ext_x, ext_y);
        // Milimetry papieru na metr terenu.
        let k = 1000.0 / denom;
        let height = (ext_x * k + 2.0 * MARGIN + BAND).clamp(MIN_HEIGHT, MAX_HEIGHT);
        let mid = [(min[0] + max[0]) / 2.0, (min[1] + max[1]) / 2.0];
        let cy = MARGIN + (height - 2.0 * MARGIN - BAND) / 2.0;
        let to_paper = |c: [f64; 2]| (WIDTH / 2.0 + (c[1] - mid[1]) * k, cy - (c[0] - mid[0]) * k);
        let path_d = |path: &[[f64; 2]]| {
            path.iter()
                .map(|&c| {
                    let (px, py) = to_paper(c);
                    format!("{px:.2},{py:.2}")
                })
                .collect::<Vec<_>>()
                .join(" ")
        };

        let mut out = String::new();
        let _ = write!(
            out,
            "<svg class=\"drawing\" xmlns=\"http://www.w3.org/2000/svg\" width=\"{WIDTH}mm\" height=\"{height:.1}mm\" \
             viewBox=\"0 0 {WIDTH} {height:.2}\" font-family=\"system-ui,'Segoe UI',sans-serif\" role=\"img\">\
             <title>Rysunek w skali 1:{denom}</title>\
             <rect x=\"0.2\" y=\"0.2\" width=\"{:.2}\" height=\"{:.2}\" fill=\"#fff\" stroke=\"#999\" stroke-width=\"0.3\"/>",
            WIDTH - 0.4,
            height - 0.4,
        );

        for (i, path) in self.paths.iter().enumerate() {
            if self.closed && i == 0 && path.len() >= 3 {
                let _ = write!(
                    out,
                    "<polygon points=\"{}\" fill=\"#e3ebf7\" stroke=\"#1f3b73\" stroke-width=\"0.35\" stroke-linejoin=\"round\"/>",
                    path_d(path)
                );
            } else if path.len() >= 2 {
                let _ = write!(
                    out,
                    "<polyline points=\"{}\" fill=\"none\" stroke=\"#444\" stroke-width=\"0.25\" stroke-linejoin=\"round\"/>",
                    path_d(path)
                );
            }
        }

        // Najpierw znaki, potem opisy, żeby opisy nie chowały się pod znakami.
        for p in &self.points {
            let (px, py) = to_paper([p.x, p.y]);
            if p.result {
                let _ = write!(
                    out,
                    "<circle cx=\"{px:.2}\" cy=\"{py:.2}\" r=\"0.9\" fill=\"#c62828\"/>"
                );
            } else {
                let _ = write!(
                    out,
                    "<rect x=\"{:.2}\" y=\"{:.2}\" width=\"1.6\" height=\"1.6\" fill=\"#111\"/>",
                    px - 0.8,
                    py - 0.8
                );
            }
        }
        for p in self.points.iter().filter(|p| !p.label.is_empty()) {
            let (px, py) = to_paper([p.x, p.y]);
            let fill = if p.result { "#c62828" } else { "#111" };
            let _ = write!(
                out,
                "<text x=\"{:.2}\" y=\"{:.2}\" font-size=\"2.6\" fill=\"{fill}\" stroke=\"#fff\" stroke-width=\"0.6\" \
                 paint-order=\"stroke\">{}</text>",
                px + 1.3,
                py - 1.1,
                super::esc(&p.label)
            );
        }

        // Strzałka północy siatki (oś X układu) w prawym górnym rogu.
        let nx = WIDTH - 9.0;
        let _ = write!(
            out,
            "<g aria-label=\"Północ\"><polygon points=\"{nx},5.5 {:.2},13 {nx},11.2 {:.2},13\" fill=\"#111\"/>\
             <text x=\"{nx}\" y=\"4.6\" font-size=\"3.2\" font-weight=\"700\" text-anchor=\"middle\">N</text></g>",
            nx - 2.6,
            nx + 2.6
        );

        // Podziałka w lewym dolnym rogu: dwa odcinki na przemian czarny i biały.
        let ground = nice_down(40.0 / k);
        let len = ground * k;
        let (bx, by) = (MARGIN, height - 7.0);
        let half = len / 2.0;
        let _ = write!(
            out,
            "<g aria-label=\"Podziałka\">\
             <rect x=\"{bx:.2}\" y=\"{by:.2}\" width=\"{half:.2}\" height=\"1.2\" fill=\"#111\" stroke=\"#111\" stroke-width=\"0.2\"/>\
             <rect x=\"{:.2}\" y=\"{by:.2}\" width=\"{half:.2}\" height=\"1.2\" fill=\"#fff\" stroke=\"#111\" stroke-width=\"0.2\"/>\
             <text x=\"{bx:.2}\" y=\"{:.2}\" font-size=\"2.4\" text-anchor=\"middle\">0</text>\
             <text x=\"{:.2}\" y=\"{:.2}\" font-size=\"2.4\" text-anchor=\"middle\">{}</text>\
             <text x=\"{:.2}\" y=\"{:.2}\" font-size=\"2.4\">{} m</text></g>",
            bx + half,
            by + 4.2,
            bx + half,
            by + 4.2,
            num_pl(ground / 2.0),
            bx + len - 0.6,
            by + 4.2,
            num_pl(ground),
        );
        let _ = write!(
            out,
            "<text x=\"{:.2}\" y=\"{:.2}\" font-size=\"2.8\" text-anchor=\"end\">1:{denom}</text></svg>",
            WIDTH - MARGIN,
            by + 2.4
        );
        out
    }

    /// Podpis pod rysunkiem: skala, układ i znaczenie znaków.
    pub fn caption(&self) -> String {
        let Some(denom) = self.scale() else {
            return String::new();
        };
        let mut s = format!("Rysunek w skali 1:{denom} (przy druku A4 w skali 100 %).");
        if !self.crs.is_empty() {
            let _ = write!(s, " Układ {}, północ siatki (oś X) u góry.", self.crs);
        } else {
            s.push_str(" Północ siatki (oś X) u góry.");
        }
        if self.points.iter().any(|p| p.result) {
            s.push_str(" Czerwone: punkty wyznaczone.");
        }
        s
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn square(side: f64) -> Drawing {
        let (x0, y0) = (5_788_400.0, 7_500_800.0);
        let ring = vec![
            [x0, y0],
            [x0 + side, y0],
            [x0 + side, y0 + side],
            [x0, y0 + side],
        ];
        Drawing {
            points: ring
                .iter()
                .enumerate()
                .map(|(i, c)| DrawPoint {
                    x: c[0],
                    y: c[1],
                    label: format!("{}", i + 1),
                    result: i == 2,
                })
                .collect(),
            paths: vec![ring],
            closed: true,
            crs: "PL-2000 strefa 7".into(),
        }
    }

    #[test]
    fn nice_series() {
        assert_eq!(nice_up(430.0), 500.0);
        assert_eq!(nice_up(1000.0), 1000.0);
        assert_eq!(nice_up(2100.0), 2500.0);
        assert_eq!(nice_up(5001.0), 10000.0);
        assert_eq!(nice_down(43.0), 20.0);
        assert_eq!(nice_down(7.0), 5.0);
        assert_eq!(nice_down(10.0), 10.0);
    }

    #[test]
    fn scale_fits_the_frame() {
        // 100 m kwadrat: pole rysunku ma 82 mm wysokości, więc 100 m / 82 mm → 1:2000 (1:1220 w górę).
        assert_eq!(square(100.0).scale(), Some(2000.0));
        // 20 m: 1:250.
        assert_eq!(square(20.0).scale(), Some(250.0));
        // Pojedynczy punkt: najmniejszy zasięg, najmniejsza skala 1:100.
        let one = Drawing {
            points: vec![DrawPoint {
                x: 1.0,
                y: 2.0,
                ..Default::default()
            }],
            ..Default::default()
        };
        assert_eq!(one.scale(), Some(100.0));
        assert!(Drawing::default().is_empty());
        assert_eq!(Drawing::default().to_svg(), "");
    }

    #[test]
    fn north_is_up_and_east_is_right() {
        let svg = square(20.0).to_svg();
        // 1:250 → 4 mm na metr; środek kwadratu w środku pola rysunku.
        // Punkt 1 (x0, y0) jest na południowym zachodzie: lewo, dół.
        // Wysokość 20·4 + 2·14 + 10 = 118 mm, środek pola cx = 85, cy = 14 + 80 / 2 = 54.
        assert!(svg.contains("height=\"118.0mm\""), "{svg}");
        assert!(
            svg.contains("points=\"45.00,94.00 45.00,14.00 125.00,14.00 125.00,94.00\""),
            "{svg}"
        );
        assert!(svg.contains("1:250"));
        assert!(svg.contains(">N</text>"));
        assert!(svg.contains("fill=\"#c62828\""));
    }

    #[test]
    fn labels_are_escaped() {
        let mut d = square(10.0);
        d.points[0].label = "<a&b>".into();
        let svg = d.to_svg();
        assert!(svg.contains("&lt;a&amp;b&gt;"));
        assert!(!svg.contains("<a&b>"));
    }

    #[test]
    fn caption_names_scale_and_crs() {
        let c = square(100.0).caption();
        assert!(c.starts_with("Rysunek w skali 1:2000"));
        assert!(c.contains("PL-2000 strefa 7"));
        assert!(c.contains("Czerwone"));
    }
}
