import MapboxGeocoder from "@mapbox/mapbox-gl-geocoder";
import mapboxgl from "mapbox-gl";
import "@mapbox/mapbox-gl-geocoder/dist/mapbox-gl-geocoder.css";
import "mapbox-gl/dist/mapbox-gl.css";
import { createRelief } from "./pour";
import { buildContourPresentationFromElevations } from "./terrain";

const status = document.querySelector<HTMLElement>("#status")!;
function report(error: unknown) {
  status.hidden = false;
  status.textContent = error instanceof Error ? error.message : "Could not load this landscape.";
  status.setAttribute("role", "alert");
}

async function start() {
  const accessToken = import.meta.env.VITE_MAPBOX_TOKEN?.trim();
  if (!accessToken) throw new Error("Cloudburst Map requires a public Mapbox token.");
  const map = new mapboxgl.Map({
    accessToken,
    container: "map",
    style: "mapbox://styles/andyszy/ckchz70872kak1jmhvr407dfr",
    center: [-157.81381, 21.26235],
    zoom: 14.83,
    projection: "mercator",
    hash: true,
    interactive: false,
    preserveDrawingBuffer: true,
    attributionControl: false,
  });
  map.on("error", ({ error }) => report(error));
  map.addControl(new mapboxgl.AttributionControl({ compact: true }));
  await new Promise<void>(resolve => map.once("load", () => resolve()));

  let lastKey = "";
  function colorTerrain() {
    const elevations = map.queryRenderedFeatures({ layers: ["contour"] }).map(f => f.properties?.ele);
    const colors = buildContourPresentationFromElevations(elevations);
    const key = colors.thresholds.join(",");
    if (key === lastKey) return;
    lastKey = key;
    map.setPaintProperty("contour", "fill-color", colors.fillColorExpression);
    map.setPaintProperty("contour lines", "line-color", colors.lineColorExpression);
  }
  colorTerrain();
  map.on("moveend", colorTerrain);
  map.on("idle", colorTerrain);
  const goTo = await createRelief(map);
  const search = new MapboxGeocoder({
    accessToken, marker: false, placeholder: "Find a place",
    enableEventLogging: false, flyTo: false, collapsed: true,
  });
  search.on("result", ({ result }) => goTo(result.center));
  map.addControl(search, "top-left");
  status.hidden = true;
}

start().catch(report);
