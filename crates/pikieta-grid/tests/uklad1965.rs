//! Raster i siatka korekt układu 1965. Osobny plik, bo siatka jest wspólna dla procesu.

use pikieta_geo::pl1965::{sample, set_grid, Frame};
use pikieta_geo::{Crs, Transform};
use pikieta_grid::{process, Raster};
use serde_json::json;

#[test]
fn raster_uses_correction_grid() {
    let path = format!("{}/tests/data/teren.tif", env!("CARGO_MANIFEST_DIR"));
    let mut r = Raster::open_path(&path, None).unwrap();
    let (e, n) = (637_302.0, 486_798.0);
    let at = |r: &mut Raster, p: (f64, f64), epsg| r.values(1, &[[p.0, p.1]], epsg).unwrap()[0];
    let to = || Transform::new(&Crs::epsg(2180).unwrap(), &Crs::epsg(3120).unwrap()).unwrap();
    let plain = to().point(e, n).unwrap();

    set_grid(Some((&sample(), Frame::Etrf2000)), true).unwrap();
    let exact = to().point(e, n).unwrap();
    let moved = (exact.0 - plain.0).hypot(exact.1 - plain.1);
    assert!(moved > 0.1, "{moved}");
    // Wartość odczytana we współrzędnych układu 1965 jest z tego samego miejsca.
    let here = at(&mut r, (e, n), 2180);
    let same = at(&mut r, exact, 3120);
    let off = at(&mut r, plain, 3120);
    assert!((here - same).abs() < 2e-3, "{here} {same}");
    assert!((here - off).abs() > 1e-2, "{here} {off}");
    // Przeliczony plik ma kod układu, a nie własną definicję z siatką.
    let made = process::one(
        &mut r,
        "warp",
        &json!({ "epsg": 3120, "resampling": "bilinear" }),
        None,
    )
    .unwrap();
    let mut w = Raster::open_bytes(made.bytes, "wynik.tif", None).unwrap();
    assert_eq!(w.epsg(), Some(3120));
    let v = at(&mut w, exact, 3120);
    assert!((here - v).abs() < 0.05, "{here} {v}");
    set_grid(None, true).unwrap();
}
