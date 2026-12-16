import type {
  AnyLayer,
  DataDrivenPropertyValueSpecification,
  LineLayer,
  Map as MapboxMap,
} from "mapbox-gl";

const PEEL_EXPERIMENT = "peel";
const PEEL_BUTTON_ID = "peel-trigger";
const PEEL_LENS_ID = "peel-lens";
const TERRAIN_LAYER_PATTERN =
  /(background|contour|terrain|hillshade|land|water|coast|park|vegetation)/i;
const CITY_FILL_PATTERN = /(building|structure|airport|runway|transit)/i;
const STREET_LAYER_PATTERN = /(road|street|bridge|tunnel|path|step|rail)/i;

type LayerSnapshot = {
  id: string;
  visibility: "visible" | "none" | undefined;
};

type RoadPaintSnapshot = {
  id: string;
  color: DataDrivenPropertyValueSpecification<string> | undefined;
  opacity: DataDrivenPropertyValueSpecification<number> | undefined;
};

export function isPeelExperimentEnabled(search = window.location.search): boolean {
  return new URLSearchParams(search).getAll("experiment").includes(PEEL_EXPERIMENT);
}

export function shouldPeelLayer(layer: AnyLayer): boolean {
  if (TERRAIN_LAYER_PATTERN.test(layer.id)) {
    return false;
  }

  if (layer.type === "symbol" || layer.type === "circle" || layer.type === "fill-extrusion") {
    return true;
  }

  if (layer.type === "line") {
    return true;
  }

  return layer.type === "fill" && CITY_FILL_PATTERN.test(layer.id);
}

export function isStreetLayer(layer: AnyLayer): layer is LineLayer {
  return layer.type === "line" && STREET_LAYER_PATTERN.test(layer.id);
}

export function setupPeelExperiment(map: MapboxMap): () => void {
  const trigger = document.createElement("button");
  trigger.id = PEEL_BUTTON_ID;
  trigger.className = "peel-trigger";
  trigger.type = "button";
  trigger.setAttribute("aria-pressed", "false");
  trigger.innerHTML =
    '<span class="peel-kicker">Find a walk you know</span><span class="peel-action">Hold to peel the city away</span>';

  const lens = document.createElement("div");
  lens.id = PEEL_LENS_ID;
  lens.className = "peel-lens";
  lens.setAttribute("aria-hidden", "true");

  document.body.append(trigger, lens);
  document.body.classList.add("peel-experiment");

  const roadPaint = engraveStreetLayers(map);
  let peeledLayers: LayerSnapshot[] = [];
  let activePointerId: number | undefined;
  let keyboardActive = false;
  let active = false;

  const moveLens = (clientX: number, clientY: number): void => {
    lens.style.setProperty("--peel-x", `${clientX}px`);
    lens.style.setProperty("--peel-y", `${clientY}px`);
  };

  const activate = (): void => {
    if (active) {
      return;
    }

    active = true;
    peeledLayers = map
      .getStyle()
      .layers.filter(shouldPeelLayer)
      .map((layer) => ({
        id: layer.id,
        visibility: map.getLayoutProperty(layer.id, "visibility") as
          | "visible"
          | "none"
          | undefined,
      }));

    for (const layer of peeledLayers) {
      if (map.getLayer(layer.id)) {
        map.setLayoutProperty(layer.id, "visibility", "none");
      }
    }

    trigger.setAttribute("aria-pressed", "true");
    trigger.querySelector<HTMLElement>(".peel-action")!.textContent =
      "Release to restore the city";
    document.body.classList.add("peel-active");
  };

  const deactivate = (): void => {
    if (!active) {
      return;
    }

    active = false;
    for (const layer of peeledLayers) {
      if (map.getLayer(layer.id)) {
        map.setLayoutProperty(layer.id, "visibility", layer.visibility ?? "visible");
      }
    }
    peeledLayers = [];

    trigger.setAttribute("aria-pressed", "false");
    trigger.querySelector<HTMLElement>(".peel-action")!.textContent =
      "Hold to peel the city away";
    document.body.classList.remove("peel-active");
  };

  const handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || activePointerId !== undefined) {
      return;
    }

    activePointerId = event.pointerId;
    trigger.setPointerCapture(event.pointerId);
    moveLens(event.clientX, event.clientY);
    activate();
    event.preventDefault();
  };

  const handlePointerMove = (event: PointerEvent): void => {
    if (event.pointerId === activePointerId) {
      moveLens(event.clientX, event.clientY);
    }
  };

  const handlePointerEnd = (event: PointerEvent): void => {
    if (event.pointerId !== activePointerId) {
      return;
    }

    activePointerId = undefined;
    deactivate();
  };

  const handleKeyDown = (event: KeyboardEvent): void => {
    if (
      event.repeat ||
      keyboardActive ||
      (event.key !== " " && event.key !== "Enter")
    ) {
      return;
    }

    keyboardActive = true;
    const rect = trigger.getBoundingClientRect();
    moveLens(rect.left + rect.width / 2, rect.top);
    activate();
    event.preventDefault();
  };

  const handleKeyUp = (event: KeyboardEvent): void => {
    if (!keyboardActive || (event.key !== " " && event.key !== "Enter")) {
      return;
    }

    keyboardActive = false;
    deactivate();
    event.preventDefault();
  };

  const handleWindowRelease = (): void => {
    activePointerId = undefined;
    keyboardActive = false;
    deactivate();
  };

  trigger.addEventListener("pointerdown", handlePointerDown);
  trigger.addEventListener("pointermove", handlePointerMove);
  trigger.addEventListener("pointerup", handlePointerEnd);
  trigger.addEventListener("pointercancel", handlePointerEnd);
  trigger.addEventListener("lostpointercapture", handlePointerEnd);
  trigger.addEventListener("keydown", handleKeyDown);
  trigger.addEventListener("keyup", handleKeyUp);
  window.addEventListener("blur", handleWindowRelease);

  return () => {
    handleWindowRelease();
    restoreStreetLayers(map, roadPaint);
    window.removeEventListener("blur", handleWindowRelease);
    trigger.remove();
    lens.remove();
    document.body.classList.remove("peel-experiment", "peel-active");
  };
}

function engraveStreetLayers(map: MapboxMap): RoadPaintSnapshot[] {
  const snapshots: RoadPaintSnapshot[] = [];

  for (const layer of map.getStyle().layers.filter(isStreetLayer)) {
    snapshots.push({
      id: layer.id,
      color: map.getPaintProperty(layer.id, "line-color"),
      opacity: map.getPaintProperty(layer.id, "line-opacity"),
    });
    map.setPaintProperty(layer.id, "line-color", "#29251f");
    map.setPaintProperty(layer.id, "line-opacity", 0.72);
  }

  return snapshots;
}

function restoreStreetLayers(
  map: MapboxMap,
  snapshots: readonly RoadPaintSnapshot[],
): void {
  for (const snapshot of snapshots) {
    if (!map.getLayer(snapshot.id)) {
      continue;
    }
    map.setPaintProperty(snapshot.id, "line-color", snapshot.color);
    map.setPaintProperty(snapshot.id, "line-opacity", snapshot.opacity);
  }
}
