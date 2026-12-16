# Cloudburst Map

An interactive relief sculpture of your hometown, spun off from [Onion Map](https://onionmap-rose.vercel.app/). The original map remains a separate app.

## Local setup

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env.local`.
3. Set `VITE_MAPBOX_TOKEN` to a public (`pk.`) Mapbox browser token with access to the Studio style.
4. Run `npm run dev`.

The default view is Lēʻahi (Diamond Head) at `#14.83/21.26235/-157.81381`. Pan with two fingers or a mouse drag, pinch or use a mouse wheel to zoom, right-drag to orbit, or search for another place. Navigation resamples the overlapping water depths; water outside the new patch is discarded.

Selected Oʻahu landmarks use Hawaiian names first in every language. Sources include [Hawaiʻi State Parks](https://dlnr.hawaii.gov/dsp/parks/oahu/diamond-head-state-monument/), the [Hawaiʻi Board on Geographic Names](https://files.hawaii.gov/dbedt/op/gis/bgn/HBGN_Meeting_20240903_05-OahuPlaceNames.pdf) and [Punahou School](https://www.punahou.edu/building-facilities-detail?pk=158063).

Choose a tool in Map settings. **Burst** (default): hold to grow a cloud and release for rain. A second touch cancels the charge. **Pour**: hold and drag for continuous rain. **Soak**: click or tap for a brief shower across the map, or hold and drag up for heavier rain and down for lighter rain. Release to let the clouds clear. Space uses the selected tool at the center; Shift-drag is a shortcut for Pour. Streets are drawn in ink for orientation and do not alter the terrain.

Three.js renders a square of the original map over Mapbox Terrain-DEM. The 225 × 225 model uses persistent edge flows driven by differences in surface height. Mapbox Streets v8 waterways lower the bed; mapped water polygons receive runoff at local elevation. The edges drain freely. Heights, incision depths, flow rates and time are artistic exaggerations, not surveyed drainage, underground pipes or a flood forecast.

The visible relief moves inside a 337 × 337 sample with a quarter-view of extra terrain on each side. Panning and pinching request fresh tiles during the gesture. If a gesture outruns the network, the view stays within loaded terrain until the next sample is ready.

When browser privacy protections prevent Mapbox GL from enabling terrain, the terrain worker decodes [Mapbox Terrain-RGB](https://docs.mapbox.com/data/tilesets/guides/access-elevation-data/) PNGs directly instead of reading elevation through a canvas. This uses the same public Mapbox token and incurs Raster Tiles API requests only on the fallback path. Safari protections can stay on.

Mapbox elevation reads run in short batches on the UI thread. A reusable Web Worker prepares drainage areas, water masks, shore distances, bridge vertices and Niagara’s flow field. It also converts the full-resolution map snapshot and single-channel stream mask into pixel buffers. During a pan the renderer uploads the next map in bands across frames, keeping the previous terrain visible until the new texture is complete. Browsers without workers, OffscreenCanvas or createImageBitmap prepare terrain locally and upload the map canvas directly.

Land colors adapt to the visible elevation range, from pale cream in valleys to soft ochre on high ground. The lower-right scale shows the local range in feet or meters, initially based on browser locale. Change units under Map settings → Elevation.

A quick drag coasts briefly on release. Pinch and wheel zooms have a shorter, subtler glide. Grab the map to stop it, or pause before releasing for a precise stop. Reduced motion disables both glides. Trackpad panning uses the device's own inertia.

The map preloads a wider, lower-detail terrain patch for long drags. It switches to this buffer before reaching the edge of the detailed view. Zooming in can temporarily magnify the loaded terrain by up to 2.5 zoom levels while you navigate. The map restores full detail when navigation settles and can reuse the previous view when zooming back out. The URL follows the settled view, not the hidden map used for preloading.

Vertical exaggeration adjusts continuously as you pan or zoom, easing toward the new relief over roughly a second or two. Jumping to another place or enabling reduced motion applies the scale immediately.

Choose a landscape from Gallery or tap My location for a one-time browser location request. Like other views, the map center appears in the URL; check it before sharing.

The Gallery button, destination names and subtitles, and rain hints use the first supported browser language: Arabic, Bengali, Chinese (Simplified or Traditional), English, French, Hindi, Japanese, Portuguese, Russian or Spanish. Other languages fall back to English. Map labels and elevation units are independent of this choice.

Regional views such as the Rocky Mountains and Himalayas use exaggerated relief on the same 225 × 225 grid. Small islands and valleys can disappear at this scale. Below zoom 4, labels show major countries instead of cities. Below zoom 8, up to two summits are shown from a short hand-picked list per continent.

Open Settings to toggle place labels, peak labels, water labels and streets independently. Cities use dark gray dots and names in their original case. Neighborhoods use green capitals. Blue italic names come from Mapbox Streets’ natural labels where available. The Streets switch also hides bridge decks without changing runoff.

The bar beside the elevation scale shows the fraction of peak rainwater remaining since the landscape was last dry. Its label estimates simulated volume in cubic meters (m³) or acre-feet (ac-ft), following the elevation units. It uses the map scale at the center of the view, not measured rainfall. Tap the **×** under the bar at any time to drain it. Starting another storm interrupts the drain.

Mapped water stays blue and never counts toward the meter. The shoreline gradient is artistic. Farther offshore, [Mapbox Bathymetry v2](https://docs.mapbox.com/data/tilesets/reference/mapbox-bathymetry-v2/) adds depth bands from GEBCO. These coarse ocean contours (native zoom 0–7) affect shading only, not the coastline, runoff, or riverbeds. Where only stream centerlines are mapped, widths are estimated from the local DEM catchment, not surveyed banks. Between zoom 12 and 13, the app requests and caches extra zoom-13 Streets tiles so tributaries can fade gradually at wider scales.

The cutaway has a thin base at sea level. Its flat bottom drops as the lowest visible DEM elevation rises, with compression at high altitudes so the slab stays in frame. Local peaks add the same exaggerated relief as the surface. The blue cross-section uses mapped channels and distance from shore to suggest deeper water offshore, not measured bathymetry. It does not change the runoff simulation.

Mapped river and stream centerlines carry moving highlights even without rain. The elevation trend along each visible line estimates downstream direction; flat reaches use the line's mapped order, which can be wrong. Steep downhill sections pick up speed and whitewater on the relief surface. These effects don't add water to the rain simulation. Water polygons without centerlines retain their ordinary shimmer.

Niagara uses a steady hydraulic head field between upper and lower water levels (approximately 155 m and 97 m in the DEM). This drives the surface pattern, not a prediction of discharge. The falling sheets follow simplified [Horseshoe](https://www.openstreetmap.org/way/56539663), [American](https://www.openstreetmap.org/way/217355188) and [Bridal Veil](https://www.openstreetmap.org/way/162157664) outlines © OpenStreetMap contributors, [ODbL](https://www.openstreetmap.org/copyright). The grid cannot resolve every island or the talus below American Falls. Bridge decks use mapped road spans and estimated bank heights, not surveyed clearances.

The compass follows the tilt and rotation of the relief. Drag it horizontally or use its arrow keys to rotate. Click it to face north.

Try a burst over Māmalahoa in the Hanalei Valley gallery view. A fraction of hillside rain drains gradually through steep gullies, then joins the surface simulation. Moving water generates foam, spray and mist. Edge ribbons show runoff leaving the slab and mapped stream crossings with an estimated downstream direction.

**Map settings → Land use** is an off-by-default experiment. Try Mānoa Valley and San Francisco in Gallery. Green marks mapped woods; a slightly darker shade of the base gold marks residential, commercial and industrial polygons. These [Streets v8 land-use classes](https://docs.mapbox.com/data/tilesets/reference/mapbox-streets-v8/#landuse) are not canopy percentages or impervious surface measurements. Coverage varies, polygons can overlap, and uncolored areas are not necessarily bare. From zoom 5, the overlay uses a separate Streets source capped at the travel view's tile level or zoom 12, whichever is lower. This keeps residential polygons consistent during pans without reducing road or terrain detail.

## Commands

- `npm test` runs the contour and water simulation tests.
- `npm run build` type-checks and creates the production build in `dist/`.
- `npm run preview` serves the production build locally.

The app is a static Vite build and can be deployed to Vercel without server configuration. The map entrypoint is [`src/main.ts`](src/main.ts).
