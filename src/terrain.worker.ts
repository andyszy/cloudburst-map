import { preparePatch, type PatchInput } from "./terrainPatch";

self.onmessage = ({ data }: MessageEvent<PatchInput>) => {
  const patch = preparePatch(data);
  const { bed, rivers, lakes, offshore, head, brink, vertices, streams } = patch;
  const transfer = [bed.buffer, rivers.buffer, lakes.buffer, offshore.buffer, vertices.buffer, streams.buffer];
  if (patch.image) transfer.push(patch.image.pixels.buffer);
  if (head) transfer.push(head.buffer);
  if (brink) transfer.push(brink.buffer);
  self.postMessage(patch, { transfer });
};
