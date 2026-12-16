import { type channelInput, readChannels } from "./channels";
import { crestDistance, fallsElevation, riverHead } from "./niagara";
import { decks } from "./spans";

export interface PatchInput {
  features: ReturnType<typeof channelInput>;
  bed: Float32Array<ArrayBuffer>;
  n: number;
  size: number;
  meters: number;
  snapshot?: ImageBitmap;
  terrainRGB?: boolean;
  falls?: { longitude: number[]; latitude: number[] };
}

function readPrint(snapshot: ImageBitmap) {
  const { width, height } = snapshot;
  try {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Could not prepare map texture.");
    ctx.setTransform(1, 0, 0, -1, 0, height);
    ctx.drawImage(snapshot, 0, 0);
    const pixels = new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer);
    return { width, height, pixels };
  } finally {
    snapshot.close();
  }
}

export async function preparePatch({ features, bed, n, size, meters, falls, snapshot, terrainRGB }: PatchInput, signal?: AbortSignal) {
  const image = snapshot && readPrint(snapshot);
  if (terrainRGB) {
    const { sampleRGB } = await import("./terrainRGB");
    await sampleRGB(features, size, n, bed, signal);
  }
  const { rivers, lakes, offshore, bathymetry, bridges, streams, currents } = readChannels(features, n, size, bed, meters);
  const distance = falls ? new Float32Array(bed.length).fill(1000) : null;
  if (falls && distance) {
    for (let i = 0; i < bed.length; i++) {
      if (lakes[i] <= .5) continue;
      distance[i] = crestDistance(falls.longitude[i % n], falls.latitude[Math.floor(i / n)]);
      bed[i] = fallsElevation(distance[i], bed[i]);
      if (Math.abs(distance[i]) < 400) currents.x[i] = currents.z[i] = currents.rapids[i] = 0;
    }
  }
  const head = distance && riverHead(n, lakes, bed, distance);
  const brink = distance?.map(d => Math.max(0, 1 - Math.abs(d) / 45));
  const vertices = decks(bridges, n, bed, lakes, meters);
  return { bed, rivers, lakes, offshore, bathymetry, head, brink, vertices, streams, image, currents };
}

export type TerrainPatch = Awaited<ReturnType<typeof preparePatch>>;
