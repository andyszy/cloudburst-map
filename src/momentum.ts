// Accumulate recent log-scale deltas, not wheel ticks: browsers also report
// trackpad pinches as a sequence of individual wheel gestures.
export class ZoomMomentum {
  private remaining = 0;
  private lastInput = 0;

  stop() {
    this.remaining = 0;
  }

  move(delta: number, now: number) {
    const gap = now - this.lastInput;
    if (gap > 80 || this.remaining * delta < 0) this.stop();
    const tail = this.remaining * Math.exp(-gap / 60) + delta * .24;
    this.remaining = Math.max(-.08, Math.min(.08, tail));
    this.lastInput = now;
  }

  step(ms: number, now: number, held: boolean) {
    if (!this.remaining) return 0;
    const gap = now - this.lastInput;
    if (held) {
      if (gap > 60) this.stop();
      return 0;
    }
    if (gap < 32) return 0;
    const delta = Math.abs(this.remaining) < .0005 ? this.remaining : this.remaining * -Math.expm1(-ms / 65);
    this.remaining -= delta;
    return delta;
  }
}

// Distances are terrain cells, so the throw feels the same at every zoom.
export class PanMomentum {
  private samples: { x: number; y: number; time: number }[] = [];
  private x = 0;
  private y = 0;

  stop() {
    this.samples.length = 0;
    this.x = this.y = 0;
  }

  start(time: number) {
    this.stop();
    this.samples.push({ x: 0, y: 0, time });
  }

  move(dx: number, dy: number, time: number) {
    const last = this.samples.at(-1);
    if (!last || (!dx && !dy)) return;
    this.samples.push({ x: last.x + dx, y: last.y + dy, time });
    while (this.samples.length > 2 && this.samples[1].time < time - 80) this.samples.shift();
  }

  release(time: number) {
    const first = this.samples[0], last = this.samples.at(-1);
    this.stop();
    if (!last || time - last.time > 60) return;
    const dx = last.x - first.x, dy = last.y - first.y;
    const distance = Math.hypot(dx, dy);
    const speed = distance / Math.max(16, time - first.time);
    if (distance < 2 || speed < .04) return;
    const scale = Math.min(36, (speed - .04) * 130) / distance;
    this.x = dx * scale;
    this.y = dy * scale;
  }

  step(ms: number) {
    if (!this.x && !this.y) return;
    const fraction = Math.hypot(this.x, this.y) < .1 ? 1 : -Math.expm1(-ms / 130);
    const dx = this.x * fraction, dy = this.y * fraction;
    this.x -= dx;
    this.y -= dy;
    return { dx, dy };
  }
}
