# Onion Map

Onion Map is an urban topographic map that emphasizes contours, peaks, paths, and neighborhoods while deemphasizing streets. It uses the original bespoke Mapbox Studio style with a modern Vite and strict TypeScript frontend.

## Local setup

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env.local`.
3. Set `VITE_MAPBOX_TOKEN` to a public (`pk.`) Mapbox browser token with access to the Studio style.
4. Run `npm run dev`.

The default view is Honolulu at `#13.59/21.25993/-157.79696`. Existing Mapbox hash URLs continue to work. Location access is opt-in through the standard geolocate control.

## Commands

- `npm test` runs the contour logic tests.
- `npm run build` type-checks and creates the production build in `dist/`.
- `npm run preview` serves the production build locally.

The app is a static Vite build and can be deployed to Vercel without server configuration. The map entrypoint is [`src/main.ts`](src/main.ts).
