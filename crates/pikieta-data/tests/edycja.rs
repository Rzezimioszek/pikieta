//! Zmiany w warstwie, zapis w miejscu do GeoPackage, wycinki mapy i pliki uszkodzone.

use pikieta_data::model::{Ctl, Value};
use pikieta_data::{open, Input, Table, Window};
use serde_json::Value as Json;

fn data(name: &str) -> String {
    format!("{}/tests/data/pliki/{name}", env!("CARGO_MANIFEST_DIR"))
}

/// Kopia pliku testowego, usuwana na końcu testu.
struct Copy(String);
impl Copy {
    fn of(name: &str) -> Self {
        static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let to = std::env::temp_dir().join(format!("pikieta-{}-{n}-{name}", std::process::id()));
        std::fs::copy(data(name), &to).unwrap();
        Copy(to.display().to_string())
    }
    fn open(&self, table: &str) -> Table {
        open(
            Input::Path(self.0.clone()),
            &[table.into()],
            None,
            &Ctl::NONE,
        )
        .unwrap()
    }
}
impl Drop for Copy {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn get(t: &Table, n: usize, key: &str) -> Value {
    let i = t.classes()[0]
        .fields
        .iter()
        .position(|f| f.name == key)
        .unwrap();
    t.row(n).unwrap().values[i].clone()
}

#[test]
fn edits_are_saved_in_place() {
    let f = Copy::of("obiekty.gpkg");
    let mut t = f.open("obiekty");
    assert!(!t.is_dirty());
    assert_eq!(t.set(0, "numer", "99/9").unwrap(), "99/9");
    assert!(t.set(0, "liczba", "siedem").is_err());
    t.set(1, "opis", "nowy opis").unwrap();
    // Powrót do wartości ze źródła usuwa zmianę; brak wartości i pusty tekst to nie to samo.
    t.set(1, "opis", "").unwrap();
    assert_eq!(get(&t, 1, "opis"), Value::Null);
    t.set(2, "opis", "x").unwrap();
    t.set(2, "opis", "").unwrap();
    assert_eq!(get(&t, 2, "opis"), Value::Text(String::new()));

    // Przesunięcie jednego wierzchołka w innym układzie: reszta zostaje co do bitu.
    let before = t.row(1).unwrap().geom.unwrap();
    let mut g: Json = serde_json::from_str(&t.geometry(1, 2178, false).unwrap()).unwrap();
    let x = g["coordinates"][0][0][1][0].as_f64().unwrap();
    g["coordinates"][0][0][1][0] = Json::from(x + 5.0);
    assert_eq!(t.set_geometry(1, &g.to_string(), 2178).unwrap(), "");
    let after = t.row(1).unwrap().geom.unwrap();
    let list = |g: &pikieta_data::model::Geom| {
        let mut v = Vec::new();
        g.each(&mut |p| v.push([p[0].to_bits(), p[1].to_bits()]));
        v
    };
    let (a, b) = (list(&before), list(&after));
    assert_eq!(a.iter().zip(&b).filter(|(x, y)| x != y).count(), 1);
    assert!(after.multi, "geometria zostaje wieloczęściowa");

    let copy = t.copy(1).unwrap();
    assert_eq!((copy, t.id(copy).as_str()), (3, "nowy1"));
    t.set(copy, "numer", "kopia").unwrap();
    t.delete(2).unwrap();
    assert!(t.is_dirty());
    t.save(&Ctl::NONE).unwrap();
    assert!(!t.is_dirty());

    for t in [&t, &f.open("obiekty")] {
        assert_eq!(t.len(), 3);
        assert_eq!(get(t, 0, "numer"), Value::Text("99/9".into()));
        assert_eq!(get(t, 0, "liczba"), Value::Int(7));
        assert_eq!(list(&t.row(1).unwrap().geom.unwrap()), b);
        assert_eq!(get(t, 2, "numer"), Value::Text("kopia".into()));
        assert_eq!(
            (t.id(2).as_str(), t.find("4"), t.find("3")),
            ("4", Some(2), None)
        );
    }
    // Indeks przestrzenny zmienił się razem z tabelą: GDAL szuka przez niego.
    if let Ok(o) = std::process::Command::new("ogrinfo")
        .args([
            "-q",
            "-sql",
            "SELECT count(*) AS n FROM \"rtree_obiekty_geom\"",
            &f.0,
        ])
        .output()
    {
        let s = String::from_utf8_lossy(&o.stdout).into_owned();
        assert!(
            s.contains("n (Integer) = 3"),
            "{s}{}",
            String::from_utf8_lossy(&o.stderr)
        );
    }
}

#[test]
fn save_refuses_file_changed_by_other_program() {
    let f = Copy::of("obiekty.gpkg");
    let mut t = f.open("obiekty");
    let mut other = f.open("obiekty");
    t.set(0, "numer", "a").unwrap();
    std::thread::sleep(std::time::Duration::from_millis(20));
    other.set(0, "numer", "b").unwrap();
    other.save(&Ctl::NONE).unwrap();
    assert!(t.save(&Ctl::NONE).unwrap_err().contains("zmienił się"));
    assert_eq!(get(&f.open("obiekty"), 0, "numer"), Value::Text("b".into()));
}

/// Przerwany zapis nie zostawia w pliku połowy zmian.
#[test]
fn cancelled_save_leaves_file_untouched() {
    let f = Copy::of("obiekty.gpkg");
    let mut t = f.open("obiekty");
    t.set(0, "numer", "a").unwrap();
    let ctl = Ctl {
        progress: &|_, _, _| {},
        cancelled: &|| true,
    };
    assert_eq!(t.save(&ctl).unwrap_err(), "Przerwano.");
    assert_eq!(get(&t, 0, "numer"), Value::Text("a".into()));
    assert_eq!(
        get(&f.open("obiekty"), 0, "numer"),
        Value::Text("12/1".into())
    );
}

#[test]
fn heights_survive_geometry_edit() {
    let f = Copy::of("linie.gpkg");
    let mut t = f.open("linie");
    let mut g: Json = serde_json::from_str(&t.geometry(0, 0, false).unwrap()).unwrap();
    let c = g["coordinates"].as_array_mut().unwrap();
    c.insert(1, serde_json::json!([500050.0, 5600025.0]));
    assert!(t
        .set_geometry(0, &g.to_string(), 0)
        .unwrap()
        .contains("(1)"));
    t.save(&Ctl::NONE).unwrap();
    let mut z = Vec::new();
    t.row(0).unwrap().geom.unwrap().each(&mut |p| z.push(p[2]));
    assert_eq!(z, [101.5, 101.5, 102.25, 103.0]);
}

#[test]
fn rows_reflect_edits() {
    let f = Copy::of("obiekty.gpkg");
    let mut t = f.open("obiekty");
    let rows =
        |t: &Table, q: &str, s: Option<&str>, d| t.rows("obiekty", q, s, d, &Ctl::NONE).unwrap();
    assert_eq!(rows(&t, "", None, false), [0, 1, 2]);
    assert_eq!(
        rows(&t, "", Some("liczba"), false),
        [1, 0, 2],
        "brak wartości na końcu"
    );
    assert_eq!(rows(&t, "", Some("liczba"), true), [0, 1, 2]);
    assert_eq!(rows(&t, "ŹDŹB", None, false), [2]);
    t.set(0, "liczba", "-10").unwrap();
    let c = t.copy(1).unwrap() as u32;
    t.set(c as usize, "liczba", "-5").unwrap();
    assert_eq!(rows(&t, "", Some("liczba"), false), [0, c, 1, 2]);
    assert_eq!(rows(&t, "-10", None, false), [0]);
    t.delete(1).unwrap();
    assert_eq!(rows(&t, "", Some("liczba"), true), [c, 0, 2]);
}

/// Numery i geometria wycinka; duże obiekty w całości, małe jako prostokąty.
#[test]
fn window_returns_only_visible() {
    let f = Copy::of("obiekty.gpkg");
    let mut t = f.open("obiekty");
    let w = Window {
        bbox: [637150.0, 486900.0, 637600.0, 487200.0],
        res: 1.0,
    };
    let b = t.window(2180, w, &Ctl::NONE).unwrap();
    let u = |i: usize| u32::from_le_bytes(b[i..i + 4].try_into().unwrap()) as usize;
    let (count, ops, coords, flags) = (u(0), u(4), u(8), u(12));
    assert_eq!((count, flags), (1, 1));
    let at = 16 + coords * 8 + ops * 4;
    assert_eq!(u(at), 1);
    let info: Json = serde_json::from_slice(&b[at + 4..]).unwrap();
    assert_eq!(info["label"], serde_json::json!(["12/2"]));
    assert_eq!(info["matched"], 1);
    let e = t.extent(2180, &Ctl::NONE).unwrap().unwrap();
    assert!(
        (e[0] - 637000.0).abs() < 1.0 && (e[2] - 638100.0).abs() < 1.0,
        "{e:?}"
    );
}

/// Warstwa z daleka: uproszczony rysunek pokrywa cały zasięg, a nie tylko początek pliku.
#[test]
fn far_window_covers_whole_extent() {
    let mut text = String::from("wkt;n\n");
    for i in 0..300 {
        for j in 0..300 {
            let (x, y) = (600_000 + i * 10, 400_000 + j * 10);
            text += &format!(
                "\"POLYGON (({x} {y}, {} {y}, {} {}, {x} {y}))\";{i}\n",
                x + 8,
                x + 8,
                y + 8
            );
        }
    }
    let files = vec![("siatka.csv".to_string(), text.into_bytes())];
    let mut t = open(Input::Files(files), &[], Some(2180), &Ctl::NONE).unwrap();
    assert!(t.windowed());
    let w = Window {
        bbox: [599_000.0, 399_000.0, 604_000.0, 404_000.0],
        res: 10.0,
    };
    let b = t.window(2180, w, &Ctl::NONE).unwrap();
    let u = |i: usize| u32::from_le_bytes(b[i..i + 4].try_into().unwrap()) as usize;
    assert!(u(0) > 10_000 && u(0) <= 50_000, "{}", u(0));
    let xs: Vec<f64> = (0..u(8) / 2)
        .map(|k| f64::from_le_bytes(b[16 + k * 16..24 + k * 16].try_into().unwrap()))
        .collect();
    let (min, max) = xs
        .iter()
        .fold((f64::MAX, f64::MIN), |a, x| (a.0.min(*x), a.1.max(*x)));
    assert!(min < 600_050.0 && max > 602_950.0, "{min} {max}");
}

/// Niewiele obiektów o wielu wierzchołkach: też wycinkami, a z daleka bez zbędnych wierzchołków.
#[test]
fn detailed_objects_are_thinned_in_windows() {
    let ring = |cx: f64| {
        let n = 100_000;
        let p = |k: usize| {
            let a = (k % n) as f64 / n as f64 * std::f64::consts::TAU;
            format!(
                "{:.3} {:.3}",
                cx + 1000.0 * a.cos(),
                400_000.0 + 1000.0 * a.sin()
            )
        };
        (0..=n).map(p).collect::<Vec<_>>().join(",")
    };
    let text = |rows: usize| {
        let mut t = String::from("wkt;n\n");
        for i in 0..rows {
            t += &format!(
                "\"POLYGON (({}))\";{i}\n",
                ring(600_000.0 + i as f64 * 2500.0)
            );
        }
        vec![("obreby.csv".to_string(), t.into_bytes())]
    };
    let table = |rows| open(Input::Files(text(rows)), &[], Some(2180), &Ctl::NONE).unwrap();
    assert!(!table(2).windowed());
    let mut t = table(21);
    assert!(t.windowed());
    let mut size = |bbox: [f64; 4], res: f64| {
        let b = t.window(2180, Window { bbox, res }, &Ctl::NONE).unwrap();
        let u = |i: usize| u32::from_le_bytes(b[i..i + 4].try_into().unwrap()) as usize;
        (u(0), u(8) / 2)
    };
    let (n, far) = size([590_000.0, 390_000.0, 660_000.0, 410_000.0], 50.0);
    assert!(n == 21 && far > 21 * 10 && far < 21 * 60, "{n} {far}");
    // Z bliska okrąg jest dalej gładki.
    let (n, near) = size([600_990.0, 399_990.0, 601_010.0, 400_010.0], 0.02);
    assert!(n == 1 && near > 500, "{n} {near}");
}

/// Ucięte i przekłamane pliki dają błąd albo część danych, nigdy przerwanie programu.
#[test]
fn damaged_files_do_not_panic() {
    let mut seed = 7u64;
    let mut next = || {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (seed >> 33) as usize
    };
    for name in [
        "obiekty.gpkg",
        "obiekty.fgb",
        "obiekty.geojson",
        "obiekty.kml",
        "obiekty.csv",
        "obiekty.shp",
        "punkty.gpx",
    ] {
        let good = std::fs::read(data(name)).unwrap();
        let side: Vec<(String, Vec<u8>)> = if name.ends_with(".shp") {
            ["dbf", "shx"]
                .map(|e| {
                    (
                        format!("obiekty.{e}"),
                        std::fs::read(data(&format!("obiekty.{e}"))).unwrap(),
                    )
                })
                .to_vec()
        } else {
            Vec::new()
        };
        for k in 0..60 {
            let mut bad = good.clone();
            if k % 2 == 0 {
                bad.truncate(next() % good.len());
            }
            for _ in 0..k {
                if !bad.is_empty() {
                    let i = next() % bad.len();
                    bad[i] = next() as u8;
                }
            }
            let mut files = side.clone();
            files.push((name.to_string(), bad));
            let r = std::panic::catch_unwind(|| {
                if let Ok(mut t) = open(Input::Files(files), &[], Some(2180), &Ctl::NONE) {
                    let _ = t.index_json();
                    let _ = t.render(2180);
                    let _ = t.extent(2180, &Ctl::NONE);
                }
            });
            assert!(r.is_ok(), "{name}, próba {k}");
        }
    }
}

/// Kopia tabeli z bazy: po zapisie zmian w pliku wiadomo dokładnie, co się zmieniło.
#[test]
fn copy_of_database_table_knows_its_changes() {
    use pikieta_data::origin::{delta, remember, source, Cell};
    let f = Copy::of("obiekty.gpkg");
    let path = f.0.clone();
    assert_eq!(source(&path).unwrap(), None);
    remember(&path, "obiekty", "{\"x\":1}").unwrap();
    assert_eq!(source(&path).unwrap().as_deref(), Some("{\"x\":1}"));
    assert!(delta(&path, "obiekty").unwrap().is_empty());

    let mut t = f.open("obiekty");
    t.set(0, "numer", "99/9").unwrap();
    let mut g: Json = serde_json::from_str(&t.geometry(1, 2178, false).unwrap()).unwrap();
    let x = g["coordinates"][0][0][1][0].as_f64().unwrap();
    g["coordinates"][0][0][1][0] = Json::from(x + 5.0);
    t.set_geometry(1, &g.to_string(), 2178).unwrap();
    let copy = t.copy(1).unwrap();
    t.set(copy, "numer", "kopia").unwrap();
    t.delete(2).unwrap();
    t.save(&Ctl::NONE).unwrap();

    let d = delta(&path, "obiekty").unwrap();
    let columns: Vec<(i64, Vec<&str>)> = d
        .changed
        .iter()
        .map(|(id, c)| (*id, c.iter().map(|c| c.column.as_str()).collect()))
        .collect();
    assert_eq!(columns.len(), 2, "{columns:?}");
    assert_eq!(columns[0], (1, vec!["numer"]));
    assert_eq!((columns[1].0, columns[1].1.len()), (2, 1));
    assert_eq!(d.changed[0].1[0].old, Cell::Text("12/1".into()));
    assert!(matches!(&d.changed[1].1[0].new, Cell::Shape(Some(b)) if b[0] == 1));
    assert_eq!(d.removed.iter().map(|r| r.0).collect::<Vec<_>>(), [3]);
    assert_eq!(d.added.len(), 1);
    assert!(d.added[0].contains(&("numer".into(), Cell::Text("kopia".into()))));
    // Ponowne zapamiętanie zeruje różnice.
    remember(&path, "obiekty", "{}").unwrap();
    assert!(delta(&path, "obiekty").unwrap().is_empty());
}

#[test]
fn downloaded_parts_grow_one_table() {
    use pikieta_formats::model::{Feature, Geom, P};
    let square = |x: f64| -> Vec<P> {
        [(x, 0.0), (x + 10.0, 0.0), (x + 10.0, 10.0), (x, 0.0)]
            .map(|(a, b)| [a + 5e5, b + 5e5, f64::NAN])
            .to_vec()
    };
    let part = |x: f64, many: bool, attrs: &[(&str, &str)]| Feature {
        class: "dzialki".into(),
        geom: Some(Geom::Polygons(if many {
            vec![vec![square(x)], vec![square(x + 20.0)]]
        } else {
            vec![vec![square(x)]]
        })),
        attrs: attrs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect(),
    };
    let first = vec![part(0.0, false, &[("nr", "10"), ("pow", ""), ("ile", "3")])];
    let t = Table::from_features(first, 2180).unwrap();
    let e = pikieta_data::export::export(&t, "gpkg", 2180, &[], "dzialki").unwrap();
    let f = Copy::of("obiekty.gpkg");
    std::fs::write(&f.0, e.bytes).unwrap();
    let add = |l| pikieta_data::gpkg::append(&f.0, "dzialki", l, 2180, &Ctl::NONE).unwrap();
    // Numer z ukośnikiem, powierzchnia dopiero teraz znana, nowe pole i dwie części.
    let more = part(
        100.0,
        true,
        &[
            ("nr", "10/1"),
            ("pow", "0.25"),
            ("ile", "4"),
            ("obreb", "0001"),
        ],
    );
    assert_eq!(add(vec![more]), 1);
    assert_eq!(add(vec![part(200.0, false, &[("nr", "7")])]), 1);

    let mut t = f.open("dzialki");
    assert_eq!(t.classes()[0].source.len(), 3);
    let text = |s: &str| Value::Text(s.into());
    let column = |k: &str| (0..3).map(|n| get(&t, n, k)).collect::<Vec<_>>();
    assert_eq!(column("nr"), [text("10"), text("10/1"), text("7")]);
    assert_eq!(column("pow"), [Value::Null, Value::Real(0.25), Value::Null]);
    assert_eq!(column("ile"), [Value::Int(3), Value::Int(4), Value::Null]);
    assert_eq!(column("obreb"), [Value::Null, text("0001"), Value::Null]);
    let listed = pikieta_data::gpkg::list(&f.0).unwrap();
    assert_eq!(
        (listed[0].count, listed[0].geometry.to_uppercase()),
        (3, "MULTIPOLYGON".into())
    );
    // Indeks przestrzenny obejmuje dopisane obiekty.
    assert_eq!(t.classes()[0].source.bbox(2).unwrap()[0].round(), 500_200.0);
    // Plik dalej da się edytować.
    t.set(2, "nr", "7/1").unwrap();
    t.save(&Ctl::NONE).unwrap();
    // Inny układ niż w pliku: odmowa.
    assert!(pikieta_data::gpkg::append(
        &f.0,
        "dzialki",
        vec![part(0.0, false, &[])],
        2178,
        &Ctl::NONE
    )
    .is_err());
}
