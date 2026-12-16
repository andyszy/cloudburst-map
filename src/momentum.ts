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
