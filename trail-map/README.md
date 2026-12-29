# Trail map for guides (first version)

A 3D terrain map where you upload trails and get Komoot-style numbers for each one.

## How to open it
Unzip the folder and double-click `index.html` (Chrome, Edge, Firefox or Safari). It needs internet for the map and elevation tiles.
If your browser blocks it from a file, run `python3 -m http.server` inside the folder and open http://localhost:8000.

## What it does
- Upload: shapefile as .zip (or .shp + .dbf + .prj picked together), GPX, KML, GeoJSON. Each line becomes one trail; points/areas are skipped. Name comes from a "name"/"title" field.
- Numbers per trail, from the terrain model (Terrain Tiles on AWS, ~10 m grid), sampled every 10 m: distance, ascent, descent, highest/lowest point, downhill/uphill/flat km, average and max slope, km per steepness band, slope-coloured profile. If the file has its own elevation, those totals are shown beside it for comparison.
- Level (Beginner / Intermediate / Advanced / Expert), worked out from the slope: the average and the steepest tenth of the trail, downhill, uphill or both by type. The guide can correct it.
- Draw a route: click the map to add points and the line follows trails and roads between them. Prefer trails, dirt roads or paved roads; drag points or the line; straight lines, undo and redo, back to start, reverse; live distance, climbing, profile and what you ride on; save it as a trail or download a GPX. Saved trails count as ways too, and any of them can be changed as a new route. An unfinished route is kept in this browser.
- Click a place (peak, viewpoint, water, café, parking and more, from zoom 14) or any spot: a card shows what it is and how high, and starts a route there or adds it to the one being drawn.
- Find a place by name (press Enter).
- Emergency exits: opening a trail suggests the spots where a group can leave it for a road or dirt road, with the walk out, the longest part without an exit, and coordinates to give to rescuers. The guide adds, names, notes, checks or removes them. They show on the map and the profile.
- Emergency: the red button opens `../emergency/`, a simple page with the ways out on foot from where you are to an asphalt road, the nearest hospitals, the emergency numbers of the country, and your location to send on WhatsApp or by SMS. Areas and trails saved there beforehand work without internet. It shares files from this folder: when one of them changes, raise VERSION in `../emergency/sw.js` and match the `?v=` numbers there and in `../emergency/index.html`.
- Guide fields: country and region (asked when a file is added; the tour planner filters by them), technical grade S0–S5, type (Downhill / Climb / Mixed, suggested automatically), notes, reverse direction.
- Map: our own light outdoor map (forests, contour lines, trails coloured by OpenStreetMap's S grade, roads, names), satellite or OpenTopoMap, 3D terrain, trails coloured by level, selected trail coloured by slope, hover the profile to see the spot on the map.
- A signed-in guide's trails are saved to their account (table `guide_trails`, private to them) and feed the tour planner. For everyone else the library is saved in this browser. Use Export / Import library (.json) to back it up or move it to another computer.

## Guesses to confirm
- Exits: at most 2 km on foot, at least 250 m apart, dirt roads count as reachable by car unless OpenStreetMap grades them S3 or harder (constants at the top of exits.js).
- The slope limits for each level (`LEVEL_LIMITS` in terrain.js).
- How much each style avoids each kind of way (`STYLES` and `HARD` in router.js), and the riding time (the tour planner's Intermediate pace).
- Level names and colours, and using the S0–S5 singletrail scale for technical grade.
- Ascent method: 40 m smoothing + 3 m threshold (change in Settings).
- Satellite imagery (Esri) and topo (OpenTopoMap) are free for light, non-commercial use; a paid tile provider is needed for a public service.
- Ways for drawing come from OpenStreetMap through OpenFreeMap (free, commercial use allowed, no uptime promise). Place search is OpenStreetMap's Nominatim: at most one request a second for the whole site, so a busy site needs another provider.
- Samples are made-up lines near Finale Ligure, only for trying the app.

## Files
index.html, app.js (interface), terrain.js (elevation maths, also runs in Node), router.js (finds the way, also runs in Node), exits.js (suggests emergency exits, also runs in Node), route-planner.js (drawing routes), map-style.js (the outdoor map and its places), poi-icons.js (Maki signs, CC0), lib/ (MapLibre GL 4.7.1, @mapbox/vector-tile 3.0.0 with pbf 5.2.1, maplibre-contour, shpjs 6.1.0, togeojson 5.8.1), samples/. Shared with the planner: ../guide-trails.js (countries, regions, loading saved trails).
