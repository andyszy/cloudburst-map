// Heights are measured in grid cells. Signed flux on each shared edge
// persists between ticks, so a moving sheet can overshoot equilibrium.
export class Basin {
  readonly water: Float32Array;
  private readonly east: Float32Array;
  private readonly south: Float32Array;
  private readonly limit: Float32Array;

  constructor(readonly size: number, readonly bed: Float32Array, readonly receiving?: Float32Array) {
    this.water = new Float32Array(size * size);
    this.east = new Float32Array(size * size);
    this.south = new Float32Array(size * size);
    this.limit = new Float32Array(size * size);
  }

  clear() {
    this.water.fill(0);
    this.east.fill(0);
    this.south.fill(0);
  }

  burst(x: number, y: number, charge: number) {
    const radius = 8 + 27 * charge;
    const n = this.size;
    for (let j = Math.max(0, Math.floor(y - radius)); j <= Math.min(n - 1, y + radius); j++) {
      for (let i = Math.max(0, Math.floor(x - radius)); i <= Math.min(n - 1, x + radius); i++) {
        const r2 = ((i - x) ** 2 + (j - y) ** 2) / (radius * radius);
        if (r2 < 1) this.water[j * n + i] += (1.4 + 6 * charge) * (1 - r2) ** 2;
      }
    }
  }

  // Resample the overlapping footprint, converting depth to the new cell scale.
  reframe(dx: number, dy: number, ratio: number, vertical: number) {
    const n = this.size, half = (n - 1) / 2;
    const previous = this.water.slice();
    this.clear();
    for (let i = 0; i < previous.length; i++) {
      const x = half + dx + (i % n - half) * ratio;
      const y = half + dy + (Math.floor(i / n) - half) * ratio;
      if (x < 0 || y < 0 || x >= n - 1 || y >= n - 1) continue;
      const j = Math.floor(y) * n + Math.floor(x);
      const u = x % 1, v = y % 1;
      this.water[i] = vertical * (
        (1 - v) * ((1 - u) * previous[j] + u * previous[j + 1]) +
        v * ((1 - u) * previous[j + n] + u * previous[j + n + 1])
      );
    }
  }

  pour(x: number, y: number, strength = 1) {
    const n = this.size;
    for (let j = Math.max(0, Math.floor(y - 7)); j <= Math.min(n - 1, y + 7); j++) {
      for (let i = Math.max(0, Math.floor(x - 7)); i <= Math.min(n - 1, x + 7); i++) {
        const r2 = (i - x) ** 2 + (j - y) ** 2;
        this.water[j * n + i] += 0.68 * strength * Math.exp(-r2 / (4 + 9 * strength));
      }
    }
  }

  step() {
    const { size: n, bed, water, east, south, limit } = this;
    const count = water.length;
    for (let i = 0; i < count; i++) {
      const h = bed[i] + water[i];
      if (i % n !== n - 1) {
        east[i] = 0.971 * east[i] + 0.135 * (h - bed[i + 1] - water[i + 1]);
      }
      if (i < count - n) {
        south[i] = 0.971 * south[i] + 0.135 * (h - bed[i + n] - water[i + n]);
      }
      const out = Math.max(0, east[i]) + Math.max(0, south[i])
        + (i > 0 ? Math.max(0, -east[i - 1]) : 0)
        + (i >= n ? Math.max(0, -south[i - n]) : 0);
      limit[i] = out > water[i] ? water[i] / out : 1;
    }
    // Limit all outgoing edges together before transferring any volume.
    for (let i = 0; i < count; i++) {
      if (east[i]) {
        const q = east[i] *= limit[east[i] > 0 ? i : i + 1];
        water[i] -= q;
        water[i + 1] += q;
      }
      if (south[i]) {
        const q = south[i] *= limit[south[i] > 0 ? i : i + n];
        water[i] -= q;
        water[i + n] += q;
      }
    }
    for (let i = 0; i < count; i++) {
      water[i] = Math.max(0, water[i]);
      // Mapped water bodies absorb arrivals at their own DEM height.
      if (this.receiving) water[i] *= 1 - 0.23 * this.receiving[i];
      if (i < n || i >= count - n || i % n === 0 || i % n === n - 1) water[i] *= 0.6;
    }
  }
}
