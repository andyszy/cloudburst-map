import { expect, it } from "vitest";
import { placeName } from "./oahu";

it("labels Mount Olympus with its Hawaiian name first only on Oʻahu", () => {
  for (const name of ["Mount Olympus", "Mt Olympus", "Mt. Olympus", "ʻAwaʻawaloa", "Awaawaloa"]) {
    expect(placeName(name, -157.79, 21.34)).toBe("ʻAwaʻawaloa (Mount Olympus)");
  }
  expect(placeName("Mount Olympus", -123.71, 47.8)).toBe("Mount Olympus");
});
