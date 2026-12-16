import type { Map as CityMap } from "mapbox-gl";
import { riverCurrents } from "./currents";

const source = "relief-streets";
const layers = ["waterway", "water"] as const;

// Keep the local ink weight at street scale. At regional scale, taper toward
// a hairline instead of widening river centerlines by kilometers per cell.
export function channelWidth(local: number, metersPerCell: number) {
  return Math.min(local, .15 + 35 * local / metersPerCell);
}

// Accumulate the contributing area of each cell, in cells, from the high
// ground down. Strict descent keeps flats from feeding back into themselves.
export function catchment(bed: Float32Array, n: number) {
  const area = new Float32Array(bed.length).fill(1);
  const downstream = new Uint32Array(bed.length);
  const incoming = new Uint8Array(bed.length);
  for (let i = 0; i < bed.length; i++) {
    const x = i % n;
    let best = 0, next = i;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const j = i + dz * n + dx;
      if (x + dx < 0 || x + dx >= n || j < 0 || j >= bed.length) continue;
      const grade = (bed[i] - bed[j]) * (dx && dz ? Math.SQRT1_2 : 1);
      if (grade > best) { best = grade; next = j; }
    }
    downstream[i] = next;
    if (next !== i) incoming[next]++;
  }
  // Process each cell once, as soon as all its tributaries have contributed.
  const queue = new Uint32Array(bed.length);
  let end = 0;
  for (let i = 0; i < bed.length; i++) if (!incoming[i]) queue[end++] = i;
  for (let k = 0; k < end; k++) {
    const i = queue[k], next = downstream[i];
    if (next === i) continue;
    area[next] += area[i];
    if (--incoming[next] === 0) queue[end++] = next;
  }
  return area;
}

// Distance to land in atlas cells. The atlas boundary isn't a shoreline.
export function shoreDistance(water: Float32Array, n: number) {
  const distance = water.map(value => value >= 0.5 ? n : 0);
  for (let i = 0; i < distance.length; i++) {
    if (i % n) distance[i] = Math.min(distance[i], distance[i - 1] + 1);
    if (i >= n) distance[i] = Math.min(distance[i], distance[i - n] + 1);
  }
  for (let i = distance.length - 1; i >= 0; i--) {
    if (i % n !== n - 1) distance[i] = Math.min(distance[i], distance[i + 1] + 1);
    if (i < distance.length - n) distance[i] = Math.min(distance[i], distance[i + n] + 1);
  }
  return distance;
}

export function loadChannels(map: CityMap) {
  map.addSource("bathymetry", { type: "vector", url: "mapbox://mapbox.mapbox-bathymetry-v2" });
  map.addLayer({
    id: "sample-depth", source: "bathymetry", "source-layer": "depth",
    type: "fill", paint: { "fill-opacity": 0 },
  });
  map.addSource(source, { type: "vector", url: "mapbox://mapbox.mapbox-streets-v8" });
  for (const layer of layers) {
    map.addLayer({
      id: `sample-${layer}`, source, "source-layer": layer,
      ...(layer === "water"
        ? { type: "fill", paint: { "fill-opacity": 0 } }
        : { type: "line", paint: { "line-opacity": 0 } }),
    });
  }
  return () => map.isSourceLoaded(source) && map.isSourceLoaded("bathymetry");
}

// Mapbox features have lazy geometry getters. Send only plain data to the worker.
export function channelInput(map: CityMap, detailed?: GeoJSON.Feature[]) {
  const { lng, lat } = map.getCenter();
  const roads = map.querySourceFeatures(source, { sourceLayer: "road", filter: ["==", "structure", "bridge"] });
  const features = (list: GeoJSON.Feature[]) => list
    .filter(({ properties }) => properties?.structure !== "tunnel" && properties?.structure !== "bridge")
    .map(({ geometry, properties }) => ({ geometry, kind: String(properties?.class ?? "") }));
  return {
    lng, lat, zoom: map.getZoom(),
    contours: map.querySourceFeatures("bathymetry", { sourceLayer: "depth", filter: [">", "min_depth", 0] })
      .map(feature => ({ geometry: feature.geometry, depth: Number(feature.properties?.min_depth) })),
    roads: roads.map(feature => feature.geometry),
    waterway: features(detailed ?? map.querySourceFeatures(source, { sourceLayer: "waterway" })),
    water: features(map.querySourceFeatures(source, { sourceLayer: "water" })),
  };
}

function canvasAt(size: number) {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(size, size);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  return canvas;
}

// The source map is unpitched, north-up Web Mercator, with a one-pixel inset.
export function channelProjector(lng: number, lat: number, zoom: number, n: number, size: number) {
  const mercator = (degrees: number) => Math.asinh(Math.tan(degrees * Math.PI / 180));
  const center = mercator(lat);
  const half = (n - 1) / 2;
  const world = 512 * 2 ** zoom * (n - 1) / (size - 2);
  return ([x, y]: number[]) => ({
    x: half + world * ((x - lng) / 360 + Math.round((lng - x) / 360)),
    z: half + world * (center - mercator(y)) / (2 * Math.PI),
  });
}

