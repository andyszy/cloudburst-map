import MapboxGeocoder from "@mapbox/mapbox-gl-geocoder";
import mapboxgl, {
  type MapMouseEvent,
  type MapboxGeoJSONFeature,
} from "mapbox-gl";
import "@mapbox/mapbox-gl-geocoder/dist/mapbox-gl-geocoder.css";
import "mapbox-gl/dist/mapbox-gl.css";
import "./style.css";

import {
  createControls,
  type LayerOption,
  type LegendEntry,
} from "./controls";
import {
  buildContourPresentationFromElevations,
  type ContourPresentation,
} from "./terrain";
import { isPeelExperimentEnabled, setupPeelExperiment } from "./peel";

const MAP_STYLE = "mapbox://styles/andyszy/ckchz70872kak1jmhvr407dfr";
const DEFAULT_CENTER: [number, number] = [-157.79696, 21.25993];
const DEFAULT_ZOOM = 13.59;
const CONTOUR_LAYER = "contour";
const CONTOUR_LINE_LAYER = "contour lines";
const CONTOUR_LABEL_LAYER = "contour-label";
const experiment = new URLSearchParams(location.search).get("experiment");
const pour = experiment === "pour";
const rainExperimentEnabled = experiment === "rain";

const peakLayerNames = ["peaks-overpass", "peaks-mapbox"];
const layerOptions: LayerOption[] = [
  { id: "peaks", label: "Peaks", layerIds: peakLayerNames, defaultVisible: true },
  {
    id: "neighborhoods",
    label: "Neighborhoods",
    layerIds: ["settlement-subdivision-label"],
    defaultVisible: true,
  },
  {
    id: "shading",
    label: "Shading",
    layerIds: ["mapbox-terrain-rgb"],
    defaultVisible: true,
  },
  {
    id: "streets",
    label: "Streets",
    layerIds: ["road-simple copy", "road-label-simple", "bridge-simple"],
    defaultVisible: true,
  },
  {
    id: "paths",
    label: "Paths",
    layerIds: ["paths-highlighted", "steps-highlighted", "Paths and Steps Label"],
    defaultVisible: true,
  },
  {
    id: "points-of-interest",
    label: "Points of Interest",
    layerIds: ["poi-label", "airport-label"],
    defaultVisible: true,
  },
];

const mapElement = requireElement("map");
const statusElement = requireElement("map-status");
const token = import.meta.env.VITE_MAPBOX_TOKEN?.trim();

if (!token) {
  showFatalError(
    "A Mapbox public token is required. Add VITE_MAPBOX_TOKEN to .env.local and restart the app.",
  );
  throw new Error("Missing VITE_MAPBOX_TOKEN");
}

mapboxgl.accessToken = token;
if (pour) {
  document.body.classList.add("pour");
  showStatus("Casting the landscape…");
}

const map = new mapboxgl.Map({
  container: mapElement,
  style: MAP_STYLE,
  hash: true,
  center: DEFAULT_CENTER,
  zoom: DEFAULT_ZOOM,
  ...(pour && { interactive: false, preserveDrawingBuffer: true, projection: "mercator" as const, attributionControl: false }),
});
if (pour) map.addControl(new mapboxgl.AttributionControl({ compact: true }));
if (experiment === "choose") {
  const here = document.createElement("a");
  here.className = "pour-here";
  here.textContent = "Pour here";
  const update = () => { here.href = `?experiment=pour${location.hash}`; };
  update();
  window.addEventListener("hashchange", update);
  map.on("moveend", update);
  here.addEventListener("click", update);
  document.body.append(here);
}

map.addControl(
  new MapboxGeocoder({
    accessToken: token,
    marker: false,
    placeholder: "Search Onion Map",
    enableEventLogging: false,
  }),
  "top-left",
);
map.addControl(new mapboxgl.NavigationControl(), "bottom-right");
map.addControl(
  new mapboxgl.GeolocateControl({
    positionOptions: { enableHighAccuracy: true },
    trackUserLocation: false,
    showUserLocation: true,
    fitBoundsOptions: { maxZoom: 15 },
  }),
  "bottom-right",
);

const controls = createControls({
  parent: document.body,
  layers: layerOptions,
  onLayerVisibilityChange: (id, visible) => {
    const option = layerOptions.find((candidate) => candidate.id === id);
    if (option) {
      setLayerVisibility(option.layerIds, visible);
    }
  },
});

let lastContourKey = "";
let peelExperimentStarted = false;

map.on("load", async () => {
  for (const option of layerOptions) {
    setLayerVisibility(option.layerIds, option.defaultVisible);
  }
  refreshContourDisplay();
  if (pour) {
    try {
      const { createRelief } = await import("./pour");
      await createRelief(map);
      hideStatus();
    } catch (error) {
      showStatus(error instanceof Error ? error.message : "Cannot load relief", true);
    }
    return;
  }
  if (isPeelExperimentEnabled() && !peelExperimentStarted) {
    setupPeelExperiment(map);
    peelExperimentStarted = true;
  }
  hideStatus();

  if (rainExperimentEnabled) {
    try {
      const { enableRainExperiment } = await import("./rain");
      await enableRainExperiment(map);
    } catch (error) {
      showStatus(
        error instanceof Error
          ? error.message
          : "The rain experiment could not start.",
        true,
      );
    }
  }
});

