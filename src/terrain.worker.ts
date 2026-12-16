import { preparePatch, type PatchInput } from "./terrainPatch";

self.onmessage = async ({ data }: MessageEvent<PatchInput>) => {
  let patch;
  try {
    patch = await preparePatch(data);
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "Terrain preparation failed." });
    return;
  }
  const { bed, rivers, lakes, offshore, bathymetry, head, brink, vertices, streams } = patch;
  const transfer = [bed.buffer, rivers.buffer, lakes.buffer, offshore.buffer, vertices.buffer, streams.buffer];
  transfer.push(bathymetry.buffer, patch.currents.x.buffer, patch.currents.z.buffer, patch.currents.rapids.buffer);
  if (patch.image) transfer.push(patch.image.pixels.buffer);
  if (head) transfer.push(head.buffer);
  if (brink) transfer.push(brink.buffer);
  self.postMessage(patch, { transfer });
};
