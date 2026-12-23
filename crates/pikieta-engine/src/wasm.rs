//! Silnik dla wątku roboczego przeglądarki. Ten sam interfejs ma moduł startowy (sam GML) i moduł danych.

use js_sys::{Array, Function, JsString, Uint8Array};
use serde_json::Value;
use std::sync::atomic::AtomicBool;
use wasm_bindgen::prelude::*;

use crate::{Engine, Job, Reply};

/// Siatka korekt układu 1965 dla tego modułu; bez bajtów wyłącza ją.
#[cfg(any(feature = "tables", feature = "rasters"))]
#[wasm_bindgen]
pub fn set_correction(bytes: Option<Vec<u8>>, etrf89: bool) -> Result<(), JsError> {
    crate::set_correction(bytes.as_deref(), etrf89).map_err(|e| JsError::new(&e))
}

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

/// Rastry i chmury punktów w osobnym module. Pliki czyta się kawałkami: gdy polecenie zawiedzie, a
/// `missing` nie jest puste, trzeba dostarczyć brakujące zakresy i powtórzyć polecenie.
#[cfg(feature = "rasters")]
#[wasm_bindgen]
#[derive(Default)]
pub struct GridEngine(Engine);

#[cfg(feature = "rasters")]
#[wasm_bindgen]
impl GridEngine {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn open_bytes(&self, name: &str, bytes: Vec<u8>, options: &str) -> Result<String, JsError> {
        self.0
            .open_grid_bytes(name, bytes, &json(options)?)
            .map_err(|e| JsError::new(&e))
    }

    /// Model 3D z plikami towarzyszącymi; pierwszy plik jest główny.
    pub fn open_files(
        &self,
        names: Vec<String>,
        files: Array,
        options: &str,
    ) -> Result<String, JsError> {
        let main = names.first().cloned().unwrap_or_default();
        let files = names
            .into_iter()
            .zip(files.iter().map(|b| Uint8Array::new(&b).to_vec()))
            .collect();
        self.0
            .open_grid_files(&main, files, &json(options)?)
            .map_err(|e| JsError::new(&e))
    }

    pub fn sparse_new(&self, len: f64) -> Result<String, JsError> {
        self.0.sparse_new(len as u64).map_err(|e| JsError::new(&e))
    }

    /// Brakujące zakresy: początek i długość na przemian.
    pub fn sparse_missing(&self, key: &str) -> Result<Vec<f64>, JsError> {
        let m = self.0.sparse_missing(key).map_err(|e| JsError::new(&e))?;
        Ok(m.into_iter()
            .flat_map(|(a, n)| [a as f64, n as f64])
            .collect())
    }

    pub fn sparse_insert(&self, key: &str, offset: f64, bytes: &[u8]) -> Result<(), JsError> {
        self.0
            .sparse_insert(key, offset as u64, bytes)
            .map_err(|e| JsError::new(&e))
    }

    pub fn sparse_close(&self, key: &str) {
        self.0.sparse_close(key);
    }

    pub fn open_sparse(&self, key: &str, name: &str, options: &str) -> Result<String, JsError> {
        self.0
            .open_grid_sparse(key, name, &json(options)?)
            .map_err(|e| JsError::new(&e))
    }

    pub fn call(&self, id: &str, op: &str, args: &str) -> Result<JsValue, JsError> {
        reply(self.0.call_grid(id, op, &json(args)?))
    }

    pub fn call_many(&self, ids: Vec<String>, op: &str, args: &str) -> Result<JsValue, JsError> {
        reply(self.0.call_grids(&ids, op, &json(args)?))
    }

    /// Narzędzie analizy; `files` to warstwy (FlatGeobuf) w kolejności z `args`.
    pub fn tool(&self, name: &str, args: &str, files: Array) -> Result<JsValue, JsError> {
        let files = files.iter().map(|b| Uint8Array::new(&b).to_vec()).collect();
        reply(self.0.tool(name, &json(args)?, files, &Job::NONE))
    }

    pub fn close(&self, id: &str) {
        self.0.close(id);
    }
}

#[cfg(feature = "rasters")]
fn reply(r: Result<Reply, String>) -> Result<JsValue, JsError> {
    match r.map_err(|e| JsError::new(&e))? {
        Reply::Json(s) => Ok(JsString::from(s).into()),
        Reply::Bytes(b) => Ok(Uint8Array::from(b.as_slice()).into()),
    }
}
