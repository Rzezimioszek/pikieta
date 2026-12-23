//! Zapis DXF w wersji R12 (AC1009): najprostszej, którą czytają AutoCAD, BricsCAD, MicroStation,
//! QGIS, C-Geo i Geo-Info. Współrzędne jak w programach CAD: X rysunku to wschód (geodezyjne Y),
//! Y rysunku to północ (geodezyjne X), Z to wysokość.
//!
//! Tekst jest w stronie kodowej Windows-1250 (`$DWGCODEPAGE ANSI_1250`), którą dla R12 rozumieją
//! AutoCAD i GDAL (QGIS); znaki spoza niej zapisywane są jako `?`.

use std::fmt::Write;

use crate::PointRecord;

/// Rysunek DXF budowany po kolei: warstwy, potem obiekty.
#[derive(Debug, Default)]
pub struct DxfWriter {
    layers: Vec<(String, i16)>,
    entities: String,
    count: usize,
}

/// Nazwa warstwy dopuszczalna w R12: wielkie litery, cyfry, `_`, `-`, `$`, najwyżej 31 znaków.
pub fn layer_name(name: &str) -> String {
    let mut out: String = name
        .chars()
        .map(|c| match c {
            'ą' | 'Ą' => 'A',
            'ć' | 'Ć' => 'C',
            'ę' | 'Ę' => 'E',
            'ł' | 'Ł' => 'L',
            'ń' | 'Ń' => 'N',
            'ó' | 'Ó' => 'O',
            'ś' | 'Ś' => 'S',
            'ź' | 'Ź' | 'ż' | 'Ż' => 'Z',
            c if c.is_ascii_alphanumeric() || c == '-' || c == '$' => c.to_ascii_uppercase(),
            _ => '_',
        })
        .take(31)
        .collect();
    if out.is_empty() {
        out.push('0');
    }
    out
}

/// Tekst DXF w jednym wierszu (bez znaków sterujących).
fn text(s: &str) -> String {
    s.chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect()
}

/// Liczba z dokładnością do 0,1 mm (bez wykładnika).
fn num(v: f64) -> String {
    let s = format!("{v:.4}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s == "-0" {
        "0".into()
    } else {
        s.into()
    }
}

impl DxfWriter {
    pub fn new() -> Self {
        Self::default()
    }

    /// Dodaje warstwę (kolor ACI 1–255); powtórzona nazwa jest pomijana.
    pub fn layer(&mut self, name: &str, color: i16) -> String {
        let name = layer_name(name);
        if !self.layers.iter().any(|(n, _)| *n == name) {
            self.layers.push((name.clone(), color.clamp(1, 255)));
        }
        name
    }

    fn group(&mut self, code: i32, value: &str) {
        let _ = write!(self.entities, "{code:>3}\n{value}\n");
    }

    fn xyz(&mut self, base: i32, e: f64, n: f64, z: f64) {
        self.group(base, &num(e));
        self.group(base + 10, &num(n));
        self.group(base + 20, &num(z));
    }

    pub fn point(&mut self, layer: &str, e: f64, n: f64, z: f64) {
        self.group(0, "POINT");
        self.group(8, layer);
        self.xyz(10, e, n, z);
        self.count += 1;
    }

    /// Tekst z lewym dolnym rogiem w punkcie (`rotation` w stopniach, przeciwnie do zegara).
    pub fn text(&mut self, layer: &str, at: [f64; 3], height: f64, rotation: f64, value: &str) {
        self.text_just(layer, at, height, rotation, value, 0);
    }

    /// Tekst z wyrównaniem jak na klawiaturze numerycznej (7 lewy górny … 3 prawy dolny, 0 linia
    /// bazowa od lewej): punkt `at` jest wtedy punktem wyrównania.
    pub fn text_just(
        &mut self,
        layer: &str,
        at: [f64; 3],
        height: f64,
        rotation: f64,
        value: &str,
        just: u8,
    ) {
        if value.trim().is_empty() {
            return;
        }
        // Poziomo 0 lewo, 1 środek, 2 prawo; pionowo 1 dół, 2 środek, 3 góra (R12: grupy 72 i 73).
        let (h, v) = match just {
            1..=9 => ((just - 1) % 3, (just - 1) / 3 + 1),
            _ => (0, 0),
        };
        self.group(0, "TEXT");
        self.group(8, layer);
        self.xyz(10, at[0], at[1], at[2]);
        self.group(40, &num(height));
        self.group(1, &text(value));
        if rotation != 0.0 {
            self.group(50, &num(rotation));
        }
        if h != 0 || v != 0 {
            self.group(72, &h.to_string());
            self.xyz(11, at[0], at[1], at[2]);
            self.group(73, &v.to_string());
        }
        self.count += 1;
    }

