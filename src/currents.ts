type Point = { x: number; z: number };
type Sample = Point & { height: number; distance: number };

// Projected lines are in atlas cells. Use the uncarved DEM, not the storm
// surface, so these currents persist independently of rainfall.
export function riverCurrents(lines: Point[][], bed: Float32Array, n: number, meters: number) {
  const x = new Float32Array(bed.length), z = new Float32Array(bed.length);
  const rapids = new Float32Array(bed.length), weight = new Float32Array(bed.length);
  function trace(points: Sample[]) {
    if (points.length < 2) return;
    // Fit one slope per visible reach. A flat pool or noisy sample shouldn't
    // reverse individual ripples. Keep mapped order for inconclusive relief.
    const mean = points.reduce((sum, p) => sum + p.distance, 0) / points.length;
    let trend = 0, variance = 0;
    for (const p of points) {
      const offset = p.distance - mean;
      trend += offset * p.height;
      variance += offset * offset;
    }
    const sign = trend * points[points.length - 1].distance > .5 * variance ? -1 : 1;
    for (let k = 1; k < points.length; k++) {
      const a = points[k - 1], b = points[k];
      const length = b.distance - a.distance;
      const grade = sign * (a.height - b.height) / (meters * length);
      const white = Math.min(1, Math.max(0, (grade - .08) / .32));
      const cx = (a.x + b.x) / 2, cz = (a.z + b.z) / 2;
      // Blend tangents through bends and confluences. Only the existing
      // water mask and stream ink can reveal this narrow current field.
      for (let row = Math.max(0, Math.ceil(cz - 3)); row <= Math.min(n - 1, cz + 3); row++) {
        for (let col = Math.max(0, Math.ceil(cx - 3)); col <= Math.min(n - 1, cx + 3); col++) {
          const r2 = (col - cx) ** 2 + (row - cz) ** 2;
          if (r2 >= 9) continue;
          const i = row * n + col, w = (1 - r2 / 9) ** 3;
          x[i] += sign * (b.x - a.x) * w;
          z[i] += sign * (b.z - a.z) * w;
          rapids[i] += white * length * w;
          weight[i] += length * w;
        }
      }
    }
  }
  for (const line of lines) {
    let points: Sample[] = [];
    for (let k = 0; k < line.length; k++) {
      const a = line[Math.max(0, k - 1)], b = line[k];
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z)));
      for (let j = 1; j <= steps; j++) {
        const px = a.x + (b.x - a.x) * j / steps, pz = a.z + (b.z - a.z) * j / steps;
        if (px < 0 || px > n - 1 || pz < 0 || pz > n - 1) {
          if (points.length) { trace(points); points = []; }
          continue;
        }
        const prev = points[points.length - 1];
        if (prev && px === prev.x && pz === prev.z) continue;
        const col = Math.min(n - 2, Math.floor(px)), row = Math.min(n - 2, Math.floor(pz));
        const i = row * n + col, u = px - col, v = pz - row;
        const height = (1 - v) * ((1 - u) * bed[i] + u * bed[i + 1]) +
          v * ((1 - u) * bed[i + n] + u * bed[i + n + 1]);
        const distance = prev ? prev.distance + Math.hypot(px - prev.x, pz - prev.z) : 0;
        points.push({ x: px, z: pz, height, distance });
      }
    }
    trace(points);
  }
  for (let i = 0; i < weight.length; i++) {
    if (!weight[i]) continue;
    const divisor = Math.max(1, weight[i]);
    x[i] /= divisor;
    z[i] /= divisor;
    rapids[i] /= divisor;
  }
  return { x, z, rapids };
}
