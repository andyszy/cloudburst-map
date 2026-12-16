import { expect, it } from "vitest";
import { PanMomentum } from "./momentum";

it("coasts along the release vector and stops at the same place at 60 and 120 Hz", () => {
  for (const hz of [60, 120]) {
    const pan = new PanMomentum();
    pan.start(0);
    pan.move(30, -40, 50);
    pan.release(50);
    let x = 0, y = 0;
    for (let i = 0; i < hz; i++) {
      const step = pan.step(1000 / hz);
      if (!step) break;
      x += step.dx;
      y += step.dy;
    }
    expect(x).toBeCloseTo(21.6);
    expect(y).toBeCloseTo(-28.8);
    expect(pan.step(16)).toBeUndefined();
  }
});

it("ignores a paused release and cancels a throw on the next grab", () => {
  const pan = new PanMomentum();
  pan.start(0);
  pan.move(15, 0, 50);
  pan.release(180);
  expect(pan.step(16)).toBeUndefined();
  pan.start(200);
  pan.move(-10, 0, 250);
  pan.release(250);
  expect(pan.step(16)?.dx).toBeLessThan(0);
  pan.start(275);
  expect(pan.step(16)).toBeUndefined();
});
