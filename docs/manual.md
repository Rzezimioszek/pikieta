# Pikieta manual

[Wersja polska](podrecznik.md)

Pikieta is a surveying calculator with a map and GIS tools. It runs in the browser, on Windows, Linux and Android.

| | Browser | Desktop |
|---|---|---|
| Calculations, map, layers, analysis, PDF layouts | yes | yes |
| Large files | loaded into memory; GML up to about 500 MB | read from disk |
| Saving edits directly to GeoPackage and GML | no, export to a new file | yes |
| Esri geodatabases, DGN and other formats through GDAL | no | yes, if QGIS or GDAL is installed |
| Services that do not allow access from web pages | no | yes |

A GML file takes about 4 times its size on disk in browser memory. When it does not fit, alone or together with the loaded layers, the program says so and does not load it.
The limit depends on the memory of the device and is lower on a phone. If the program still closes while loading, it skips that layer the next time: it stays on the list with the **Load into memory** button.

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

### Coordinates and scale

On a phone and on a tablet held upright, the map fills the screen and the panels slide up from the bottom; a tablet held sideways has the same layout as a computer.

The bottom-left corner of the map always shows the cursor coordinates (without a cursor, e.g. on a tablet, the view centre) and the scale. Clicking them opens a menu:

- **Pick on the map and copy coordinates**: the next click on the map copies that place, with the height when an elevation raster is loaded.
- **Copy coordinates of the view centre** and **Copy view extent (bbox)**.
- **Go to coordinates or extent…**: two numbers are a point (optionally at a given scale), four are an extent. The window shows how it read the text. Degrees from a web map (latitude, longitude) are converted automatically.
- **Go to coordinates from the clipboard**: the same window with the clipboard text.
- **Order**: X Y (north, east, as in surveying) or E N (east, north, as in GIS). In the E N order the extent is copied with commas, as QGIS and GDAL take it.

## Layers

**Project → Load layer** opens GML, GeoPackage, Shapefile, GeoJSON, DXF, DWG, KML, GPX, FlatGeobuf, GeoParquet, MapInfo and CSV with WKT, also inside a ZIP archive. A Shapefile consists of several files. The desktop version takes the ones next to the `.shp` by itself. The browser only sees the files you select, so if you pick the `.shp` alone, click **Choose folder** and the program finds the rest. When a GeoPackage has several layers, the program asks which to load; **Tick all** picks the whole list.

DWG drawings (AutoCAD 2000–2018 and newer) open like DXF: each drawing layer becomes a class with the fields type, text,
height and angle. Blocks are exploded into their contents, and 3D faces, meshes and hatches become polygons with heights.
ACIS solids (3DSOLID, REGION, BODY, SURFACE) are read only by the desktop version: it turns them into triangles with 1 cm
accuracy and shows them in the 3D view. In the browser such solids are skipped with a note. Civil 3D surfaces
(AECC_TIN_SURFACE) are not read: export the surface to LandXML in Civil 3D and load the XML file.

You can also **drag files onto the program window**, several at once: layers, rasters, models and scans load as with **Add file**, a coordinate list (`txt`, `csv`, `xlsx`, `ods`) opens the point preview, and a `.pikieta` file opens the whole project.

**Rename** (the pencil in layer settings or the right mouse button) changes the name in the list: of a file layer, service, raster or group. The file on disk stays unchanged.

Rasters (GeoTIFF, ASCII grid, EWMAPA `.evr` orthophotos) and point clouds (LAS, LAZ, E57, PLY) are loaded with the **Add file** button in the **Layers** panel: the same one for layers, rasters, clouds and 3D models, since the program recognises the format (several files of different kinds at once are fine). GeoTIFF and COPC can also be opened from a URL. An EVR orthophoto can be saved as GeoTIFF (the same tiles, no quality loss, with the coordinate system and transparency mask), and a GeoTIFF photo as EVR: in the raster properties, section **Save in another format**. Operations (clip, reproject) work on GeoTIFF.

**Cutting into tiles** (in the raster properties): enter the tile side in metres and click **Show grid**. The squares appear on the map as a
layer: select unneeded ones (on the map or in the table) and delete them; selected ones can be made smaller and stay squares from the top-left
corner. **Cut** saves every tile as a separate GeoTIFF: on the desktop into a chosen folder, in the browser in a ZIP archive.

In the raster properties, **Transparent colours** lists colours that are not drawn, for example the white or black background
of a scan. **Pick a colour on the map** takes the colour under the click. The tolerance (0–255) is how much each component may
differ. For JPEG photos keep a few units, because compression changes the colours.

**Masks** hide part of a raster. A mask is a set of polygons: drawn (**Draw a polygon**, **Draw a rectangle**) or taken from
objects selected on the map (**From selected polygons**). Each mask hides either the inside of its polygons or everything
outside them; with several "outside" masks you see what lies in any of them. A checkbox turns a mask off. Colours and masks
apply on the map and in print and are saved with the project. They do not change the file, and operations (slope, clip) use
the whole raster.

**Outline of visible pixels** (below the masks) turns the pixels that are not transparent into a new polygon layer, for example to save as DXF or GeoPackage. Transparent specks inside that are smaller than the given size are filled, and isolated pixel islands of that size are dropped. **Accuracy** is the pixel side of the outline: a larger one gives fewer vertices. Edges follow the pixel steps; the **Simplify** tool makes them smoother.

Drag layers in the panel to change their order. Click a name to see its properties: style, filter, labels and export. Styles can be read from QML and SLD files.

A symbol has **ready patterns**: road with a casing, railway, fence, slope with ticks on one side, boundary, hatch, grid and dots. Each can be changed: a custom dash pattern
(dash and gap in pixels, e.g. `8 3 2 3`), a casing, cross ticks, and a hatch with angle, spacing and width. Slope ticks point to the right of the line direction; you can change the
side. Line labels can run along the lines. **Analysis → Heat map** turns points into a raster of their density.

**Point markers** are chosen at **Point**: shapes, a marker library (tree, hydrant, manhole, pole, control point, arrow…) or your own SVG or PNG file.
Symbol colours apply to library markers and to QGIS SVG files. Point size and line width can be in pixels or **in metres on the ground**, e.g. a tree crown.

**Data-defined properties** (**Style** tab) take size, rotation, colour and width from a field or an expression for every feature: `"dn" / 100` makes pipes as thick as their diameter,
and an azimuth field turns an arrow. Rotation is in degrees clockwise from north; multiply an azimuth in gons by 0.9. These settings and markers embedded in the file are also read from QML.

**Chart** (the **Style** tab) draws a pie or bars on features from several numeric fields or expressions. A pie has a fixed size or an area proportional to the sum of its parts; bars share one scale across the layer.
Empty values are not drawn, and a pie also skips negative ones. Colours and the scale go to the legend, in print too. Pies and bars from a QGIS project or a QML file load with the style.

**Move labels** lets you drag labels on the map. A moved label is always visible and the others avoid it. You can turn on a line from it to the feature.
Alt and click, or **Reset positions**, returns to the automatic place. Positions are saved in the project and also used in print.

**Views** (at the bottom of the layer panel) remember, under a name, the place and scale, the visible layers with their style, or both. Click the name to restore a view;
the save icon stores the current map state in it, and Ctrl+Z undoes the change. Views are saved in the project.
A view with layers can also be chosen in the layout editor, in the **Layers** field of a map or a legend: one sheet can hold two maps of the same place with different content.

**Links to other layers** (**Layer** tab in the properties) connect features of two layers by a common value, e.g. parcels with a CSV table of owners by parcel number.
A selected feature lists all linked ones on the **Object** tab, in both directions; click one to go to it, or use **Select linked** to select them all.
**Join fields** adds chosen fields of the other layer: they work like own fields in the table, style, labels, filter, selection and calculator, but are edited in their own layer.
A change in the other layer shows at once. When several features share a value, joined fields come from the first one. Joined fields are not included in exports or analysis tools:
copy them to an own field with the calculator or use the join tool, which creates a new layer.

A raster with an analysis result (slopes, density, catchments) is not treated as terrain. The **terrain heights** field in the raster properties switches this.

