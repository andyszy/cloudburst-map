import { describe, expect, it } from "vitest";
import type { AnyLayer } from "mapbox-gl";
import { isPeelExperimentEnabled, isStreetLayer, shouldPeelLayer } from "./peel";

function layer(id: string, type: AnyLayer["type"]): AnyLayer {
  return { id, type } as AnyLayer;
}

describe("peel experiment", () => {
  it("only enables for the explicit peel experiment", () => {
    expect(isPeelExperimentEnabled("?experiment=peel")).toBe(true);
    expect(isPeelExperimentEnabled("?experiment=rain&experiment=peel")).toBe(true);
    expect(isPeelExperimentEnabled("?experiment=peeling")).toBe(false);
    expect(isPeelExperimentEnabled("")).toBe(false);
  });

  it("removes city detail while preserving terrain layers", () => {
    expect(shouldPeelLayer(layer("road-simple", "line"))).toBe(true);
    expect(shouldPeelLayer(layer("neighborhood-label", "symbol"))).toBe(true);
    expect(shouldPeelLayer(layer("building", "fill"))).toBe(true);
    expect(shouldPeelLayer(layer("contour lines", "line"))).toBe(false);
    expect(shouldPeelLayer(layer("mapbox-terrain-rgb", "raster"))).toBe(false);
    expect(shouldPeelLayer(layer("water", "fill"))).toBe(false);
  });

  it("identifies engraved street and path linework", () => {
    expect(isStreetLayer(layer("bridge-simple", "line"))).toBe(true);
    expect(isStreetLayer(layer("paths-highlighted", "line"))).toBe(true);
    expect(isStreetLayer(layer("road-label", "symbol"))).toBe(false);
    expect(isStreetLayer(layer("contour lines", "line"))).toBe(false);
  });
});
