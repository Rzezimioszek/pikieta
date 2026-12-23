# Pikieta manual

[Wersja polska](podrecznik.md)

Pikieta is a surveying calculator with a map and GIS tools. It runs in the browser, on Windows, Linux and Android.

| | Browser | Desktop |
|---|---|---|
| Calculations, map, layers, analysis, PDF layouts | yes | yes |
| Large files | loaded into memory | read from disk |
| Saving edits directly to GeoPackage and GML | no, export to a new file | yes |
| Esri geodatabases, DGN and other formats through GDAL | no | yes, if QGIS or GDAL is installed |
| Services that do not allow access from web pages | no | yes |

Your data stays on your device. Only requests to the map services and search you turn on go to the network.

## First steps

1. On the start screen open the **Parcel survey** example or load your own list: **Project** tab, **Load**.
2. Choose the coordinate system on the **Map** tab. “Other system…” searches the EPSG database.
3. **Ctrl+K** opens a calculation. Add the result to the points or to the report.
4. **Ctrl+S** saves the project to a `.pikieta` file. **Ctrl+Z** undoes changes.

Throughout the program **X is north and Y is east**, angles are in gradians and lengths in metres.

### The 1965 system (Poland)

Type `1965` in the system search. Without extra data the conversion is accurate to about 1 m. To get about 2 cm, download the
TRANSPOL 2.06 program from the [GUGiK website](https://www.gov.pl/web/gugik/modele-danych), unpack it and select the
`PL_grid_001.bin` file from the `PROGRAMY` folder in the same window. The file stays on your computer. The TRANSPOL terms allow
non-commercial use. Results are in PL-ETRF2000; for old work in PL-ETRF89 change the reference frame in that window.

## Layers

**Project → Load layer** opens GML, GeoPackage, Shapefile, GeoJSON, DXF, KML, GPX, FlatGeobuf, GeoParquet, MapInfo and CSV with WKT, also inside a ZIP archive. In the browser select a Shapefile together with its `.dbf` and `.prj` files.

Rasters (GeoTIFF, ASCII grid) and point clouds (LAS, LAZ) are loaded with the raster button in the **Layers** panel. GeoTIFF and COPC can also be opened from a URL.

Drag layers in the panel to change their order. Click a name to see its properties: style, filter, labels and export. Styles can be read from QML and SLD files.

A change in the table reaches the source file only after you save changes to the file (desktop) or export the layer.

### PostGIS database (desktop)

**Web services** tab, **PostGIS** button. It needs GDAL with the PostgreSQL driver, for example from a QGIS installation. Enter the
server, database, user and password, choose a table and load all of it, only the visible part of the map, or the rows matching an
SQL condition. Pikieta only reads the database: the table goes to a GeoPackage file in the place you choose, and your changes stay
there. A remembered password is kept in the system credential store, not in the project file.

## Analysis

The **Analysis** tab has tools for layers and rasters. The result is always a new layer.

Example: parcels within 50 m of a gas pipeline, with their area.
1. **Buffer**: the pipeline layer, distance 50, “Merge into one area”.
2. **Clip**: the parcel layer, with the area from step 1.
3. **Area and length**: the result of step 2.

**History** keeps past analyses with their parameters. Tools compute on the plane of the project coordinate system.

**Separately for several layers**, below the first layer, runs the tool for each selected layer. An error in one does not stop the others.

A **model** is several tools saved as one:
1. Run the steps in order on sample data.
2. In **History**, click **Create model**, select the steps and click **Next**.
3. Name the input data and select the settings the model should ask for.

The model then appears in the tool list under “My models”. **Save to file** gives a `.json` file for another person or the command line. The result of a model is the result of its last step.

## Layouts

**Map → Layouts**. Choose the paper and a template, then move elements with the mouse or arrow keys (Shift: 10 mm steps).

- The map **scale** is exact in the PDF. When printing, set 100% in the printer dialog, without fitting to the page.
- Texts and the title block accept variables, e.g. `{skala}` (scale), `{uklad}` (coordinate system), `{data}` (date).
- A **sheet series** splits an area into sheets or makes a separate sheet for each feature. Insert feature fields by name, e.g. `{numer}`.
- The point list and the report continue on further pages by themselves.

## Command line and AI agents

The command-line tool is in Polish only.

```bash
pikieta narzedzia
pikieta narzedzie bufor --warstwa gas.gpkg --odleglosc 50 --polacz --wynik zone.gpkg
pikieta narzedzie centroidy --warstwa data/*.gpkg --wynik 'results/{nazwa}.gpkg'
pikieta narzedzie model.json --gas gas.gpkg --parcels parcels.gpkg --wynik result.gpkg
```

Several files after one parameter give a separate result for each; `{nazwa}` is the input file name. A model file can be given instead of a tool name; `pikieta narzedzia model.json` lists its parameters.

`pikieta mcp` is an MCP server with the same calculations and analyses for Claude Code and other agents. See the [README](../README.md) for setup.

The 1965 system with the grid: `PIKIETA_TRANSPOL=/path/PL_grid_001.bin pikieta transformuj 2172 2178 X Y`.

## Troubleshooting

- **A service does not show:** **Web services → Debugger** shows the request and the server response.
- **A layer is in the wrong place:** the file may not state its coordinate system. Change it in the layer properties or change the project system.
- **A service is missing from a layout:** the server does not allow the image to be saved from a browser. Use the desktop version.
- **A bug:** report it on the [project page](https://github.com/Rzezimioszek/pikieta/issues) with the steps to reproduce. Do not attach personal data from land registers.