A change in the table reaches the source file only after you save changes to the file (desktop) or export the layer.
A GML file in Windows-1250 is saved in the same encoding. If you type a character it lacks (an arrow, for example), the whole file is saved in UTF-8.

### QGIS projects

**Project → Open** also takes a QGIS project (`.qgz`, `.qgs`); you can drop it on the program window too. Pikieta carries over layers from files and services (WMS, WMTS, WFS, OGC API Features, XYZ
and vector tiles), their order, groups, visibility and opacity, styles, labels, filters, field rules, the CRS and the extent. It does not change or write the QGIS file.

- On the desktop the program finds the data next to the project by itself. The browser cannot see it: click **Choose folder** or **Choose files** and the program picks the matching ones by name.
- If there is already something on the map, you choose **Add to the current project** or **Replace the current project**.
- After loading you see a list of differences. Not carried over: print layouts, joins, relations, map themes, raster colours, temporary layers and PostGIS tables. WFS features get one colour.

### Photos from a phone or drone

**Project → Photos** adds JPEG files as points at the places where they were taken. You can also drop them on the program window. The layer table has the date, direction, height and camera, and a triangle on the map shows which way the camera was facing.
Click a point to see the photo in the feature properties; clicking the thumbnail enlarges it.

- The program lists photos without a saved position in a message. Messengers and social media usually remove the position, so take the files straight from the device.
- A phone position is accurate to a few metres, and the height is sometimes ellipsoidal. `polnoc` says whether the direction was measured from geographic or magnetic north.
- The program keeps reduced copies (up to 2000 pixels) in its own storage on this device. The project file does not contain them.

### GDAL (desktop version)