export function readChannels(input: ReturnType<typeof channelInput>, n: number, size: number, bed: Float32Array, meters: number) {
  const bridges: { x: number; z: number }[][] = [];
  const reaches: { x: number; z: number }[][] = [];
  const canvas = canvasAt(n);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Could not rasterize waterways.");
  ctx.lineCap = ctx.lineJoin = "round";
  const scale = (n - 1) / (size - 2);
  let area: Float32Array | undefined;
  const detail = Math.min(1, Math.max(0, (input.zoom - 12) / .7));
  const streams = canvasAt(size);
  const ink = streams.getContext("2d", { willReadFrequently: true });
  if (!ink) throw new Error("Could not draw stream widths.");
  ink.setTransform(1, 0, 0, -1, 0, size);
  ink.lineCap = "round";
  const project = channelProjector(input.lng, input.lat, input.zoom, n, size);
  const path = (points: number[][]) => {
    for (const [i, [lng, lat]] of points.entries()) {
      const projected = project([lng, lat]);
      const x = projected.x + 0.5, y = projected.z + 0.5;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  };
  const drawStream = (points: number[][], kind: string) => {
    const river = kind === "river";
    const line = points.map(project);
    if (river || kind === "stream") reaches.push(line);
    area ??= catchment(bed, n);
    for (let k = 1; k < line.length; k++) {
      const a = line[k - 1], b = line[k];
      const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 2);
      for (let s = 0; s < steps; s++) {
        const dx = (b.x - a.x) / steps, dz = (b.z - a.z) / steps;
        const x = a.x + s*dx, z = a.z + s*dz;
        if (x < -3 || z < -3 || x > n+2 || z > n+2) continue;
        // The DEM thalweg may be a few samples away from the vector line.
        let upstream = 1;
        for (let v = -3; v <= 3; v++) for (let u = -3; u <= 3; u++) {
          const px = Math.round(x + dx/2) + u, pz = Math.round(z + dz/2) + v;
          if (px < 0 || px >= n || pz < 0 || pz >= n) continue;
          upstream = Math.max(upstream, area[pz*n + px] / (1 + .16*(u*u + v*v)));
        }
        const km2 = upstream * meters * meters / 1e6;
        const local = Math.min(river ? 2.6 : 1.45, (river ? .58 : .22) + .46 * Math.pow(km2, .38));
        const width = channelWidth(local, meters) * (river ? 1 : detail);
        ink.lineWidth = width / scale;
        ink.beginPath();
        ink.moveTo(1+x/scale, 1+z/scale);
        ink.lineTo(1+(x+dx)/scale, 1+(z+dz)/scale);
        ink.stroke();
      }
    }
  };
  for (const g of input.roads) {
    if (g.type === "LineString") bridges.push(g.coordinates.map(project));
    if (g.type === "MultiLineString") for (const line of g.coordinates) bridges.push(line.map(project));
  }
  const [rivers, lakes] = layers.map(layer => {
    ctx.clearRect(0, 0, n, n);
    for (const { geometry: g, kind } of input[layer]) {
      const river = kind === "river";
      const minor = layer === "waterway" && !river;
      if (minor && !detail) continue;
      if (layer === "waterway") {
        if (g.type === "LineString") drawStream(g.coordinates, kind);
        if (g.type === "MultiLineString") for (const line of g.coordinates) drawStream(line, kind);
      }
      ctx.beginPath();
      if (g.type === "LineString") path(g.coordinates);
      else if (g.type === "MultiLineString") g.coordinates.forEach(path);
      else if (g.type === "Polygon") g.coordinates.forEach(path);
      else if (g.type === "MultiPolygon") g.coordinates.forEach(polygon => polygon.forEach(path));
      else continue;
      if (layer === "water") ctx.fill("evenodd");
      else {
        ctx.globalAlpha = minor ? detail : 1;
        ctx.lineWidth = channelWidth(minor ? 1.6 : 2.6, meters);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    const pixels = ctx.getImageData(0, 0, n, n).data;
    const mask = new Float32Array(n * n);
    for (let i = 0; i < mask.length; i++) mask[i] = pixels[i * 4 + 3] / 255;
    return mask;
  });
  // Fill the bands rather than stroking polygon edges, which include tile
  // boundaries. The deepest overlapping isobath wins, regardless of tile order.
  ctx.clearRect(0, 0, n, n);
  ctx.globalCompositeOperation = "lighten";
  for (const { geometry, depth } of input.contours) {
    ctx.beginPath();
    if (geometry.type === "Polygon") geometry.coordinates.forEach(path);
    else if (geometry.type === "MultiPolygon") geometry.coordinates.forEach(polygon => polygon.forEach(path));
    else continue;
    const band = Math.round(255 * Math.log1p(depth / 200) / Math.log1p(6000 / 200));
    ctx.fillStyle = `rgb(${band},0,0)`;
    ctx.fill("evenodd");
  }
  const bathymetry = new Float32Array(n * n);
  if (input.contours.length) {
    const pixels = ctx.getImageData(0, 0, n, n).data;
    for (let i = 0; i < bathymetry.length; i++) bathymetry[i] = pixels[4*i] * pixels[4*i+3] / 65025;
  }
  const alpha = new Uint8Array(size * size);
  if (area) {
    const pixels = ink.getImageData(0, 0, size, size).data;
    for (let i = 0; i < alpha.length; i++) alpha[i] = pixels[i * 4 + 3];
  }
  const currents = riverCurrents(reaches, bed, n, meters);
  return { rivers, lakes, offshore: shoreDistance(lakes, n), bathymetry, bridges, streams: alpha, currents };
}
