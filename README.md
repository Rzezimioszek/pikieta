<img src="app/public/favicon.svg" alt="" width="72">

# Pikieta

[Wersja polska](README.pl.md)

A free, open-source GIS and surveying calculator that runs in your browser. Written in Rust (WebAssembly) and TypeScript. The same code also builds for Windows, Linux and Android.

**[Open Pikieta in the browser](https://rzezimioszek.github.io/pikieta/)** · [Manual](docs/manual.md) · [Report a problem](https://github.com/Rzezimioszek/pikieta/issues)

No installation and no account. Files you open stay on your device; the network is used only for the map services and search you turn on.

![Map with a terrain raster and building footprints, and the list of raster tools](docs/img/map.png)

![3D view: buildings extruded from footprints on terrain, with shadows](docs/img/3d.png)

## Project status

Pikieta is before its first release and **needs testers**.

- **Built with AI.** Most of the code was written with an AI coding assistant (Claude Code). The author decides what is built and how it should work.
- **Tested mostly by machine.** Automated tests cover the calculations, file formats and interface, but many features have not been checked by a person on real data. Compare important results with another program.
- **Browser first.** There are no installers to download yet. The desktop and Android versions have to be built from source.

## Features

- **Layers:** GeoPackage, Shapefile, GeoJSON, GML, DXF, DWG, KML, GPX, FlatGeobuf, GeoParquet, MapInfo, CSV with WKT. Editing with snapping and undo, attribute tables, styles from QML and SLD.
- **Rasters and point clouds:** GeoTIFF, COPC, LAS, LAZ, E57, PLY.
- **Web services:** WMS, WMTS, WFS, OGC API Features, XYZ tiles.
- **Analysis:** 72 tools, including overlays, topology checks, SQL, contours, watersheds, viewshed, kriging and routing. Several steps can be saved as a model.
- **3D:** terrain with the map draped on it, buildings from footprints, textured models and point clouds. You can draw, edit and measure directly in the 3D view.
- **Surveying:** 25 calculations with reports, such as traverses, least-squares network adjustment (total station and GNSS together), intersections, transformations and parcel division.
- **Layouts:** scaled PDF sheets with legend, grid and title block, and map series.
- **Poland module:** national and county services, parcel search and Polish coordinate systems. It is off by default outside Poland; turn it on with the **Poland** checkbox.

Interface in English and Polish.

## Good to know

- X is north and Y is east, angles are in gradians and lengths in metres.
- The browser version loads whole files into memory. The desktop version reads large files from disk.
- Services that do not allow access from other web pages (CORS) work only in the desktop version.

## Feedback

The most useful reports come from your own data: does a file you know well open correctly and in the right place, and do the results match the program you normally use? [Open an issue](https://github.com/Rzezimioszek/pikieta/issues) with your browser, the steps and, if you can share it, a sample file. Issues are public, so do not attach confidential data.

## Building from source

You need stable Rust with the `wasm32-unknown-unknown` target and Node.js 22.

```bash
rustup target add wasm32-unknown-unknown
cd app
npm install
npm run dev          # browser version: http://localhost:5173
npm run tauri dev    # desktop window
```

The desktop window also needs the [Tauri system packages](https://v2.tauri.app/start/prerequisites/).

Run the core tests with `cargo test` in the main directory.

Android needs the Android SDK and NDK and JDK 17: `npm run tauri android init`, `node scripts/android.mjs` (location permissions), then `npm run tauri android dev`.

### Command line

Command and tool names are in Polish. `pomoc` shows help and `narzedzia` lists the tools.

```bash
cargo run -p pikieta-cli -- pomoc
cargo run -p pikieta-cli -- narzedzia
# coordinates from EPSG:2178 to EPSG:2180
cargo run -p pikieta-cli -- transformuj 2178 2180 5788456.49 7500833.51
# 50 m buffer, dissolved
cargo run -p pikieta-cli -- narzedzie bufor --warstwa gas.gpkg --odleglosc 50 --polacz --wynik zone.gpkg
```

### MCP server for AI agents

The same calculations and layer analyses are available as tools for Claude Code, Claude Desktop, Cursor and other MCP clients. No API key is needed.

```bash
cargo build --release -p pikieta-cli
claude mcp add pikieta -- "$PWD/target/release/pikieta" mcp
```

## Repository structure

| Directory | Contents | License |
|---|---|---|
| `crates/pikieta-core` | basic types: points, angles | MIT OR Apache-2.0 |
| `crates/pikieta-calc` | surveying calculations | MIT OR Apache-2.0 |
| `crates/pikieta-crs` | PL-2000, PL-1992 and UTM systems (Gauss-Krüger) | MIT OR Apache-2.0 |
| `crates/pikieta-io` | coordinate lists as text | MIT OR Apache-2.0 |
| `crates/pikieta-report` | calculation reports as TXT and printable HTML | MIT OR Apache-2.0 |
| `crates/pikieta-gml` | lossless GML 3.2 reading and writing, EGiB profile, validation | MIT OR Apache-2.0 |
| `crates/pikieta-geo` | any EPSG system, and heights | MIT OR Apache-2.0 |
| `crates/pikieta-formats` | GeoParquet, GML layers to exchange formats, parcel checks | MIT OR Apache-2.0 |
| `crates/pikieta-data` | layers from files, GeoPackage on disk, edits and saving | MIT OR Apache-2.0 |
| `crates/pikieta-expr` | attribute and geometry expressions (QGIS syntax) | MIT OR Apache-2.0 |
| `crates/pikieta-grid` | rasters and point clouds: tiles, terrain analysis | MIT OR Apache-2.0 |
| `crates/pikieta-engine` | layer engine: one protocol for desktop and browser | MIT OR Apache-2.0 |
| `crates/pikieta-tools` | analysis tools: layers, rasters, SQL | MIT OR Apache-2.0 |
| `crates/pikieta-print` | layouts to PDF | MIT OR Apache-2.0 |
| `crates/pikieta-gdal` | format conversion with the GDAL programs installed on the system | MIT OR Apache-2.0 |
| `crates/pikieta-cli` | the `pikieta` command | MIT OR Apache-2.0 |
| `crates/pikieta-wasm` | WebAssembly bindings of the core | MIT OR Apache-2.0 |
| `crates/pikieta-data-wasm`, `crates/pikieta-geo-wasm`, `crates/pikieta-print-wasm` | browser modules, downloaded on demand | MIT OR Apache-2.0 |
| `app` | user interface (TypeScript, Svelte, OpenLayers, three.js) | GPL-3.0-or-later |
| `app/src-tauri` | Tauri 2 shell (desktop, Android) | GPL-3.0-or-later |

Development notes and the work plan are in Polish: [PLAN_PRZEBUDOWY.md](PLAN_PRZEBUDOWY.md), [WERYFIKACJA.md](WERYFIKACJA.md).

## License

The crates in `crates/` are available under [MIT](LICENSE-MIT) or [Apache 2.0](LICENSE-APACHE), at your choice. The application in `app/` is licensed under [GPL 3.0 or later](app/LICENSE).

The Polish orthophoto comes from the WMS service of the Head Office of Geodesy and Cartography (geoportal.gov.pl).
