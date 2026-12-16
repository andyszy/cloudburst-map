import * as T from "three";

type Point = { x: number; z: number };

// A vector tile can split a road mid-river. Continue along the tangent until
// both banks are found instead of anchoring a deck to the water at a tile seam.
export function decks(lines: Point[][], n: number, bed: Float32Array, water: Float32Array, meters: number) {
  const vertices: number[] = [];
  function sample(x: number, z: number) {
    if (x < 0 || z < 0 || x > n - 1 || z > n - 1) return -1;
    return Math.round(z) * n + Math.round(x);
  }
  for (const line of lines) {
    const start = line[0], end = line[line.length - 1];
    const length = Math.hypot(end.x - start.x, end.z - start.z);
    if (!length) continue;
    const dx = (end.x - start.x) / length, dz = (end.z - start.z) / length;
    let level = -Infinity;
    for (let t = 0; t <= length; t++) {
      const i = sample(start.x + dx * t, start.z + dz * t);
      if (water[i] > .5) level = Math.max(level, bed[i]);
    }
    if (!Number.isFinite(level)) continue;
    function bank(t: number, direction: number) {
      for (let k = 0; k < n; k++, t += direction) {
        const i = sample(start.x + dx * t, start.z + dz * t);
        if (i < 0) break;
        if (water[i] < .2) return { t, height: Math.max(level + 4, bed[i] + 1) };
      }
      return { t, height: level + 6 };
    }
    const a = bank(0, -1), b = bank(length, 1);
    const width = Math.max(.115, 1.5 / meters);
    const edge = (p: Point, side: number) => {
      const t = (p.x - start.x) * dx + (p.z - start.z) * dz;
      return [p.x - side * dz * width, T.MathUtils.lerp(a.height, b.height, (t - a.t) / (b.t - a.t)), p.z + side * dx * width];
    };
    for (let i = 1; i < line.length; i++) {
      const l = edge(line[i - 1], -1), r = edge(line[i - 1], 1);
      const u = edge(line[i], -1), v = edge(line[i], 1);
      vertices.push(...l, ...r, ...u, ...u, ...r, ...v);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  return geometry;
}
