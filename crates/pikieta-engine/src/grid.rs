//! Sterownik rastrów, chmur punktów i modeli 3D: opis, kafle mapy, wartości w punktach i operacje.

use pikieta_grid::evr_write::save_evr;
use pikieta_grid::paint::Paint;
use pikieta_grid::scan::is_world;
use pikieta_grid::{
    cloud_ops, mbtiles, model::is_model, process, Cloud, Evr, Model, Raster, Scan, SparseFile, Tile,
};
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
    Model(Box<Model>),
    /// Ortofotomapa EWMAPY.
    Evr(Box<Evr>),
    /// Skan bez georeferencji.
    Scan(Box<Scan>),
}

/// Skąd czytać plik.
pub(crate) enum Origin {
    #[cfg(not(target_family = "wasm"))]
    Path(String),
    Bytes(Vec<u8>),
    /// Kilka plików: model z materiałami i teksturami.
    Files(Vec<(String, Vec<u8>)>),
    Sparse(SparseFile),
}

const MANY: &str = "Kilka plików naraz można otworzyć tylko jako model 3D.";

/// Początek pliku: PLY bywa chmurą albo modelem i rozstrzyga o tym nagłówek.
fn head(from: &Origin) -> Vec<u8> {
    const N: usize = 65536;
    match from {
        #[cfg(not(target_family = "wasm"))]
        Origin::Path(p) => {
            use std::io::Read;
            let mut out = Vec::new();
            // Błąd odczytu zgłosi otwieranie pliku.
            let _ = std::fs::File::open(p).and_then(|f| f.take(N as u64).read_to_end(&mut out));
            out
        }
        Origin::Bytes(b) => b[..b.len().min(N)].to_vec(),
        Origin::Files(f) => f
            .iter()
            .find(|(n, b)| is_model(n, b))
            .or_else(|| f.first())
            .map(|(_, b)| b[..b.len().min(N)].to_vec())
            .unwrap_or_default(),
        Origin::Sparse(f) => f
            .read_exact_at(0, N.min(f.len() as usize))
            .unwrap_or_default(),
    }
}

fn made(m: process::Made) -> Reply {
    let mut head = vec![m.ext.to_string()];
    head.extend(m.notes);
    Reply::Bytes(with_notes(m.bytes, &head))
}

fn tiles_options(a: &Args) -> mbtiles::Options {
    let x = &a.0["args"];
    mbtiles::Options {
        name: x["name"].as_str().unwrap_or("mapa").into(),
        zoom: x["zoom"].as_u64().map(|z| z.min(22) as u8),
        jpeg: x["jpeg"].as_bool().unwrap_or(true),
        quality: 85,
    }
}

impl Grid {
    /// Skan do kalibracji: obraz czytany w pikselach, także gdy plik ma georeferencję.
    pub(crate) fn open_scan(name: &str, from: Origin) -> Result<Self, String> {
        let s = match from {
            #[cfg(not(target_family = "wasm"))]
            Origin::Path(p) => Scan::open_path(&p),
            Origin::Bytes(b) => Scan::open_bytes(b, name),
            Origin::Files(mut f) if f.len() == 1 => Scan::open_bytes(f.remove(0).1, name),
            Origin::Files(_) => Err("Kalibracja przyjmuje jeden skan naraz.".into()),
            Origin::Sparse(f) => {
                pikieta_grid::fetch_all(&f)?;
                let b = f
                    .read_exact_at(0, f.len() as usize)
                    .map_err(|e| e.to_string())?;
                Scan::open_bytes(b, name)
            }
        }?;
        Ok(Grid::Scan(Box::new(s)))
    }

