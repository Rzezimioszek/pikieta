//! Zapis arkuszy do PDF. Arkusz to SVG o rozmiarze w milimetrach, taki sam jak w podglądzie na ekranie; linie
//! i teksty zostają wektorowe, a kroje pisma są osadzane w pliku, więc wydruk wygląda tak samo wszędzie.

use std::sync::Arc;

use krilla::geom::Size;
use krilla::metadata::Metadata;
use krilla::page::PageSettings;
use krilla::{Document, SerializeSettings};
use krilla_svg::{SurfaceExt, SvgSettings};
use usvg::{fontdb, Options, Tree};

/// Punkty PDF (1/72 cala) w milimetrze.
const PT: f32 = 72.0 / 25.4;
/// Największy bok strony, jaki przyjmują czytniki PDF: 200 cali.
const MAX_MM: f32 = 5080.0;

/// Dokument budowany strona po stronie.
pub struct Pdf {
    doc: Document,
    options: Options<'static>,
    pages: usize,
}

impl Pdf {
    /// `fonts` to pliki krojów pisma; arkusze odwołują się do nich nazwą. Pierwszy krój zastępuje nieznane.
    pub fn new(title: &str, fonts: Vec<Vec<u8>>) -> Result<Self, String> {
        Self::with(title, fonts, SerializeSettings::default())
    }

    fn with(title: &str, fonts: Vec<Vec<u8>>, s: SerializeSettings) -> Result<Self, String> {
        let mut db = fontdb::Database::new();
        for f in fonts {
            db.load_font_data(f);
        }
        let name = db
            .faces()
            .next()
            .and_then(|f| f.families.first())
            .map(|f| f.0.clone())
            .ok_or("Brak kroju pisma do wydruku.")?;
        db.set_sans_serif_family(&name);
        db.set_serif_family(&name);
        let options = Options {
            font_family: name,
            fontdb: Arc::new(db),
            ..Default::default()
        };
        let mut doc = Document::new_with(s);
        doc.set_metadata(
            Metadata::new()
                .title(title.into())
                .creator("Pikieta".into())
                .producer("Pikieta".into()),
        );
        Ok(Pdf {
            doc,
            options,
            pages: 0,
        })
    }

    /// Dodaje stronę `width` × `height` milimetrów.
    pub fn page(&mut self, svg: &str, width: f32, height: f32) -> Result<(), String> {
        let ok = |v: f32| v.is_finite() && v > 0.0 && v <= MAX_MM;
        if !ok(width) || !ok(height) {
            return Err("Niepoprawny rozmiar arkusza.".into());
        }
        let tree = Tree::from_str(svg, &self.options)
            .map_err(|e| format!("Nie udało się odczytać arkusza: {e}"))?;
        let bad = || "Niepoprawny rozmiar arkusza.".to_string();
        let size = Size::from_wh(width * PT, height * PT).ok_or_else(bad)?;
        let mut page = self.doc.start_page_with(PageSettings::new(size));
        let mut surface = page.surface();
        surface
            .draw_svg(&tree, size, SvgSettings::default())
            .ok_or("Nie udało się narysować arkusza.")?;
        surface.finish();
        page.finish();
        self.pages += 1;
        Ok(())
    }

    pub fn finish(self) -> Result<Vec<u8>, String> {
        if self.pages == 0 {
            return Err("Dokument nie ma stron.".into());
        }
        self.doc
            .finish()
            .map_err(|e| format!("Nie udało się zapisać PDF: {e:?}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fonts() -> Vec<Vec<u8>> {
        ["sans.ttf", "sans-bold.ttf", "mono.ttf"]
            .iter()
            .map(|f| {
                std::fs::read(format!(
                    "{}/../../app/src/lib/fonts/{f}",
                    env!("CARGO_MANIFEST_DIR")
                ))
                .unwrap()
            })
            .collect()
    }
    fn sheet(body: &str) -> String {
        format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"210mm\" height=\"297mm\" viewBox=\"0 0 210 297\">{body}</svg>")
    }

    #[test]
    fn pages_have_real_size_and_embedded_fonts() {
        let s = SerializeSettings {
            pretty: true,
            compress_content_streams: false,
            ascii_compatible: true,
            ..Default::default()
        };
        let mut p = Pdf::with("Działka 12/1", fonts(), s).unwrap();
        let text = "<text x=\"20\" y=\"30\" font-family=\"Pikieta Sans\" font-size=\"5\">Zażółć gęślą jaźń 1:500, 12 m²</text>\
                    <text x=\"20\" y=\"40\" font-family=\"Pikieta Mono\" font-size=\"4\">1  5788450.00</text>\
                    <path d=\"M20 50H120\" stroke=\"#000\" stroke-width=\"0.2\"/>";
        p.page(&sheet(text), 210.0, 297.0).unwrap();
        p.page(&sheet(""), 420.0, 297.0).unwrap();
        let out = p.finish().unwrap();
        if let Ok(path) = std::env::var("PIKIETA_PDF") {
            std::fs::write(path, &out).unwrap();
        }
        let raw = String::from_utf8_lossy(&out);
        assert!(raw.starts_with("%PDF-"));
        // A4 to 595,28 × 841,89 punktu.
        assert!(
            raw.contains("595.27") && raw.contains("841.88"),
            "rozmiar A4"
        );
        assert!(raw.contains("1190.55"), "szerokość A3");
        assert!(raw.contains("PikietaSans-Regular") && raw.contains("PikietaMono-Regular"));
    }

    #[test]
    fn bad_input_is_an_error() {
        assert!(Pdf::new("x", Vec::new()).is_err());
        let mut p = Pdf::new("x", fonts()).unwrap();
        assert!(p.page("<svg", 210.0, 297.0).is_err());
        assert!(p.page(&sheet(""), f32::NAN, 297.0).is_err());
        assert!(p.page(&sheet(""), 9000.0, 297.0).is_err());
        assert!(Pdf::new("x", fonts()).unwrap().finish().is_err());
    }
}
