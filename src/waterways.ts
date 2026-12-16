import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import type { Map as CityMap } from "mapbox-gl";

// Streets v8 drops most stream centrelines below 13. Keep the next level
// through the transition without requesting an island's worth at overview zooms.
const detail = 13;
const side = 2 ** detail;
const cache = new Map<number, GeoJSON.Feature[]>();

export async function detailedWaterways(map: CityMap, signal: AbortSignal) {
  const zoom = map.getZoom();
  if (zoom < 12 || zoom >= detail) return;
  const token = import.meta.env.VITE_MAPBOX_TOKEN?.trim();
  if (!token) throw new Error("Stream detail requires a Mapbox token.");
  const center = map.getCenter();
  const x = (center.lng / 360 + .5) * side;
  const y = (1 - Math.asinh(Math.tan(center.lat * Math.PI / 180)) / Math.PI) * side / 2;
  const radius = map.getContainer().clientWidth / (1024 * 2 ** (zoom - detail));
  const tiles: [number, number][] = [];
  for (let row = Math.max(0, Math.floor(y-radius)); row <= Math.min(side-1, Math.floor(y+radius)); row++) {
    for (let col = Math.floor(x-radius); col <= Math.floor(x+radius); col++) {
      tiles.push([((col % side) + side) % side, row]);
    }
  }
  const features: GeoJSON.Feature[] = [];
  const worker = async () => {
    while (tiles.length) {
      signal.throwIfAborted();
      const [col, row] = tiles.pop()!;
      const key = row * side + col;
      let lines = cache.get(key);
      if (!lines) {
        const url = new URL(`https://api.mapbox.com/v4/mapbox.mapbox-streets-v8/${detail}/${col}/${row}.vector.pbf`);
        url.searchParams.set("access_token", token);
        const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
        if (!response.ok && response.status !== 404) throw new Error(`Stream tiles unavailable (${response.status})`);
        lines = [];
        if (response.ok) {
          const tile = new VectorTile(new Pbf(new Uint8Array(await response.arrayBuffer())));
          const layer = tile.layers.waterway;
          if (layer) for (let i = 0; i < layer.length; i++) lines.push(layer.feature(i).toGeoJSON(col,row,detail));
        }
        if (cache.size >= 96) cache.delete(cache.keys().next().value!);
        cache.set(key, lines);
      }
      features.push(...lines);
    }
  };
  try {
    await Promise.all(Array.from({ length: 6 }, worker));
    return features;
  } catch (error) {
    tiles.length = 0;
    signal.throwIfAborted();
    console.warn("Using the native waterway layer; detailed streams unavailable.", error);
  }
}
