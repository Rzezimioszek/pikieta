//! Mapa cieplna: gęstość punktów z jądrem czwartego stopnia (jak w QGIS), w sztukach albo wadze na hektar.

use pikieta_grid::process;
use pikieta_grid::raster::fits;
use terrio::raster::{CrsInfo, DataType, Raster as Pixels, RasterConfig, RasterData};
use terrio::RasterDataset;

use crate::{join, Run, CANCELLED};

const NODATA: f64 = -9999.0;

pub fn density(r: &mut Run) -> Result<process::Made, String> {
    let l = r.layer("warstwa")?;
    let (reach, cell) = (r.number("promien"), r.number("komorka"));
    if reach <= 0.0 || cell <= 0.0 {
        return Err("Promień i komórka muszą być większe od zera.".into());
    }
    let weight = if r.text("pole").is_empty() {
        vec![Some(1.0); l.features.len()]
    } else {
        join::numbers(&l, r.field(&l, "pole")?)
    };
    let lost = weight.iter().filter(|w| w.is_none()).count();
    if lost > 0 {
        r.note(format!("Obiekty bez liczby w polu, pominięte: {lost}"));
    }
    let mut points: Vec<[f64; 3]> = Vec::new();
    let mut b = [
        f64::INFINITY,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NEG_INFINITY,
    ];
    for (f, w) in l.features.iter().zip(weight) {
        let Some(w) = w else { continue };
        for c in f.geometry.iter().flat_map(|g| g.all_coords()) {
            points.push([c.x, c.y, w]);
            b = [b[0].min(c.x), b[1].min(c.y), b[2].max(c.x), b[3].max(c.y)];
        }
    }
    if points.is_empty() {
        return Err("Warstwa nie ma punktów do policzenia.".into());
    }
    let (x0, y0) = (
        ((b[0] - reach) / cell).floor(),
        ((b[1] - reach) / cell).floor(),
    );
    let (cols, rows) = (
        ((b[2] + reach) / cell).ceil() - x0,
        ((b[3] + reach) / cell).ceil() - y0,
    );
    if cols * rows > 1e9 {
        return Err("Komórka jest za mała dla tego obszaru. Zwiększ ją.".into());
    }
    let (cols, rows) = (cols as usize, rows as usize);
    fits(cols, rows, 1)?;
    let mut sum = vec![0f32; cols * rows];
    // Całka jądra po kole to 1, więc suma rastra razy powierzchnia komórki daje liczbę punktów.
    let k = 3.0 / (std::f64::consts::PI * reach * reach) * 10_000.0;
    let span = (reach / cell).ceil() as isize;
    for (n, [x, y, w]) in points.iter().enumerate() {
        if n % 4096 == 0 && (r.stop)() {
            return Err(CANCELLED.into());
        }
        let (px, py) = (x / cell - x0, y / cell - y0);
        for j in -span..=span {
            for i in -span..=span {
                let (c, q) = (px.floor() as isize + i, py.floor() as isize + j);
                if c < 0 || q < 0 || c >= cols as isize || q >= rows as isize {
                    continue;
                }
                let d =
                    ((c as f64 + 0.5 - px).powi(2) + (q as f64 + 0.5 - py).powi(2)) * cell * cell
                        / (reach * reach);
                if d < 1.0 {
                    let at = (rows - 1 - q as usize) * cols + c as usize;
                    sum[at] += (k * w * (1.0 - d).powi(2)) as f32;
                }
            }
        }
    }
    let data = sum
        .into_iter()
        .map(|v| if v == 0.0 { NODATA as f32 } else { v })
        .collect();
    let cfg = RasterConfig {
        cols,
        rows,
        bands: 1,
        x_min: x0 * cell,
        y_min: y0 * cell,
        cell_size: cell,
        nodata: NODATA,
        data_type: DataType::F32,
        crs: CrsInfo::from_epsg(r.epsg),
        ..Default::default()
    };
    let px = Pixels::from_data_native(cfg, RasterData::F32(data)).map_err(|e| e.to_string())?;
    process::finish(&RasterDataset::new(px, true), r.out)
}
