import type { PlaneGeometry } from "three";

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
