//! Silnik dla wątku roboczego przeglądarki. Ten sam interfejs ma moduł startowy (sam GML) i moduł danych.

use js_sys::{Array, Function, JsString, Uint8Array};
use serde_json::Value;
use std::sync::atomic::AtomicBool;
use wasm_bindgen::prelude::*;

use crate::{Engine, Job, Reply};

#[wasm_bindgen]
#[derive(Default)]
pub struct LayerEngine(Engine);

/// Zadanie z postępem zgłaszanym funkcji JS (wykonane, wszystkie, etap). Wątek WASM nie odbiera w trakcie
/// pracy żadnych wiadomości, więc przerwać go można tylko między poleceniami.
fn with_job<T>(progress: Option<Function>, f: impl FnOnce(&Job) -> T) -> T {
    let never = AtomicBool::new(false);
    f(&Job {
        progress: &|done, total, stage| {
            if let Some(p) = &progress {
                let _ = p.call3(
                    &JsValue::NULL,
                    &(done as f64).into(),
                    &(total as f64).into(),
                    &stage.into(),
                );
            }
        },
        cancelled: &never,
    })
}

fn json(text: &str) -> Result<Value, JsError> {
    serde_json::from_str(text).map_err(|e| JsError::new(&e.to_string()))
}

#[wasm_bindgen]
impl LayerEngine {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    /// Otwiera GML z tekstu; zwraca numer dokumentu.
    pub fn open_text(&self, text: &str) -> Result<String, JsError> {
        self.0.open_text(text).map_err(|e| JsError::new(&e))
    }

    /// Otwiera pliki: `names` i `files` (tablice bajtów) w tej samej kolejności.
    pub fn open_files(
        &self,
        names: Vec<String>,
        files: Array,
        options: &str,
        progress: Option<Function>,
    ) -> Result<String, JsError> {
        let files = names
            .into_iter()
            .zip(files.iter().map(|b| Uint8Array::new(&b).to_vec()))
            .collect();
        let options = json(options)?;
        with_job(progress, |j| self.0.open_files(files, &options, j)).map_err(|e| JsError::new(&e))
    }

    /// Warstwy pliku do wyboru (JSON).
    #[cfg(feature = "tables")]
    pub fn list(&self, name: String, bytes: Vec<u8>) -> Result<String, JsError> {
        Engine::list(&pikieta_data::Input::Files(vec![(name, bytes)])).map_err(|e| JsError::new(&e))
    }

    /// Polecenie; zwraca tekst JSON albo bajty.
    pub fn call(
        &self,
        id: &str,
        op: &str,
        args: &str,
        progress: Option<Function>,
    ) -> Result<JsValue, JsError> {
        let args = json(args)?;
        match with_job(progress, |j| self.0.call(id, op, &args, j)).map_err(|e| JsError::new(&e))? {
            Reply::Json(s) => Ok(JsString::from(s).into()),
            Reply::Bytes(b) => Ok(Uint8Array::from(b.as_slice()).into()),
        }
    }

    pub fn close(&self, id: &str) {
        self.0.close(id);
    }
}