    /// Linia łamana 3D (`POLYLINE` z wierzchołkami); `closed` zamyka ją.
    pub fn polyline(&mut self, layer: &str, pts: &[[f64; 3]], closed: bool) {
        if pts.len() < 2 {
            return;
        }
        let three_d = pts.iter().any(|p| p[2] != 0.0);
        self.group(0, "POLYLINE");
        self.group(8, layer);
        self.group(66, "1");
        self.xyz(10, 0.0, 0.0, 0.0);
        self.group(
            70,
            &((closed as i32) | if three_d { 8 } else { 0 }).to_string(),
        );
        for p in pts {
            self.group(0, "VERTEX");
            self.group(8, layer);
            self.xyz(10, p[0], p[1], p[2]);
            if three_d {
                self.group(70, "32");
            }
        }
        self.group(0, "SEQEND");
        self.group(8, layer);
        self.count += 1;
    }

    /// Ściana (`3DFACE`) z trzech albo czterech wierzchołków.
    pub fn face(&mut self, layer: &str, pts: &[[f64; 3]]) {
        let (Some(last), true) = (pts.last(), matches!(pts.len(), 3 | 4)) else {
            return;
        };
        self.group(0, "3DFACE");
        self.group(8, layer);
        for k in 0..4 {
            let p = pts.get(k).unwrap_or(last);
            self.xyz(10 + k as i32, p[0], p[1], p[2]);
        }
        self.count += 1;
    }

    /// Liczba zapisanych obiektów.
    pub fn len(&self) -> usize {
        self.count
    }

    pub fn is_empty(&self) -> bool {
        self.count == 0
    }

    /// Cały plik w Windows-1250: nagłówek z wersją, tabela warstw i obiekty.
    pub fn finish(self) -> Vec<u8> {
        pikieta_core::cp1250::encode_str(&self.finish_text())
    }

    /// Cały plik jako tekst (przed zakodowaniem).
    pub fn finish_text(self) -> String {
        let mut out = String::new();
        let g = |out: &mut String, code: i32, v: &str| {
            let _ = write!(out, "{code:>3}\n{v}\n");
        };
        g(&mut out, 0, "SECTION");
        g(&mut out, 2, "HEADER");
        g(&mut out, 9, "$ACADVER");
        g(&mut out, 1, "AC1009");
        // Jednostki rysunku: metry ($INSUNITS 6, czytane przez nowsze programy).
        g(&mut out, 9, "$INSUNITS");
        g(&mut out, 70, "6");
        g(&mut out, 9, "$DWGCODEPAGE");
        g(&mut out, 3, "ANSI_1250");
        g(&mut out, 0, "ENDSEC");
        g(&mut out, 0, "SECTION");
        g(&mut out, 2, "TABLES");
        g(&mut out, 0, "TABLE");
        g(&mut out, 2, "LAYER");
        g(&mut out, 70, &self.layers.len().to_string());
        for (name, color) in &self.layers {
            g(&mut out, 0, "LAYER");
            g(&mut out, 2, name);
            g(&mut out, 70, "0");
            g(&mut out, 62, &color.to_string());
            g(&mut out, 6, "CONTINUOUS");
        }
        g(&mut out, 0, "ENDTAB");
        g(&mut out, 0, "ENDSEC");
        g(&mut out, 0, "SECTION");
        g(&mut out, 2, "ENTITIES");
        out.push_str(&self.entities);
        g(&mut out, 0, "ENDSEC");
        g(&mut out, 0, "EOF");
        out
    }
}

/// Ustawienia eksportu punktów.
#[derive(Debug, Clone, Copy)]
pub struct PointsDxf {
    /// Wysokość tekstu w metrach terenu (np. 1 m to 2 mm w skali 1:500).
    pub text_height: f64,
    /// Opis wysokości (warstwa `WYSOKOSCI`).
    pub heights: bool,
    /// Opis kodów (warstwa `KODY`).
    pub codes: bool,
    /// Miejsca po przecinku w opisie wysokości.
    pub h_decimals: usize,
}

impl Default for PointsDxf {
    fn default() -> Self {
        Self {
            text_height: 1.0,
            heights: true,
            codes: false,
            h_decimals: 2,
        }
    }
}

