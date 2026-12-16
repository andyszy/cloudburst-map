import type { Map as CityMap } from "mapbox-gl";

const source = "relief-streets";
const layers = ["road", "waterway", "water"];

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
export function readChannels(map: CityMap, n: number, size: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = n;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Could not rasterize the street network.");
  ctx.lineCap = ctx.lineJoin = "round";
  const center = map.getCenter().lng;
  const scale = (n - 1) / (size - 2);
  const path = (points: number[][]) => {
    for (const [i, [lng, lat]] of points.entries()) {
      const p = map.project([lng + 360 * Math.round((center - lng) / 360), lat]);
      const x = (p.x - 1) * scale + 0.5, y = (p.y - 1) * scale + 0.5;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  };
  const [streets, rivers, lakes] = layers.map(layer => {
    ctx.clearRect(0, 0, n, n);
    for (const feature of map.querySourceFeatures(source, { sourceLayer: layer })) {
      const props = feature.properties;
      if (props?.structure === "tunnel" || props?.structure === "bridge") continue;
      if (layer === "road" && !/^(motorway|trunk|primary|secondary|tertiary|street|street_limited|service|link|.*_link)$/.test(props?.class)) continue;
      const g = feature.geometry;
      ctx.beginPath();
      if (g.type === "LineString") path(g.coordinates);
      else if (g.type === "MultiLineString") g.coordinates.forEach(path);
      else if (g.type === "Polygon") g.coordinates.forEach(path);
      else if (g.type === "MultiPolygon") g.coordinates.forEach(polygon => polygon.forEach(path));
      else continue;
      if (layer === "water") ctx.fill("evenodd");
      else {
        ctx.lineWidth = layer === "road" ? 1.35 : props?.class === "river" ? 3.8 : 2.3;
        ctx.stroke();
      }
    }
    const pixels = ctx.getImageData(0, 0, n, n).data;
    return Float32Array.from({ length: n * n }, (_, i) => pixels[i * 4 + 3] / 255);
  });
  return { streets, rivers, lakes };
}