Esri geodatabases, DGN, OSM, JPEG 2000 and a few other formats are opened by GDAL, which also connects to PostGIS databases. **Pikieta does not include it, so it has to be installed separately**:
the easiest way is the free [QGIS](https://qgis.org/download/), and on Linux the `gdal-bin` package is enough. The **Project** tab, **Layers** group, shows whether the program found it:
the button gives the GDAL version or **No GDAL**, and clicking it shows the folder and how to install it.

### PostGIS database (desktop)

**Web services** tab, **PostGIS** button. It needs GDAL with the PostgreSQL driver, for example from a QGIS installation. Enter the
server, database, user and password, choose a table and load all of it, only the visible part of the map, or the rows matching an
SQL condition. The table goes to a GeoPackage file in the place you choose, and your changes stay there until you
save them in the database. A remembered password is kept in the system credential store, not in the project file.

In the layer properties, under **PostGIS database**:

- **Save changes to the database** shows how many features are changed, new and deleted and, after you confirm, sends only the changes. Either all of them go in or none. If somebody
  has changed the same values in the meantime, nothing is saved and you get the feature numbers. The table is then loaded again.
- **Load again** fetches the same part of the table once more.
- **Save as a table** turns any layer into a new table in the connected database. It does not change an existing table.

Saving changes needs a primary key made of one integer. Fields added in the layer are not created in the database. Columns computed by the database are left alone.


### Tiles: MBTiles and PMTiles

**Add file** opens MBTiles and PMTiles. A file with images becomes a raster, one with vector tiles a feature layer (features are cut at tile borders, and from a large
file the program takes a less detailed level). In the browser MBTiles is loaded into memory whole, PMTiles with images piece by piece.

- **Raster as MBTiles**: raster properties, **Save in another format → Save as MBTiles**. The map uses the colours of the current style, with a pyramid of levels. The
  file opens on a phone (e.g. Locus Map, QField) and in QGIS. Save a map from services in the **Offline map** window first. Transparent colours and masks are not saved.
- **Layer as vector tiles**: **Save as… → Vector tiles MBTiles** or **PMTiles**. Coordinates are rounded (the program says to how many metres), so the file is for
  viewing, not for passing on data.

### Editing features in a WFS service (WFS-T)

A service that allows it (e.g. GeoServer) can be edited like an ordinary layer:

1. Zoom in and open the table of the WFS service. The pencil button downloads the features in view (at most 5000, on the desktop 50,000) to a new project layer.
2. Change attributes and geometry, add and delete features with all the tools.
3. In the layer properties, section **WFS service**, click **Send changes**. If the service needs a login, enter the user and password.

Only the differences are sent, in one request. Before that the program checks whether someone has changed the same features in the meantime; if so, it sends nothing.
Afterwards the features are downloaded again, with numbers given by the server. Sent changes cannot be undone from the program. In the browser the server must allow
requests from other sites (CORS), in the app it need not.

### Polish services

**Web services** tab:
- **WMS layers**: add several checked layers as one overlay or **each separately**, in a group. The arrow next to an overlay unfolds its sublayers: hide any of them, turn off object information for it
  and change its style (palette icon). The style is one of the server's named styles or **custom**: line colour and width, fill, symbol size. Custom works when the server accepts SLD (see **About the service**) and is the same for all objects of the layer.
  **Split into separate layers** turns the overlay into a group. **Object information on click** in the settings turns off queries for the whole layer.
- **Vector tiles with their author's look**: paste the address of a style (`style.json`, e.g. `https://tiles.openfreemap.org/styles/liberty`) or of an ArcGIS service `…/VectorTileServer`. The map gets the colours, lines, symbols and labels of the source, also in PL-2000 and in print. In the layer settings you can turn off **Look from the source style** or just the **Style background**, for example to see labels over an orthophoto. **What was not reproduced** lists the gaps (e.g. extruded buildings are flat).
- **A service with a password**: when the server asks for a login, **Service login** opens next to the address. The same form is in the layer settings. The password goes only to that server and is not in the project file. On the desktop the program can keep it in the system password store; in the browser it works until you close the page.
- **Feature limit** and **Timeout** (WFS and OGC API Features, next to the page size): you set them separately for each service. An empty field means no limit.
- **A service does not work in the browser**: the message says whether the server does not respond, or works but does not allow reading from web pages (CORS). In the second case use the desktop version. Its **About the service** also shows the server's headers and its reply to an OPTIONS request.
- **A service in a different system than the map**: the program reprojects the image itself. On the desktop this always works, in the browser only when the server allows reading from other sites (CORS).
- **EZiUDP**: county and municipality services, as in the Power EZiUDP plugin. On the left the list of datasets with a filter, service type and sorting; on the right the services of the
  chosen dataset (add, preview in Geoportal, validator, copy address). **More search options** unfolds the authority, dataset name, theme and service type fields.
- **Locator**: address (UUG), parcel, building, precinct, municipality, county or voivodeship (ULDK); municipalities and counties also by town name. **What is here?** shows everything
  at the clicked place. For a result: area from geometry (in PL-2000), coordinates in several systems, a point or boundary vertices to the project, the outline as a layer, copying and
  navigation in Google Maps. The last 20 searches stay on the list.
- **From catalogue → GUGiK register** (also the **Service** button in the layers panel): the full [service register of the Polish national Geoportal](https://www.geoportal.gov.pl/pl/usluga/wykaz-uslug/),
  over 400 WMS, WMTS, WFS, WCS, OGC API and ATOM services, including geology, forests, environment, INSPIRE and archival data. Search by name, choose a service, then its layers.
  The register is built into the program; in the desktop app **Refresh register** updates it. In the browser some services do not work, as their servers do not allow reading from other sites.
- **WFS and OGC API Features layers** download what the map shows (from about 1:150,000) and keep it: after panning only the missing part is added. Under the layer name you see how many features are loaded and how many the server has in view.
  In the layer settings **Check the number of features** asks about the whole service, **Load the whole service** downloads everything regardless of the view, and on the desktop **Download all to a file** saves it to GeoPackage, FlatGeobuf or GeoParquet without a feature limit (the last two are built at the end from a working file, so GeoPackage is handier for millions of features).
  The same choices are in the add window: **Only within the map view** or **All features**, paging with the number of features per page, and the WFS version (the newest one listed by the service by default). If the server fails to return some part, the rest keeps downloading, and **Try to continue** fetches only the missing places.
  The map holds up to 600,000 features in the desktop version, 300,000 in a browser with a graphics card and 50,000 without one: that is what the memory of one window allows.
- **Several services at one address** (e.g. a county's WMS and WFS): **Together** shows their layers in one list, and for each layer you choose **image** or **features**. The program also checks the twin address, with `wms` replaced by `wfs` and vice versa. Selected layers go to a common group.
- **From address**: paste the address of any service (WMS, WMTS, WFS, WCS, OGC API, ATOM, CSW, tiles). After the check, **What to add** lists the layers and **About the service** tells what the service supports:
  paging, filters, object information, editing, legend, limits, formats, coordinate systems, operations with parameters, provider, fees and constraints. A ✓ means it is supported; “not declared” means the server says nothing about it.
  You can copy the description or open the source document. For a layer already on the map, the same description is in its settings, under the information icon.
  The information icon next to a layer opens its details before you add it: description, extent, scales at which the server draws it, a preview image and legend, and for WFS and OGC API the fields with their types.
  From there **Zoom in** shows the extent on the map (the check result waits in the window), and you can copy the layer name and a ready request address. An empty preview usually means there is nothing at that place.
- **My services**: addresses saved with **Save address**, without adding a layer. Each has a name, group and note, and a click checks the service at once. Move the list to another device as a file; you can also load connections
  exported from QGIS (XML) and a plain list of addresses in lines. A user name and password in the address are not saved, and the program warns about access keys.
- **Download data**: parcels, buildings, transactions and boundaries from GUGiK services. The **Result** is a layer in the program with no file (fastest) or a GeoPackage, FlatGeobuf,
  GeoParquet, GeoJSON, Shapefile or original GML file. Downloaded features appear on the map at once, and a larger area is downloaded in parts, several at a time.
  On the desktop **GeoPackage** has no limit on the number of features: you choose the file first, features are written to it as they arrive and stay there after cancelling. Other results hold at most 100,000 features (400,000 on the desktop).
  For a large area a **ready package** is faster. For parcels, buildings and transactions select **Whole of Poland (ready package)**, or enter a county or voivodeship code and pick a package from the list.
  The others are in the **Ready packages** group of the data list: BDOT10k, BDOO, boundaries, addresses and LoD1/LoD2 3D buildings.
  On the desktop a package goes straight to disk, a broken download resumes by itself, and a GeoPackage with parcels, buildings or transactions loads right away. Packages of the whole country take 0.4 to 17 GB
  (parcels 4.6 GB): open them in QGIS, because Pikieta reads GeoParquet into memory as a whole. In the browser the browser downloads the package.
  During a download you see a bar, the amount of data received, the speed and the time, and **Cancel** stops it. The server does not always
  give the response size: the bar then only moves, and the growing number of megabytes shows the progress.
### Addresses from a table

**Web services → Addresses from a table** turns a list of Polish addresses (CSV, Excel, ODS) into points. Choose the columns with the town, street, number, postal code and commune, or one column with the whole address. The preview shows what the program will search for.

- Certain matches get a position at once. The rest is on a list: pick a suggested place or correct the address and click the magnifier. The postal code and commune decide between places with the same name, so it is worth having them in the table.
- If the building is not in the register, you can choose the **middle of the street**. The `sposob` column says where the position of each point comes from.
- **Save the rest (CSV)** saves the rows without a position, with the reason. You can stop the search and finish it later.
- Only the addresses are sent to the GUGiK service, without the other columns.

## Map sheet names

**Web services → Sheets** works offline for the Polish 1992, 2000 and 1965 sheet systems:
- **Find by name**: type a sheet name or paste a whole list, including text with links or file names. The program picks out the names, shows a sheet on the map or creates a layer from all of them.
  A single name also works in the search box above the map.
- **Sheet grid for an area**: sheets at the chosen scale for the map view or the selected features, as a labelled layer.
- **Sheets at the chosen place**: names at every scale for a place from the map menu (right click → **Map sheet names**).

The 1965 zone is guessed from the location. Check it near a zone border and choose it by hand if needed.

## Point cloud of a chosen place

Right-click the map (or hold a finger) and choose **Point cloud from here** to list the GUGiK airborne scans of that place, newest first.
- The desktop version can **load a cut-out**: only a 50–500 m square is downloaded, saved as LAZ and opened.
- In the browser the GUGiK server does not allow reading files, so download the **whole sheet** and open it with **Add file**.

Sheets above 40 MB are read selectively. In tests 0.04% of points were missing on average and 3.5% in the worst place, so download the whole sheet for precise measurements such as volumes.

## Archival orthophoto and map comparison

- The base map **Archival orthophoto (pick a date)** has a slider starting in 1995. It shows the newest photo taken up to the chosen date; a blank map means there is no older one there.
  The arrows jump by a year. Every WMS service with a time dimension that you add by address gets the same slider (in its settings in the layer tree).
  The date is kept in the project, saved views, view links and prints.
- **Map → Compare** splits the map with a line you can drag. On the other side choose another base map, the same orthophoto from another year or a saved view.
  The line can be vertical or horizontal, and both maps move together. The settings are in the panel on the right; closing them ends the comparison.

## Window layout

- **On the left** are the layers and the calculation history, with **Properties** below them. A feature clicked on the map shows its attributes there. Drag the borders to change the panel width and split.
- **Below the map** is the table, with three buttons above it: hide the table, map and table half and half, table only. You can also drag the border. The button on the map or **Map → Table** brings a hidden table back.
- **On the right** is the ribbon with tabs. The arrow at the top collapses it to icons. Change its width by dragging the left edge (double-click restores the default); an open tool keeps the same width.
- When a file layer is open, an **Editing** tab appears below the fixed tabs: drawing, vertices, changing objects and snapping. Starting to draw opens it by itself,
  and nothing covers the map: the hint, the finish button and exact dimensions are on the tab too. Without a layer the tab disappears. On a phone these tools are in the bar on the map: the button with the shape name opens the other shapes and object changes, **Dimensions** opens entry of lengths and directions, and the pin opens snapping.
- Tools and calculations open as a tab of the panel on the right, so they do not cover the map. The arrows in the header move them to a wide window over the map and table, and back.
- Every open tool has a **bubble** at the right edge of the map. Clicking it opens or minimises the tool. When the bubbles do not fit, older ones are listed under **+N**, where you can also close them all. Close it with the cross or by dragging the bubble to the bin. A closed calculation stays in the history.
- Drag a tool window by its header when it covers the place you need; a double click sends it back. The arrows button in the header widens the window
  over the whole map and table (EZiUDP and data download are wide from the start).
- You can also change the project **coordinate system** by clicking its name at the bottom of the ribbon.
- The bar on the left of the map chooses what a click does: **Pan**, **Select** or **Attributes**. With **Attributes** you choose the scope: objects under the cursor (when there are several, also from loaded services, a list to choose from first; with one, its properties right away),
  all visible layers, all loaded layers or the current layer. With a wider scope the **Information** window lists the objects at the clicked place,
  grouped by layer, with raster values. Expand any object; **Show** selects it and zooms the map. The **3D** button opens the 3D view.
- The GUGiK base maps are ready-made tiles (WMTS), so they load much faster than WMS. When the tiles do not answer, the program uses WMS by itself. **BDOT10k** when zoomed out and **BDOO** when zoomed in
  change into the **Base map**, because their tiles are empty there. For a large-scale printout choose **BDOT10k (WMS, sharp at large scales)**.
- The **BDOT10k, orthophoto up close** basemap shows the BDOT10k map down to 1:10,000 and the standard orthophoto when you zoom in further. The scale in the coordinate bar decides; on a printout it is the scale of the map on the sheet, in an offline map the pixel size (map from 2.65 m, orthophoto below).
- The **north button** in the bottom right corner of the map shows its rotation (two fingers, or Alt+Shift and drag). A click turns the map north up; press and hold, or right-click,
  puts a lock on it, so the map cannot be rotated. The same removes the lock.
- For a WMS service you can choose the **response format** (GetFeatureInfo): in the information window or in the layer settings, **Attributes as**. The list has the formats from the service description that can be shown: XML and GML
  as a table, HTML as the server made it, plain text. The choice is remembered for the layer, and **Server response** shows the raw content.
- Web addresses in attributes (e.g. the download file in an index sheet) are links in the information panel, in the table and on the **Object** tab. For a field you can edit, use **Open in browser** below it.
- File layer properties have tabs: **Object** (attributes and editing of the selected object; selecting switches to it),
  **Layer** (saving, coordinate system, classes, drawing), **Style** and **Checks** (validation and quality control).
- **Check before submitting the file** (GML layer, **Checks** tab, **Check the file** button) shows three things. Clicking an item takes you to the feature, and Ctrl+Z undoes every fix:
  - **Arcs and circles** in EGiB, GESUT and BDOT500. Convert them to polylines one by one or all at once; **deviation** is the largest distance between the polyline and the arc (1 cm by default). Arc points from the file stay as vertices, and other features do not change at all.
  - **Elevations without a feature**, GESUT only: no feature points to the elevation with `rzednaObiektu`. Choose a feature (within 10 m, nearest first) and press **Link**. BDOT500 terrain heights are not reported, because they may exist on their own.
  - **Building footprint area**: no value, or a difference from the outline area above 1 m² and 2%. The **Enter** button puts in the outline area. With pillars and overhangs the difference may be right.
- **Conformity with the 2021 standard** (EGiB, GESUT, BDOT500, Polish national databases): turn on **GML 2021** next to the **Poland** switch, then press **Check against the schema** on the **Checks** tab of a GML layer. The program compares the file with the official schemas: classes, required fields and their order, dictionaries, value types, geometry kinds and references.
  - Errors are grouped by class and field; expand an item to go to a feature. The result is recalculated after every fix.
  - Empty optional fields and references to features outside the file (common in extracts) are listed under **Remarks**.
  - Archived versions of features are skipped. Files in the standard from before 2021 are not checked.
- **New EGiB, GESUT and BDOT500 objects** (with **GML 2021** turned on): the **Mapping** tab of a GML layer. To start an empty file use **Create file** in the **Layers** panel, with the **GML 2021** format.
  - **Kind**: choose a database or search by name or symbol code, e.g. `hydrant`, `OTKJ` (names are in Polish, as in the standard). The list shows the class and code of each kind.
  - **Namespace** is the start of the identifiers, e.g. `PL.PZGiK.1234.GESUT`. It is taken from objects already in the file; in an empty file you enter it. Identifiers and creation dates are assigned for you.
  - **Fields of new objects** apply to all objects you create one after another. An asterisk marks a required field; whatever is missing can be added later on the **Object** tab. A field that points to another object is filled with **Use selected**.
  - **Draw on the map** works as in other layers: snapping, typed coordinates, shapes. Drawing goes on until **Finish drawing** or Esc.
  - **Create from selected** uses the selected project points and features of other layers.
  - **From point codes**: the first word of the code says what it is and the rest numbers the objects (“SUWP 1”, “SUWP 2”). Symbol codes are assigned automatically; assign the chosen kind to your own codes and the program remembers it. Lines and polygons are made from points in table order, and a spot height takes the height of its point.
  - The **Object** tab shows every field of the class, including those not yet in the file, with dictionary values.
- **Changes to hand over** (**GML 2021** module, **Mapping** tab): objects added, changed and deleted since the file was loaded. Clicking goes to the object, and the button next to it discards the change or restores the object.
  - **Whole file with history** saves all objects and **Changes only** only those on the list. The moment of saving becomes the start of the new version (`startWersjaObiekt`, `wersjaId`) and the end of the previous one (`koniecWersjaObiekt`); `startObiekt` does not change. Several corrections of one object make one new version.
  - A deleted object stays in the file with the end dates of its version and of the object. The reason for deletion goes to the **Register of changes** (CSV), not to the GML file.
  - **Survey report number** is entered once: new objects and new versions in BDOT500 and GESUT receive it. A new version has no acceptance date, because that date concerned the previous one.
  - A checkbox includes or leaves out previous versions. The date rules come from the EGiB regulation; GESUT and BDOT500 have the same fields, but their regulations do not describe these rules.
  - **Export GML** and saving to the source file do not create history. After saving to the source file the list starts again, so save the change file first.
- **Map symbols** (**GML 2021** module, **Mapping** tab): EGiB, GESUT and BDOT500 objects are shown on the map and in prints with the symbols of the Polish base map regulation (Dz.U. 2021 item 1385, annex 4).
  - **Map scale** “as the view” matches symbols and object visibility to the scale on the screen. A fixed scale, for example 1:500, shows the drawing at its sheet size. An object that the regulation does not include at a given scale (for example a pipeline at 1:5000) then gets a simplified symbol, and so does everything farther out. With a fixed scale such objects are hidden, as on the sheet. A print always uses the scale of the sheet.
  - **Move labels** and **Rotate labels**: drag a label on the map. It is saved in the file as `PrezentacjaGraficzna`, Ctrl+Z undoes it, and Alt+click brings back the automatic label.
  - **Save labels to the file** saves the positions of the automatic labels of the selected objects, or of the whole layer when nothing is selected.
  - Slope ticks need the points `poczatekGorySkarpy` and `koniecGorySkarpy`, and the direction of stairs needs `poliliniaKierunkowa`. Without it the steps follow the longer side.
  - A style you set on the **Style** tab takes precedence over the symbol. The HTML map and the legend show simplified symbols. Control points and administrative boundaries are not part of these three databases.
- **GML object relations** (**GML 2021** module):
  - **Split** (**Editing** tab): select a parcel, a pipe or another line or area object and draw a line from boundary to boundary. The parts get new identifiers and copied attributes, and the original object ends when the change file is saved. Boundary points and heights stay with the part they lie on, and buildings and other objects refer to the right part. A building on both sides of the line refers to both parcels. Neighbours get vertices at the cut, unless shared vertices are switched off.
  - After splitting, correct what the program cannot know: parcel numbers, registered area, land use and new boundary points on the dividing line. Multi-part objects and objects with arcs cannot be split.
  - **By location** next to a reference field picks objects that match by location: boundary points at the parcel's vertices, the parcel under a building, the building of a block.
  - A new GESUT height lying on an object (within 5 cm) is linked to it at once. The program reports the others, and you can link them on the **Checks** tab.
  - Before deleting an object that others refer to, the program asks. Broken references are then listed in **Changes to hand over**, with the button **Remove broken references**.
  - **New like selected** gives the copy its own identifier.
- Panels, windows, tabs and layers appear and disappear smoothly, and the 3D view starts from above, like the map, and tilts.
  **Project → Appearance → Graphics card** shows which card draws the map. In the browser the program asks for permission on the first start. With **save power** the processor draws service layers, and the card draws files and the 3D view in power-saving mode (from the next start).
  On Windows **Program colour** is the system accent colour by default, darkened or lightened when needed to keep text readable. **Pikieta** restores the program's own colour.
  **Project → Appearance → Animations** has three settings: **smooth**, **smooth, without background blur** (when panning
  the map stutters, for example on weaker graphics) and **off**. The system "reduce motion" setting also turns animations off.

### Right-click menu

On a touch screen, press and hold. Text fields and links keep the browser menu.

- **Map**: copy coordinates, add a point here, measure distance from here, "what is here?" and open the place in a portal.
- **Object or point**: also attributes, select only this, zoom, edit geometry and delete. When there are several objects, you first choose one from a list.
- **While drawing and measuring** (mouse): finish the object, undo a vertex and end.
- **Layer tree**: zoom, table, drawing, style, new group, release from memory and delete.
- **Table**: actions on the row's object, and copying a value or the whole row (to paste into a spreadsheet).

## Selecting

Every table has the same buttons: points, file layers and service features loaded in the view. On a narrower screen they are in the **Selection** menu.

The **bin** in the table toolbar deletes the selected objects of a file layer. Ctrl+Z or the undo arrow restores them.

- **Select all visible**, **Invert selection** (among features matching the search) and **Deselect all**.
- **Select by attributes**: one or more conditions (field, comparison, value with suggestions), also on area, length and coordinates. **Custom expression** lets you type the condition, e.g. `"field" > 1000 AND $area < 500`.
- **Select by location**: features that intersect another layer, lie within it, contain it or are no farther than a given distance. You can compare only with its selected features or invert the condition.
- The rectangle, polygon and circle on the map select features of all visible layers and project points.

**Result** decides whether the selection is new, added to, removed from or narrowed within the current one. The window stays open, so conditions can be combined step by step.

## Analysis

The **Analysis** tab has tools for layers and rasters. Type a name in the search box or expand a category (expanded ones stay open). **History**, **Scripts** and models from a file are below the list. The result is always a new layer.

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

### Scripts

**Angles and azimuths.** Expressions support `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2` (in radians), `radians`, `degrees` and `pi()`. `$azimuth` is an azimuth in degrees: from start to end for a line, and for a polygon the direction of the longer side of the smallest rectangle around it (0–180°). The **Bounding rectangle** tool writes this azimuth to fields, in degrees and gons. In the raster calculator a power is `A^2` or `A**2`.

**Tree height and forest cover of parcels from a LAS cloud.** In the cloud properties run the elevation model from points twice: with ground only ticked (terrain) and with the highest point method without it (surface). In the raster calculator, surface minus terrain is vegetation height, and e.g. `where(A > 2, 100, 0)` marks cells with trees. Zonal statistics of that raster give the forest cover of each parcel in per cent, in the mean field.

**Analysis → Scripts** is a place for repetitive work saved as a few JavaScript commands: changing attributes by your own rule, a series of tools, reading a file
with an unusual layout, your own list for the report. Start with the **New…** list: it has ready examples. The commands are listed below the editor; their names are Polish.

```js
const w = await warstwa('dzialki')                              // a layer
const b = await narzedzie('bufor', { warstwa: w, odleglosc: 10 }) // a tool: buffer
for await (const o of b.kolejne({ geometria: false })) pisz(o.pola.numer) // print a field
```

- **Ctrl+Enter** runs the script, **Stop** interrupts it. On an error the program gives the line number.
- One **Ctrl+Z** undoes all changes of attributes, geometry and points from one run. New layers stay; delete them from the layer list.
- A script has no access to the internet or the disk. It reads or saves a file only when you choose it. It can, however, change or delete project data, so read
  someone else's script first.
- Scripts are stored in the program on this computer. A `.js` file moves them.

To run tools one after another a **model** is enough, with no code.

### Water and visibility

These tools work on an elevation model (DTM). Closed depressions are filled to their spill level for the calculation.

- **Streams**: flow lines with Strahler order, slope and catchment area. The threshold in hectares sets the catchment size at which a stream starts.
- **Catchments**: the area draining to the given points (culvert, outlet), with its area, heights and longest flow path. The point moves to the nearest stream by itself.
  The note "reach the raster edge" means the DTM does not cover the whole catchment. Without points you get subcatchments of all streams.
- **Flow raster**: catchment area of each cell, flow direction, depth of depressions (where water will stand) or the terrain without depressions.
- **Visibility from points**: from how many points each place is visible, with Earth curvature and refraction.

Culverts and bridges block water in a DTM: lower the raster there first or split the catchment yourself.

### Networks and routes

These tools work on any line layer: roads, utilities, streams. The points can be project points or a layer; each joins the nearest place of the network, and the field
`poza_siecia` says how far from it the point lies.

- **Shortest route**: through the points in layer order, in the shortest order (e.g. a tour of control points, up to 200 points) or from the first to each.
- **Nearest target**: for each point a route to the nearest targets, e.g. from buildings to hydrants.
- **Reach in network**: how far you can get for the given length or time (isochrones), as sections or an area.
- **Network connectivity**: numbers the parts that are not connected. Run it first: it shows breaks that routes cannot pass.

Lines connect at shared vertices and where the end of one lies on another. If the network has no nodes at junctions, turn on **Connect lines at crossings too**.
You can measure by length or time (one speed or from a field), with one-way streets from a field.

### Kriging

**Analysis → Kriging** makes a raster from points and takes the point weights from the variability of the data themselves. The variogram model is fitted automatically;
the program reports its parameters and a check: each point computed from the others. **Result: standard error** shows where the survey is too sparse. For data with a clear
slope in one direction and for scarps a TIN with breaklines is better.

### Overlaps and gaps

**Geometry → Overlaps, gaps** repairs a layer that should cover the terrain, such as parcels. An overlap goes to one feature, and a gap no wider than the given value joins a
neighbour. The field `zmiana_m2` tells how much the area changed. The original stays unchanged and the result is a new layer. Check for errors with **Topology** first.
The tool tidies up the drawing; the legal course of boundaries is decided by documents.

## Field book, control survey and heights

These tasks are in the **Measurements** and **Heights** groups (the **Calculations** tab or Ctrl+K).

- **Field book** reads an instrument file: Leica GSI (8 and 16 characters), Sokkia SDR or a table with a header (`st; seria; cel; hz; v; s; hi; hc; kod`). It averages both telescope faces and all sets, and gives the collimation **2c**, the index error **i** and the error of a direction.
  From there go **to tacheometry** (targets known in the project become backsights) or **to network adjustment**.
- **Averages and comparison** averages repeated measurements with standard errors, or compares a control survey with project points or another list, by number or by the nearest position.
- **Hidden point** computes a point from a rod with two prisms or from offsets to a measured target.
- **Register of changes** (the **Areas** group) compares parcels of two EGiB GML files, or one file before and after your edits: numbers, land registers, areas and land use classes, with divisions and merges recognised by position.
- **Change of height system** converts between PL-KRON86-NH and PL-EVRF2007-NH using the GUGiK difference model.

## Network adjustment

The tasks “Network adjustment” (Calculate → Control network) and “Levelling network” (Calculate → Elevations) adjust measurements rigorously by least squares.

1. Type or paste the observations: station, target, direction reading and horizontal distance; for levelling the points, height difference and line length.
   Separate measurements from one station with a different circle zero by a set number.
2. Points that are in the project are fixed. Clear “Fixed” in the list of points to have a point adjusted. Without fixed points the network
   is free: the shifts from the project coordinates are the smallest possible.
3. Enter the standard errors of the measurements. They set the weights.

The result is coordinates or heights, standard errors and ellipses (enlarged on the map, with the factor shown). Standard errors are computed from
the a posteriori m₀. Next to m₀ is the interval that holds it in 95% of cases when the errors were assumed well.

`v / σᵥ` is the residual divided by its standard error. When the largest exceeds 3.29, the program points to that observation as a possible blunder.
Correct it or exclude it before judging the next one, because one blunder spoils the residuals of its neighbours. “Not checked” means that an error in this
observation cannot be detected.

The program computes approximate coordinates of new points itself. When it cannot, it names the points, and you have to enter them in the project.
Distances must already be horizontal and, if needed, reduced to the reference level; the program only adds the projection reduction.

**GNSS measurements** (a collapsible part of the “Network adjustment” task) are adjusted together with total station data:

- **Vectors:** start and end number and geocentric ΔX, ΔY, ΔZ from the processing software. Accuracy is three standard errors or six covariances. Software usually reports errors that
  are too small, so there is a factor. Vectors work in PL-2000, PL-1992 and UTM. The start point should have a height, because a 100 m height error changes a vector by 16 mm per kilometre.
- **Positions (RTK, RTN):** receiver coordinates as an observation with an error, not a fixed point. Two positions are enough to tie the network.
- **Estimate rotation and scale of the vectors** when the fixed points come from an older control network that does not match GNSS. At least two control points are needed.

The adjustment is horizontal: no heights come from GNSS.

## New layer

**Map → New**, or **Create file** in the layer panel. Choose the name, geometry type, fields and file format, then draw.

- CAD-like tools on the **Editing** tab: in a line layer **Polyline**, **Line** (two points), **Arc** (through three points) and **Circle**,
  in a polygon layer **Polygon**, **Rectangle** and **Circle**. Selected objects: **Explode** (a polyline into
  segments, a multi-part object into parts, attributes in each) and **Join** (lines touching at their ends into one).
- In a line layer (DXF, DWG, GeoPackage… drawing) you can also draw a **Polygon** and a **Rectangle**. Shapefile is the exception, as it
  holds one geometry type.
- Modifying objects on the same tab, each undone with one Ctrl+Z:
  - **Offset**: click a line or polygon, then the side. Distance 0 makes the copy pass through the clicked place.
  - **Trim**: the clicked part of the line disappears up to the nearest edges.
  - **Extend**: the line end nearer the click reaches the nearest edge.
  - **Fillet**: click a corner of a polyline or polygon, or two lines in turn. Radius 0 makes a sharp corner from two lines.
  - **Chamfer**: the same, but a straight segment cuts the corner at the given distance from the vertex.
  - **Close gap**: click between the ends of two lines. The end in the edited layer reaches the other end (also from another visible layer).
  - **Array**: select features, enter the spacing and click a line or polygon edge in any layer. Copies stand on the line from the nearer end, or beside it at the original's distance; they can turn with the line (on the line: a feature drawn horizontally aligns with it). Works for points too. One Ctrl+Z undoes the whole array.
  - Every line and polygon in the visible file layers counts as an edge.
- Exact dimensions go into the **Next vertex** part of this tab (on a phone: in the drawing bar):
  - **length and angle** (azimuth, or the clockwise angle from the previous point; 200 g is straight ahead), **coordinates** or **offsets**;
  - Enter adds the vertex. An empty field takes the value under the cursor, so after typing only a length you click the direction;
  - a digit typed on the map goes straight to the first field, and the grey numbers show the current values;
  - **Direction every 100 g** draws at right angles to the previous segment (the first one: from north), **every 50 g** also diagonally.
- Enter with no values typed finishes the feature, Backspace removes the last vertex.
- Drawing continues after each feature; Esc ends it. You can also add features to a layer loaded from a file: **Draw features**.
- A layer **with heights** has H at every vertex: from a raster (DEM) or constant.
- **Save** uses the chosen format. Until then the layer is kept in the program and in the project file.

## Offline map

**Web services** tab, **Offline map** button: a part of the visible basemap and overlays in one GeoTIFF file, for trips without coverage.

- The area is the current view or a drawn rectangle. **Ground pixel** sets the detail: 0.25 m is enough for an orthophoto, 0.1 m keeps
  labels on a base map readable. The limit is 400 million pixels (1 km² at 5 cm).
- On a computer you choose where to save the file. In a browser and on a phone the map stays in the app storage and comes back after a
  restart; from there you can also save it to a file or delete it.
- The map is an ordinary raster layer, so QGIS and QField open it too. You can turn the services off after downloading.
- A service that did not answer is listed below the button. The OpenStreetMap policy forbids downloading for offline use, so that basemap
  is blocked.

## Form and field rules

Edit the attributes of the selected feature on the **Object** tab. In the layer properties, under **Form and field rules**, set for each field:

- a **list of values** (per line `value; description`), also taken from the values already in the layer. The form then offers a choice and the table gives hints;
- **required**, a **from–to** range and a **caption** shown instead of the field name;
- the **value for a new feature**, e.g. `R` or `$dzis` (today's date). A drawn feature gets it at once.

The program does not accept a value that breaks the rules. **Check features** checks the existing ones and selects those that do not match. **From a QML file** reads lists,
aliases, ranges and required fields from a QGIS style. The field calculator does not check the rules. The rules are kept in the project, not in the layer file, and do not work for GML.

## Attribute table as a form

The **Form view** button above the attribute table splits it in two: a narrow list of features on the left and a large form of the chosen one on the right. **List by** picks the list column, e.g. the parcel number or a surname.
The arrows go to the previous and the next feature. Filter, sorting and selection work as in the plain table, and the program remembers the chosen view.

## EGiB data from a GML file (Poland)

**Linked objects.** In the Polish land register a parcel points to a register unit, a share to a person and a building to a parcel. On the **Object** tab such a reference shows a description instead of an identifier:

- a click expands the data of the linked object in place, also further levels: parcel → register unit → share → person,
- the arrow goes to that object, and **Back to: …** returns to where you came from,
- below are the objects that point to the chosen one, e.g. buildings and shares. One button selects the whole group.

References also work in other GML files (GESUT, BDOT500). The program lists those missing from the file.

**Saving to GeoPackage.** The **GeoPackage** button on the **Layer** tab saves the whole GML to one file with each class as a separate layer. Classes without a position (persons, shares, documents) are there too, only without geometry.
Hidden classes and map labels (`PrezentacjaGraficzna`) are left out.

**Parcel extract.** Select a parcel and choose **Extract** on the **Object** tab or **Extract from the file** in the right-click menu (there for all selected parcels, at most 100). You get the parcel data, land uses and classes,
the register unit with its subjects and shares, buildings, premises and a drawing at the chosen scale. Print it or save it as PDF or HTML. The document is in Polish.

- It is for information only and does not replace the official extract issued by the county office.
- Owners and land and mortgage registers can be switched off. PESEL numbers are left out by default. Personal data from the register is protected, so print only what you need.
- A public GML without the descriptive part has no persons or shares. The extract then shows only what the file contains.

## Editing shared boundaries

Select an object and choose **Edit geometry**. The **Editing** tab opens in the ribbon (on a phone: a bar on the map):

- **Vertices**: drag a vertex or an edge (new vertex); Alt and click removes a vertex;
- **Delete**: the clicked vertex is removed;
- **Move object**: drag the whole object;
- **Snapping**, on or off; choose the targets next to it: vertices and points, intersections, segment midpoints, perpendicular to edge, edges. A pink mark shows what the cursor caught;
- **Delete object**; **Finish editing** at the top of the tab or Esc ends the editing.

The same tab is used for drawing and sets vertex heights of a 3D layer. The buttons at its top then undo a vertex and finish the object.

**Shared** on the tab (and **Shared vertices** in the layer panel) decides what happens to the objects that have the same vertex (within 2 mm):

- **in this layer** (default): they change with the edited object, e.g. neighbouring parcels, contours and boundary points of one EGiB file;
- **in all visible layers**: also in other files;
- **leave neighbours unchanged**: only the edited object.

Ctrl+Z undoes all of these changes at once. Hidden objects (class switched off or filtered out) do not change. A removed vertex stays in a neighbour if it joins another
boundary there; the program tells you. A neighbour's vertex in the middle of an edge, with no counterpart in the edited object, does not follow that edge: the topology check finds such places.

## Textured 3D models

The **Add file** button in the **Layers** panel loads as a model OBJ, glTF, GLB, PLY with faces and a ZIP with such a set. A model is a single layer: it has textures but no
feature table. Load solids with attributes (CityGML, CityJSON, OBJ without textures, LandXML) with the same button; to load an OBJ without textures as a layer of solids, pick it inside a ZIP archive.

- **OBJ:** in the browser select the OBJ, the MTL and the images together. On the desktop the OBJ is enough, the program finds the rest in the same folder.
- **Position:** the offset is read from `offset.xyz` (Pix4D) or `metadata.xml` beside the model. A model with local coordinates is placed at the map centre;
  set its coordinates, rotation, tilt and scale in its properties, or fit it to points (below).
- The 2D map shows the model from above. Point heights, drawing with heights and measuring in the 3D view work on its surface.
- **Operations:** a height model from above and an orthophoto, both as GeoTIFF.
- Compressed models (Draco, meshopt) are not read. Save them without compression or as OBJ.

## Fitting a cloud or a model to points

A scan without georeferencing is placed at the map centre in the project CRS. In the layer properties, under **Position**, you can move and rotate it by hand or
fit it to project points:

1. Load the coordinates of the targets or other control points into the project.
2. **Paste a list** with the coordinates of these points in the scanner system (no. x y z). Pairs are made by number. Instead, you can use **Add point** and
   pick the place in the cloud on the map or in the 3D view.
3. Check the residuals. The point that disagrees most with the others is marked in red; uncheck it if it is wrong.
4. **Fit**.

- Without extra options only the shift and the rotation about the vertical change: 2 points are enough, and the height is the mean of the points that have one.
- **Fit scale** is needed for models made from photos. A scanner has its own scale, so it is off for clouds.
- **Fit tilt** is for files whose z axis is not vertical. It needs 3 points with heights, not on one straight line.
- The file does not change. **Save cloud as LAZ** under **Operations** writes the whole cloud in its new position, with the CRS. It also converts E57 and PLY to LAZ.

## Point cloud processing

In the cloud properties, under **Point processing**. The result is a new LAZ file that appears on the map at once.

- **Noise removal**: points far from their neighbours get class 7 or are removed from the file. Do this before ground classification.
- **Ground classification**: SMRF or CSF. Ground points get class 2. The **Largest object** should be wider than the largest building, and the **Terrain
  slope** steeper than the real terrain. Use the ground to build a terrain model: **Operations → Elevation model from points**, class 2 only.
- **Height above ground**: the height of trees, buildings and wires regardless of the terrain. Colour: "height above ground".
- **Comparison with another survey** (M3C2): the change between two surveys, such as a growing heap or settlement. Open the properties of the **older** cloud and
  pick the newer one. Both must have the same CRS. Grey points are changes smaller than the accuracy; the **Alignment error** raises that threshold.

Processing keeps the cloud in memory: up to 25 million points on a computer (comparison: 2 × 12 million), up to 6 million in the browser (2 × 3 million).

## GPS position and field records

The **GPS** button on the map (phone browser and the Android app) shows where you stand: a dot, an accuracy circle and the direction of movement.

- **Measure here** averages the position over the chosen time. Then type a number and a note, add a photo and **Save point**. The point goes to the project and the note to the Code column.
- **Guide to a point** gives the distance and the shift north and east to a project point; an arrow too while you move.
- **Record a track** turns your route into a line layer.
- **Save the list and photos (ZIP)**: a CSV file and a folder of photos. The records are stored only on the device, so do this when you are back.

A phone alone is accurate to a few metres. Use it to find points and take notes, not as a survey. Averaging reduces jitter but does not remove the error of the whole
series. Heights from a phone are not saved because they are ellipsoidal. The GPS position is in WGS 84 and the program takes it as ETRS89.

### Collecting features into a layer

**GPS → Collect features into a layer** or **Map → In the field** adds points, lines and polygons to a chosen layer (other than GML), with attributes and a photo. If there is no layer, a new one is created with fields for a description, photo, time and accuracy.

1. Choose the layer and, if it accepts different features, the kind.
2. Choose where vertices come from: **My position** (GPS, averaged if you like) or **Crosshair on map** (move the map until the place is under the crosshair). You can mix both in one feature.
3. Place the vertices; the distance from the last one and the length or area are shown. **Undo** removes the last one.
4. After finishing the feature (at once for a point) a form with the field rules of that layer opens. The feature is already saved by then. **Photo** takes a picture and writes it to the field.
5. **Done** checks the fields and returns to collecting.

An unfinished feature is kept, even after the program closes. Collecting works without a network; in a browser, open it before you lose coverage and keep the tab open. **Offline map** saves a basemap for the trip.

### Field package

One file carries the project from the computer to the phone and back. Field changes do not overwrite office work: you choose them from a list.

1. On the computer: **Project → Field package**. Check the layers, offline maps and photos, and for large data **only features in the view on screen** (GML is always included whole). **Save package** creates a `.pikteren` file.
2. Send the file to the phone and open it in Pikieta: **Project → Open**. Work as in any project, also without a network.
3. On the phone: **Project → Field package → Save changes to send back**. Send the file to the computer.
4. On the computer open the project the package came from, then the returned file. The program lists new, changed and deleted features, and also points, annotations, calculations, new layers and GPS records. **Accept selected** applies the checked ones.

| Situation | What the program does |
|---|---|
| the same field or shape changed on both sides | shows both versions and unchecks the item; if you check it, the field version wins |
| different fields of the same feature changed | merges them without asking |
| a feature deleted on the computer but changed in the field | unchecks it; if you check it, it is added again |
| you send the same package back a second time | shows only what has not been accepted yet |

**Ctrl+Z** undoes changes accepted into layers. New features in GML layers are not transferred yet. Opening another project on the phone ends work with the package, so send the changes back first. The file is not encrypted: if it contains personal data, send it in a secure way.

### RTK receiver

In the GPS window choose **GNSS receiver (RTK)** (turn GPS off first if it is running) and connect:

| Where | How |
|---|---|
| Desktop app | serial port (USB, Bluetooth paired in the system) or network (TCP) |
| Android app | network (TCP), e.g. the receiver's Wi-Fi |
| Chrome or Edge | serial port or Bluetooth; the browser asks which port to connect to |

The receiver must send NMEA sentences: **GGA** (position), and preferably **GST** (errors), **GSA** (PDOP) and **RMC** (direction of movement). Without GST the errors are only estimated.

- **RTK corrections (NTRIP)**, app only: enter the server, port, user and mountpoint (a button fetches the list), e.g. ASG-EUPOS. The program passes corrections
  to the receiver and sends the server a position every 10 s. A lost connection comes back by itself.
- **Heights**: normal PL-EVRF2007-NH (PL-geoid-2021) or PL-KRON86-NH (PL-geoid-2011) computed from the ellipsoidal height, or taken straight from the receiver geoid.
  Geoid models: © GUGiK, CC BY 4.0 licence. Enter the **antenna height** above the point and the program subtracts it.
- **Measure only with a fixed solution** skips float and autonomous epochs while averaging.
- **Save as a check** compares the measurement with a project point and stores the differences without changing the point. **Average with the previous one** sets
  the point to the mean of all its measurements.
- **Guide to a point** shows millimetres and the height difference.
- **GNSS log to report** puts coordinates, solution, errors, satellites, PDOP, number of epochs, antenna, time and check results in the report.

Corrections must be in ETRF2000 (PL-ETRF2000), as in ASG-EUPOS: the program does not convert coordinates from other realizations.

## Cross-section

**Map → Cross-section** draws a vertical section along a line through all visible layers. Draw the line on the map or take it from selected points or a selected line.

- **Terrain**: each elevation raster is a separate line (e.g. DTM and DSM). Without a raster the terrain comes from a TIN.
- **Utility lines**: a circle at the height where they cross, with a label. A line without a height has an empty circle on the terrain.
- **Buildings and solids** with heights are cut by the plane, and **point clouds** are shown within a strip on each side of the line.
- **Parcels** and other polygons without heights go to the table below the drawing. The texts are the labels set in the layer style.

The horizontal and vertical scales are automatic or chosen from a list. **Save PDF to scale** gives a page to print at 100%. The cursor on the drawing shows the same place
on the map. The **Terrain profile** calculation remains for reports with slopes between points.

## Annotations

**Map → Annotations**: a text with a leader, an arrow, a line, an area and a dimension. They do not change layers, are saved with the project, printed with the map and undone with
Ctrl+Z. They open on the **Annotations** tab below the fixed ribbon tabs (in a window on a phone). While it is open, drag arrow ends and texts on the map. Drawing snaps to project points and layer vertices, so a dimension between them is exact. A dimension is the
length in the map CRS, without reductions.

## Georeferencing a scan

A scanned map, sketch or a photo of a document (PNG, JPEG, TIFF, PDF) can be placed on the map using points with known coordinates. Open it with
**Add file** or **Project → Scan**. A PDF first asks for the page and resolution.

1. Choose the **Scan CRS**: the one used by the grid crosses on the map. It may differ from the project CRS.
2. Click a grid cross, a control point or a corner on the scan. Drag the cross to correct its position.
3. Say where it is: click the same place on the map, or type its coordinates **X Y** (north, east) or the number of a project point.
4. With enough points you see the residuals, the standard error and the scan outline on the map. A point that does not fit the others is marked red.
5. **Georeference and add to the map** saves a GeoTIFF in the scan CRS and adds it as a raster. Doing it again replaces the previous layer.

| Transformation | When | Fewest points |
|---|---|---|
| Helmert | undistorted scan, rotation and scale only | 2 |
| Affine | ordinary paper map: different shrinkage in each direction | 3 |
| Projective | photo of a sheet taken at an angle | 4 |
| Polynomial, degree 2 and 3 | warped or stretched sheet | 6 and 10 |
| Thin plate spline | local distortions, many points | 4 |

- Use more points than the minimum and spread them over the whole sheet. Only extra points reveal mistakes.
- The spline passes exactly through the points, so its residuals are zero. Look at the distance "without this point".
- A message about a mirrored scan usually means that X and Y are swapped.
- **Save points** writes a `.points` file that QGIS reads too. The program remembers the points of the last 10 scans.
- **Save world file** (Helmert and affine) leaves the scan unchanged and saves its position beside it.
- A PNG or JPEG with a JGW, PGW or WLD file opens directly as a raster. In the browser select both files together.

## 3D view

**Map → 3D view**, or the **3D** button on the bar on the left of the map, shows the area visible on the map.

- The **terrain** comes from the visible elevation raster or from a TIN layer. Without them it is a plane.
- The 2D map (basemap, services, layers) lies on the terrain as an image.
- For each layer you choose how it is shown: on the terrain, with its own heights, or as solids from footprints with a constant height or one from a field.
- The terrain has no edge: when you move or zoom out, the scene loads terrain, map and solids around the new place in the background, and a simplified horizon is visible further away. Solids stand only near the camera. Beyond the loaded terrain model the horizon takes the height of its edge, so it is not real terrain.
- Gestures work as on the map: dragging moves, the right button (two fingers on a tablet) rotates and tilts, the wheel or a pinch zooms to the cursor. A click selects a feature.
- The north button turns the view north up; held or right-clicked, it locks rotation. Keys: arrows move, with Shift they rotate, plus and minus change the distance.
- Terrain, light and layer settings are on the **3D view** ribbon tab. **2D map** returns to the place you are looking at.
- **Drawing** is on the **Edit** tab, with the same shapes and typed values as on the map. Vertices land on the terrain, a roof or another solid.
  The cursor shows the length, azimuth and height difference, and the marker turns orange when it snaps to a vertex, edge, midpoint, project point or cloud point.
  In a layer with heights, the **Draw** list chooses **on the surface** (with an offset above it), **on a level** of constant height, or **vertically** above the last vertex.
  **Solid**: after the footprint, point at the height with the cursor (it snaps, e.g. to a neighbour's roof) or type it. In a layer with heights this makes the floor, walls and roof.
  In a flat layer, first set **3D view → solids from footprints** and **Height from field**: the height is saved in that field. A feature with an empty field lies on the terrain. Shapefile cannot store solids.
  On a tablet, move the scene under the crosshair and tap **Place vertex here**, or just tap the place.
- **Editing**: select a feature and choose **Vertices** on the **Edit** tab. Dragging a vertex moves it in plan and keeps its height; the blue handle above the selected vertex changes only the height. An edge midpoint adds a vertex, Alt+click or **Delete** removes one, **Move feature** moves the whole feature. You can also type the coordinates of the selected vertex. A corner shared by the walls of a solid changes in all of them at once.
- **Measure** gives the length in space, the horizontal length and the height difference; it snaps like drawing does.
- **Settings → Sun and shadows** lights the scene for a chosen date and time (device time), so you can see when a building shades its neighbour. Terrain, solids and models cast shadows; point clouds do not.
  Keep exaggeration at 1× for analysis. It is a preview, not a formal sunlight calculation.
- **PNG** saves an image, **GLB** the terrain and solids for 3D software.

**GML with heights.** If the geometry in the file has a third coordinate, objects stand in 3D at their own height, and editing and export to other formats keep it. In GESUT, conduits are
usually flat and heights are given by `GES_Rzedna` objects. The program links them to conduits (by a reference in the file or by position on the conduit) and interpolates linearly
between them. A device with a top and a bottom height, e.g. a manhole, is a vertical segment. The **Terrain opacity** slider reveals what is below ground. Objects without heights stay on the map image.

The image on the terrain does not change the data. To give a 2D layer real heights, use the **Vertex heights** tool: it drapes the layer onto a raster or a 3D layer (TIN, solids). You can tick several rasters, e.g. adjacent terrain model sheets: at the seam the height comes from both, and where they overlap the sheet ticked first counts. “Solids from footprints”, “Earthwork volume” and “Raster values at points” work the same way.

Solids are read from CityGML, CityJSON, OBJ, DXF, DWG and LandXML, and saved to OBJ, DXF, GeoPackage and other formats with heights. The other tools are in the “Heights and 3D” group: TIN model with breaklines, solids from footprints, 3D measurements and earthwork volume.

**Triangle mesh (TIN)** from points: the **Create mesh (TIN)…** button in the properties of a point layer (**Layer** tab) or **Analysis → TIN mesh**, also for project points. Heights come from the geometry or from a field. **Breaklines** (slopes, edges, ditch axes) are optional: triangle edges follow them and no triangle crosses them. Lines without heights take them from nearby points, and crossing lines are split where they cross. **Longest triangle side** removes long triangles at the border.

## Layouts

**Map → Layouts**. Choose the paper and a template, then move elements with the mouse or arrow keys (Shift: 10 mm steps).

- The map **scale** is exact in the PDF. When printing, set 100% in the printer dialog, without fitting to the page.
- Texts and the title block accept variables, e.g. `{skala}` (scale), `{uklad}` (coordinate system), `{data}` (date).
- A **sheet series** splits an area into sheets or makes a separate sheet for each feature. Insert feature fields by name, e.g. `{numer}`.
- The point list and the report continue on further pages by themselves.
- **Clockwise rotation** aligns the map, e.g. with a street. The content, grid and north arrow turn; labels stay horizontal. A sheet series
  then splits the area in rotated strips.
- **Chart** counts layer features, their area, length or a field sum, grouped by a chosen field: bars or a pie. The pie shows at most six
  parts; smaller groups are collected as “other”.
- **Cross-section**: draw a line in **Map → Cross-section**, then add the element. The scale is exact; a drawing that is too large is cut off
  and the editor says so.

## PDF with a map position (GeoPDF)

PDF files from **Layouts** store the position of every map, also rotated and on every sheet of a series, so QGIS opens them in the right place.

The other way round: when you open a PDF that stores a position with **Add file**, the georeferencing window shows **Load onto the map**. The map is cut out of the page and placed without control points.
The older LGIDict notation (old TerraGo and ArcGIS files) is not read; georeference such a file with points.

## Map as an HTML file

**Map → HTML map** saves the visible layers in a single file. Any recent browser opens it on a computer or phone, without Pikieta, a server or a network. The reader can pan and zoom, switch layers, see the legend,
and click a feature for its attributes and photos.

- **Fields** are chosen per layer. Anyone who gets the file can read every selected field, so those that look like personal data (owner, address, national ID, land register number…) start switched off. They are recognised by name, so review the others too.
  You are also warned when an unselected field still shows up in labels or the legend.
- **Extent**: whole layers, or only the features in the view on screen. For large layers the view is the better choice.
- **Background**: an image of the basemap, services and rasters stored in the file (blurred when zoomed far in), or a basemap loaded from the internet if the service supports the project coordinate system.

Annotations, the 3D view and the table are not included.

## Command line and AI agents

The command-line tool is in Polish only.

```bash
pikieta narzedzia
pikieta narzedzie bufor --warstwa gas.gpkg --odleglosc 50 --polacz --wynik zone.gpkg
pikieta narzedzie centroidy --warstwa data/*.gpkg --wynik 'results/{nazwa}.gpkg'
pikieta narzedzie model.json --gas gas.gpkg --parcels parcels.gpkg --wynik result.gpkg
```

Several files after one parameter give a separate result for each; `{nazwa}` is the input file name. A model file can be given instead of a tool name; `pikieta narzedzia model.json` lists its parameters.

In **Flow raster**, **Kriging** and **Reach in network**, the **Result** field from the tool window is `--rodzaj_wyniku` here, because `--wynik` is the output file:

```bash
pikieta narzedzie splyw --raster dem.tif --rodzaj_wyniku kierunek --wynik direction.tif
```

`pikieta mcp` is an MCP server with the same calculations and analyses for Claude Code and other agents. See the [README](../README.md) for setup.

The 1965 system with the grid: `PIKIETA_TRANSPOL=/path/PL_grid_001.bin pikieta transformuj 2172 2178 X Y`.

## Troubleshooting

- **A tool opens empty:** a new version of the page was published in the meantime. The program then shows a **Refresh** button; the project stays.
- **A service does not show:** **Web services → Debugger** shows the request and the server response.
- **A layer is in the wrong place:** the file may not state its coordinate system. Change it in the layer properties or change the project system.
- **A service is missing from a layout:** the server does not allow the image to be saved from a browser. Use the desktop version.
- **A bug:** report it on the [project page](https://github.com/Rzezimioszek/pikieta/issues) with the steps to reproduce. Do not attach personal data from land registers.
