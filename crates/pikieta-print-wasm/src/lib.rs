//! Zapis wydruków do PDF w przeglądarce i w oknie aplikacji.

use js_sys::{Array, Uint8Array};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct PdfWriter(Option<pikieta_print::Pdf>);

fn err(e: impl AsRef<str>) -> JsError {
    JsError::new(e.as_ref())
}

#[wasm_bindgen]
impl PdfWriter {
    #[wasm_bindgen(constructor)]
    pub fn new(title: &str, fonts: Array) -> Result<PdfWriter, JsError> {
        let fonts = fonts.iter().map(|f| Uint8Array::new(&f).to_vec()).collect();
        Ok(PdfWriter(Some(
            pikieta_print::Pdf::new(title, fonts).map_err(err)?,
        )))
    }

    /// Strona `width` × `height` milimetrów.
    pub fn page(&mut self, svg: &str, width: f32, height: f32) -> Result<(), JsError> {
        let doc = self.0.as_mut().ok_or_else(|| err("dokument zamknięty"))?;
        doc.page(svg, width, height).map_err(err)
    }

    pub fn finish(&mut self) -> Result<Vec<u8>, JsError> {
        let doc = self.0.take().ok_or_else(|| err("dokument zamknięty"))?;
        doc.finish().map_err(err)
    }
}
