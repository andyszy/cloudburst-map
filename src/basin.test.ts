import { expect, it } from "vitest";
import { Basin } from "./basin";

it("dumps a wider, deeper pulse at full charge without wrapping across the edge", () => {
  const b = new Basin(81, new Float32Array(81 ** 2));
  b.burst(0, 40, 0.2);
  const low = b.water[40 * 81];
  expect(b.water[40 * 81 + 20]).toBe(0);
  b.clear();
  b.burst(0, 40, 1);
  expect(b.water[40 * 81]).toBeGreaterThan(low);
  expect(b.water[40 * 81 + 20]).toBeGreaterThan(0);
  expect(b.water[40 * 81 + 80]).toBe(0);
});

it("keeps water on the same hill through a pan and zoom and leaves new land dry", () => {
  const b = new Basin(11, new Float32Array(121));
  b.water[5 * 11 + 7] = 1;
  b.reframe(1, 0, 0.5, 2);
  expect(b.water[5 * 11 + 7]).toBe(2);
  expect(b.water[5 * 11 + 6]).toBe(1);
  b.reframe(2, 0, 1, 1);
  expect(b.water[5 * 11 + 5]).toBe(2);
  b.reframe(15, 0, 1, 1);
  expect(b.water.every(d => d === 0)).toBe(true);
});

it("drains into mapped water regardless of absolute elevation", () => {
  const run = (height: number, lake: number) => {
    const b = new Basin(41, new Float32Array(41 ** 2).fill(height), new Float32Array(41 ** 2).fill(lake));
    b.pour(20, 20);
    for (let i = 0; i < 12; i++) b.step();
    return b.water.reduce((sum, d) => sum + d, 0);
  };
  expect(run(1600, 1)).toBeCloseTo(run(0, 1), 3);
  expect(run(1600, 1)).toBeLessThan(run(1600, 0) / 10);
});

it("conserves a pulse before it reaches the edges and keeps flowing after release", () => {
  const b = new Basin(61, new Float32Array(61 ** 2));
  b.pour(30, 30);
  const volume = () => b.water.reduce((a, x) => a + x, 0);
  const before = volume();
  for (let i = 0; i < 18; i++) b.step();
  expect(volume()).toBeCloseTo(before, 4);
  expect(b.water[30 * 61 + 38]).toBeGreaterThan(0);
  expect(Math.min(...b.water)).toBeGreaterThanOrEqual(0);
});

it("pools behind a ridge, spills over under sustained input, and clears momentum", () => {
  const bed = new Float32Array(41 ** 2).fill(2);
  for (let y = 11; y < 30; y++) bed.fill(0, y * 41 + 11, y * 41 + 30);
  const b = new Basin(41, bed);
  b.pour(20, 20);
  for (let i = 0; i < 60; i++) b.step();
  expect(b.water[20 * 41 + 30]).toBe(0);
  for (let i = 0; i < 100; i++) { b.pour(20, 20); b.step(); }
  expect(b.water[20 * 41 + 30]).toBeGreaterThan(0);
  b.clear();
  b.step();
  expect(b.water.every(x => x === 0)).toBe(true);
});
