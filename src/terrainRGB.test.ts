import { encode } from "fast-png";
import { afterEach, expect, it, vi } from "vitest";
import { sampleRGB } from "./terrainRGB";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("interpolates across wrapped tile edges and treats ocean-only tiles as sea level", async () => {
  vi.stubEnv("VITE_MAPBOX_TOKEN", "test");
  const data = new Uint8Array(512 * 512 * 3);
  for (let i = 0; i < data.length; i += 3) data.set([1, 138, 136], i); // 101000 = 100 m
  const png = encode({ width: 512, height: 512, channels: 3, data });
  vi.stubGlobal("fetch", async (url: URL) => {
    if (url.pathname.includes("/1/1/")) return new Response(new Uint8Array(png));
    expect(url.pathname).toContain("/1/0/");
    return Response.json({ message: "Tile not found" }, { status: 404 });
  });
  const bed = new Float32Array(9);
  await sampleRGB({ lng: 180, lat: 0, zoom: 2 }, 6, 3, bed);
  expect([...bed]).toEqual([100, 50, 0, 100, 50, 0, 100, 50, 0]);
});

it("does not mistake a rejected tile request for flat ocean", async () => {
  vi.stubEnv("VITE_MAPBOX_TOKEN", "test");
  vi.stubGlobal("fetch", async () => new Response(null, { status: 403 }));
  await expect(sampleRGB({ lng: 0, lat: 0, zoom: 12 }, 6, 3, new Float32Array(9))).rejects.toThrow("403");
});
