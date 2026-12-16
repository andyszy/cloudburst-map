import MapboxGeocoder from "@mapbox/mapbox-gl-geocoder";
import mapboxgl from "mapbox-gl";
import "@mapbox/mapbox-gl-geocoder/dist/mapbox-gl-geocoder.css";
import "mapbox-gl/dist/mapbox-gl.css";
import { createRelief } from "./pour";
import { buildContourPresentationFromElevations } from "./terrain";

const status = document.querySelector<HTMLElement>("#status")!;
const destinations: [string, string, [number, number], number][] = [
  ["Mānoa Valley", "Oʻahu, Hawaiʻi", [-157.808, 21.316], 13.5],
  ["Milford Sound / Piopiotahi", "Fiordland, New Zealand", [167.895, -44.636], 12.5],
  ["Niagara Falls", "Ontario & New York", [-79.0738, 43.0815], 14.9],
  ["San Francisco", "California, USA", [-122.428, 37.792], 13.6],
  ["La Paz", "Bolivia", [-68.128, -16.506], 13],
  ["Porto", "Douro River, Portugal", [-8.614, 41.141], 14],
  ["Mount Fuji", "Honshu, Japan", [138.727, 35.361], 11.8],
];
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
    enableEventLogging: false, flyTo: false,
  });
  const gallery = document.querySelector<HTMLElement>("#gallery")!;
  const galleryButton = document.querySelector<HTMLButtonElement>('[popovertarget="gallery"]')!;
  const locate = document.querySelector<HTMLButtonElement>("#locate")!;
  const message = document.querySelector<HTMLElement>("#travel-status")!;
  let trip = 0;
  async function visit(center: [number, number], zoom?: number) {
    const id = ++trip;
    locate.disabled = false;
    message.textContent = "Casting the landscape…";
    await goTo(center, zoom);
    if (trip === id) message.textContent = "";
  }
  for (const [name, region, center, zoom] of destinations) {
    const button = document.createElement("button");
    const subtitle = document.createElement("small");
    subtitle.textContent = region;
    button.append(name, subtitle);
    button.onclick = () => {
      gallery.hidePopover();
      search.clear();
      galleryButton.focus();
      void visit(center, zoom);
    };
    gallery.append(button);
  }
  locate.onclick = () => {
    if (!navigator.geolocation) {
      message.textContent = "Location unavailable. Try search instead.";
      return;
    }
    const id = ++trip;
    locate.disabled = true;
    message.textContent = "Finding your location…";
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (trip !== id) return;
      search.clear();
      void visit([coords.longitude, coords.latitude]);
      locate.focus();
    }, error => {
      if (trip !== id) return;
      locate.disabled = false;
      message.textContent = error.code === error.PERMISSION_DENIED
        ? "Location blocked. Allow access in your browser or use search."
        : "Couldn’t find your location. Try again or use search.";
    }, { timeout: 10000 });
  };
  search.on("result", ({ result }) => {
    search.clear();
    document.querySelector<HTMLInputElement>(".mapboxgl-ctrl-geocoder--input")?.blur();
    void visit(result.center);
  });
  map.addControl(search, "top-left");
  document.querySelector<HTMLElement>(".destinations")!.hidden = false;
  status.hidden = true;
}

start().catch(report);
