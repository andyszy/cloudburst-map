import type { Map as CityMap } from "mapbox-gl";
import { riverCurrents } from "./currents";

const source = "relief-streets";
const layers = ["waterway", "water"];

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
  map.addSource(source, { type: "vector", url: "mapbox://mapbox.mapbox-streets-v8" });
  for (const layer of layers) {
    map.addLayer({
      id: `sample-${layer}`, source, "source-layer": layer,
      ...(layer === "water"
        ? { type: "fill", paint: { "fill-opacity": 0 } }
        : { type: "line", paint: { "line-opacity": 0 } }),
    });
  }
  return () => map.isSourceLoaded(source);
}

// Draw into cell-centred masks in the same flat projection sampled by the DEM.
export function readChannels(map: CityMap, n: number, size: number, bed: Float32Array, meters: number, detailed?: GeoJSON.Feature[]) {
  const bridges: { x: number; z: number }[][] = [];
  const reaches: { x: number; z: number }[][] = [];
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = n;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Could not rasterize waterways.");
  ctx.lineCap = ctx.lineJoin = "round";
  const center = map.getCenter().lng;
  const scale = (n - 1) / (size - 2);
  let area: Float32Array | undefined;
  const detail = Math.min(1, Math.max(0, (map.getZoom() - 12) / .7));
  const streams = document.createElement("canvas");
  streams.width = streams.height = size;
  const ink = streams.getContext("2d");
  if (!ink) throw new Error("Could not draw stream widths.");
  ink.lineCap = "round";
  const project = ([lng, lat]: number[]) => {
    const p = map.project([lng + 360 * Math.round((center - lng) / 360), lat]);
    return { x: (p.x - 1) * scale, z: (p.y - 1) * scale };
  };
  const path = (points: number[][]) => {
    for (const [i, [lng, lat]] of points.entries()) {
      const projected = project([lng, lat]);
      const x = projected.x + 0.5, y = projected.z + 0.5;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  };
  const drawStream = (points: number[][], kind: unknown) => {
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
  for (const feature of map.querySourceFeatures(source, { sourceLayer: "road", filter: ["==", "structure", "bridge"] })) {
    const g = feature.geometry;
    if (g.type === "LineString") bridges.push(g.coordinates.map(project));
    if (g.type === "MultiLineString") for (const line of g.coordinates) bridges.push(line.map(project));
  }
  const [rivers, lakes] = layers.map(layer => {
    ctx.clearRect(0, 0, n, n);
    const features = layer === "waterway" && detailed ? detailed : map.querySourceFeatures(source, { sourceLayer: layer });
    for (const feature of features) {
      const props = feature.properties;
      const minor = layer === "waterway" && props?.class !== "river";
      if (minor && !detail) continue;
      if (props?.structure === "tunnel" || props?.structure === "bridge") continue;
      const g = feature.geometry;
      if (layer === "waterway") {
        if (g.type === "LineString") drawStream(g.coordinates, props?.class);
        if (g.type === "MultiLineString") for (const line of g.coordinates) drawStream(line, props?.class);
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
  const currents = riverCurrents(reaches, bed, n, meters);
  return { rivers, lakes, offshore: shoreDistance(lakes, n), bridges, streams, currents };
}
