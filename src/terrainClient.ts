import { preparePatch, type PatchInput, type TerrainPatch } from "./terrainPatch";

// Navigation serializes samples. A superseding gallery/search trip aborts
// the old sample, including any synchronous rasterization still in progress.
let worker: Worker | undefined;

export async function buildPatch(input: PatchInput, canvas: HTMLCanvasElement, signal: AbortSignal): Promise<TerrainPatch> {
  signal.throwIfAborted();
  if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined" ||
      typeof createImageBitmap === "undefined") return preparePatch(input, signal);
  const snapshot = await createImageBitmap(canvas);
  if (signal.aborted) {
    snapshot.close();
    signal.throwIfAborted();
  }
  const current = worker ??= new Worker(new URL("./terrain.worker.ts", import.meta.url), { type: "module" });
  return new Promise((resolve, reject) => {
    function cleanup() {
      signal.removeEventListener("abort", abort);
      current.onmessage = current.onerror = current.onmessageerror = null;
    }
    function stop(reason: unknown) {
      cleanup();
      current.terminate();
      worker = undefined;
      reject(reason);
    }
    function abort() { stop(signal.reason); }
    signal.addEventListener("abort", abort, { once: true });
    current.onmessage = ({ data }: MessageEvent<TerrainPatch | { error: string }>) => {
      if ("error" in data) return stop(new Error(data.error));
      cleanup();
      resolve(data);
    };
    current.onerror = event => stop(new Error(event.message || "Terrain worker failed."));
    current.onmessageerror = () => stop(new Error("Could not read prepared terrain."));
    try {
      current.postMessage({ ...input, snapshot }, [input.bed.buffer, snapshot]);
    } catch (error) {
      snapshot.close();
      stop(error);
    }
  });
}
