// Simplified from OpenStreetMap ways 56539663, 217355188 and 162157664
// (© OpenStreetMap contributors, ODbL). Coordinates run with low water on the right.
const horseshoe = [
  [-79.07811, 43.07884], [-79.07739, 43.07786], [-79.07667, 43.07746],
  [-79.07636, 43.07724], [-79.07577, 43.07713], [-79.07506, 43.07725],
  [-79.07465, 43.07738], [-79.07444, 43.07791], [-79.07447, 43.07832],
  [-79.07482, 43.07924], [-79.07466, 43.07997],
].reverse();
const american = [
  [-79.07069, 43.08352], [-79.07091, 43.08373], [-79.07052, 43.08384],
  [-79.0702, 43.08409], [-79.0696, 43.0844], [-79.06943, 43.08474],
  [-79.06937, 43.08507], [-79.06919, 43.08542], [-79.06927, 43.08573],
].reverse();

export const crests = [horseshoe, american];

export function nearFalls(lng: number, lat: number) {
  return Math.abs(lng + 79.074) < 0.012 && Math.abs(lat - 43.0815) < 0.009;
}

// Terrain-DEM samples the pools well but smears the brink across the gorge.
// Reconstruct the step only on mapped water, blending back into the DEM.
export function crestDistance(lng: number, lat: number) {
  const crest = lat < 43.082 ? horseshoe : american;
  let distance = Infinity;
  for (let i = 1; i < crest.length; i++) {
    const [x, y] = crest[i - 1];
    const dx = (crest[i][0] - x) * 81400, dy = (crest[i][1] - y) * 111100;
    const u = (lng - x) * 81400, v = (lat - y) * 111100;
    const t = Math.max(0, Math.min(1, (u * dx + v * dy) / (dx * dx + dy * dy)));
    const d = Math.hypot(u - t * dx, v - t * dy);
    if (d < Math.abs(distance)) distance = dx * v < dy * u ? -d : d;
  }
  return distance;
}

export function fallsElevation(distance: number, elevation: number) {
  const blend = Math.max(0, Math.min(1, (170 - Math.abs(distance)) / 70));
  const level = distance < 0 ? 97 : 155;
  return elevation + blend * (level - elevation);
}

// Solve steady head on a four-neighbour water network. Banks are insulating;
// the outer pools and open ends of the patch stay at their supply/tail levels.
export function riverHead(n: number, water: Float32Array, heights: Float32Array, distance: Float32Array) {
  const head = heights.map(h => Math.min(1, Math.max(0, (h - 97) / 58)));
  const interior: number[] = [];
  for (let i = n; i < water.length - n; i++) {
    if (i % n && i % n !== n - 1 && water[i] > .5 && Math.abs(distance[i]) < 400) interior.push(i);
  }
  for (let pass = 0; pass < 160; pass++) {
    let error = 0;
    for (const i of interior) {
      let sum = 0, count = 0;
      if (water[i - n] > .5) { sum += head[i - n]; count++; }
      if (water[i + n] > .5) { sum += head[i + n]; count++; }
      if (water[i - 1] > .5) { sum += head[i - 1]; count++; }
      if (water[i + 1] > .5) { sum += head[i + 1]; count++; }
      if (!count) continue;
      const delta = sum / count - head[i];
      head[i] += 1.85 * delta;
      error = Math.max(error, Math.abs(delta));
    }
    if (error < .0001) break;
  }
  return head;
}