    pub(crate) fn open(name: &str, from: Origin, epsg: Option<u32>) -> Result<Self, String> {
        if is_model(name, &head(&from)) {
            let m = match from {
                #[cfg(not(target_family = "wasm"))]
                Origin::Path(p) => Model::open_path(&p, epsg),
                Origin::Bytes(b) => Model::open_files(vec![(name.into(), b)], epsg),
                Origin::Files(f) => Model::open_files(f, epsg),
                Origin::Sparse(f) => {
                    let n = f.len();
                    let b = f.read_exact_at(0, n as usize).map_err(|e| e.to_string())?;
                    Model::open_files(vec![(name.into(), b)], epsg)
                }
            }?;
            return Ok(Grid::Model(Box::new(m)));
        }
        let from = match from {
            Origin::Files(mut f) if f.len() == 1 => Origin::Bytes(f.remove(0).1),
            f => f,
        };
        if name.to_ascii_lowercase().ends_with(".evr") {
            let e = match from {
                #[cfg(not(target_family = "wasm"))]
                Origin::Path(p) => Evr::open_path(&p, epsg),
                Origin::Bytes(b) => Evr::open_bytes(b, epsg),
                Origin::Files(_) => Err(MANY.into()),
                Origin::Sparse(f) => Evr::open_sparse(f, epsg),
            }?;
            return Ok(Grid::Evr(Box::new(e)));
        }
        if is_cloud(name) {
            let c = match from {
                #[cfg(not(target_family = "wasm"))]
                Origin::Path(p) => Cloud::open_path(&p, epsg),
                Origin::Bytes(b) => Cloud::open_bytes(b, name, epsg),
                Origin::Files(_) => Err(MANY.into()),
                Origin::Sparse(f) => Cloud::open_sparse(f, name, epsg),
            }?;
            return Ok(Grid::Cloud(Box::new(c)));
        }
        // Obraz z plikiem WLD wybranym obok (w przeglądarce).
        if let Origin::Files(f) = &from {
            let world = f.iter().find(|(n, _)| is_world(n));
            if let (Some((_, text)), 2) = (world, f.len()) {
                let text = String::from_utf8_lossy(text);
                let (n, b) = f.iter().find(|(n, _)| !is_world(n)).ok_or(MANY)?;
                let r = Raster::open_with_world(b.clone(), n, &text, epsg)?;
                return Ok(Grid::Raster(Box::new(r)));
            }
        }
        let r = match from {
            #[cfg(not(target_family = "wasm"))]
            Origin::Path(p) => Raster::open_path(&p, epsg),
            Origin::Bytes(b) => Raster::open_bytes(b, name, epsg),
            Origin::Files(_) => Err(MANY.into()),
            Origin::Sparse(f) => Raster::open_sparse(f, name, epsg),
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
            ("info", Grid::Model(m)) => {
                let mut v = m.info();
                v["kind"] = json!("model");
                Reply::json(v)
            }
            ("info", Grid::Scan(s)) => Reply::json(s.info()),
            ("tile", Grid::Scan(s)) => Ok(Reply::Bytes(s.tile(&tile()?)?.unwrap_or_default())),
            ("process", Grid::Scan(s)) if a.0["op"] == "georef" => {
                s.warp(&a.0["args"], a.0["out"].as_str()).map(made)
            }
            ("info", Grid::Evr(e)) => Reply::json(e.info()),
            ("paint", Grid::Evr(_)) => Reply::json(
                json!({ "mode": "rgb", "bands": [1, 2, 3], "range": [[0, 255], [0, 255], [0, 255]] }),
            ),
            ("stats", Grid::Evr(_)) => {
                Reply::json(json!({ "min": 0, "max": 255, "low": 0, "high": 255, "exact": false }))
            }
            ("tile", Grid::Evr(e)) => Ok(Reply::Bytes(e.tile(tile()?)?.unwrap_or_default())),
            ("setEpsg", Grid::Evr(e)) => {
                e.set_epsg(a.epsg())?;
                Reply::json(json!(null))
            }
            ("values", Grid::Evr(e)) => {
                let xy = a.reals("points");
                let v = e.values(a.num("band")?, xy.as_chunks::<2>().0, a.epsg())?;
                Ok(Reply::Bytes(
                    v.iter().flat_map(|x| x.to_le_bytes()).collect(),
                ))
            }
            ("process", Grid::Evr(e)) if a.0["op"] == "tif" => {
                e.save_tif(a.0["out"].as_str()).map(made)
            }
            ("process", Grid::Evr(e)) if a.0["op"] == "mbtiles" => {
                let s = mbtiles::Source {
                    extent: e.extent(),
                    crs: e.crs().clone(),
                    cell: e.pixel(),
                    draw: &mut |t| e.tile(t),
                };
                mbtiles::save_mbtiles(s, &tiles_options(a), a.0["out"].as_str()).map(made)
            }
            ("process", Grid::Evr(_)) => Err(
                "Tej operacji nie da się wykonać na pliku EVR. Zapisz go najpierw jako GeoTIFF."
                    .into(),
            ),
            ("place", Grid::Model(m)) => {
                m.set_place(&a.0["place"])?;
                Reply::json(json!(null))
            }
            ("place", Grid::Cloud(c)) => {
                c.set_place(&a.0["place"])?;
                Reply::json(json!(null))
            }
            ("pick", g @ (Grid::Cloud(_) | Grid::Model(_))) => {
                let at: Vec<f64> = a.reals("at");
                let at = at.try_into().map_err(|_| "brak argumentu at")?;
                let h = a.0["h"].as_f64();
                Reply::json(json!(match g {
                    Grid::Cloud(c) => {
                        let radius = a.0["radius"].as_f64().unwrap_or(0.5);
                        c.pick(at, h, radius, a.epsg())?
                    }
                    Grid::Model(m) => m.pick(at, h, a.epsg())?,
                    Grid::Raster(_) | Grid::Evr(_) | Grid::Scan(_) => None,
                }))
            }
            ("scene", Grid::Model(m)) => {
                let (head, bytes) = m.scene(a.epsg())?;
                let head = head.to_string();
                let mut out = Vec::with_capacity(4 + head.len() + bytes.len());
                out.extend((head.len() as u32).to_le_bytes());
                out.extend(head.as_bytes());
                out.extend(bytes);
                Ok(Reply::Bytes(out))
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
            ("tile", Grid::Model(m)) => Ok(Reply::Bytes(m.tile(tile()?)?.unwrap_or_default())),
            ("setEpsg", Grid::Model(m)) => {
                m.set_epsg(a.epsg())?;
                Reply::json(json!(null))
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
            ("values", Grid::Model(m)) => {
                let xy = a.reals("points");
                let v = m.values(xy.as_chunks::<2>().0, a.epsg())?;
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
            ("process", Grid::Raster(r)) if a.0["op"] == "evr" => {
                let x = &a.0["args"];
                let time = x["time"].as_u64().unwrap_or(0) as u32;
                let name = x["name"].as_str().unwrap_or("");
                save_evr(
                    r,
                    &Paint::read(&x["style"]),
                    name,
                    time,
                    a.0["out"].as_str(),
                )
                .map(made)
            }
            // Mapa tak jak na ekranie: w barwach stylu warstwy.
            ("process", Grid::Raster(r)) if a.0["op"] == "mbtiles" => {
                let paint = Paint::read(&a.0["args"]["style"]);
                let cell = r.cell();
                let s = mbtiles::Source {
                    extent: r.extent(),
                    crs: r.crs().clone(),
                    cell: cell[0].min(cell[1]),
                    draw: &mut |t| r.tile(t, &paint),
                };
                mbtiles::save_mbtiles(s, &tiles_options(a), a.0["out"].as_str()).map(made)
            }
            ("process", Grid::Raster(r)) => {
                process::one(r, a.text("op")?, &a.0["args"], a.0["out"].as_str()).map(made)
            }
            ("process", Grid::Cloud(c)) if a.0["op"] == "save" => {
                process::save_cloud(c, a.0["out"].as_str()).map(made)
            }
            ("process", Grid::Cloud(c))
                if matches!(a.text("op")?, "ground" | "noise" | "above") =>
            {
                cloud_ops::one(c, a.text("op")?, &a.0["args"], a.0["out"].as_str()).map(made)
            }
            ("process", Grid::Cloud(c)) => {
                process::from_cloud(c, &a.0["args"], a.0["out"].as_str()).map(made)
            }
            ("process", Grid::Model(m)) => {
                process::from_model(m, a.text("op")?, &a.0["args"], a.0["out"].as_str()).map(made)
            }
            (other, _) => Err(format!("nieznane polecenie {other}")),
        }
    }
}

/// Operacja na kilku rastrach (kalkulator, mozaika).
pub(crate) fn many(list: &mut [&mut Grid], op: &str, a: &Args) -> Result<Reply, String> {
    if op == "change" {
        let [Grid::Cloud(old), Grid::Cloud(new)] = list else {
            return Err("Porównanie potrzebuje dwóch chmur punktów.".into());
        };
        return cloud_ops::change(old, new, &a.0["args"], a.0["out"].as_str()).map(made);
    }
    let mut rasters: Vec<&mut Raster> = Vec::new();
    for g in list {
        match g {
            Grid::Raster(r) => rasters.push(r),
            Grid::Cloud(_) | Grid::Model(_) | Grid::Evr(_) | Grid::Scan(_) => {
                return Err("Ta operacja działa tylko na rastrach.".into())
            }
        }
    }
    process::many(&mut rasters, op, &a.0["args"], a.0["out"].as_str()).map(made)
}
