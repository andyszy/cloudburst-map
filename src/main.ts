import MapboxGeocoder from "@mapbox/mapbox-gl-geocoder";
import mapboxgl from "mapbox-gl";
import "@mapbox/mapbox-gl-geocoder/dist/mapbox-gl-geocoder.css";
import "mapbox-gl/dist/mapbox-gl.css";
import { createRelief } from "./pour";
import { getContourColor } from "./terrain";
import { localize, text, type Place } from "./i18n";

const status = document.querySelector<HTMLElement>("#status")!;
const destinations: [Place, [number, number], number][] = [
  ["manoa", [-157.808, 21.316], 13.5],
  ["hanalei", [-159.51425, 22.1638], 13.55],
  ["milford", [167.895, -44.636], 12.5],
  ["niagara", [-79.0738, 43.0815], 14.9],
  ["sf", [-122.428, 37.792], 13.6],
  ["lapaz", [-68.128, -16.506], 13],
  ["porto", [-8.614, 41.141], 14],
  ["pittsburgh", [-80.009, 40.441], 13.25],
  ["chongqing", [106.579, 29.564], 12.85],
  ["kamo", [135.773, 35.029], 14.15],
  ["fuji", [138.727, 35.361], 11.8],
  ["roraima", [-60.765, 5.16], 12.25],
  ["ngorongoro", [35.587, -3.17], 11.4],
  ["faroe", [-6.96, 62.19], 9.45],
  ["canyon", [-112.12, 36.105], 10.9],
  ["bromo", [112.95, -7.945], 12.35],
  ["rockies", [-105.75, 40.25], 9.15],
  ["yosemite", [-119.605, 37.741], 11.65],
  ["himalayas", [83.5, 30], 4.55],
];
function report(error: unknown) {
  document.body.classList.remove("loading");
  status.hidden = false;
  status.textContent = error instanceof Error ? error.message : "Could not load this landscape.";
  status.setAttribute("role", "alert");
}

function sharedView() {
  const parts = location.hash.slice(1).split("/");
  const [zoom, lat, lng] = parts.map(Number);
  if (parts.length < 3 || parts.slice(0, 3).some(part => !part.trim()) ||
      ![zoom, lat, lng].every(Number.isFinite) || Math.abs(lat) > 90) return;
  return { center: [lng, lat] as [number, number], zoom };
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
    ...sharedView(),
    interactive: false,
    preserveDrawingBuffer: true,
    attributionControl: false,
  });
  map.on("error", ({ error }) => report(error));
  map.once("style.load", () => {
    // The land layer already uses the ramp's palest shade. Avoid baking
    // absolute-altitude fills into the first tiles before the relief is ready.
    map.setLayoutProperty("contour", "visibility", "none");
    map.setPaintProperty("contour lines", "line-color", getContourColor(.15));
    for (const layer of map.getStyle().layers) {
      if (layer.type !== "line" || layer["source-layer"] !== "road") continue;
      const width = layer.paint?.["line-width"] ?? 1;
      // Mapbox requires zoom to stay in the outer interpolation. Scale only its outputs.
      if (Array.isArray(width) && width[0] === "interpolate") {
        const scaled: mapboxgl.ExpressionSpecification = ["interpolate", width[1], width[2]];
        for (let i = 3; i < width.length; i += 2) scaled.push(width[i], ["*", .5, width[i + 1]]);
        map.setPaintProperty(layer.id, "line-width", scaled);
      } else {
        map.setPaintProperty(layer.id, "line-width", ["*", .5, width]);
      }
    }
  });
  map.addControl(new mapboxgl.AttributionControl({ compact: true }));
  await new Promise<void>(resolve => map.once("load", () => resolve()));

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
    message.textContent = "";
    document.body.classList.add("loading");
    await goTo(center, zoom);
    if (trip === id) document.body.classList.remove("loading");
  }
  window.addEventListener("hashchange", () => {
    const view = sharedView();
    if (view) void visit(view.center, view.zoom);
  });
  localize(gallery);
  localize(galleryButton);
  galleryButton.append(text.gallery);
  gallery.setAttribute("aria-label", text.gallery);
  for (const [place, center, zoom] of destinations) {
    const [name, region] = text.places[place];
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
    document.body.classList.remove("loading");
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
  map.addControl(search, "top-left");
  const input = document.querySelector<HTMLInputElement>(".mapboxgl-ctrl-geocoder--input")!;
  // Some mobile keyboards insert text without the keydown Mapbox debounces for 200 ms.
  let pendingSearch: number | undefined;
  function cancelSearch() {
    window.clearTimeout(pendingSearch);
  }
  function suggest(event: Event) {
    cancelSearch();
    if (event instanceof InputEvent && (event.isComposing || event.inputType === "insertFromPaste")) return;
    pendingSearch = window.setTimeout(() => search.setInput(input.value, true), 300);
  }
  input.addEventListener("input", suggest);
  input.addEventListener("compositionend", suggest);
  input.addEventListener("blur", cancelSearch);
  search.on("loading", cancelSearch);
  search.on("clear", cancelSearch);
  search.on("result", ({ result }) => {
    search.clear();
    input.blur();
    void visit(result.center);
  });
  document.querySelector<HTMLElement>(".destinations")!.hidden = false;
  status.hidden = true;
  document.body.classList.remove("loading");
}

start().catch(report);
