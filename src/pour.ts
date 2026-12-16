import type { Map as CityMap } from "mapbox-gl";
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Basin } from "./basin";
import { loadChannels, readChannels } from "./channels";
import "./pour.css";

const span = 224;
const n = span + 1;
const half = span / 2;

async function sample(map: CityMap) {
  const size = 1024;
  Object.assign(map.getContainer().style, { width: `${size}px`, height: `${size}px` });
  map.resize();
  map.jumpTo({ bearing: 0, pitch: 0, zoom: T.MathUtils.clamp(map.getZoom(), 10, 16) });
  map.addSource("relief", {
    type: "raster-dem", url: "mapbox://mapbox.mapbox-terrain-dem-v1", tileSize: 512, maxzoom: 14,
  });
  // Keep the printed map flat; only the Three mesh should displace it.
  map.setTerrain({ source: "relief", exaggeration: 0.001 });
  const channelsReady = loadChannels(map);
  for (const id of ["road-simple copy", "bridge-simple"]) {
    if (map.getLayer(id)) {
      map.setPaintProperty(id, "line-color", "#784322");
      map.setPaintProperty(id, "line-opacity", 0.49);
    }
  }
  await new Promise<void>((resolve, reject) => {
    const ready = () => {
      if (!map.isSourceLoaded("relief") || !channelsReady() ||
        map.queryTerrainElevation(map.getCenter(), { exaggerated: false }) == null) return;
      map.off("render", ready);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      map.off("render", ready);
      reject(new Error("Terrain timed out. Reload to try again."));
    }, 30000);
    map.on("render", ready);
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
  return { bed, print, width, streets, lakes };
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
  const back = document.createElement("a");
  back.href = "?experiment=choose" + location.hash;
  back.className = "pour-back";
  back.textContent = "← Change place";
  document.body.append(back);
  const { bed, print, width, streets, lakes } = await sample(map);
  const basin = new Basin(n, bed.slice(), lakes);
  const scene = new T.Scene();
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  const canvas = renderer.domElement;
  canvas.className = "pour-stage";
  canvas.setAttribute("aria-label", "Terrain relief. Hold to pour water, or choose Turn to rotate.");
  document.body.append(canvas);
  const camera = new T.OrthographicCamera(-100, 100, 100, -100, 1, 1000);
  camera.position.set(95, 207, 292);
  const orbit = new OrbitControls(camera, canvas);
  orbit.target.y = 6;
  orbit.enablePan = false;
  orbit.minZoom = 0.7;
  orbit.maxZoom = 4;
  orbit.minPolarAngle = 0.1;
  orbit.maxPolarAngle = 1.35;
  orbit.enableRotate = false;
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
  panel.innerHTML = `<h1>Cloudburst</h1>
    <p>Hold to pour. The longer you hold, the harder it rains.</p>
    <div><button aria-pressed="true">Pour</button><button aria-pressed="false">Turn</button><button>Clear</button></div>
    <label><input type="checkbox"> Street grooves</label>
    <small>${(width / 1000).toFixed(1)} km across · mapped waterways · simulated flow</small>`;
  document.body.append(panel);
  const [pour, turn, clear] = panel.querySelectorAll("button");
  let pointer: number | null = null;
  let keyboard = false;
  let wet = false;
  let strength = 0;
  const grooves = panel.querySelector("input")!;
  grooves.disabled = !streets.some(v => v > 0);
  grooves.onchange = () => {
    for (let i = 0; i < bed.length; i++) {
      basin.bed[i] = bed[i] - (grooves.checked ? 0.68 * streets[i] : 0);
      g.attributes.position.setY(i, basin.bed[i]);
    }
    g.attributes.position.needsUpdate = true;
    g.computeVertexNormals();
    edge.geometry.dispose();
    edge.geometry = paperEdge(basin.bed);
    wet = true;
  };
  const ray = new T.Raycaster();
  function aim(e: PointerEvent) {
    ray.setFromCamera(new T.Vector2(2 * e.clientX / innerWidth - 1, 1 - 2 * e.clientY / innerHeight), camera);
    const hit = ray.intersectObject(ground)[0];
    halo.visible = !!hit;
    if (hit) halo.position.copy(hit.point);
  }
  function release() {
    redraw = true;
    pointer = null;
    keyboard = false;
    strength = 0;
    halo.visible = false;
  }
  function mode(rotate: boolean) {
    release();
    orbit.enableRotate = rotate;
    pour.setAttribute("aria-pressed", String(!rotate));
    turn.setAttribute("aria-pressed", String(rotate));
    canvas.style.cursor = rotate ? "grab" : "crosshair";
    panel.querySelector("p")!.textContent = rotate
      ? "Drag to turn the landscape. Pinch or scroll to zoom."
      : "Hold to pour. The longer you hold, the harder it rains.";
  }
  turn.onclick = () => mode(true);
  pour.onclick = () => mode(false);
  clear.onclick = () => { release(); basin.clear(); wet = true; };
  canvas.onpointerdown = e => {
    if (!e.isPrimary) { release(); return; }
    if (orbit.enableRotate || e.button !== 0) return;
    pointer = e.pointerId;
    canvas.setPointerCapture(pointer);
    aim(e);
    if (halo.visible) {
      basin.pour(halo.position.x + half, halo.position.z + half, 0.45);
      wet = true;
    }
  };
  canvas.onpointermove = e => { if (pointer === e.pointerId) aim(e); };
  canvas.onlostpointercapture = canvas.onpointercancel = canvas.onpointerup = release;
  window.addEventListener("blur", release);
  window.addEventListener("keydown", e => {
    if (e.code !== "Space" || e.target !== document.body || orbit.enableRotate) return;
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
  });
}
