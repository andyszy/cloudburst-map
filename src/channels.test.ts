import { expect, it } from "vitest";
import { catchment, channelProjector, channelWidth, shoreDistance } from "./channels";
import { crestDistance, fallsElevation, riverHead } from "./niagara";
import { decks } from "./spans";
import { riverCurrents } from "./currents";

it("turns downstream through a bend even when the line is reversed and the pool is flat", () => {
  const bed = Float32Array.from({ length: 225 }, (_, i) => 30 - Math.max(0, i % 15 - 6) - Math.floor(i / 15));
  const line = [{ x: 0, z: 2 }, { x: 12, z: 2 }, { x: 12, z: 14 }];
  for (const path of [line, [...line].reverse()]) {
    const flow = riverCurrents([path], bed, 15, 20);
    expect(flow.x[2 * 15 + 3]).toBeCloseTo(1);
    expect(flow.z[9 * 15 + 12]).toBeCloseTo(1);
    expect(flow.rapids.every(v => v === 0)).toBe(true);
    expect(flow.x[7 * 15 + 4]).toBe(0);
  }
});

it("confines whitewater to steep downhill reaches and respects horizontal scale", () => {
  const bed = Float32Array.from({ length: 225 }, (_, i) => i % 15 < 7 ? 60 : 10);
  const lines = [[{ x: -5, z: 0 }, { x: 7, z: 0 }, { x: 7, z: 0 }, { x: 17, z: 0 }]];
  const flow = riverCurrents(lines, bed, 15, 10);
  expect(flow.rapids[7]).toBeGreaterThan(.3);
  expect(flow.rapids[2]).toBe(0);
  expect(flow.x[14 * 15]).toBe(0);
  expect(riverCurrents(lines, bed, 15, 1000).rapids.every(v => v === 0)).toBe(true);
});

it("keeps mapped order on flat terrain and blends tributaries without amplifying duplicates", () => {
  const trunk = [{ x: 12, z: 6 }, { x: 0, z: 6 }];
  const branch = [{ x: 6, z: 0 }, { x: 6, z: 6 }];
  const flow = riverCurrents([trunk, trunk, branch], new Float32Array(169), 13, 10);
  expect(flow.x[84]).toBeLessThan(0);
  expect(flow.z[84]).toBeGreaterThan(0);
  expect(flow.x[80]).toBeCloseTo(-1);
  expect(flow.rapids.every(v => v === 0)).toBe(true);
});

it("keeps Swiss overview rivers narrow even for large catchments", () => {
  const regional = channelWidth(2.6, 1480);
  expect(regional).toBeLessThan(.25);
  expect(regional).toBeGreaterThan(0);
  expect(channelWidth(2.6, 20)).toBe(2.6);
  expect(channelWidth(.6, 20)).toBe(.6);
});

it("widens the receiving channel where tributaries meet without wrapping the grid", () => {
  const area = catchment(Float32Array.of(5, 4, 5, 3, 2, 3, 2, 1, 2), 3);
  expect(area[4]).toBeGreaterThan(area[1]);
  expect(area[7]).toBe(9);
  expect(catchment(new Float32Array(9), 3).every(a => a === 1)).toBe(true);
});

it("keeps the upper river south of Horseshoe and east of American Falls", () => {
  for (const [lng, lat, height] of [
    [-79.07577, 43.0769, 155], [-79.07577, 43.0775, 97],
    [-79.069, 43.08474, 155], [-79.070, 43.08474, 97],
  ]) expect(fallsElevation(crestDistance(lng, lat), 123)).toBe(height);
  expect(fallsElevation(800, 123)).toBe(123);
});

it("drives a steady gradient between pools without leaking through banks", () => {
  const water = new Float32Array(25);
  water.fill(1, 10, 15);
  const bed = new Float32Array(25).fill(155);
  bed.fill(97, 12, 15);
  const head = riverHead(5, water, bed, new Float32Array(25));
  for (let i = 0; i < 5; i++) expect(head[10 + i]).toBeCloseTo(1 - i / 4, 2);
});

it("spans water above the surface even when a bridge ends at a tile seam", () => {
  const water = new Float32Array(25);
  water.fill(1, 11, 14);
  const bed = new Float32Array(25).fill(100);
  bed[10] = 115;
  bed[14] = 125;
  const vertices = decks([[{ x: 0, z: 2 }, { x: 2, z: 2 }]], 5, bed, water, 5);
  expect(vertices[1]).toBe(116);
  expect(vertices[7]).toBe(121);
});

it("projects waterways across the date line with north at the top", () => {
  const project = channelProjector(179, 0, 1, 257, 1026);
  expect(project([179, 0])).toEqual({ x: 128, z: 128 });
  expect(project([-179, 0]).x).toBeCloseTo(128 + 256 * 2 / 360);
  expect(project([179, 66.51326044]).z).toBeCloseTo(64);
});

it("shades a river toward midstream without treating tile edges as banks", () => {
  const river = new Float32Array(25).fill(1);
  for (let i = 0; i < 25; i += 5) river[i] = river[i + 4] = 0;
  const distances = shoreDistance(river, 5);
  expect([...distances.slice(0, 5)]).toEqual([0, 1, 2, 1, 0]);
  expect(distances[22]).toBe(2);
  river[12] = 0;
  expect(shoreDistance(river, 5)[7]).toBe(1);
});
