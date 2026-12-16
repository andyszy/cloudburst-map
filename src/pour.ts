import mapboxgl, { type Map as CityMap } from "mapbox-gl";
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Basin } from "./basin";
import { loadChannels, readChannels } from "./channels";
import { createStorm } from "./storm";
import { crestDistance, fallsElevation, nearFalls, riverHead } from "./niagara";
import { decks } from "./spans";
import { curtain, fallsMaterial } from "./falls";
import "./pour.css";

const span = 224;
const n = span + 1;
const half = span / 2;

// Keep an extra quarter-view on each side for panning while tiles arrive.
const margin = 56;
const atlasSpan = span + 2 * margin;
const atlasN = atlasSpan + 1;
const size = 1535;
function prepare(map: CityMap) {
  Object.assign(map.getContainer().style, { width: `${size}px`, height: `${size}px` });
  map.resize();
  map.jumpTo({ bearing: 0, pitch: 0, zoom: T.MathUtils.clamp(map.getZoom(), 10, 17) });
  map.addSource("relief", {
    type: "raster-dem", url: "mapbox://mapbox.mapbox-terrain-dem-v1", tileSize: 512, maxzoom: 14,
  });
  // Keep the printed map flat; only the Three mesh should displace it.
  map.setTerrain({ source: "relief", exaggeration: 0.001 });
  const channelsReady = loadChannels(map);
  for (const layer of map.getStyle().layers) {
    if (layer.type === "symbol") map.setLayoutProperty(layer.id, "visibility", "none");
    if (layer.type === "fill" && layer["source-layer"] === "water" && layer.source !== "relief-streets") {
      map.setPaintProperty(layer.id, "fill-color", "#50b5c4");
    }
  }
  for (const id of ["road-simple copy", "bridge-simple"]) {
    if (map.getLayer(id)) {
      map.setPaintProperty(id, "line-color", "#784322");
      map.setPaintProperty(id, "line-opacity", 0.49);
    }
  }
  return channelsReady;
}

async function sample(map: CityMap, channelsReady: () => boolean, signal: AbortSignal) {
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      map.off("render", ready);
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
    };
    const cancel = () => { cleanup(); reject(signal.reason); };
    const ready = () => {
      if (!map.isSourceLoaded("relief") || !channelsReady() ||
        map.queryTerrainElevation(map.getCenter(), { exaggerated: false }) == null) return;
      cleanup();
      resolve();
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Terrain timed out. Reload to try again."));
    }, 30000);
    map.on("render", ready);
    signal.addEventListener("abort", cancel);
    map.triggerRepaint();
  });
  const bed = new Float32Array(atlasN * atlasN);
  const point = (x: number, y: number) => map.unproject([1 + x * (size - 2) / atlasSpan, 1 + y * (size - 2) / atlasSpan]);
  let slice = performance.now();
  for (let i = 0; i < bed.length; i++) {
    if (i % (8 * atlasN) === 0 && performance.now() - slice > 7) {
      await new Promise(requestAnimationFrame);
      signal.throwIfAborted();
      slice = performance.now();
    }
    const h = map.queryTerrainElevation(point(i % atlasN, Math.floor(i / atlasN)), { exaggerated: false });
    if (h == null || !Number.isFinite(h)) throw new Error("No terrain here. Try a different map view.");
    bed[i] = h;
  }
  const width = point(margin, atlasSpan / 2).distanceTo(point(margin + span, atlasSpan / 2));
  const scale = 3 * span / width;
  const { streets, rivers, lakes, offshore, bridges } = readChannels(map, atlasN, size);
  const bounds = map.getBounds();
  const niagara = bounds && bounds.getWest() < -79.066 && bounds.getEast() > -79.081 &&
    bounds.getSouth() < 43.088 && bounds.getNorth() > 43.075;
  const distance = niagara ? new Float32Array(bed.length).fill(1000) : null;
  for (let i = 0; i < bed.length; i++) {
    if (distance && lakes[i] > 0.5) {
      const { lng, lat } = point(i % atlasN, Math.floor(i / atlasN));
      distance[i] = crestDistance(lng, lat);
      bed[i] = fallsElevation(distance[i], bed[i]);
    }
    streets[i] *= 1 - Math.max(rivers[i], lakes[i]);
  }
  const head = distance && riverHead(atlasN, lakes, bed, distance);
  const brink = distance?.map(d => Math.max(0, 1 - Math.abs(d) / 45));
  const deck = decks(bridges, atlasN, bed, lakes, width / span);
  const sheet = niagara && width < 12000 ? curtain((lng, lat) => {
    const p = map.project([lng, lat]);
    return new T.Vector3(p.x - 1, 0, p.y - 1).multiplyScalar(atlasSpan / (size - 2));
  }, width / span) : new T.BufferGeometry();
  const print = new T.CanvasTexture(map.getCanvas());
  print.colorSpace = T.SRGBColorSpace;
  print.anisotropy = 8;
  const labels = ["place_label", "natural_label"]
    .flatMap(sourceLayer => map.querySourceFeatures("relief-streets", { sourceLayer }))
    .flatMap(({ properties, geometry }) => {
      if (geometry.type !== "Point" || !properties?.name) return [];
      const peak = properties.class === "peak" ||
        (properties.class === "landform" && properties.maki === "mountain");
      if (!peak && !["settlement_subdivision", "settlement"].includes(properties.class)) return [];
      const [lng, lat] = geometry.coordinates;
      const p = map.project([lng, lat]);
      const x = (p.x - 1) * atlasSpan / (size - 2), y = (p.y - 1) * atlasSpan / (size - 2);
      if (x < 0 || x > atlasSpan || y < 0 || y > atlasSpan) return [];
      return [{ name: String(properties.name), peak, x, y, rank: Number(properties.symbolrank ?? properties.filterrank ?? 20) }];
    }).sort((a, b) => a.rank - b.rank);
  return { bed, print, scale, streets, lakes, rivers, offshore, labels, head, brink, deck, sheet,
    center: mapboxgl.MercatorCoordinate.fromLngLat(map.getCenter()), zoom: map.getZoom() };
}

