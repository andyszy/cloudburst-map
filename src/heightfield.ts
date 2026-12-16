import { BufferGeometry, Color, Float32BufferAttribute, type BufferAttribute, type PlaneGeometry } from "three";

export function paperEdge(n: number) {
  const span = n - 1, half = span / 2;
  const ring: number[] = [];
  for (let k = 0; k < span; k++) ring.push(k);
  for (let k = 0; k < span; k++) ring.push(k * n + span);
  for (let k = 0; k < span; k++) ring.push(n * n - 1 - k);
  for (let k = 0; k <= span; k++) ring.push((span - k) * n);

  // Duplicate the water/earth boundary so the two layers never blend together.
  const position = new Float32BufferAttribute(ring.length * 12, 3);
  const color = new Float32BufferAttribute(ring.length * 12, 3);
  const palette = [0x72b8b7, 0x125778, 0xc59152, 0x936037].map(hex => new Color(hex));
  const faces: number[] = [];
  ring.forEach((i, k) => {
    const j = 4 * k;
    palette.forEach(({ r, g, b }, row) => {
      position.setXYZ(j + row, i % n - half, 0, Math.floor(i / n) - half);
      color.setXYZ(j + row, r, g, b);
    });
    if (k) for (const a of [j, j + 2]) faces.push(a - 4, a - 3, a, a, a - 3, a + 1);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", position);
  geometry.setAttribute("color", color);
  geometry.setIndex(faces);
  function update(bed: Float32Array, cuts: Float32Array, permanent: BufferAttribute, minElevation: number) {
    // Restore a compressed absolute datum without pushing high plateaus out of frame.
    const altitude = Math.max(0, minElevation);
    const bottom = -5 - 11 * altitude / (1000 + altitude);
    ring.forEach((i, k) => {
      const j = 4 * k;
      // The same optical depth as the surface, not surveyed bathymetry.
      const floor = Math.max(bottom + .6, bed[i] - 1.25 * permanent.getX(i));
      position.setY(j, bed[i] + cuts[i]);
      position.setY(j + 1, floor);
      position.setY(j + 2, floor);
      position.setY(j + 3, bottom);
    });
    position.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
  }
  return Object.assign(geometry, { update });
}

// Ease proportional changes equally in either direction, independent of refresh rate.
export function easeRelief(current: number, target: number, seconds: number) {
  const remaining = Math.log(current / target) * Math.exp(-4 * seconds);
  return Math.abs(remaining) < .001 ? target : target * Math.exp(remaining);
}

// Unit-spaced XZ grid: each triangle's area-weighted normal is just
// (left height - right height, 1, top height - bottom height).
export function updateNormals(grid: PlaneGeometry) {
  const { position, normal } = grid.attributes;
  const heights = position.array, out = normal.array;
  const stride = (grid.parameters.widthSegments + 1) * 3;
  out.fill(0);
  function add(i: number, x: number, z: number) {
    out[i] += x;
    out[i + 1]++;
    out[i + 2] += z;
  }
  for (let row = 0; row < heights.length - stride; row += stride) {
    for (let a = row; a < row + stride - 3; a += 3) {
      const b = a + stride, c = b + 3, d = a + 3;
      const x = heights[a + 1] - heights[d + 1], z = heights[a + 1] - heights[b + 1];
      add(a, x, z);
      add(b, x, z);
      add(d, x, z);
      const x2 = heights[b + 1] - heights[c + 1], z2 = heights[d + 1] - heights[c + 1];
      add(b, x2, z2);
      add(c, x2, z2);
      add(d, x2, z2);
    }
  }
  for (let i = 0; i < out.length; i += 3) {
    const x = out[i], y = out[i + 1], z = out[i + 2];
    const scale = 1 / Math.sqrt(x * x + y * y + z * z);
    out[i] *= scale;
    out[i + 1] *= scale;
    out[i + 2] *= scale;
  }
  normal.needsUpdate = true;
}
