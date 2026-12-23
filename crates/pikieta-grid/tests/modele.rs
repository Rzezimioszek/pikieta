//! Modele 3D z teksturami i chmury E57, PLY. Dane są budowane w teście, więc wynik da się policzyć ręcznie.

use pikieta_grid::{model::is_model, process, Cloud, Model, Tile};
use serde_json::{json, Value};
use terrio::pointcloud::from_dimensions;
use terrio::pointcloud::{Dimension, Values};

type Files = Vec<(String, Vec<u8>)>;

/// Obraz 2 × 2: górny wiersz czerwony i zielony, dolny niebieski i biały.
fn png4() -> Vec<u8> {
    let mut out = Vec::new();
    let mut e = png::Encoder::new(&mut out, 2, 2);
    e.set_color(png::ColorType::Rgb);
    let mut w = e.write_header().unwrap();
    w.write_image_data(&[255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255])
        .unwrap();
    w.finish().unwrap();
    out
}

/// Kwadrat 20 × 20 m na wysokości 100 m z teksturą, nad nim szary daszek 4 × 4 m na 110 m i pionowa ściana.
const OBJ: &str = "# test
mtllib moj model.mtl
o plac
v 637000 486000 100
v 637020 486000 100
v 637020 486020 100
v 637000 486020 100
vt 0 0
vt 1 0
vt 1 1
vt 0 1
usemtl zdjecie
f 1/1 2/2 3/3 4/4
usemtl beton
v 637008 486008 110
v 637012 486008 110
v 637012 486012 110
v 637008 486012 110
f -4 -3 -2 -1
v 637008 486008 100
v 637012 486008 100
f 9 10 6 5
";
const MTL: &str =
    "newmtl zdjecie\nKd 1 1 1\nmap_Kd -s 1 1 1 tekstury\\foto.png\nnewmtl beton\nKd 0.5 0.5 0.5\n";

fn files() -> Files {
    vec![
        ("tekstury/foto.png".into(), png4()),
        ("moj model.mtl".into(), MTL.into()),
        ("model.obj".into(), OBJ.into()),
    ]
}

fn tile(epsg: u32, bbox: [f64; 4], n: usize) -> Tile {
    Tile {
        epsg,
        bbox,
        width: n,
        height: n,
    }
}
fn px(v: &[u8], n: usize, c: usize, r: usize) -> [u8; 4] {
    v[(r * n + c) * 4..][..4].try_into().unwrap()
}
const BOX: [f64; 4] = [637_000.0, 486_000.0, 637_020.0, 486_020.0];

fn check_textured(m: &mut Model) {
    let v = m.tile(tile(2180, BOX, 20)).unwrap().unwrap();
    // Góra obrazu to północ: czerwony na północnym zachodzie, biały na południowym wschodzie.
    assert_eq!(px(&v, 20, 2, 2), [255, 0, 0, 255]);
    assert_eq!(px(&v, 20, 17, 2), [0, 255, 0, 255]);
    assert_eq!(px(&v, 20, 2, 17), [0, 0, 255, 255]);
    assert_eq!(px(&v, 20, 17, 17), [255, 255, 255, 255]);
    // Daszek zasłania teksturę, a trójkąty nie zostawiają szczelin.
    let c = px(&v, 20, 10, 9);
    assert!(
        c[0] == c[1] && c[1] == c[2] && (100..150).contains(&c[0]),
        "{c:?}"
    );
    assert!((0..400).all(|k| v[k * 4 + 3] == 255));
}

#[test]
fn obj_with_materials_from_files_and_zip() {
    assert!(is_model("a.OBJ", b""));
    let mut m = Model::open_files(files(), Some(2180)).unwrap();
    let i = m.info();
    assert_eq!(
        (&i["faces"], &i["textures"], &i["notes"]),
        (&json!(6), &json!(1), &json!([]))
    );
    assert_eq!(
        i["extent"],
        json!([637_000.0, 486_000.0, 637_020.0, 486_020.0])
    );
    assert_eq!(
        (&i["z"], &i["local"]),
        (&json!([100.0, 110.0]), &json!(false))
    );
    check_textured(&mut m);
    let h = m
        .values(
            &[
                [637_001.0, 486_001.0],
                [637_010.0, 486_010.0],
                [636_990.0, 486_010.0],
            ],
            2180,
        )
        .unwrap();
    assert!((h[0] - 100.0).abs() < 1e-3);
    assert!((h[1] - 110.0).abs() < 1e-3 && h[2].is_nan(), "{h:?}");
    // Poza modelem nie ma kafla.
    assert!(m
        .tile(tile(2180, [0.0, 0.0, 1.0, 1.0], 4))
        .unwrap()
        .is_none());

    let mut out = std::io::Cursor::new(Vec::new());
    let mut z = zip::ZipWriter::new(&mut out);
    for (n, b) in files() {
        z.start_file(
            format!("eksport/{n}"),
            zip::write::SimpleFileOptions::default(),
        )
        .unwrap();
        std::io::Write::write_all(&mut z, &b).unwrap();
    }
    z.finish().unwrap();
    let mut m =
        Model::open_files(vec![("model.zip".into(), out.into_inner())], Some(2180)).unwrap();
    check_textured(&mut m);
}

