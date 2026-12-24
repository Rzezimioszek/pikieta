//! Rysunki DWG jako warstwy: plik z testów aplikacji (działki z `dzialki.dxf` zapisane jako DWG).

use pikieta_data::model::Ctl;
use pikieta_data::{open, Input};

fn fixture() -> Vec<u8> {
    std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../app/tests/data/formats/dzialki.dwg"
    ))
    .unwrap()
}

#[test]
fn dwg_same_as_dxf() {
    let mut dwg = open(
        Input::Files(vec![("dzialki.dwg".into(), fixture())]),
        &[],
        Some(2178),
        &Ctl::NONE,
    )
    .unwrap();
    let dxf = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../app/tests/data/formats/dzialki.dxf"
    ))
    .unwrap();
    let mut dxf = open(
        Input::Files(vec![("dzialki.dxf".into(), dxf)]),
        &[],
        Some(2178),
        &Ctl::NONE,
    )
    .unwrap();
    let rows = |t: &mut pikieta_data::Table| t.extent(2178, &Ctl::NONE).unwrap();
    assert_eq!(
        format!("{:?}", rows(&mut dwg)),
        format!("{:?}", rows(&mut dxf))
    );
}

/// Ucięty albo przekłamany DWG daje błąd, a nie przerwanie programu.
#[test]
fn damaged_dwg_does_not_panic() {
    let good = fixture();
    let mut seed = 11u64;
    let mut next = || {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (seed >> 33) as usize
    };
    for k in 0..200 {
        let mut bad = good.clone();
        if k % 2 == 0 {
            bad.truncate(next() % good.len());
        }
        for _ in 0..k % 20 {
            let i = next() % bad.len().max(1);
            if i < bad.len() {
                bad[i] = next() as u8;
            }
        }
        let r = std::panic::catch_unwind(|| {
            if let Ok(t) = open(
                Input::Files(vec![("x.dwg".into(), bad)]),
                &[],
                Some(2178),
                &Ctl::NONE,
            ) {
                let _ = t.index_json();
                let _ = t.render(2178);
            }
        });
        assert!(r.is_ok(), "próba {k}");
    }
}