function paperEdge(bed: Float32Array) {
  const vertices: number[] = [];
  const faces: number[] = [];
  const ring: number[] = [];
  for (let k = 0; k < span; k++) ring.push(k);
  for (let k = 0; k < span; k++) ring.push(k * n + span);
  for (let k = 0; k < span; k++) ring.push(n * n - 1 - k);
  for (let k = 0; k <= span; k++) ring.push((span - k) * n);
  for (const i of ring) {
    const x = i % n - half, z = Math.floor(i / n) - half;
    const j = vertices.length / 3;
    vertices.push(x, bed[i], z, x, -6, z);
    if (j) faces.push(j - 2, j - 1, j, j, j - 1, j + 1);
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  g.setIndex(faces);
  g.computeVertexNormals();
  return g;
}

function liquid(print: T.Texture) {
  return new T.ShaderMaterial({
    uniforms: { paper: { value: print }, time: { value: 0 } },
    side: T.DoubleSide,
    vertexShader: `
      attribute float depth;
      attribute float permanent;
      attribute vec2 flow;
      varying vec2 current;
      varying float base;
      varying vec2 st;
      varying vec3 p;
      varying vec3 norm;
      varying float d;
      void main(){
        st = uv; p = position; norm = normal; d = depth;
        base = permanent;
        current = flow;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform sampler2D paper;
      uniform float time;
      varying vec2 current;
      varying float base;
      varying vec2 st;
      varying vec3 p;
      varying vec3 norm;
      varying float d;
      void main(){
        if (d < .025 && base < .22) discard;
        float opticalDepth = d + base;
        if (d < .025 && current.x < .02 && norm.y < .42) discard;
        vec2 q = p.xz;
        vec2 swell = sin(mat2(.63,-.36,.32,.54)*q + time * vec2(.9,-.7));
        vec2 ripple = sin(q * 1.46 + time * vec2(2., -1.7) + 2.*swell + sin(q.yx * .74 + time));
        vec3 N = normalize(norm + vec3(ripple.x, 0., ripple.y) * .036 + vec3(swell.x,0.,swell.y)*.045);
        vec3 V = normalize(cameraPosition - p);
        vec3 R = reflect(-V, N);
        float f = pow(1. - clamp(dot(N,V), 0., 1.), 3.);
        vec3 floorInk = texture2D(paper, st + .012 * N.xz * min(1., d)).rgb;
        vec3 blue = mix(vec3(.012,.56,.57), vec3(.003,.075,.16), 1.-exp(-.65*opticalDepth));
        vec3 water = mix(floorInk * vec3(.43,.87,.98), blue, .52 + .48 * (1.-exp(-1.7*opticalDepth)));
        vec3 sky = mix(vec3(.95,.78,.5), vec3(.29,.72,.96), smoothstep(.0,.55,R.y));
        water = mix(water, sky, .09 + .78 * f);
        float sun = max(0.,dot(R,normalize(vec3(-.4,.72,-.54))));
        water += vec3(1.,.91,.69) * (1.6*pow(sun,460.) + .13*pow(sun,32.));
        water += vec3(.48,.87,.93) * (1.-smoothstep(.025,.095,opticalDepth)) * .52;
        float foam = current.x;
        float head = current.y;
        float speed = smoothstep(.0001,.004,fwidth(head)) * smoothstep(.5,1.5,base);
        float wave = sin(head * 124. + time * 4. + 2.*swell.x + ripple.y);
        float flecks = smoothstep(.0,.9,ripple.x * swell.y);
        water += vec3(.32,.54,.57) * speed * pow(max(0.,wave),4.) * (.06 + .44*flecks);
        if (foam > .01) {
          float bubbles = .6 + .2*ripple.x + .2*swell.y;
          water = mix(water, vec3(.8,.99,1.), smoothstep(.05,.95,foam)*bubbles);
        }
        gl_FragColor = vec4(water,1.);
        #include <colorspace_fragment>
      }`,
  });
}

export async function createRelief(map: CityMap) {
  const channelsReady = prepare(map);
  let request = new AbortController();
  let atlas = await sample(map, channelsReady, request.signal);
  const bed = new Float32Array(n * n);
  const streets = new Float32Array(n * n);
  const lakes = new Float32Array(n * n);
  const basin = new Basin(n, bed.slice(), lakes);
  const scene = new T.Scene();
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.localClippingEnabled = true;
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  const canvas = renderer.domElement;
  canvas.className = "pour-stage";
  canvas.setAttribute("aria-label", "Hold to grow a cloud, release for rain. Pan with two fingers or drag, pinch to zoom, right-drag to turn.");
  document.body.append(canvas);
  const camera = new T.OrthographicCamera(-100, 100, 100, -100, 1, 1000);
  let portrait = innerWidth < innerHeight;
  function frameRelief() {
    const { lng, lat } = atlas.center.toLngLat();
    if (nearFalls(lng, lat)) camera.position.set(-162, portrait ? 270 : 165, -255);
    else camera.position.set(portrait ? 28 : 76, portrait ? 325 : 207, 292);
  }
  frameRelief();
  const orbit = new OrbitControls(camera, canvas);
  orbit.target.y = 6;
  orbit.mouseButtons.LEFT = T.MOUSE.PAN;
  orbit.mouseButtons.RIGHT = T.MOUSE.ROTATE;
  orbit.touches.ONE = null;
  orbit.touches.TWO = T.TOUCH.DOLLY_PAN;
  orbit.screenSpacePanning = false;
  orbit.minZoom = 0.35;
  orbit.maxZoom = 4;
  orbit.minPolarAngle = 0.1;
  orbit.maxPolarAngle = 1.35;
  orbit.update();
  let redraw = true;
  orbit.addEventListener("change", () => { redraw = true; });
  function resize() {
    redraw = true;
    const aspect = innerWidth / innerHeight;
    if (portrait !== (aspect < 1)) {
      portrait = aspect < 1;
      frameRelief();
      orbit.update();
    }
    const h = Math.max(110, (portrait ? 127 : 141) / aspect);
    Object.assign(camera, { left: -h * aspect, right: h * aspect, top: h, bottom: -h });
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  }
  resize();
  window.addEventListener("resize", resize);

  const g = new T.PlaneGeometry(span, span, span, span).rotateX(-Math.PI / 2);
  for (let i = 0; i < bed.length; i++) g.attributes.position.setY(i, bed[i]);
  g.computeVertexNormals();
  const ground = new T.Mesh(g, new T.MeshStandardMaterial({ map: atlas.print, roughness: 1 }));
  const storm = createStorm(scene, g);
  const surface = g.clone();
  const depth = new T.BufferAttribute(basin.water, 1);
  const permanent = new T.BufferAttribute(new Float32Array(n * n), 1);
  surface.setAttribute("permanent", permanent);
  const flow = new T.BufferAttribute(new Float32Array(n * n * 2), 2);
  surface.setAttribute("flow", flow);
  let falling = false;
  surface.setAttribute("depth", depth);
  const pool = new T.Mesh(surface, liquid(atlas.print));
  const bridges = new T.Mesh(atlas.deck, new T.MeshBasicMaterial({
    color: 0x95643c, side: T.DoubleSide,
    clippingPlanes: [new T.Vector3(1,0,0), new T.Vector3(-1,0,0), new T.Vector3(0,0,1), new T.Vector3(0,0,-1)]
      .map(normal => new T.Plane(normal, half)),
  }));
  const sheet = new T.Mesh(atlas.sheet, fallsMaterial(pool.material.uniforms.time, half));
  scene.add(bridges, sheet);
  surface.setAttribute("uv", g.attributes.uv);
  const sun = new T.DirectionalLight(0xffeed0, 2.25);
  sun.position.set(-90, 115, -75);
  const edge = new T.Mesh(paperEdge(basin.bed), new T.MeshStandardMaterial({ color: 0xc59152, side: T.DoubleSide }));
  scene.add(ground, edge, pool, sun, new T.HemisphereLight(0xfff9ee, 0xfac184, 1.75));
  const halo = new T.Mesh(new T.RingGeometry(3.9, 4.25, 64), new T.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0.85, depthTest: false, side: T.DoubleSide,
  }));
  halo.rotation.x = -Math.PI / 2;
  halo.visible = false;
  scene.add(halo);
  const panel = document.createElement("section");
  panel.className = "pour-panel";
  panel.innerHTML = `<p role="status">Hold to grow a cloud · Release for rain</p>
    <button popovertarget="settings" aria-label="Settings" title="Settings">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
        <path d="M3 7h3m6 0h9M3 17h9m6 0h3"/>
        <circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>
      </svg>
    </button>
    <div id="settings" popover role="group" aria-labelledby="settings-title">
      <strong id="settings-title">Map settings</strong>
      <label>Place labels <input type="checkbox" role="switch" checked data-places></label>
      <label>Peak labels <input type="checkbox" role="switch" checked data-peaks></label>
      <div class="streets" role="group" aria-label="Streets">
        Streets
        <div>
          <button data-street="overlay" aria-pressed="true">Overlay</button>
          <button data-street="grooves" aria-pressed="false">Grooves</button>
        </div>
      </div>
    </div>
    <button data-sun aria-label="Dry the landscape" title="Dry the landscape">
      <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="4.5" fill="#ffcf60"/>
        <path d="M12 1v3m0 16v3M1 12h3m16 0h3M4.2 4.2l2.1 2.1m11.4 11.4 2.1 2.1m0-15.6-2.1 2.1M6.3 17.7l-2.1 2.1"/>
      </svg>
    </button>`;
  document.body.append(panel);
  const hint = panel.querySelector("p")!;
  const sunshine = panel.querySelector<HTMLButtonElement>("[data-sun]")!;
  let drying = 0;
  let continuous = false;
  let pointer: number | null = null;
  let keyboard = false;
  let wet = false;
  let strength = 0;
  let grooves = false;
  function sculpt() {
    for (let i = 0; i < bed.length; i++) {
      basin.bed[i] = bed[i] - (grooves ? 0.68 * streets[i] : 0);
      g.attributes.position.setY(i, basin.bed[i]);
    }
    g.attributes.position.needsUpdate = true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
    edge.geometry.dispose();
    edge.geometry = paperEdge(basin.bed);
    wet = true;
  }
  const roadLayers = map.getStyle().layers.filter(layer =>
    layer.type !== "symbol" && "source-layer" in layer && layer["source-layer"] === "road" &&
    layer.source !== "relief-streets" && map.getLayoutProperty(layer.id, "visibility") !== "none");
  const streetButtons = panel.querySelectorAll<HTMLButtonElement>("[data-street]");
  for (const button of streetButtons) {
    button.onclick = () => {
      grooves = button.dataset.street === "grooves";
      bridges.visible = !grooves;
      for (const other of streetButtons) other.setAttribute("aria-pressed", String(other === button));
      for (const layer of roadLayers) map.setLayoutProperty(layer.id, "visibility", grooves ? "none" : "visible");
      map.once("render", () => { if (!loading) atlas.print.needsUpdate = true; redraw = true; });
      sculpt();
    };
  }
  const lettering = document.createElement("canvas");
  lettering.className = "relief-labels";
  document.body.append(lettering);
  const places = panel.querySelector<HTMLInputElement>("[data-places]")!;
  const peaks = panel.querySelector<HTMLInputElement>("[data-peaks]")!;
  places.onchange = peaks.onchange = () => { redraw = true; };
  const ink = lettering.getContext("2d")!;
  function drawNames() {
    const dpr = renderer.getPixelRatio();
    if (lettering.width !== canvas.width || lettering.height !== canvas.height) {
      lettering.width = canvas.width;
      lettering.height = canvas.height;
    }
    ink.setTransform(dpr, 0, 0, dpr, 0, 0);
    ink.clearRect(0, 0, innerWidth, innerHeight);
    ink.textAlign = "center";
    ink.font = "600 11px system-ui";
    ink.letterSpacing = "1.1px";
    ink.lineJoin = "round";
    ink.lineWidth = 3;
    ink.strokeStyle = "rgba(255,248,219,.88)";
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    const names = new Set<string>();
    for (const label of atlas.labels) {
      if (!(label.peak ? peaks : places).checked) continue;
      if (names.has(label.name)) continue;
      const u = (label.x - originX) / stride, v = (label.y - originY) / stride;
      if (u < 0 || v < 0 || u > span || v > span) continue;
      const h = basin.bed[Math.round(v) * n + Math.round(u)];
      const p = new T.Vector3(u - half, h, v - half).project(camera);
      const x = (p.x + 1) * innerWidth / 2, y = (1 - p.y) * innerHeight / 2;
      ink.fillStyle = label.peak ? "#493318" : "#256351";
      const text = label.peak ? `▲ ${label.name}` : label.name.toUpperCase();
      const split = label.peak ? -1 : text.indexOf(" ");
      const lines = text.length > 10 && split > 0 ? [text.slice(0, split), text.slice(split + 1)] : [text];
      const w = Math.max(...lines.map(line => ink.measureText(line).width)) / 2 + 5;
      const height = lines.length * 7;
      if (x < w || x > innerWidth - w || y < 42 || y > innerHeight - 80) continue;
      const baseline = [y, y + 10, y - 10].find(row =>
        !placed.some(b => Math.abs(x - b.x) < w + b.w && Math.abs(row - b.y) < height + b.h + 3));
      if (baseline === undefined) continue;
      lines.forEach((line, i) => {
        const row = baseline - height + 10 + 13 * i;
        ink.strokeText(line, x, row);
        ink.fillText(line, x, row);
      });
      placed.push({ x, y: baseline, w, h: height });
      names.add(label.name);
    }
  }
  const cellAt = (z: number) => (size - 2) / (atlasSpan * 512 * 2 ** z);
  let center = atlas.center, zoom = atlas.zoom;
  let desired = center, desiredZoom = zoom;
  let originX = margin, originY = margin, stride = 1;
  let loading = false, failed = false, moving = false, navigation = false;
  let lastFetch = 0;
  const cuts = new Float32Array(n * n);
  let lastScale = 0;
  let updateHash = 0;
  function saveView() {
    const { lat, lng } = center.toLngLat().wrap();
    history.replaceState(history.state, "", `#${zoom.toFixed(2)}/${lat.toFixed(6)}/${lng.toFixed(6)}`);
  }
  function crop(dx = 0, dy = 0, spacing = 1) {
    const cell = cellAt(atlas.zoom);
    const ratio = cellAt(zoom) / cell;
    originX = atlasSpan / 2 + (center.x - atlas.center.x) / cell - half * ratio;
    originY = atlasSpan / 2 + (center.y - atlas.center.y) / cell - half * ratio;
    stride = ratio;
    let low = Infinity, high = -Infinity;
    falling = false;
    for (let i = 0; i < bed.length; i++) {
      const x = T.MathUtils.clamp(originX + (i % n) * ratio, 0, atlasSpan - 0.0001);
      const y = T.MathUtils.clamp(originY + Math.floor(i / n) * ratio, 0, atlasSpan - 0.0001);
      const j = Math.floor(y) * atlasN + Math.floor(x);
      const u = x - Math.floor(x), v = y - Math.floor(y);
      const read = (a: Float32Array) =>
        (1 - v) * ((1 - u) * a[j] + u * a[j + 1]) +
        v * ((1 - u) * a[j + atlasN] + u * a[j + atlasN + 1]);
      bed[i] = read(atlas.bed);
      low = Math.min(low, bed[i]);
      high = Math.max(high, bed[i]);
      streets[i] = read(atlas.streets);
      lakes[i] = read(atlas.lakes);
      const river = read(atlas.rivers);
      const foam = atlas.brink ? read(atlas.brink) : 0;
      const head = atlas.head ? read(atlas.head) : 0;
      flow.setXY(i, foam, head);
      if (foam || (lakes[i] > .5 && head > .01 && head < .99)) falling = true;
      cuts[i] = 1.2 * river + 0.45 * lakes[i];
      permanent.setX(i, Math.max(0.36 * river, lakes[i] * (0.45 + 2.6 * (1 - Math.exp(-read(atlas.offshore) / 6)))));
      g.attributes.uv.setXY(i, (1 + x * (size - 2) / atlasSpan) / size, 1 - (1 + y * (size - 2) / atlasSpan) / size);
    }
    // Normalize against the visible land only: a distant peak entering the
    // prefetch margin must not make the entire visible landscape jump.
    const vertical = Math.min(atlas.scale / ratio, 45 / Math.max(1, high - low));
    bridges.scale.set(1 / stride, vertical, 1 / stride);
    bridges.position.set(-originX / stride - half, -low * vertical, -originY / stride - half);
    sheet.scale.copy(bridges.scale);
    sheet.position.copy(bridges.position);
    flow.needsUpdate = true;
    for (let i = 0; i < bed.length; i++) bed[i] = (bed[i] - low) * vertical - cuts[i];
    if (wet && lastScale) basin.reframe(dx, dy, spacing, vertical / lastScale);
    lastScale = vertical;
    permanent.needsUpdate = true;
    g.attributes.uv.needsUpdate = true;
    sculpt();
    redraw = true;
  }
  crop();
  async function refresh(place?: [number, number], placeZoom = 14.8) {
    if (place) {
      request.abort();
      failed = false;
      desired = mapboxgl.MercatorCoordinate.fromLngLat(place);
      desiredZoom = placeZoom;
    }
    request = new AbortController();
    const { signal } = request;
    loading = true;
    lastFetch = performance.now();
    const next = desired, level = desiredZoom;
    try {
      map.jumpTo({ center: next.toLngLat(), zoom: level });
      const patch = await sample(map, channelsReady, signal);
      if (signal.aborted) { patch.print.dispose(); patch.deck.dispose(); patch.sheet.dispose(); return; }
      atlas.print.dispose();
      atlas.deck.dispose();
      atlas.sheet.dispose();
      atlas = patch;
      bridges.geometry = patch.deck;
      sheet.geometry = patch.sheet;
      ground.material.map = pool.material.uniforms.paper.value = patch.print;
      if (place) {
        storm.reset();
        basin.clear();
        frameRelief();
        orbit.update();
      }
      advance(true);
      hint.textContent = "";
    } catch (error) {
      if (!signal.aborted) {
        failed = true;
        hint.textContent = error instanceof Error ? error.message : "Terrain unavailable.";
      }
    } finally {
      if (!signal.aborted) loading = false;
    }
  }
  function advance(swap = false) {
    const cell = cellAt(zoom);
    if (navigation) {
      navigation = false;
      desired = new mapboxgl.MercatorCoordinate(desired.x + orbit.target.x * cell,
        T.MathUtils.clamp(desired.y + orbit.target.z * cell, 0.001, 0.999));
      desiredZoom = T.MathUtils.clamp(desiredZoom + Math.log2(camera.zoom), 10, 17);
      camera.position.sub(orbit.target);
      orbit.target.set(0, 6, 0);
      camera.position.add(orbit.target);
      camera.zoom = 1;
      camera.updateProjectionMatrix();
      clearTimeout(updateHash);
      updateHash = window.setTimeout(saveView, 200);
    }
    // Ease toward the last complete sample rather than showing unfilled cells.
    const base = cellAt(atlas.zoom);
    const level = T.MathUtils.clamp(desiredZoom, atlas.zoom - 0.52, atlas.zoom + 0.75);
    const room = Math.max(0, atlasSpan * base / 2 - half * cellAt(level));
    const bound = (wanted: number, current: number, middle: number) => {
      const goal = T.MathUtils.clamp(wanted, middle - room, middle + room);
      return Math.abs(current - goal) < 0.05 * cell || Math.abs(current - middle) > room
        ? goal : T.MathUtils.lerp(current, goal, 0.43);
    };
    const x = bound(desired.x, center.x, atlas.center.x);
    const y = bound(desired.y, center.y, atlas.center.y);
    moving = x !== desired.x || y !== desired.y || level !== desiredZoom;
    if (swap || x !== center.x || y !== center.y || zoom !== level) {
      const dx = (x - center.x) / cell, dy = (y - center.y) / cell;
      center = new mapboxgl.MercatorCoordinate(x, y);
      zoom = level;
      crop(dx, dy, cellAt(level) / cell);
      if (swap) saveView();
    }
    const traveled = Math.max(Math.abs(desired.x - atlas.center.x), Math.abs(desired.y - atlas.center.y)) / base;
    const needsTiles = traveled > margin * .42 || Math.abs(desiredZoom - atlas.zoom) > .22;
    if (needsTiles && !loading && !failed && performance.now() - lastFetch > 160) void refresh();
  }
  function navigate() {
    failed = false;
    hint.textContent = "";
    navigation = true;
  }
  orbit.addEventListener("change", navigate);
  // WebKit on macOS can report a trackpad pinch as a cumulative GestureEvent.
  let nativeZoom = 0;
  canvas.addEventListener("gesturestart", e => {
    e.preventDefault();
    release();
    nativeZoom = 1;
  });
  canvas.addEventListener("gesturechange", e => {
    if (!nativeZoom || !("scale" in e) || typeof e.scale !== "number") return;
    e.preventDefault();
    camera.zoom *= e.scale / nativeZoom;
    nativeZoom = e.scale;
    navigate();
  });
  canvas.addEventListener("gestureend", e => {
    e.preventDefault();
    nativeZoom = 0;
  });
  // Precision trackpads send smooth pixel deltas for two-finger drags and
  // ctrl-wheel for pinches. Leave pinch and discrete mouse wheels to OrbitControls.
  canvas.addEventListener("wheel", e => {
    if (nativeZoom) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.ctrlKey || e.deltaMode !== 0 || (!e.deltaX && Math.abs(e.deltaY) >= 100)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    release();
    orbit.pan(-e.deltaX, -e.deltaY);
  }, { capture: true, passive: false });
  const ray = new T.Raycaster();
  function aim(e: PointerEvent) {
    ray.setFromCamera(new T.Vector2(2 * e.clientX / innerWidth - 1, 1 - 2 * e.clientY / innerHeight), camera);
    const hit = ray.intersectObject(ground)[0];
    halo.visible = !!hit;
    if (hit) halo.position.copy(hit.point);
  }
  let press: PointerEvent | undefined;
  let hold = 0;
  function release(dump = false) {
    if (continuous) storm.reset();
    else if (pointer !== null || keyboard) {
      if (dump && halo.visible) {
        basin.burst(halo.position.x + half, halo.position.z + half, strength);
        storm.release(performance.now());
        wet = true;
      } else storm.reset();
    }
    clearTimeout(hold);
    continuous = false;
    press = undefined;
    orbit.enablePan = true;
    canvas.classList.remove("raining");
    redraw = true;
    pointer = null;
    keyboard = false;
    strength = 0;
    halo.visible = false;
  }
  canvas.tabIndex = 0;
  sunshine.onclick = () => {
    release();
    storm.reset();
    drying = matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : 144;
    sunshine.classList.add("shining");
    wet = true;
  };
  canvas.addEventListener("pointerdown", e => {
    if (!e.isPrimary) { release(); return; }
    // Capture before OrbitControls interprets Shift-drag as rotation.
    if (e.shiftKey && e.button === 0) {
      e.stopImmediatePropagation();
      canvas.setPointerCapture(e.pointerId);
      continuous = true;
      pointer = e.pointerId;
      canvas.classList.add("raining");
      hint.textContent = "";
      aim(e);
    }
  }, true);
  canvas.onpointerdown = e => {
    if (!e.isPrimary) return;
    if (e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey) return;
    press = e;
    hold = window.setTimeout(() => {
      aim(e);
      if (!halo.visible) return;
      orbit.enablePan = false;
      canvas.classList.add("raining");
      pointer = e.pointerId;
    }, 260);
  };
  canvas.onpointermove = e => {
    if (pointer === e.pointerId) aim(e);
    else if (press && Math.hypot(e.clientX - press.clientX, e.clientY - press.clientY) > 6) {
      clearTimeout(hold);
      press = undefined;
    }
  };
  canvas.onpointerup = e => { if (e.pointerId === pointer || e.pointerId === press?.pointerId) release(true); };
  canvas.onlostpointercapture = canvas.onpointercancel = () => release();
  window.addEventListener("blur", () => release());
  window.addEventListener("keydown", e => {
    if (e.code !== "Space" || (e.target !== document.body && e.target !== canvas)) return;
    e.preventDefault();
    keyboard = halo.visible = true;
    halo.position.set(0, basin.bed[half * n + half], 0);
  });
  window.addEventListener("keyup", e => { if (e.code === "Space" && keyboard) release(true); });

  let last = performance.now(), budget = 0;
  renderer.setAnimationLoop(now => {
    if (navigation || moving) advance();
    budget += Math.min(0.08, (now - last) / 1000);
    last = now;
    const active = (pointer !== null || keyboard) && halo.visible;
    const pouring = active && continuous;
    if (!wet && !active && !redraw && !storm.active && !drying && !falling) {
      budget = 0;
      return;
    }
    const namesChanged = redraw;
    redraw = false;
    const { x, z } = halo.position;
    if (active && drying) {
      drying = 0;
      sunshine.classList.remove("shining");
      sun.intensity = 2.25;
    }
    if (pouring || drying) wet = true;
    const update = wet && budget >= 1 / 90;
    while (budget >= 1 / 90) {
      if (active) strength = Math.min(1, strength + 1 / (continuous ? 165 : 225));
      if (pouring) {
        basin.pour(x + half, z + half, 0.14 + 0.86 * strength);
      }
      if (drying) {
        const factor = (drying - 1) / drying;
        for (let i = 0; i < basin.water.length; i++) {
          basin.water[i] = Math.max(0, basin.water[i] * factor - 0.003);
        }
        drying--;
        sun.intensity = 2.25 + 1.5 * Math.sin(Math.PI * drying / 144);
        if (!drying) {
          basin.clear();
          sunshine.classList.remove("shining");
        }
      } else if (wet) basin.step();
      budget -= 1 / 90;
    }
    if (update) {
      wet = false;
      for (let i = 0; i < bed.length; i++) {
        const d = basin.water[i];
        // Restore the local waterline above the carved bed without adding runoff.
        surface.attributes.position.setY(i, basin.bed[i] + cuts[i] + d + 0.012);
        if (d > 0.025) wet = true;
      }
      surface.attributes.position.needsUpdate = depth.needsUpdate = true;
      surface.computeVertexNormals();
    }
    storm.draw(now, halo.position, active, strength, pouring);
    pool.material.uniforms.time.value = now / 1000;
    renderer.render(scene, camera);
    if (namesChanged) drawNames();
  });
  return refresh;
}
