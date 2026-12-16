// Heights are measured in grid cells. Signed flux on each shared edge
// persists between ticks, so a moving sheet can overshoot equilibrium.
export class Basin {
  readonly water: Float32Array;
  readonly turbulence: Float32Array;
  readonly spill: Float32Array;
  readonly trickle: Float32Array;
  readonly downhill: Int32Array;
  private readonly retained: Float32Array;
  private readonly transfer: Float32Array;
  draining = false;
  private readonly east: Float32Array;
  private readonly south: Float32Array;
  private readonly limit: Float32Array;

  constructor(readonly size: number, readonly bed: Float32Array, readonly receiving?: Float32Array) {
    this.water = new Float32Array(size * size);
    this.turbulence = new Float32Array(size * size);
    this.spill = new Float32Array(size * size);
    this.trickle = new Float32Array(size * size);
    this.retained = new Float32Array(size * size);
    this.transfer = new Float32Array(size * size);
    this.downhill = new Int32Array(size * size);
    this.east = new Float32Array(size * size);
    this.south = new Float32Array(size * size);
    this.limit = new Float32Array(size * size);
  }

  rainAt(i: number) {
    return this.water[i] + this.trickle[i] + this.retained[i];
  }

  clear() {
    this.water.fill(0);
    this.turbulence.fill(0);
    this.spill.fill(0);
    this.trickle.fill(0);
    this.retained.fill(0);
    this.draining = false;
    this.east.fill(0);
    this.south.fill(0);
  }

  burst(x: number, y: number, charge: number) {
    this.route();
    const radius = 8 + 27 * charge;
    const n = this.size;
    for (let j = Math.max(0, Math.floor(y - radius)); j <= Math.min(n - 1, y + radius); j++) {
      for (let i = Math.max(0, Math.floor(x - radius)); i <= Math.min(n - 1, x + radius); i++) {
        const r2 = ((i - x) ** 2 + (j - y) ** 2) / (radius * radius);
        if (r2 >= 1) continue;
        const k = j * n + i;
        const rain = (1.4 + 6 * charge) * (1 - r2) ** 2;
        const held = this.downhill[k] !== k ? .16 * rain : 0;
        this.retained[k] += held;
        if (held) this.draining = true;
        this.water[k] += rain - held;
      }
    }
  }

  // Thin hillside runoff follows the steepest of eight neighbours. Once it
  // reaches gentler ground the main solver takes over, including pooling.
  route() {
    const { size: n, bed, downhill } = this;
    for (let i = 0; i < bed.length; i++) {
      downhill[i] = i;
      if (i < n || i >= bed.length - n || i % n === 0 || i % n === n - 1) continue;
      let slope = .14;
      for (let z = -1; z <= 1; z++) for (let x = -1; x <= 1; x++) {
        const j = i + z*n + x;
        const grade = (bed[i] - bed[j]) * (x && z ? Math.SQRT1_2 : 1);
        if (grade > slope) { slope = grade; downhill[i] = j; }
      }
    }
  }

  private drain() {
    const { retained, transfer, trickle, downhill, water } = this;
    this.draining = false;
    transfer.fill(0);
    for (let i = 0; i < water.length; i++) {
      if (!retained[i] && !trickle[i]) continue;
      const release = Math.min(retained[i], .006 * retained[i] + .00005);
      retained[i] -= release;
      const amount = trickle[i] + release;
      const j = downhill[i];
      if (j === i || amount < .00001) {
        water[i] += amount;
        trickle[i] = 0;
      } else {
        this.draining = true;
        transfer[j] += amount * .39;
        trickle[i] = amount * .61;
        if (downhill[j] === j) this.impact(i, j, amount * .39);
      }
    }
    for (let i = 0; i < water.length; i++) trickle[i] += transfer[i];
  }

  // Resample the overlapping footprint, converting depth to the new cell scale.
  rescaleDepth(factor: number) {
    for (let i = 0; i < this.water.length; i++) {
      this.water[i] *= factor;
      if (this.draining) {
        this.trickle[i] *= factor;
        this.retained[i] *= factor;
      }
    }
  }

  reframe(dx: number, dy: number, ratio: number, vertical: number) {
    const n = this.size, half = (n - 1) / 2;
    const previous = this.water.slice();
    if (this.draining) {
      for (let i = 0; i < previous.length; i++) previous[i] = this.rainAt(i);
    }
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

  soak(depth: number) {
    for (let i = 0; i < this.water.length; i++) this.water[i] += depth;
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
    if (this.draining) this.drain();
    const { size: n, bed, water, east, south, limit, turbulence, spill } = this;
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
      // A thin film clings to rough ground rather than skipping a cell per tick.
      const available = water[i] * (0.22 + 0.78 * Math.min(1, water[i] * 2));
      limit[i] = out > available ? available / out : 1;
      turbulence[i] *= .94;
    }
    // Limit all outgoing edges together before transferring any volume.
    for (let i = 0; i < count; i++) {
      if (east[i]) {
        const q = east[i] *= limit[east[i] > 0 ? i : i + 1];
        water[i] -= q;
        water[i + 1] += q;
        if (q) this.impact(i, i + 1, q);
      }
      if (south[i]) {
        const q = south[i] *= limit[south[i] > 0 ? i : i + n];
        water[i] -= q;
        water[i + n] += q;
        if (q) this.impact(i, i + n, q);
      }
    }
    for (let i = 0; i < count; i++) {
      water[i] = Math.max(0, water[i]);
      // Mapped water bodies absorb arrivals at their own DEM height.
      if (this.receiving) water[i] *= 1 - 0.23 * this.receiving[i];
      if (i < n || i >= count - n || i % n === 0 || i % n === n - 1) {
        spill[i] = .85 * spill[i] + .15 * .4 * water[i];
        water[i] *= 0.6;
      }
    }
  }

  private impact(a: number, b: number, q: number) {
    const drop = q > 0 ? this.bed[a] - this.bed[b] : this.bed[b] - this.bed[a];
    const energy = Math.abs(q) * (.024 + Math.max(0, drop) * .36);
    const target = q > 0 ? b : a;
    this.turbulence[target] = Math.min(1, this.turbulence[target] + energy * .7);
  }
}
