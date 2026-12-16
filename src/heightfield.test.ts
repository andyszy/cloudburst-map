import { Float32BufferAttribute, PlaneGeometry } from "three";
import { expect, it } from "vitest";
import { easeRelief, paperEdge, updateNormals } from "./heightfield";

it("keeps a flat bottom under local peaks and thickens the same relief at altitude", () => {
  const edge = paperEdge(3);
  const bed = new Float32Array(9), cuts = new Float32Array(9);
  const water = new Float32BufferAttribute(9, 1);
  bed[1] = 12;
  edge.update(bed, cuts, water, 0);
  const { position } = edge.attributes;
  const sea = position.getY(3);
  expect(position.getY(4) - position.getY(7)).toBe(12 - sea);
  edge.update(bed, cuts, water, 2000);
  expect(position.getY(3)).toBeLessThan(sea);
  expect(position.getY(7)).toBe(position.getY(3));
  expect(position.getY(4)).toBe(12);
});

it("closes the water layer at the seam, deepens offshore and pinches out on land", () => {
  const edge = paperEdge(3);
  const cuts = Float32Array.of(.45, .45, 0, 0, 0, 0, 0, 0, 0);
  const water = new Float32BufferAttribute([.45, 3.05, 0, 0, 0, 0, 0, 0, 0], 1);
  edge.update(cuts.map(c => -c), cuts, water, 0);
  const { position } = edge.attributes;
  expect(position.getY(0)).toBe(0);
  expect(position.getY(1)).toBeLessThan(0);
  expect(position.getY(5)).toBeLessThan(position.getY(1));
  expect(position.getY(5)).toBe(position.getY(6));
  expect(position.getY(6)).toBeGreaterThan(position.getY(7));
  expect(position.getY(8)).toBeCloseTo(position.getY(9));
  expect(position.array.slice(-12)).toEqual(position.array.slice(0, 12));
});

it("eases relief during motion and settles at the same rate on 60 and 120 Hz displays", () => {
  for (const hz of [60, 120]) {
    let scale = 1;
    for (let i = 0; i < hz / 2; i++) scale = easeRelief(scale, 2, 1 / hz);
    expect(scale).toBeCloseTo(1.82, 2);
    expect(easeRelief(scale, .5, 1 / hz)).toBeLessThan(scale);
    for (let i = 0; i < hz * 1.5; i++) scale = easeRelief(scale, 2, 1 / hz);
    expect(scale).toBe(2);
  }
});

it("matches Three.js normals on uneven relief, including edges and corners", () => {
  const grid = new PlaneGeometry(7, 5, 7, 5).rotateX(-Math.PI / 2);
  const { position, normal } = grid.attributes;
  for (let i = 0; i < position.count; i++) position.setY(i, 8 * Math.sin(i * .72));
  grid.computeVertexNormals();
  const expected = normal.array.slice();
  updateNormals(grid);
  expected.forEach((value, i) => expect(normal.array[i]).toBeCloseTo(value, 5));
});
