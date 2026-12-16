import { PlaneGeometry } from "three";
import { expect, it } from "vitest";
import { updateNormals } from "./heightfield";

it("matches Three.js normals on uneven relief, including edges and corners", () => {
  const grid = new PlaneGeometry(7, 5, 7, 5).rotateX(-Math.PI / 2);
  const { position, normal } = grid.attributes;
  for (let i = 0; i < position.count; i++) position.setY(i, 8 * Math.sin(i * .72));
  grid.computeVertexNormals();
  const expected = normal.array.slice();
  updateNormals(grid);
  expected.forEach((value, i) => expect(normal.array[i]).toBeCloseTo(value, 5));
});
