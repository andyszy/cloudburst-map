import { PlaneGeometry } from "three";
import { expect, it } from "vitest";
import { easeRelief, updateNormals } from "./heightfield";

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
