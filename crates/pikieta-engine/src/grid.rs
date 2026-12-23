//! Sterownik rastrów i chmur punktów: opis, kafle mapy, wartości w punktach i operacje.

use pikieta_grid::paint::Paint;
use pikieta_grid::{process, Cloud, Raster, SparseFile, Tile};
use serde_json::json;

use crate::gml::with_notes;
use crate::{Args, Reply};

/// Rozszerzenia chmur punktów; pozostałe pliki tego sterownika to rastry.
fn is_cloud(name: &str) -> bool {
    let e = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    matches!(e.as_str(), "las" | "laz" | "ply" | "e57")
}

pub(crate) enum Grid {
    Raster(Box<Raster>),
    Cloud(Box<Cloud>),
}

/// Skąd czytać plik.
pub(crate) enum Origin {
    #[cfg(not(target_family = "wasm"))]
    Path(String),
    Bytes(Vec<u8>),
    Sparse(SparseFile),
}

fn made(m: process::Made) -> Reply {
    Reply::Bytes(with_notes(m.bytes, &[m.ext.into()]))
}

impl Grid {
    pub(crate) fn open(name: &str, from: Origin, epsg: Option<u32>) -> Result<Self, String> {
        if is_cloud(name) {
            let c = match from {
                #[cfg(not(target_family = "wasm"))]
                Origin::Path(p) => Cloud::open_path(&p, epsg),
                Origin::Bytes(b) => Cloud::open_bytes(b, name, epsg),
                Origin::Sparse(f) => Cloud::open_sparse(f, name, epsg),
            }?;
            return Ok(Grid::Cloud(Box::new(c)));
        }
        let r = match from {
            #[cfg(not(target_family = "wasm"))]
            Origin::Path(p) => Raster::open_path(&p, epsg),
            Origin::Bytes(b) => Raster::open_bytes(b, name, epsg),
            Origin::Sparse(f) => Raster::open_sparse(f, epsg),
        }?;
        Ok(Grid::Raster(Box::new(r)))
    }

    pub(crate) fn run(&mut self, op: &str, a: &Args) -> Result<Reply, String> {
        let tile = || -> Result<Tile, String> {
            let b: Vec<f64> = a.reals("bbox");
            Ok(Tile {
                epsg: a.epsg(),
                bbox: b.try_into().map_err(|_| "brak argumentu bbox")?,
                width: a.num("width")?,
                height: a.num("height")?,
            })
        };
        let style = &a.0["style"];
        match (op, self) {
            ("info", Grid::Raster(r)) => {
                let mut v = r.info();
                v["kind"] = json!("raster");
                Reply::json(v)
            }
            ("info", Grid::Cloud(c)) => {
                let mut v = c.info();
                v["kind"] = json!("cloud");
                Reply::json(v)
            }
            ("paint", Grid::Raster(r)) => Reply::json(r.default_paint()?),
            ("stats", Grid::Raster(r)) => {
                let s = r.stats(a.num("band")?)?;
                Reply::json(json!({
                    "min": s.min, "max": s.max, "low": s.low, "high": s.high, "exact": s.exact
                }))
            }
            ("tile", Grid::Raster(r)) => {
                let t = r.tile(tile()?, &Paint::read(style))?;
                Ok(Reply::Bytes(t.unwrap_or_default()))
            }
            ("tile", Grid::Cloud(c)) => {
                Ok(Reply::Bytes(c.tile(tile()?, style)?.unwrap_or_default()))
            }
            ("setEpsg", Grid::Raster(r)) => {
                r.set_epsg(a.epsg())?;
                Reply::json(json!(null))
            }
            ("setEpsg", Grid::Cloud(c)) => {
                c.set_epsg(a.epsg())?;
                Reply::json(json!(null))
            }
            ("values", Grid::Raster(r)) => {
                let xy = a.reals("points");
                let points: Vec<[f64; 2]> = xy.as_chunks::<2>().0.to_vec();
                let v = r.values(a.num("band")?, &points, a.epsg())?;
                Ok(Reply::Bytes(
                    v.iter().flat_map(|x| x.to_le_bytes()).collect(),
                ))
            }
            ("points", Grid::Cloud(c)) => {
                let b: Vec<f64> = a.reals("bbox");
                let b = b.try_into().map_err(|_| "brak argumentu bbox")?;
                let (xyz, rgb) = c.points(a.epsg(), b, a.num("max")?, style)?;
                let mut out: Vec<u8> = (rgb.len() as u64 / 3).to_le_bytes().to_vec();
                out.extend(xyz.iter().flat_map(|v| v.to_le_bytes()));
                out.extend(rgb);
                Ok(Reply::Bytes(out))
            }
            ("process", Grid::Raster(r)) => {
                process::one(r, a.text("op")?, &a.0["args"], a.0["out"].as_str()).map(made)
            }
            ("process", Grid::Cloud(c)) => {
                process::from_cloud(c, &a.0["args"], a.0["out"].as_str()).map(made)
            }
            (other, _) => Err(format!("nieznane polecenie {other}")),
        }
    }
}

/// Operacja na kilku rastrach (kalkulator, mozaika).
pub(crate) fn many(list: &mut [&mut Grid], op: &str, a: &Args) -> Result<Reply, String> {
    let mut rasters: Vec<&mut Raster> = Vec::new();
    for g in list {
        match g {
            Grid::Raster(r) => rasters.push(r),
            Grid::Cloud(_) => return Err("Ta operacja działa tylko na rastrach.".into()),
        }
    }
    process::many(&mut rasters, op, &a.0["args"], a.0["out"].as_str()).map(made)
}