#[test]
fn files_beside_the_model_only_from_its_folder() {
    let dir = std::env::temp_dir().join(format!("pikieta-modele-{}", std::process::id()));
    let inner = dir.join("model/tekstury");
    std::fs::create_dir_all(&inner).unwrap();
    std::fs::write(dir.join("obcy.png"), png4()).unwrap();
    std::fs::write(inner.join("foto.png"), png4()).unwrap();
    std::fs::write(dir.join("model/moj model.mtl"), MTL).unwrap();
    std::fs::write(dir.join("model/offset.xyz"), "10 20 30\n").unwrap();
    let path = dir.join("model/model.obj");
    std::fs::write(&path, OBJ).unwrap();
    let path = path.to_str().unwrap();
    let m = Model::open_path(path, Some(2180)).unwrap();
    assert_eq!(m.info()["textures"], 1);
    assert_eq!(m.info()["place"]["at"], json!([10.0, 20.0, 30.0]));
    // Ścieżka w górę nie wychodzi z katalogu modelu.
    std::fs::write(
        dir.join("model/moj model.mtl"),
        "newmtl zdjecie\nmap_Kd ../obcy.png\n",
    )
    .unwrap();
    let i = Model::open_path(path, Some(2180)).unwrap().info();
    assert_eq!(i["textures"], 0);
    assert!(i["notes"][0].as_str().unwrap().contains("obcy.png"), "{i}");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn rasters_from_model() {
    let mut m = Model::open_files(files(), Some(2180)).unwrap();
    for (kind, bands) in [("dsm", 1), ("ortho", 4)] {
        let r = process::from_model(&mut m, kind, &json!({ "cell": 0.5 }), None).unwrap();
        let mut r = pikieta_grid::Raster::open_bytes(r.bytes, "x.tif", None).unwrap();
        let i = r.info();
        assert_eq!(
            (&i["width"], &i["height"], &i["epsg"]),
            (&json!(40), &json!(40), &json!(2180))
        );
        assert_eq!(i["bands"].as_array().unwrap().len(), bands);
        let at = |r: &mut pikieta_grid::Raster, b, x, y| r.values(b, &[[x, y]], 2180).unwrap()[0];
        if kind == "dsm" {
            assert!((at(&mut r, 1, 637_010.25, 486_010.25) - 110.0).abs() < 1e-3);
            assert!((at(&mut r, 1, 637_002.25, 486_018.25) - 100.0).abs() < 1e-3);
        } else {
            assert_eq!(
                [1, 2, 3].map(|b| at(&mut r, b, 637_002.25, 486_018.25)),
                [255.0, 0.0, 0.0]
            );
        }
    }
    assert!(process::from_model(&mut m, "dsm", &json!({ "cell": 0 }), None).is_err());
}

/// GLB: trójkąt w osi Y w górę, przesunięty węzłem, z teksturą i indeksami 16-bitowymi.
fn glb(name: &str) -> Vec<u8> {
    let mut bin: Vec<u8> = Vec::new();
    for v in [0f32, 5.0, 0.0, 10.0, 5.0, 0.0, 0.0, 5.0, -10.0] {
        bin.extend(v.to_le_bytes());
    }
    for v in [0f32, 1.0, 1.0, 1.0, 0.0, 0.0] {
        bin.extend(v.to_le_bytes());
    }
    for v in [0u16, 1, 2, 0] {
        bin.extend(v.to_le_bytes());
    }
    let at = bin.len();
    bin.extend(png4());
    let n = bin.len() - at;
    while !bin.len().is_multiple_of(4) {
        bin.push(0);
    }
    let v = json!({
        "asset": { "version": "2.0" }, "scene": 0, "scenes": [{ "nodes": [0] }],
        "nodes": [{ "name": name, "children": [1] }, { "mesh": 0, "translation": [100, 0, -200] }],
        "meshes": [{ "primitives": [{ "attributes": { "POSITION": 0, "TEXCOORD_0": 1 }, "indices": 2, "material": 0 }] }],
        "materials": [{ "pbrMetallicRoughness": { "baseColorTexture": { "index": 0 } } }],
        "textures": [{ "source": 0 }], "images": [{ "bufferView": 3, "mimeType": "image/png" }],
        "accessors": [
            { "bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3" },
            { "bufferView": 1, "componentType": 5126, "count": 3, "type": "VEC2" },
            { "bufferView": 2, "componentType": 5123, "count": 3, "type": "SCALAR" }],
        "bufferViews": [
            { "buffer": 0, "byteOffset": 0, "byteLength": 36 }, { "buffer": 0, "byteOffset": 36, "byteLength": 24 },
            { "buffer": 0, "byteOffset": 60, "byteLength": 6 }, { "buffer": 0, "byteOffset": at, "byteLength": n }],
        "buffers": [{ "byteLength": bin.len() }]
    });
    let mut head = v.to_string().into_bytes();
    while !head.len().is_multiple_of(4) {
        head.push(b' ');
    }
    let mut out = b"glTF".to_vec();
    out.extend(2u32.to_le_bytes());
    out.extend(((12 + 16 + head.len() + bin.len()) as u32).to_le_bytes());
    for (kind, data) in [(0x4E4F_534Au32, head), (0x004E_4942, bin)] {
        out.extend((data.len() as u32).to_le_bytes());
        out.extend(kind.to_le_bytes());
        out.extend(data);
    }
    out
}

#[test]
fn glb_is_turned_and_placed() {
    let mut m = Model::open_files(vec![("m.glb".into(), glb("dom"))], Some(2180)).unwrap();
    let i = m.info();
    // Oś Z modelu w głąb ekranu to południe.
    assert_eq!(i["extent"], json!([100.0, 200.0, 110.0, 210.0]));
    assert_eq!((&i["z"], &i["local"]), (&json!([5.0, 5.0]), &json!(true)));
    let v = m
        .tile(tile(2180, [100.0, 200.0, 110.0, 210.0], 10))
        .unwrap()
        .unwrap();
    assert_eq!(px(&v, 10, 1, 1), [255, 0, 0, 255]);
    assert_eq!(px(&v, 10, 1, 8), [0, 0, 255, 255]);
    assert_eq!(px(&v, 10, 8, 1), [0, 0, 0, 0]);

    // Obrót o 100 g w prawo: wschód modelu przechodzi na południe; skala 2.
    m.set_place(&json!({ "at": [637000, 486000, 50], "turn": 100, "scale": 2 }))
        .unwrap();
    let i = m.info();
    let e: Vec<f64> = serde_json::from_value(i["extent"].clone()).unwrap();
    for (a, b) in e.iter().zip([637_400.0, 485_780.0, 637_420.0, 485_800.0]) {
        assert!((a - b).abs() < 1e-3, "{e:?}");
    }
    assert_eq!(i["z"], json!([60.0, 60.0]));
    let h = m.values(&[[637_405.0, 485_795.0]], 2180).unwrap();
    assert!((h[0] - 60.0).abs() < 1e-3);
    assert!(m
        .set_place(&json!({ "at": [1, 2, 3], "scale": 0 }))
        .is_err());

    // Ten sam punkt w układzie mapy innym niż układ modelu.
    let v = m
        .tile(tile(
            2178,
            [7_500_000.0, 5_780_000.0, 7_510_000.0, 5_790_000.0],
            8,
        ))
        .unwrap();
    assert!(v.is_some());
}

#[test]
fn own_glb_export_returns_to_its_place() {
    let m = Model::open_files(
        vec![(
            "m.glb".into(),
            glb("Pikieta: przesuniecie 637000 486000 90"),
        )],
        Some(2180),
    )
    .unwrap();
    assert_eq!(
        m.info()["extent"],
        json!([637_100.0, 486_200.0, 637_110.0, 486_210.0])
    );
    assert_eq!(m.info()["z"], json!([95.0, 95.0]));
}

#[test]
fn compressed_and_damaged_models_are_refused() {
    let v = json!({ "asset": { "version": "2.0" }, "extensionsRequired": ["KHR_draco_mesh_compression"] });
    let e = Model::open_files(vec![("m.gltf".into(), v.to_string().into_bytes())], None)
        .err()
        .unwrap();
    assert!(e.contains("Draco"), "{e}");
    let b = glb("x");
    for cut in [0, 5, 13, 40, 400, b.len() - 90] {
        assert!(Model::open_files(vec![("m.glb".into(), b[..cut].to_vec())], None).is_err());
    }
    for k in 0..400 {
        let mut c = b.clone();
        let n = c.len();
        c[(k * 7919) % n] ^= 0xff;
        if let Ok(mut m) = Model::open_files(vec![("m.glb".into(), c)], Some(2180)) {
            let _ = m.tile(tile(2180, [100.0, 200.0, 110.0, 210.0], 8));
        }
    }
    // Węzeł, który jest własnym dzieckiem.
    let v = json!({ "asset": { "version": "2.0" }, "nodes": [{ "children": [0] }], "scenes": [{ "nodes": [0] }] });
    assert!(Model::open_files(vec![("m.gltf".into(), v.to_string().into_bytes())], None).is_err());
}

#[test]
fn ply_mesh_and_cloud() {
    let mesh = "ply\nformat ascii 1.0\ncomment TextureFile foto.png\nelement vertex 4\nproperty double x\nproperty double y\nproperty double z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n637000 486000 100 255 0 0\n637010 486000 100 255 0 0\n637010 486010 100 0 0 255\n637000 486010 100 0 0 255\n4 0 1 2 3\n";
    assert!(is_model("a.ply", mesh.as_bytes()));
    let mut m = Model::open_files(vec![("a.ply".into(), mesh.into())], Some(2180)).unwrap();
    assert_eq!(m.info()["faces"], 2);
    assert!(m.info()["notes"][0].as_str().unwrap().contains("foto.png"));
    let v = m
        .tile(tile(2180, [637_000.0, 486_000.0, 637_010.0, 486_010.0], 10))
        .unwrap()
        .unwrap();
    let (south, north) = (px(&v, 10, 5, 9), px(&v, 10, 5, 0));
    assert!(
        south[0] > 200 && south[2] < 30 && north[2] > 200 && north[0] < 30,
        "{south:?} {north:?}"
    );

    let mut cloud: Vec<u8> = b"ply\nformat binary_little_endian 1.0\nelement vertex 100\nproperty double x\nproperty double y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nproperty float intensity\nelement face 0\nproperty list uchar int vertex_indices\nend_header\n".to_vec();
    for i in 0..100 {
        cloud.extend((637_000.5 + f64::from(i % 10)).to_le_bytes());
        cloud.extend((486_000.5 + f64::from(i / 10)).to_le_bytes());
        cloud.extend((100.0 + i as f32 / 10.0).to_le_bytes());
        cloud.extend([10, 200, 30]);
        cloud.extend((i as f32 / 99.0).to_le_bytes());
    }
    assert!(!is_model("a.ply", &cloud));
    let mut c = Cloud::open_bytes(cloud, "a.ply", Some(2180)).unwrap();
    check_cloud(&mut c, "PLY", [10, 200, 30]);
    let top: f64 = c.info()["intensities"][1].as_f64().unwrap();
    assert!(top > 60_000.0, "{top}");
}

fn check_cloud(c: &mut Cloud, format: &str, rgb: [u8; 3]) {
    let i = c.info();
    assert_eq!(
        (&i["count"], &i["format"], &i["rgb"]),
        (&json!(100), &json!(format), &json!(true))
    );
    let e: Vec<f64> = serde_json::from_value(i["extent"].clone()).unwrap();
    for (a, b) in e.iter().zip([637_000.5, 486_000.5, 637_009.5, 486_009.5]) {
        assert!((a - b).abs() < 1e-6, "{e:?}");
    }
    let t = tile(2180, [637_000.0, 486_000.0, 637_010.0, 486_010.0], 10);
    let style = json!({ "by": "rgb", "size": 1 });
    let v = c.tile(t, &style).unwrap().unwrap();
    assert_eq!(px(&v, 10, 3, 3), [rgb[0], rgb[1], rgb[2], 255]);
    let (xyz, _) = c.points(2180, t.bbox, 1000, &style).unwrap();
    assert_eq!(xyz.len(), 300);
    // Bez klas punktów model terenu liczy się ze wszystkich.
    let made = process::from_cloud(
        c,
        &json!({ "cell": 1, "method": "mean", "classes": [] }),
        None,
    )
    .unwrap();
    let mut r = pikieta_grid::Raster::open_bytes(made.bytes, "x.tif", None).unwrap();
    let h = r.values(1, &[[637_004.5, 486_002.5]], 2180).unwrap()[0];
    assert!((h - 102.4).abs() < 0.02, "{h}");
}

#[test]
fn e57_cloud() {
    let f = |k: &dyn Fn(usize) -> f64| Values::F64((0..100).map(k).collect());
    let dims = vec![
        Dimension::new("x", f(&|i| 637_000.5 + (i % 10) as f64)),
        Dimension::new("y", f(&|i| 486_000.5 + (i / 10) as f64)),
        Dimension::new("z", f(&|i| 100.0 + i as f64 / 10.0)),
        Dimension::new("red", Values::U16(vec![200 * 257; 100])),
        Dimension::new("green", Values::U16(vec![100 * 257; 100])),
        Dimension::new("blue", Values::U16(vec![50 * 257; 100])),
    ];
    let cloud = from_dimensions(dims, terrio::crs::SpatialRef::from_epsg(2180).unwrap());
    let bytes =
        terrio::pointcloud::write_points_bytes(&cloud, "a.e57", &Default::default()).unwrap();
    let mut c = Cloud::open_bytes(bytes, "a.e57", Some(2180)).unwrap();
    let v: Value = c.info();
    assert_eq!(v["classes"], json!([]));
    check_cloud(&mut c, "E57", [200, 100, 50]);
}
