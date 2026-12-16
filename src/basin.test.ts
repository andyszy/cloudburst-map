import { expect, it } from "vitest";
import { Basin } from "./basin";

it("soaks every cell evenly without replacing pooled water", () => {
  const basin = new Basin(3, Float32Array.of(3, 2, 1, 2, 0, 2, 1, 2, 3));
  basin.water[4] = 1;
  basin.soak(.25);
  expect([...basin.water]).toEqual([.25, .25, .25, .25, 1.25, .25, .25, .25, .25]);
});

it("leaves narrow downhill runoff after a burst without creating water", () => {
  const n = 41;
  const bed = Float32Array.from({ length: n*n }, (_, i) => Math.max(0, 28 - Math.floor(i/n)));
  const b = new Basin(n, bed);
  const flat = new Basin(n, new Float32Array(n*n));
  b.burst(20, 12, 0);
  flat.burst(20, 12, 0);
  const sum = (a: Float32Array) => a.reduce((s, v) => s + v, 0);
  b.step();
  expect(sum(b.trickle)).toBeGreaterThan(0);
  expect(sum(b.water.map((_, i) => b.rainAt(i)))).toBeCloseTo(sum(flat.water), 4);
  expect(b.downhill[12*n+20]).toBe(13*n+20);
  expect(b.downhill[28*n+20]).toBe(28*n+20);
  b.rescaleDepth(.5);
  expect(b.draining).toBe(true);
  b.reframe(0, 0, 1, 1);
  expect(sum(b.water)).toBeCloseTo(sum(flat.water) * .5, 4);
  expect(b.draining).toBe(false);
});

it("counts only simulated rain, even where mapped water receives it", () => {
  const b = new Basin(3, new Float32Array(9), new Float32Array(9).fill(1));
  expect(b.rainAt(4)).toBe(0);
  b.soak(1);
  b.step();
  expect(b.rainAt(4)).toBeCloseTo(.77);
  b.clear();
  expect(b.rainAt(4)).toBe(0);
});

it("spills only at a draining edge and clears spray with the water", () => {
  const b = new Basin(9, new Float32Array(81));
  b.water[4] = 1;
  b.step();
  expect(b.spill[4]).toBeGreaterThan(0);
  expect(b.spill[13]).toBe(0);
  expect(b.turbulence[13]).toBeGreaterThan(0);
  b.clear();
  expect(b.turbulence.some(Boolean) || b.spill.some(Boolean)).toBe(false);
});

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
