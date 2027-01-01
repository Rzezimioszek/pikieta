//! Warstwy wektorowe bez względu na format: otwarcie, wycinki dla mapy, tabela, zmiany i zapis.
//!
//! Jedyny crate, który zna `terrio`: reszta programu używa typów stąd.

mod curves;
pub mod export;
#[cfg(feature = "gpkg")]
pub mod gpkg;
pub mod model;
#[cfg(feature = "gpkg")]
pub mod origin;
pub mod read;
pub mod solid;
pub mod source;
pub mod table;

pub use model::Ctl;
pub use read::Input;
pub use table::{Drawn, Table, Window};

/// Podłącza bazę układów do crate'ów, które same znają tylko układy polskie (GML, zapis formatów).
pub fn connect_crs() {
    use pikieta_geo::{Crs, Transform};
    pikieta_crs::set_external(pikieta_crs::External {
        between: |from, to| {
            let t = Transform::new(&Crs::epsg(from).ok()?, &Crs::epsg(to).ok()?).ok()?;
            // Punkt spoza zakresu układu nie ma położenia: NaN zamiast przypadkowej liczby.
            Some(Box::new(move |p| {
                t.point(p[1], p[0]).map_or([f64::NAN; 2], |(x, y)| [y, x])
            }))
        },
        north_first: |c| Crs::epsg(c).ok().map(|c| c.north_first()),
    });
}

/// Czy układ jest płaski, w metrach; `None` dla nieznanego kodu.
pub fn is_planar(epsg: u32) -> Option<bool> {
    Some(pikieta_geo::Crs::epsg(epsg).ok()?.is_planar())
}

/// Warstwa w pliku, do wyboru przed otwarciem.
#[derive(Debug, Clone, PartialEq)]
pub struct Listed {
    pub name: String,
    pub count: usize,
    pub geometry: String,
    pub epsg: u32,
}

/// Warstwy pliku; pusta lista, gdy formatu nie wybiera się warstwami.
pub fn list(input: &Input) -> Result<Vec<Listed>, String> {
    match input {
        #[cfg(feature = "gpkg")]
        Input::Path(p) if read::extension(p) == "gpkg" => gpkg::list(p),
        Input::Files(f) if f.len() == 1 && read::extension(&f[0].0) == "gpkg" => {
            read::list_bytes(&f[0].0, &f[0].1)
        }
        _ => Ok(Vec::new()),
    }
}

/// Otwiera plik. `only` wybiera warstwy (puste: wszystkie), `fallback` to układ przyjęty dla pliku bez
/// opisu układu.
pub fn open(
    input: Input,
    only: &[String],
    fallback: Option<u32>,
    ctl: &Ctl,
) -> Result<Table, String> {
    (ctl.progress)(0, 0, "Czytanie pliku");
    #[cfg(feature = "gpkg")]
    if let (Input::Path(p), [table]) = (&input, only) {
        if read::extension(p) == "gpkg" {
            if let Some(loaded) = gpkg::open(p, table, ctl)? {
                return Table::new(loaded, fallback);
            }
        }
    }
    Table::new(read::read(input, only)?, fallback)
}
