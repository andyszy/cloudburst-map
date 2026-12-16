# Cloudburst Map

An interactive relief sculpture of your hometown, spun off from [Onion Map](https://onionmap-rose.vercel.app/). The original map remains a separate app.

## Local setup

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env.local`.
3. Set `VITE_MAPBOX_TOKEN` to a public (`pk.`) Mapbox browser token with access to the Studio style.
4. Run `npm run dev`.

The default view is Diamond Head at `#14.83/21.26235/-157.81381`. Pan with two fingers or a mouse drag, pinch or use a mouse wheel to zoom, right-drag to orbit, or search for another place. Navigation resamples the overlapping water depths; water outside the new patch is discarded.

Hold to grow a volumetric cloud and release to dump the accumulated water at once. Space charges a cloud at the center. A second touch cancels the charge. Shift-click and hold for continuous rain. **Streets: Overlay** draws roads in ink; **Grooves** removes the ink and carves those roads into the relief without resetting the water.

Three.js renders a square of the original map over Mapbox Terrain-DEM. The 225 × 225 model uses persistent edge flows driven by differences in surface height. Mapbox Streets v8 waterways lower the bed; mapped water polygons receive runoff at local elevation. Grooves exclude tagged bridges and tunnels. The edges drain freely. Heights, incision depths, flow rates and time are artistic exaggerations, not surveyed drainage, underground pipes or a flood forecast.

The visible relief moves inside a 337 × 337 sample with a quarter-view of extra terrain on each side. Panning and pinching request fresh tiles during the gesture. If a gesture outruns the network, the view stays within loaded terrain until the next sample is ready.

Choose a landscape from Gallery or tap My location for a one-time browser location request. Like other views, the map center appears in the URL; check it before sharing.

Open Settings beside the sun to toggle place and peak labels independently or switch street styles. Tap the sun to evaporate the water. Starting another storm interrupts the dry-out.

Mapped water stays blue when the sun dries the rain. The darker blue away from shore is an artistic cue, not measured depth. Mapbox Bathymetry v2 describes ocean contours, not riverbeds at neighborhood scale.

Niagara uses a steady hydraulic head field between upper and lower water levels (approximately 155 m and 97 m in the DEM). This drives the surface pattern, not a prediction of discharge. The falling sheets follow simplified [Horseshoe](https://www.openstreetmap.org/way/56539663), [American](https://www.openstreetmap.org/way/217355188) and [Bridal Veil](https://www.openstreetmap.org/way/162157664) outlines © OpenStreetMap contributors, [ODbL](https://www.openstreetmap.org/copyright). The grid cannot resolve every island or the talus below American Falls. Bridge decks in Overlay mode use mapped road spans and estimated bank heights, not surveyed clearances.

## Commands

- `npm test` runs the contour and water simulation tests.
- `npm run build` type-checks and creates the production build in `dist/`.
- `npm run preview` serves the production build locally.

The app is a static Vite build and can be deployed to Vercel without server configuration. The map entrypoint is [`src/main.ts`](src/main.ts).
