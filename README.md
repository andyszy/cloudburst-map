# Onion Map

Onion Map is an urban topographic map that emphasizes contours, peaks, paths, and neighborhoods while deemphasizing streets. It uses the original bespoke Mapbox Studio style with a modern Vite and strict TypeScript frontend.

## Local setup

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env.local`.
3. Set `VITE_MAPBOX_TOKEN` to a public (`pk.`) Mapbox browser token with access to the Studio style.
4. Run `npm run dev`.

The default view is Honolulu at `#13.59/21.25993/-157.79696`. Existing Mapbox hash URLs continue to work. Location access is opt-in through the standard geolocate control.

Add `?experiment=rain` to opt into the terrain-flow spike. Press and hold the map (or use **Drop at center**) to sample Mapbox Terrain DEM elevations and animate deterministic steepest-slope drainage trails. This is an approximate surface-terrain visualization, not a flood or stormwater model.

Add `?experiment=peel` to make street ink more prominent. Hold the peel button to hide the city and release to restore it. Put query parameters before the map hash.

### Cloudburst

Open [Change place](https://onionmap-rose.vercel.app/?experiment=choose) and choose **Pour here**, or use `?experiment=pour` with a map hash. Hold and drag to pour (Space pours at center), **Turn** to orbit, and pinch or scroll to zoom. Toggle **Street grooves** to cut roads into the model without resetting the water.

Three.js renders a square of the original map over Mapbox Terrain-DEM. The 225 × 225 model uses persistent edge flows driven by differences in surface height. Mapbox Streets v8 waterways lower the bed; mapped water polygons receive runoff at local elevation. Grooves exclude tagged bridges and tunnels. The edges drain freely. Heights, incision depths, flow rates and time are artistic exaggerations, not surveyed drainage, underground pipes or a flood forecast.

## Commands

- `npm test` runs the contour, peel and downhill-flow tests.
- `npm run build` type-checks and creates the production build in `dist/`.
- `npm run preview` serves the production build locally.

The app is a static Vite build and can be deployed to Vercel without server configuration. The map entrypoint is [`src/main.ts`](src/main.ts).