/// Punkty jako DXF: znak punktu (`PUNKTY`), numer (`NUMERY`), opcjonalnie wysokość i kod.
/// Punkty z wysokością leżą na tej wysokości (Z), bez niej na zerze.
pub fn points_to_dxf(points: &[PointRecord], o: &PointsDxf) -> Vec<u8> {
    let mut w = DxfWriter::new();
    let pts = w.layer("PUNKTY", 7);
    let ids = w.layer("NUMERY", 3);
    let hs = o.heights.then(|| w.layer("WYSOKOSCI", 5));
    let codes = o.codes.then(|| w.layer("KODY", 1));
    let t = o.text_height;
    for p in points {
        let z = p.h.unwrap_or(0.0);
        // DXF: X rysunku = wschód (y), Y rysunku = północ (x).
        w.point(&pts, p.y, p.x, z);
        w.text(&ids, [p.y + 0.3 * t, p.x + 0.3 * t, z], t, 0.0, &p.id);
        if let (Some(layer), Some(h)) = (&hs, p.h) {
            w.text(
                layer,
                [p.y + 0.3 * t, p.x - 1.3 * t, z],
                0.8 * t,
                0.0,
                &crate::round_half_even(h, o.h_decimals),
            );
        }
        if let Some(layer) = &codes {
            let dy = if o.heights { 2.5 } else { 1.3 };
            w.text(
                layer,
                [p.y + 0.3 * t, p.x - dy * t, z],
                0.8 * t,
                0.0,
                &p.code,
            );
        }
    }
    w.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pts() -> Vec<PointRecord> {
        vec![
            PointRecord {
                id: "101".into(),
                x: 5_500_000.123,
                y: 7_500_000.456,
                h: Some(203.456),
                code: "słup".into(),
            },
            PointRecord {
                id: "102".into(),
                x: 5_500_010.0,
                y: 7_500_010.0,
                h: None,
                code: String::new(),
            },
        ]
    }

    #[test]
    fn points_have_layers_and_east_north_order() {
        let bytes = points_to_dxf(
            &pts(),
            &PointsDxf {
                codes: true,
                ..Default::default()
            },
        );
        // „ł” w Windows-1250 to 0xB3.
        assert!(bytes.windows(4).any(|w| w == [b's', 0xB3, b'u', b'p']));
        let dxf: String = bytes
            .iter()
            .map(|&b| pikieta_core::cp1250::decode(b))
            .collect();
        assert!(dxf.starts_with("  0\nSECTION\n  2\nHEADER\n  9\n$ACADVER\n  1\nAC1009\n"));
        assert!(dxf.ends_with("  0\nEOF\n"));
        for l in ["PUNKTY", "NUMERY", "WYSOKOSCI", "KODY"] {
            assert!(
                dxf.contains(&format!("  0\nLAYER\n  2\n{l}\n")),
                "brak warstwy {l}"
            );
        }
        // Pierwszy punkt: X rysunku to wschód, Y północ, Z wysokość.
        assert!(dxf.contains(
            "  0\nPOINT\n  8\nPUNKTY\n 10\n7500000.456\n 20\n5500000.123\n 30\n203.456\n"
        ));
        assert!(dxf.contains("  1\n203.46\n"));
        assert!(dxf.contains("  1\nsłup\n"));
        assert!(dxf.contains("  9\n$DWGCODEPAGE\n  3\nANSI_1250\n"));
        // Punkt bez wysokości: Z = 0, bez opisu wysokości i pustego kodu.
        assert!(dxf.contains(" 10\n7500010\n 20\n5500010\n 30\n0\n"));
        assert_eq!(dxf.matches("\nTEXT\n").count(), 2 + 1 + 1);
    }

    #[test]
    fn polyline_closed_and_3d_flags() {
        let mut w = DxfWriter::new();
        let l = w.layer("Działki ewid.", 2);
        assert_eq!(l, "DZIALKI_EWID_");
        w.polyline(
            &l,
            &[[0.0, 0.0, 0.0], [10.0, 0.0, 0.0], [10.0, 10.0, 0.0]],
            true,
        );
        w.polyline(&l, &[[0.0, 0.0, 1.0], [5.0, 5.0, 2.0]], false);
        w.polyline(&l, &[[0.0, 0.0, 0.0]], false);
        assert_eq!(w.len(), 2);
        let dxf = w.finish_text();
        assert!(dxf.contains(
            "  0\nPOLYLINE\n  8\nDZIALKI_EWID_\n 66\n1\n 10\n0\n 20\n0\n 30\n0\n 70\n1\n"
        ));
        assert!(dxf.contains(" 70\n8\n"));
        assert_eq!(dxf.matches("\nVERTEX\n").count(), 5);
        assert_eq!(dxf.matches("\nSEQEND\n").count(), 2);
    }

    #[test]
    fn numbers_are_plain_decimals() {
        assert_eq!(num(5_500_000.0), "5500000");
        assert_eq!(num(-0.00001), "0");
        assert_eq!(num(1.23456), "1.2346");
    }
}
