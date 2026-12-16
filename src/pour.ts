import mapboxgl, { type Map as CityMap } from "mapbox-gl";
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Basin } from "./basin";
import { loadChannels, readChannels } from "./channels";
import "./pour.css";

const span = 224;
const n = span + 1;
const half = span / 2;

const size = 1024;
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
  const bed = new Float32Array(n * n);
  let low = Infinity, high = -Infinity;
  const point = (x: number, y: number) => map.unproject([1 + x * (size - 2) / span, 1 + y * (size - 2) / span]);
  for (let i = 0; i < bed.length; i++) {
    const h = map.queryTerrainElevation(point(i % n, Math.floor(i / n)), { exaggerated: false });
    if (h == null || !Number.isFinite(h)) throw new Error("No terrain here. Try a different map view.");
    bed[i] = h;
    low = Math.min(low, h);
    high = Math.max(high, h);
  }
  const width = point(0, half).distanceTo(point(span, half));
  const scale = Math.min(3 * span / width, 45 / Math.max(1, high - low));
  const { streets, rivers, lakes } = readChannels(map, n, size);
  for (let i = 0; i < bed.length; i++) {
    bed[i] = (bed[i] - low) * scale - 1.2 * rivers[i] - 0.45 * lakes[i];
    streets[i] *= 1 - Math.max(rivers[i], lakes[i]);
  }
  const print = new T.CanvasTexture(map.getCanvas());
  print.colorSpace = T.SRGBColorSpace;
  print.anisotropy = 8;
  const labels = ["place_label", "natural_label"]
    .flatMap(sourceLayer => map.querySourceFeatures("relief-streets", { sourceLayer }))
    .flatMap(({ properties, geometry }) => {
      if (geometry.type !== "Point" || !properties?.name ||
          !["settlement_subdivision", "settlement", "peak"].includes(properties.class)) return [];
      const [lng, lat] = geometry.coordinates;
      const p = map.project([lng, lat]);
      const x = (p.x - 1) * span / (size - 2), y = (p.y - 1) * span / (size - 2);
      if (x < 0 || x > span || y < 0 || y > span) return [];
      return [{ name: String(properties.name), peak: properties.class === "peak", x, y, rank: Number(properties.symbolrank ?? 20) }];
    }).sort((a, b) => a.rank - b.rank);
  return { bed, print, scale, streets, lakes, labels };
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
      varying vec2 st;
      varying vec3 p;
      varying vec3 norm;
      varying float d;
      void main(){
        st = uv; p = position; norm = normal; d = depth;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform sampler2D paper;
      uniform float time;
      varying vec2 st;
      varying vec3 p;
      varying vec3 norm;
      varying float d;
      void main(){
        if (d < .025) discard;
        vec2 q = p.xz;
        vec2 swell = sin(mat2(.63,-.36,.32,.54)*q + time * vec2(.9,-.7));
        vec2 ripple = sin(q * 1.46 + time * vec2(2., -1.7) + 2.*swell + sin(q.yx * .74 + time));
        vec3 N = normalize(norm + vec3(ripple.x, 0., ripple.y) * .036 + vec3(swell.x,0.,swell.y)*.045);
        vec3 V = normalize(cameraPosition - p);
        vec3 R = reflect(-V, N);
        float f = pow(1. - clamp(dot(N,V), 0., 1.), 3.);
        vec3 floorInk = texture2D(paper, st + .012 * N.xz * min(1., d)).rgb;
        vec3 blue = mix(vec3(.012,.56,.57), vec3(.003,.075,.16), 1.-exp(-.65*d));
        vec3 water = mix(floorInk * vec3(.43,.87,.98), blue, .52 + .48 * (1.-exp(-1.7*d)));
        vec3 sky = mix(vec3(.95,.78,.5), vec3(.29,.72,.96), smoothstep(.0,.55,R.y));
        water = mix(water, sky, .09 + .78 * f);
        float sun = max(0.,dot(R,normalize(vec3(-.4,.72,-.54))));
        water += vec3(1.,.91,.69) * (1.6*pow(sun,460.) + .13*pow(sun,32.));
        water += vec3(.48,.87,.93) * (1.-smoothstep(.025,.095,d)) * .52;
        gl_FragColor = vec4(water,1.);
        #include <colorspace_fragment>
      }`,
  });
}

export async function createRelief(map: CityMap) {
  const channelsReady = prepare(map);
  let request = new AbortController();
  let { bed, print, scale, streets, lakes, labels } = await sample(map, channelsReady, request.signal);
  const basin = new Basin(n, bed.slice(), lakes);
  const scene = new T.Scene();
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  const canvas = renderer.domElement;
  canvas.className = "pour-stage";
  canvas.setAttribute("aria-label", "Drag to pan, hold to pour, pinch or scroll to zoom, right-drag to turn.");
  document.body.append(canvas);
  const camera = new T.OrthographicCamera(-100, 100, 100, -100, 1, 1000);
  camera.position.set(95, 207, 292);
  const orbit = new OrbitControls(camera, canvas);
  orbit.target.y = 6;
  orbit.mouseButtons.LEFT = T.MOUSE.PAN;
  orbit.mouseButtons.RIGHT = T.MOUSE.ROTATE;
  orbit.touches.ONE = T.TOUCH.PAN;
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
    const h = Math.max(146, 153 / aspect);
    Object.assign(camera, { left: -h * aspect, right: h * aspect, top: h, bottom: -h });
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  }
  resize();
  window.addEventListener("resize", resize);

  const g = new T.PlaneGeometry(span, span, span, span).rotateX(-Math.PI / 2);
  for (let i = 0; i < bed.length; i++) g.attributes.position.setY(i, bed[i]);
  g.computeVertexNormals();
  const ground = new T.Mesh(g, new T.MeshStandardMaterial({ map: print, roughness: 1 }));
  const surface = g.clone();
  const depth = new T.BufferAttribute(basin.water, 1);
  surface.setAttribute("depth", depth);
  const pool = new T.Mesh(surface, liquid(print));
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
  const spray = new T.InstancedMesh(new T.SphereGeometry(0.44, 8, 6),
    new T.MeshStandardMaterial({ color: 0x62edff, roughness: 0.12, metalness: 0.25 }), 64);
  spray.frustumCulled = false;
  scene.add(spray);
  const panel = document.createElement("section");
  panel.className = "pour-panel";
  panel.innerHTML = `<p role="status">Drag to move · Hold to pour</p>
    <div><label><input type="checkbox"> Street grooves</label><button>Clear</button></div>`;
  document.body.append(panel);
  const hint = panel.querySelector("p")!;
  const clear = panel.querySelector("button")!;
  let pointer: number | null = null;
  let keyboard = false;
  let wet = false;
  let strength = 0;
  const grooves = panel.querySelector("input")!;
  grooves.disabled = !streets.some(v => v > 0);
  function sculpt() {
    for (let i = 0; i < bed.length; i++) {
      basin.bed[i] = bed[i] - (grooves.checked ? 0.68 * streets[i] : 0);
      g.attributes.position.setY(i, basin.bed[i]);
    }
    g.attributes.position.needsUpdate = true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
    edge.geometry.dispose();
    edge.geometry = paperEdge(basin.bed);
    wet = true;
  }
  grooves.onchange = sculpt;
  const lettering = document.createElement("canvas");
  lettering.className = "relief-labels";
  document.body.append(lettering);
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
    for (const label of labels) {
      if (names.has(label.name)) continue;
      const h = basin.bed[Math.round(label.y) * n + Math.round(label.x)];
      const p = new T.Vector3(label.x - half, h, label.y - half).project(camera);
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
  let center = mapboxgl.MercatorCoordinate.fromLngLat(map.getCenter());
  let zoom = map.getZoom();
  let timer = 0;
  function cancelRefresh() {
    clearTimeout(timer);
    request.abort();
    hint.textContent = "";
  }
  async function refresh(place?: [number, number]) {
    cancelRefresh();
    request = new AbortController();
    const { signal } = request;
    const cell = (size - 2) / (span * 512 * 2 ** zoom);
    const next = place ? mapboxgl.MercatorCoordinate.fromLngLat(place)
      : new mapboxgl.MercatorCoordinate(center.x + orbit.target.x * cell,
        T.MathUtils.clamp(center.y + orbit.target.z * cell, 0.001, 0.999));
    const level = place ? 14.8 : T.MathUtils.clamp(zoom + Math.log2(camera.zoom), 10, 17);
    const loading = setTimeout(() => { if (!signal.aborted) hint.textContent = "Loading terrain…"; }, 350);
    try {
      map.jumpTo({ center: next.toLngLat(), zoom: level });
      const patch = await sample(map, channelsReady, signal);
      if (signal.aborted) { patch.print.dispose(); return; }
      basin.reframe((next.x - center.x) / cell, (next.y - center.y) / cell, 2 ** (zoom - level), patch.scale / scale);
      center = next;
      zoom = level;
      print.dispose();
      ({ bed, streets, print, scale, labels } = patch);
      lakes.set(patch.lakes);
      ground.material.map = pool.material.uniforms.paper.value = print;
      grooves.disabled = !streets.some(v => v > 0);
      sculpt();
      camera.position.sub(orbit.target);
      orbit.target.set(0, 6, 0);
      camera.position.add(orbit.target);
      camera.zoom = 1;
      camera.updateProjectionMatrix();
      orbit.update();
      redraw = true;
      hint.textContent = "";
    } catch (error) {
      if (!signal.aborted) hint.textContent = error instanceof Error ? error.message : "Terrain unavailable.";
    } finally {
      clearTimeout(loading);
    }
  }
  function scheduleRefresh() {
    if (Math.hypot(orbit.target.x, orbit.target.z) > 0.5 || Math.abs(camera.zoom - 1) > 0.001) {
      clearTimeout(timer);
      timer = window.setTimeout(() => refresh(), 220);
    }
  }
  orbit.addEventListener("start", cancelRefresh);
  orbit.addEventListener("end", scheduleRefresh);
  const ray = new T.Raycaster();
  function aim(e: PointerEvent) {
    ray.setFromCamera(new T.Vector2(2 * e.clientX / innerWidth - 1, 1 - 2 * e.clientY / innerHeight), camera);
    const hit = ray.intersectObject(ground)[0];
    halo.visible = !!hit;
    if (hit) halo.position.copy(hit.point);
  }
  let press: PointerEvent | undefined;
  let hold = 0;
  function release() {
    clearTimeout(hold);
    press = undefined;
    orbit.enablePan = true;
    canvas.classList.remove("raining");
    redraw = true;
    pointer = null;
    keyboard = false;
    strength = 0;
    halo.visible = false;
  }
  clear.onclick = () => { release(); basin.clear(); wet = true; };
  canvas.onpointerdown = e => {
    if (!e.isPrimary) { release(); return; }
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
  canvas.onlostpointercapture = canvas.onpointercancel = canvas.onpointerup = release;
  window.addEventListener("blur", release);
  window.addEventListener("keydown", e => {
    if (e.code !== "Space" || e.target !== document.body) return;
    e.preventDefault();
    keyboard = halo.visible = true;
    halo.position.set(0, basin.bed[half * n + half], 0);
  });
  window.addEventListener("keyup", e => { if (e.code === "Space") release(); });

  const matrix = new T.Matrix4();
  let last = performance.now(), budget = 0;
  renderer.setAnimationLoop(now => {
    budget += Math.min(0.08, (now - last) / 1000);
    last = now;
    const pouring = (pointer !== null || keyboard) && halo.visible;
    if (!wet && !pouring && !redraw) {
      budget = 0;
      return;
    }
    const namesChanged = redraw;
    redraw = false;
    const { x, z } = halo.position;
    if (pouring) wet = true;
    const update = wet && budget >= 1 / 90;
    while (budget >= 1 / 90) {
      if (pouring) {
        strength = Math.min(1, strength + 1 / 165);
        basin.pour(x + half, z + half, 0.14 + 0.86 * strength);
      }
      if (wet) basin.step();
      budget -= 1 / 90;
    }
    if (update) {
      wet = false;
      for (let i = 0; i < bed.length; i++) {
        const d = basin.water[i];
        surface.attributes.position.setY(i, basin.bed[i] + d + 0.012);
        if (d > 0.025) wet = true;
      }
      surface.attributes.position.needsUpdate = depth.needsUpdate = true;
      surface.computeVertexNormals();
    }
    spray.count = pouring ? Math.round(20 + 44 * strength) : 0;
    if (pouring) {
      const y = halo.position.y + basin.water[Math.round(z + half) * n + Math.round(x + half)];
      for (let i = 0; i < spray.count; i++) {
        const t = (i * 0.618 + now * 0.0026) % 1;
        const a = i * 2.4 + Math.sin(13 * i);
        const falling = i % 3 !== 0;
        const r = falling ? (1 + 2 * strength) * (1 - t) : 6 * t;
        const h = falling ? 30 * (1 - t * t) : 19 * t * (1 - t);
        matrix.makeScale(0.95, falling ? 2.9 : 0.95, 0.95);
        matrix.setPosition(x + r * Math.cos(a), y + h, z + r * Math.sin(a));
        spray.setMatrixAt(i, matrix);
      }
      spray.instanceMatrix.needsUpdate = true;
    }
    pool.material.uniforms.time.value = now / 1000;
    renderer.render(scene, camera);
    if (namesChanged) drawNames();
  });
  return refresh;
}