map.on("idle", refreshContourDisplay);
map.on("moveend", refreshContourDisplay);
map.on("click", handlePeakClick);
map.on("error", (event) => {
  showStatus(event.error?.message ?? "The map could not finish loading.", true);
});

function refreshContourDisplay(): void {
  if (!map.getLayer(CONTOUR_LAYER)) {
    return;
  }

  const elevations = map
    .queryRenderedFeatures({ layers: [CONTOUR_LAYER] })
    .map((feature) => feature.properties?.ele);
  const presentation = buildContourPresentationFromElevations(
    elevations.length > 0 ? elevations : null,
  );
  const key = presentation.thresholds.join(",");
  if (key === lastContourKey) {
    return;
  }

  applyContourPresentation(presentation);
  lastContourKey = key;
}

function applyContourPresentation(presentation: ContourPresentation): void {
  const entries: LegendEntry[] = presentation.legend.map((entry) => ({
    color: entry.color,
    label: entry.label,
  }));
  controls.updateLegend(entries);

  if (
    !map.getLayer(CONTOUR_LAYER) ||
    !map.getLayer(CONTOUR_LINE_LAYER) ||
    !map.getLayer(CONTOUR_LABEL_LAYER)
  ) {
    return;
  }

  map.setFilter(CONTOUR_LABEL_LAYER, [
    "match",
    ["get", "ele"],
    presentation.thresholds,
    true,
    false,
  ]);
  map.setPaintProperty(CONTOUR_LAYER, "fill-color", presentation.fillColorExpression);
  map.setPaintProperty(CONTOUR_LINE_LAYER, "line-color", presentation.lineColorExpression);
  map.setPaintProperty(CONTOUR_LABEL_LAYER, "text-color", presentation.labelColorExpression);
  map.setPaintProperty(
    CONTOUR_LABEL_LAYER,
    "text-halo-color",
    presentation.haloColorExpression,
  );
}

function setLayerVisibility(layerIds: readonly string[], visible: boolean): void {
  for (const layerId of layerIds) {
    if (map.getLayer(layerId)) {
      map.setLayoutProperty(layerId, "visibility", visible ? "visible" : "none");
    }
  }
}

function handlePeakClick(event: MapMouseEvent): void {
  if (rainExperimentEnabled) {
    return;
  }

  const availablePeakLayers = peakLayerNames.filter((layerId) => map.getLayer(layerId));
  if (availablePeakLayers.length === 0) {
    return;
  }

  const feature = map.queryRenderedFeatures(event.point, {
    layers: availablePeakLayers,
  })[0];
  if (!feature) {
    return;
  }

  const coordinates = getPointCoordinates(feature);
  if (!coordinates) {
    return;
  }

  const popup = document.createElement("article");
  const heading = document.createElement("h2");
  heading.textContent = String(feature.properties?.name ?? "Peak");
  popup.append(heading);

  const elevation = Number(feature.properties?.ele ?? feature.properties?.elevation_m);
  if (Number.isFinite(elevation)) {
    const measurement = document.createElement("p");
    measurement.textContent = `${elevation} m (${(elevation * 3.28084).toFixed(0)} ft)`;
    popup.append(measurement);
  }

  const featureId = feature.properties?.["gnis:feature_id"];
  if (featureId) {
    const source = document.createElement("a");
    source.href = `https://geonames.usgs.gov/apex/f?p=GNISPQ:3:::NO::P3_FID:${encodeURIComponent(String(featureId))}`;
    source.textContent = "USGS";
    source.rel = "noopener noreferrer";
    source.target = "_blank";
    popup.append(source);
  }

  new mapboxgl.Popup({ offset: [0, -15] })
    .setLngLat(coordinates)
    .setDOMContent(popup)
    .addTo(map);
}

function getPointCoordinates(
  feature: MapboxGeoJSONFeature,
): [number, number] | undefined {
  if (feature.geometry.type !== "Point") {
    return undefined;
  }

  const [longitude, latitude] = feature.geometry.coordinates;
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) {
    return undefined;
  }
  return [longitude, latitude];
}

function requireElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing #${id}`);
  }
  return element;
}

function hideStatus(): void {
  statusElement.hidden = true;
}

function showStatus(message: string, isError = false): void {
  statusElement.hidden = false;
  statusElement.textContent = message;
  statusElement.dataset.kind = isError ? "error" : "loading";
  statusElement.setAttribute("aria-live", isError ? "assertive" : "polite");
}

function showFatalError(message: string): void {
  mapElement.setAttribute("aria-hidden", "true");
  showStatus(message, true);
}
