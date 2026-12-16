import { decode } from "fast-png";

const tileSize = 512;
const cache = new Map<string, Float32Array>();

async function tile(z: number, x: number, y: number, signal: AbortSignal) {
  const key = `${z}/${x}/${y}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const url = new URL(`https://api.mapbox.com/v4/mapbox.terrain-rgb/${key}@2x.pngraw`);
  const token = import.meta.env.VITE_MAPBOX_TOKEN?.trim();
  if (!token) throw new Error("Elevation tiles require a public Mapbox token.");
  url.searchParams.set("access_token", token);
  const response = await fetch(url, { signal });
  const heights = new Float32Array(tileSize * tileSize);
  if (response.ok) {
    const { data, width, height, channels, depth } = decode(await response.arrayBuffer());
    if (width !== tileSize || height !== tileSize || depth !== 8 || (channels !== 3 && channels !== 4)) {
      throw new Error("Unexpected Mapbox elevation tile format.");
    }
    for (let i = 0, p = 0; i < heights.length; i++, p += channels) {
      heights[i] = (data[p] * 65536 + data[p + 1] * 256 + data[p + 2]) / 10 - 10000;
    }
  } else if (response.status !== 404 || (await response.json()).message !== "Tile not found") {
    // Mapbox omits tiles entirely covered by ocean.
    throw new Error(`Mapbox elevation unavailable (${response.status}).`);
  }
  if (cache.size >= 12) cache.delete(cache.keys().next().value!);
  cache.set(key, heights);
  return heights;
}

// Decode numeric PNG channels directly: even a one-bit color change from a
// canvas readback can move a mountain by kilometres. Sample at pixel centers.
export async function sampleRGB({ lng, lat, zoom }: { lng: number; lat: number; zoom: number },
  size: number, n: number, bed: Float32Array, signal?: AbortSignal) {
  const z = Math.min(14, Math.max(0, Math.floor(zoom) - 1));
  const side = 2 ** z, world = side * tileSize;
  const width = (size - 2) * 2 ** (z - zoom);
  const left = (lng / 360 + .5) * world - width / 2 - .5;
  const top = (.5 - Math.asinh(Math.tan(lat * Math.PI / 180)) / (2 * Math.PI)) * world - width / 2 - .5;
  const firstX = Math.floor(left / tileSize), firstY = Math.floor(top / tileSize);
  const timeout = AbortSignal.timeout(15000);
  const request = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const rows: Promise<Float32Array[]>[] = [];
  for (let y = firstY; y <= Math.floor((top + width + 1) / tileSize); y++) {
    const row = [];
    for (let x = firstX; x <= Math.floor((left + width + 1) / tileSize); x++) {
      row.push(tile(z, ((x % side) + side) % side, Math.max(0, Math.min(side - 1, y)), request));
    }
    rows.push(Promise.all(row));
  }
  const tiles = await Promise.all(rows);
  const read = (x: number, y: number) => {
    y = Math.min(world - 1, Math.max(0, y));
    const col = Math.floor(x / tileSize), row = Math.floor(y / tileSize);
    return tiles[row - firstY][col - firstX][(y - row * tileSize) * tileSize + x - col * tileSize];
  };
  for (let i = 0; i < bed.length; i++) {
    const x = left + (i % n) * width / (n - 1), y = top + Math.floor(i / n) * width / (n - 1);
    const a = Math.floor(x), b = Math.floor(y), u = x - a, v = y - b;
    bed[i] = (1 - v) * ((1 - u) * read(a, b) + u * read(a + 1, b)) +
      v * ((1 - u) * read(a, b + 1) + u * read(a + 1, b + 1));
  }
}
