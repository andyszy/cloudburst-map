import mapboxgl, { type Map as CityMap } from "mapbox-gl";
import * as T from "three";
import { CONTOUR_STEP_COUNT, getContourColor } from "./terrain";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Basin } from "./basin";
import { channelInput, loadChannels } from "./channels";
import { createStorm } from "./storm";
import { createSpray } from "./spray";
import { detailedWaterways } from "./waterways";
import { nearFalls } from "./niagara";
import { buildPatch } from "./terrainClient";
import { curtain, fallsMaterial } from "./falls";
import "./pour.css";
import { localize, text } from "./i18n";
import { craters, placeName } from "./oahu";
import { easeRelief, paperEdge, updateNormals } from "./heightfield";
import { PanMomentum, ZoomMomentum } from "./momentum";

const span = 224;
const n = span + 1;
const half = span / 2;

// Keep an extra quarter-view on each side for panning while tiles arrive.
const margin = 56;
const atlasSpan = span + 2 * margin;
const atlasN = atlasSpan + 1;
const size = 1535;
const minZoom = 2.4;
// Zooming in only crops the print. Allow a gesture's worth of temporary
// magnification; zooming out still needs real terrain beyond the margins.
const maxMagnification = 2.5;
const zoomOutMargin = .52;
const travelOffset = 1.5;
// Streets omits summits at overview zooms. Prefer the highest visible landmarks.
const overviewPeaks: [string, number, number][] = [
  ["Everest", 86.925, 27.988],
  ["K2", 76.515, 35.881],
  ["Kangchenjunga", 88.148, 27.703],
  ["Aconcagua", -70.011, -32.653],
  ["Ojos del Salado", -68.541, -27.109],
  ["Monte Pissis", -68.8, -27.755],
  ["Denali", -151.007, 63.069],
  ["Mount Logan", -140.405, 60.567],
  ["Kilimanjaro", 37.355, -3.076],
  ["Pico de Orizaba", -97.269, 19.03],
  ["Elbrus", 42.44, 43.35],
  ["Dykh-Tau", 43.13, 43.05],
  ["Shkhara", 43.112, 43.0],
  ["Mount Kenya", 37.308, -.152],
  ["Mount Stanley", 29.872, .386],
  ["Vinson Massif", -85.617, -78.525],
  ["Puncak Jaya", 137.158, -4.078],
  ["Mont Blanc", 6.865, 45.833],
  ["Puncak Mandala", 140.289, -4.709],
  ["Puncak Trikora", 138.681, -4.262],
  ["Mount Tyree", -85.95, -78.4],
  ["Mount Shinn", -85.724, -78.433],
  ["Mount Whitney", -118.292, 36.578],
  ["Mount Kosciuszko", 148.263, -36.456],
];
function attachCompass(orbit: OrbitControls) {
  const button = document.querySelector<HTMLButtonElement>("#compass")!;
  const cross = button.querySelector("g")!;
  const north = button.querySelector("text")!;
  const sync = () => {
    const angle = orbit.getAzimuthalAngle();
    const tilt = Math.cos(orbit.getPolarAngle());
    // Project the cross onto the relief plane, but keep the letter upright.
    cross.setAttribute("transform", `scale(1 ${tilt}) rotate(${T.MathUtils.radToDeg(angle)})`);
    const x = Math.sin(angle), y = -Math.cos(angle) * tilt;
    const offset = 24 + 9 / Math.hypot(x, y);
    north.setAttribute("transform", `translate(${x * offset} ${y * offset})`);
  };
  orbit.addEventListener("change", sync);
  sync();
  button.hidden = false;
  let start = 0, last = 0, dragged = false;
  button.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    button.setPointerCapture(e.pointerId);
    start = last = e.clientX;
    dragged = false;
  };
  button.onpointermove = e => {
    if (!button.hasPointerCapture(e.pointerId)) return;
    if (!dragged && Math.abs(e.clientX - start) < 3) return;
    dragged = true;
    orbit.rotateLeft((last - e.clientX) * Math.PI / 180);
    last = e.clientX;
  };
  button.onclick = e => {
    if (!dragged || !e.detail) orbit.rotateLeft(orbit.getAzimuthalAngle());
  };
  button.onkeydown = e => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    orbit.rotateLeft((e.key === "ArrowLeft" ? 1 : -1) * Math.PI / 12);
  };
}

function prepare(map: CityMap) {
  Object.assign(map.getContainer().style, { width: `${size}px`, height: `${size}px` });
  map.resize();
  map.jumpTo({ bearing: 0, pitch: 0, zoom: T.MathUtils.clamp(map.getZoom(), minZoom, 17) });
  map.addSource("relief", {
    type: "raster-dem", url: "mapbox://mapbox.mapbox-terrain-dem-v1", tileSize: 512, maxzoom: 14,
  });
  // Keep the printed map flat; only the Three mesh should displace it.
  map.setTerrain({ source: "relief", exaggeration: 0.001 });
  const channelsReady = loadChannels(map);
  for (const layer of map.getStyle().layers) {
    if (layer.type === "line" && layer["source-layer"] === "waterway" && layer.source !== "relief-streets") {
      map.setLayoutProperty(layer.id, "visibility", "none");
    }
    if (layer.type === "symbol") map.setLayoutProperty(layer.id, "visibility", "none");
    if (layer.type === "fill" && layer["source-layer"] === "water" && layer.source !== "relief-streets") {
      map.setPaintProperty(layer.id, "fill-color", "#589ca9");
    }
  }
  for (const id of ["road-simple copy", "bridge-simple"]) {
    if (map.getLayer(id)) {
      map.setPaintProperty(id, "line-color", "#784322");
      map.setPaintProperty(id, "line-opacity", 0.49);
    }
  }
  return () => channelsReady() && (!map.getSource("relief-land-use") || map.isSourceLoaded("relief-land-use"));
}

function mapPrint(canvas: HTMLCanvasElement, image?: { pixels: Uint8Array<ArrayBuffer>; width: number; height: number }) {
  const print = image ? new T.DataTexture(image.pixels, image.width, image.height) : new T.CanvasTexture(canvas);
  print.colorSpace = T.SRGBColorSpace;
  print.anisotropy = 8;
  print.generateMipmaps = true;
  print.minFilter = T.LinearMipmapLinearFilter;
  print.magFilter = T.LinearFilter;
  print.needsUpdate = true;
  return print;
}

async function uploadPrint(renderer: T.WebGLRenderer, print: T.Texture, signal: AbortSignal) {
  if (!(print instanceof T.DataTexture)) {
    renderer.initTexture(print);
    return;
  }
  const { data, width, height } = print.image;
  const source = new T.DataTexture(data, width, height);
  // Allocate once, then upload the Retina map in bands while the old patch
  // stays visible. Generate mipmaps only after the last row arrives.
  const rows = Math.ceil(height / 6);
  print.mipmapsAutoUpdate = false;
  print.source.dataReady = false;
  renderer.initTexture(print);
  print.source.dataReady = true;
  for (let y = 0; y < height; y += rows) {
    await new Promise(requestAnimationFrame);
    if (signal.aborted) return;
    const end = Math.min(height, y + rows);
    print.mipmapsAutoUpdate = end === height;
    const band = new T.Box2(new T.Vector2(0, y), new T.Vector2(width, end));
    renderer.copyTextureToTexture(source, print, band, band.min);
  }
}

async function sample(map: CityMap, channelsReady: () => boolean, signal: AbortSignal) {
  // Mapbox can decline setTerrain when the browser protects canvas readback.
  const nativeTerrain = map.getTerrain()?.source === "relief";
  const readyMap = new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      map.off("render", ready);
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
    };
    const cancel = () => { cleanup(); reject(signal.reason); };
    const ready = () => {
      if (!channelsReady()) return;
      if (nativeTerrain && (!map.isSourceLoaded("relief") ||
        map.queryTerrainElevation(map.getCenter(), { exaggerated: false }) == null)) return;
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
  const [, detailed] = await Promise.all([readyMap, detailedWaterways(map, signal)]);
  const elevations = new Float32Array(atlasN * atlasN);
  // The source map is north-up, unpitched Mercator. Unproject each axis once
  // rather than raycasting against Mapbox terrain for all 113,569 samples.
  const step = (size - 2) / atlasSpan;
  const longitude = Array.from({ length: atlasN }, (_, i) => map.unproject([1 + i * step, size / 2]).lng);
  const latitude = Array.from({ length: atlasN }, (_, i) => map.unproject([size / 2, 1 + i * step]).lat);
  const point = (x: number, y: number) => new mapboxgl.LngLat(longitude[x], latitude[y]);
  const samplePoint = point(0, 0);
  const options = { exaggerated: false };
  let slice = performance.now();
  for (let i = 0; nativeTerrain && i < elevations.length; i++) {
    if (i % (4 * atlasN) === 0 && performance.now() - slice > 3) {
      await new Promise(requestAnimationFrame);
      signal.throwIfAborted();
      slice = performance.now();
    }
    samplePoint.lng = longitude[i % atlasN];
    samplePoint.lat = latitude[Math.floor(i / atlasN)];
    const h = map.queryTerrainElevation(samplePoint, options);
    if (h == null || !Number.isFinite(h)) throw new Error("No terrain here. Try a different map view.");
    elevations[i] = h;
  }
  const width = point(margin, atlasSpan / 2).distanceTo(point(margin + span, atlasSpan / 2));
  const scale = 3 * span / width;
  await new Promise(requestAnimationFrame);
  signal.throwIfAborted();
  const bounds = map.getBounds();
  const niagara = map.getZoom() >= 10 && bounds && bounds.getWest() < -79.066 && bounds.getEast() > -79.081 &&
    bounds.getSouth() < 43.088 && bounds.getNorth() > 43.075;
  const { bed, rivers, lakes, offshore, bathymetry, streams, vertices, head, brink, image, currents } = await buildPatch({
    features: channelInput(map, detailed), bed: elevations, n: atlasN, size, meters: width / span,
    terrainRGB: !nativeTerrain,
    falls: niagara ? { longitude, latitude } : undefined,
  }, map.getCanvas(), signal);
  const channels = new T.DataTexture(streams, size, size, T.RedFormat);
  channels.generateMipmaps = true;
  channels.minFilter = T.LinearMipmapLinearFilter;
  channels.magFilter = T.LinearFilter;
  channels.needsUpdate = true;
  const deck = new T.BufferGeometry();
  deck.setAttribute("position", new T.BufferAttribute(vertices, 3));
  const sheet = niagara && width < 12000 ? curtain((lng, lat) => {
    const p = map.project([lng, lat]);
    return new T.Vector3(p.x - 1, 0, p.y - 1).multiplyScalar(atlasSpan / (size - 2));
  }, width / span) : new T.BufferGeometry();
  const print = mapPrint(map.getCanvas(), image);
  const labelPoint = (lng: number, lat: number) => {
    const p = map.project([lng, lat]);
    return { x: (p.x - 1) * atlasSpan / (size - 2), y: (p.y - 1) * atlasSpan / (size - 2) };
  };
  function lineAnchor(line: number[][]) {
    const middle = Math.floor(line.length / 2);
    if (line.length % 2) return line[middle];
    const [x, y] = line[middle - 1], [u, v] = line[middle];
    return [(x + u) / 2, (y + v) / 2];
  }
  const labels = ["place_label", "natural_label"]
    .flatMap(sourceLayer => map.querySourceFeatures("relief-streets", { sourceLayer }))
    .flatMap(({ properties, geometry }) => {
      if (!properties?.name) return [];
      const water = ["river", "stream", "water", "sea", "ocean"].includes(properties.class);
      const peak = properties.class === "peak" ||
        (properties.class === "landform" && properties.maki === "mountain");
      const country = properties.class === "country";
      if (!water && !country && !peak && !["settlement_subdivision", "settlement"].includes(properties.class)) return [];
      const anchors = geometry.type === "Point" ? [geometry.coordinates] :
        water && geometry.type === "LineString" ? [lineAnchor(geometry.coordinates)] :
        water && geometry.type === "MultiLineString" ? geometry.coordinates.map(lineAnchor) : [];
      const neighborhood = properties.class === "settlement_subdivision";
      const elevation = peak ? Number(properties.elevation_m ?? 0) : 0;
      const rank = Number(properties.symbolrank ?? properties.filterrank ?? 20);
      return anchors.flatMap(([lng, lat]) => {
        const { x, y } = labelPoint(lng, lat);
        if (x < 0 || x > atlasSpan || y < 0 || y > atlasSpan) return [];
        const name = placeName(String(properties.name), lng, lat);
        return [{ name, peak, water, country, neighborhood, x, y, elevation, rank }];
      });
    }).sort((a, b) => a.rank - b.rank || b.elevation - a.elevation);
  if (map.getZoom() >= 10) {
    for (const [name, lng, lat] of craters) {
      const { x, y } = labelPoint(lng, lat);
      if (x < 0 || x > atlasSpan || y < 0 || y > atlasSpan) continue;
      if (labels.some(label => label.peak && label.name === name)) continue;
      labels.unshift({ name, x, y, water: false, country: false, peak: true, neighborhood: false, rank: 0, elevation: 0 });
    }
  }
  const summits = overviewPeaks.map(([name, lng, lat]) => ({
    name, ...labelPoint(lng, lat), water: false, country: false, peak: true, neighborhood: false, rank: 0, elevation: 0,
  }));
  const continentalLabels = labels.filter(label => label.country && label.rank <= 3).concat(summits);
  const regionalLabels = summits.concat(labels.filter(label => !label.peak && !label.country));
  return { bed, print, scale, lakes, rivers, offshore, bathymetry, currents, labels, continentalLabels, regionalLabels, head, brink, deck, sheet, channels,
    center: mapboxgl.MercatorCoordinate.fromLngLat(map.getCenter()), zoom: map.getZoom() };
}

function liquid(print: T.Texture, field: T.Data3DTexture, channels: T.Texture) {
  return new T.ShaderMaterial({
    uniforms: {
      paper: { value: print }, field: { value: field }, channels: { value: channels },
      shallows: { value: new T.Color("#75bec0") }, depths: { value: new T.Color("#064d78") },
      time: { value: 0 }, stormLight: { value: 0 },
      waterOrigin: { value: new T.Vector2() }, waterScale: { value: 1 },
    },
    side: T.DoubleSide,
    vertexShader: `
      attribute float depth;
      attribute float permanent;
      attribute float bathymetry;
      varying float oceanDepth;
      attribute float churn;
      varying float turbulence;
      attribute vec2 flow;
      varying vec2 current;
      attribute vec3 river;
      varying vec3 driftFlow;
      varying float base;
      varying vec2 st;
      varying vec3 p;
      varying vec3 norm;
      varying float d;
      void main(){
        st = uv; p = position; norm = normal; d = depth;
        base = permanent;
        oceanDepth = bathymetry;
        turbulence = churn;
        current = flow;
        driftFlow = river;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform sampler2D paper;
      uniform vec3 shallows, depths;
      varying float oceanDepth;
      uniform sampler2D channels;
      uniform highp sampler3D field;
      uniform float time, stormLight;
      uniform vec2 waterOrigin;
      uniform float waterScale;
      varying float turbulence;
      varying vec2 current;
      varying vec3 driftFlow;
      varying float base;
      varying vec2 st;
      varying vec3 p;
      varying vec3 norm;
      varying float d;
      // Integer frequencies keep the repeating noise seamless as the origin wraps.
      vec4 waves(vec2 q) {
        vec2 wind = mat2(2.,-1.,1.,2.) * q;
        vec3 drift = vec3(wind - time*vec2(.006,.009), time*.018);
        vec2 swell = vec2(texture(field,drift).r,texture(field,drift+.37).r)*2.-1.;
        vec3 fine = vec3(wind*vec2(2.,6.) + swell*.025 - time*vec2(.016,.075), time*.052);
        vec2 ripple = vec2(texture(field,fine).r,texture(field,fine+.53).r)*2.-1.;
        return vec4(swell,ripple);
      }
      void main(){
        float stream = texture2D(channels,st).r;
        if (d < .025 && base < .22 && stream < .28 && turbulence < .035) discard;
        float opticalDepth = d + max(base,.36*stream);
        float moving = smoothstep(.02,.45,length(driftFlow.xy)) * smoothstep(.18,.5,max(stream,base));
        if (d < .025 && current.x < .02 && norm.y < .42 && turbulence < .035 && moving < .02) discard;
        vec2 q = waterOrigin + p.xz * (waterScale / 256.);
        float blend = smoothstep(.5,1.,waterScale);
        vec4 motion = mix(waves(q*2.), waves(q), blend);
        vec2 swell = motion.xy, ripple = motion.zw;
        float froth = smoothstep(.06,.85,turbulence);
        vec3 eddy = vec3(q*11. + ripple*.04, time*.066 + p.y*.035);
        vec2 boil = vec2(texture(field,eddy).r, texture(field,eddy+.23).r)*2.-1.;
        vec3 N = normalize(norm + vec3(ripple.x, 0., ripple.y) * .036 + vec3(swell.x,0.,swell.y)*.045
                           + vec3(boil.x,0.,boil.y)*froth*.13);
        // Orthographic sight lines are parallel across the entire slab.
        vec3 V = transpose(mat3(viewMatrix)) * vec3(0.,0.,1.);
        vec3 R = reflect(-V, N);
        float f = pow(1. - clamp(dot(N,V), 0., 1.), 3.);
        vec3 floorInk = texture2D(paper, st + .012 * N.xz * min(1., d)).rgb;
        // Shallow rain still shows the warm print. Deeper pools absorb it
        // faster than the broad, shore-distance gradient of mapped water.
        float column = 1.8*d + max(.72*base,.36*stream);
        vec3 body = mix(shallows, depths, 1.-exp(-1.35*column));
        float offshore = smoothstep(1.4,3.,base);
        body = mix(body, depths * vec3(.65,.54,1.), offshore);
        float coast = smoothstep(.18,.5,base);
        body = mix(body, vec3(.09,.56,.49), coast * .6 * exp(-1.6*column));
        vec3 water = mix(floorInk * vec3(.31,.64,.82), body, 1.-.48*exp(-3.*column));
        vec3 sky = mix(vec3(.78,.70,.55), vec3(.46,.55,.63), smoothstep(.0,.55,R.y));
        water = mix(water, sky, mix(.045,.012,offshore) + .56 * f);
        // Keep coarse ocean contours out of the Streets shoreline and rain.
        float sea = smoothstep(.9,1.95,base);
        water *= 1. - sea * oceanDepth * vec3(.65,.68,.48);
        water += sea * smoothstep(.015,.14,fwidth(oceanDepth)) * vec3(.008,.019,.024);
        vec3 light = mix(vec3(-.4,.72,-.54), vec3(-.68,.48,-.36), stormLight);
        float sun = max(0.,dot(R,normalize(light)));
        float openWater = smoothstep(.65,2.,base);
        float gleam = .18*pow(sun,125.) + .045*pow(sun,22.);
        water += vec3(1.,.94,.81) * gleam * (1.-.68*openWater);
        float glint = smoothstep(.38,.84,ripple.x + .32*swell.y - .18*ripple.y);
        float surface = smoothstep(.05,.45,opticalDepth) * (1.-froth);
        water += surface * (vec3(.014,.019,.023)*swell.x + vec3(.09,.10,.11)*glint);
        float foam = current.x;
        float head = current.y;
        float speed = smoothstep(.0001,.004,fwidth(head)) * smoothstep(.5,1.5,base);
        float wave = texture(field,vec3(q*5. + swell*.024,head*2. + time*.067)).r;
        water += vec3(.12,.15,.17) * speed * smoothstep(.56,.93,wave);
        if (moving > .01) {
          // Crossfade two downstream traces while each resets out of sight.
          float rapid = driftFlow.z;
          vec2 travel = driftFlow.xy * (.16 + .24*rapid);
          float phase = fract(time*.55);
          vec2 seed = q*6. + ripple*.008;
          float a = texture(field,vec3(seed-travel*phase,.18)).r;
          float b = texture(field,vec3(seed-travel*fract(phase+.5),.68)).r;
          float flecks = smoothstep(.38,.82,mix(a,b,abs(2.*phase-1.)));
          water = mix(water,vec3(.81,.86,.88),moving*(.36*flecks + rapid*(.22+.42*flecks)));
        }
        if (foam > .01) {
          float bubbles = .6 + .2*ripple.x + .2*swell.y;
          water = mix(water, vec3(.82,.87,.89), smoothstep(.05,.95,foam)*bubbles);
        }
        float white = mix(.08+.5*smoothstep(.05,.88,boil.x+.38*swell.y),
                          .56+.27*boil.y, 1.-smoothstep(.55,.97,norm.y));
        water = mix(water, vec3(.78,.83,.86), froth*white);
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
  const lakes = new Float32Array(n * n);
  const basin = new Basin(n, bed, lakes);
  const scene = new T.Scene();
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.localClippingEnabled = true;
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  const canvas = renderer.domElement;
  canvas.className = "pour-stage";
  // Keep a long touch on the map in the pointer stream, not Safari's loupe.
  canvas.addEventListener("touchstart", e => {
    if (e.touches.length === 1 && e.cancelable) e.preventDefault();
  }, { passive: false });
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
  attachCompass(orbit);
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
  const ground = new T.Mesh(g, new T.MeshStandardMaterial({ map: atlas.print, roughness: 1, vertexColors: true }));
  const storm = createStorm(scene, g);
  const spray = createSpray(scene, basin, storm.noise);
  const outlets = new Float32Array(n * n);
  const surface = g.clone();
  const tint = new T.BufferAttribute(new Float32Array(n * n * 3), 3);
  g.setAttribute("color", tint);
  const colors = Array.from({ length: CONTOUR_STEP_COUNT }, (_, i) => getContourColor(.65 * i / (CONTOUR_STEP_COUNT - 1)));
  const paper = new T.Color(colors[0]);
  const ramp = colors.map(stop => {
    const color = new T.Color(stop);
    return new T.Color(color.r / paper.r, color.g / paper.g, color.b / paper.b);
  });
  const shade = new T.Color();
  const depth = new T.BufferAttribute(basin.water, 1);
  const churn = new T.BufferAttribute(basin.turbulence, 1);
  surface.setAttribute("churn", churn);
  const permanent = new T.BufferAttribute(new Float32Array(n * n), 1);
  surface.setAttribute("permanent", permanent);
  const bathymetry = new T.BufferAttribute(new Float32Array(n * n), 1);
  surface.setAttribute("bathymetry", bathymetry);
  const flow = new T.BufferAttribute(new Float32Array(n * n * 2), 2);
  surface.setAttribute("flow", flow);
  const riverFlow = new T.BufferAttribute(new Float32Array(n * n * 3), 3);
  surface.setAttribute("river", riverFlow);
  let falling = false, openWater = false;
  surface.setAttribute("depth", depth);
  const pool = new T.Mesh(surface, liquid(atlas.print, storm.noise, atlas.channels));
  const bridges = new T.Mesh(atlas.deck, new T.MeshBasicMaterial({
    color: 0x95643c, side: T.DoubleSide,
    clippingPlanes: [new T.Vector3(1,0,0), new T.Vector3(-1,0,0), new T.Vector3(0,0,1), new T.Vector3(0,0,-1)]
      .map(normal => new T.Plane(normal, half)),
  }));
  const sheet = new T.Mesh(atlas.sheet, fallsMaterial(pool.material.uniforms.time, half));
  scene.add(bridges, sheet);
  surface.setAttribute("uv", g.attributes.uv);
  const sun = new T.DirectionalLight(0xffeed0, 2.25);
  const daylight = new T.Vector3(-90, 115, -75);
  const stormlight = new T.Vector3(-112, 80, -55);
  sun.position.copy(daylight);
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const edge = new T.Mesh(paperEdge(n), new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide }));
  scene.add(ground, edge, pool, sun, new T.HemisphereLight(0xfff9ee, 0xfac184, 1.75));
  const halo = new T.Mesh(new T.RingGeometry(3.9, 4.25, 64), new T.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0.85, depthTest: false, side: T.DoubleSide,
  }));
  halo.rotation.x = -Math.PI / 2;
  halo.visible = false;
  scene.add(halo);
  const panel = document.createElement("section");
  panel.className = "pour-panel";
  panel.innerHTML = `<p role="status"></p>
    <div class="map-keys">
      <div class="rain-key" hidden>
        <div role="meter" aria-label="Estimated rainwater remaining" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"></div>
        <button aria-label="Drain rainwater" title="Drain rainwater">
          <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
            <path d="m3 3 8 8M3 11l8-8"/>
          </svg>
        </button>
      </div>
      <div class="elevation-key" role="group" aria-label="Elevation range">
        <span></span><span></span>
      </div>
    </div>
    <span class="rain-tip" aria-hidden="true"></span>
    <div class="throttle" hidden aria-hidden="true"><span></span></div>
    <button popovertarget="settings" aria-label="Settings" title="Settings">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
        <path d="M3 7h3m6 0h9M3 17h9m6 0h3"/>
        <circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>
      </svg>
    </button>
    <div id="settings" popover role="group" aria-labelledby="settings-title">
      <strong id="settings-title">Map settings</strong>
      <div class="tools" role="group" aria-labelledby="tools-title">
        <span id="tools-title">Tools</span>
        <button value="burst" aria-pressed="true">Burst</button>
        <button value="pour" aria-pressed="false">Pour</button>
        <button value="soak" aria-pressed="false">Soak</button>
      </div>
      <label>Place labels <input type="checkbox" role="switch" checked data-places></label>
      <label>Peak labels <input type="checkbox" role="switch" checked data-peaks></label>
      <label>Water labels <input type="checkbox" role="switch" checked data-water></label>
      <label>Streets <input type="checkbox" role="switch" checked data-streets></label>
      <label>Land use <input type="checkbox" role="switch" data-land-use aria-describedby="land-use-key"></label>
      <small id="land-use-key" hidden>Green: mapped woods. Darker gold: residential, commercial and industrial land. Not measured tree or building cover.</small>
      <div class="unit-row">
        <span id="unit-label">Elevation</span>
        <button data-units popovertarget="unit-menu" aria-haspopup="menu" aria-labelledby="unit-label unit-value">
          <span id="unit-value"></span>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m6 9 6 6 6-6"/>
          </svg>
        </button>
        <div id="unit-menu" popover role="menu" aria-labelledby="unit-label">
          <button role="menuitemradio" tabindex="-1" value="m">Meters</button>
          <button role="menuitemradio" tabindex="-1" value="ft">Feet</button>
        </div>
      </div>
    </div>`;
  document.body.append(panel);
  const hint = panel.querySelector("p")!;
  const units = panel.querySelector<HTMLButtonElement>("[data-units]")!;
  const unitValue = panel.querySelector<HTMLElement>("#unit-value")!;
  const unitMenu = panel.querySelector<HTMLElement>("#unit-menu")!;
  const options = Array.from(unitMenu.querySelectorAll("button"));
  const region = new Intl.Locale(navigator.language).maximize().region;
  function selectUnits(value: string) {
    units.value = value;
    for (const option of options) {
      option.setAttribute("aria-checked", String(option.value === value));
      if (option.value === value) unitValue.textContent = option.textContent;
    }
  }
  selectUnits(region === "US" || region === "LR" || region === "MM" ? "ft" : "m");
  const legend = panel.querySelector<HTMLElement>(".elevation-key")!;
  const endpoints = legend.querySelectorAll("span");
  const number = new Intl.NumberFormat(navigator.language, { maximumFractionDigits: 0 });
  legend.style.backgroundImage = `linear-gradient(to right, ${colors.join(",")})`;
  let minElevation = Infinity, maxElevation = -Infinity;
  function updateLegend() {
    const factor = units.value === "ft" ? 1 / .3048 : 1;
    endpoints[0].textContent = number.format(minElevation * factor);
    endpoints[1].textContent = `${number.format(maxElevation * factor)} ${units.value}`;
  }
  function positionUnits() {
    const rect = units.getBoundingClientRect();
    unitMenu.style.right = `${innerWidth - rect.right}px`;
    unitMenu.style.top = `${rect.top > unitMenu.offsetHeight + 8 ? rect.top - unitMenu.offsetHeight - 4 : rect.bottom + 4}px`;
  }
  unitMenu.ontoggle = () => {
    if (unitMenu.matches(":popover-open")) {
      positionUnits();
      unitMenu.querySelector<HTMLButtonElement>('[aria-checked="true"]')!.focus();
      window.addEventListener("resize", positionUnits);
      units.closest("#settings")!.addEventListener("scroll", positionUnits);
    } else {
      window.removeEventListener("resize", positionUnits);
      units.closest("#settings")!.removeEventListener("scroll", positionUnits);
    }
  };
  units.onkeydown = e => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    unitMenu.showPopover();
  };
  unitMenu.onkeydown = e => {
    if (e.key === "Tab") {
      unitMenu.hidePopover();
      units.focus();
      return;
    }
    const index = options.findIndex(option => option === document.activeElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? options.length - 1
      : e.key === "ArrowDown" ? (index + 1) % options.length
      : e.key === "ArrowUp" ? (index + options.length - 1) % options.length
      : options.findIndex(option => option.textContent?.toLowerCase().startsWith(e.key.toLowerCase()));
    if (next < 0) return;
    e.preventDefault();
    options[next].focus();
  };
  for (const option of options) option.onclick = () => {
    selectUnits(option.value);
    updateLegend();
    unitMenu.hidePopover();
    units.focus();
  };
  const rainTip = panel.querySelector<HTMLElement>(".rain-tip")!;
  localize(rainTip);
  localize(canvas);
  const rainKey = panel.querySelector<HTMLElement>(".rain-key")!;
  const meter = rainKey.querySelector<HTMLElement>('[role="meter"]')!;
  const drain = rainKey.querySelector("button")!;
  const volumeNumber = new Intl.NumberFormat(navigator.language, { maximumSignificantDigits: 3 });
  const compactVolume = new Intl.NumberFormat(navigator.language, { notation: "compact", maximumSignificantDigits: 3 });
  const cubicMetersPerAcreFoot = 43560 * .3048 ** 3;
  let peakRain = 0;
  function updateRainKey(volume: number) {
    if (rainKey.hidden !== !volume) rainKey.hidden = !volume;
    peakRain = volume ? Math.max(peakRain, volume) : 0;
    if (!volume) return;
    const imperial = units.value === "ft";
    const amount = imperial ? volume / cubicMetersPerAcreFoot : volume;
    const formatter = amount >= 1e6 ? compactVolume : volumeNumber;
    const value = amount < .01 ? `<${volumeNumber.format(.01)}` : formatter.format(amount);
    const label = `${value} ${imperial ? "ac-ft" : "m³"}`;
    if (meter.textContent !== label) {
      meter.textContent = label;
      meter.ariaValueText = `${value} ${imperial ? "acre-feet" : "cubic meters"}`;
      meter.title = `Simulated rainwater remaining: ${meter.ariaValueText}`;
    }
    const percent = Math.ceil(100 * (volume / peakRain));
    if (meter.ariaValueNow !== String(percent)) {
      meter.ariaValueNow = String(percent);
      meter.style.setProperty("--remaining", `${percent}%`);
    }
  }
  let drying = 0;
  let continuous = false;
  let pointer: number | null = null;
  let keyboard = false;
  let wet = false;
  let surfaceDirty = false;
  let strength = 0;
  let soakTicks = 0;
  const fadeTicks = 28;
  // Rain depth scales quadratically; 35% yields about half the rain of 50%.
  const defaultSoak = .35;
  let soakRate = defaultSoak;
  let throttle: PointerEvent | undefined;
  let soakStarted = 0;
  const gauge = panel.querySelector<HTMLElement>(".throttle")!;
  const tools = panel.querySelectorAll<HTMLButtonElement>(".tools button");
  let tool = tools[0].value;
  function selectTool(button: HTMLButtonElement) {
    tool = button.value;
    for (const choice of tools) choice.setAttribute("aria-pressed", String(choice === button));
    const tip = tool === "soak" ? text.soak : tool === "pour" ? text.pour : text.burst;
    rainTip.textContent = tip;
    canvas.setAttribute("aria-label", `${tip} — ${text.gestures}`);
  }
  for (const button of tools) button.onclick = () => selectTool(button);
  selectTool(tools[0]);
  function sculpt() {
    for (let i = 0; i < bed.length; i++) {
      g.attributes.position.setY(i, bed[i]);
    }
    g.attributes.position.needsUpdate = true;
    updateNormals(g);
    g.computeBoundingSphere();
    edge.geometry.update(bed, cuts, permanent, minElevation);
    if (basin.draining) basin.route();
    surfaceDirty = true;
  }
  const lettering = document.createElement("canvas");
  lettering.className = "relief-labels";
  document.body.append(lettering);
  const places = panel.querySelector<HTMLInputElement>("[data-places]")!;
  const peaks = panel.querySelector<HTMLInputElement>("[data-peaks]")!;
  const waterLabels = panel.querySelector<HTMLInputElement>("[data-water]")!;
  places.onchange = peaks.onchange = waterLabels.onchange = () => { redraw = true; };
  const streets = panel.querySelector<HTMLInputElement>("[data-streets]")!;
  const landUse = panel.querySelector<HTMLInputElement>("[data-land-use]")!;
  const landKey = panel.querySelector<HTMLElement>("#land-use-key")!;
  let printRevision = 0, atlasRevision = 0;
  landUse.onchange = () => {
    landKey.hidden = !landUse.checked;
    refreshPrint();
  };
  let landLevel: number | undefined;
  function syncLandUse() {
    // Streets drops residential polygons at z13. Pin both prints to the
    // same source level, no finer than the wide travel view can request.
    const level = landUse.checked && desiredZoom >= 5 ? Math.min(12, Math.floor(travelZoom())) : undefined;
    if (level === landLevel) return;
    if (landLevel !== undefined) {
      map.removeLayer("relief-land-use");
      map.removeSource("relief-land-use");
    }
    if (level !== undefined) {
      map.addSource("relief-land-use", {
        type: "vector", url: "mapbox://mapbox.mapbox-streets-v8", maxzoom: level,
      });
      const inkLayer = map.getStyle().layers.find(layer =>
        layer.id === "contour lines" || ("source-layer" in layer &&
          ["water", "waterway", "road"].includes(layer["source-layer"] ?? "")));
      map.addLayer({
        id: "relief-land-use", type: "fill", source: "relief-land-use", "source-layer": "landuse",
        filter: ["in", "class", "wood", "residential", "commercial_area", "industrial"],
        paint: {
          "fill-color": ["match", ["get", "class"], "wood", "#58835a", getContourColor(0, -15)],
          "fill-opacity": .32,
          "fill-antialias": false,
        },
      }, inkLayer?.id);
    }
    landLevel = level;
    if (reserve) disposePatch(reserve);
    reserve = undefined;
    printRevision++;
  }
  const roadLayers = map.getStyle().layers.filter(layer =>
    layer.type !== "symbol" && "source-layer" in layer && layer["source-layer"] === "road" &&
    map.getLayoutProperty(layer.id, "visibility") !== "none");
  streets.onchange = () => {
    bridges.visible = streets.checked;
    for (const layer of roadLayers) {
      map.setLayoutProperty(layer.id, "visibility", streets.checked ? "visible" : "none");
    }
    refreshPrint();
  };
  function refreshPrint() {
    printRevision++;
    if (reserve) disposePatch(reserve);
    reserve = undefined;
    if (!visiting) {
      request.abort();
      void refresh();
    }
  }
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
    ink.lineJoin = "round";
    ink.lineWidth = 1.5;
    ink.strokeStyle = "rgba(255,248,219,.88)";
    const placed: { x: number; y: number; w: number; h: number; lines: string[]; peak: boolean; water: boolean; neighborhood: boolean; dotX?: number }[] = [];
    const names = new Set<string>();
    const cityLimit = zoom < 10 ? Math.round(T.MathUtils.clamp(innerWidth * innerHeight / 45000, 6, 20)) : Infinity;
    const continental = zoom < 4;
    const peakLimit = zoom < 8 ? 2 : Math.round(T.MathUtils.clamp(3 + (zoom - 8) * 2, 3, 14));
    const peakSpacing = Math.min(innerWidth, innerHeight) * .42 / Math.sqrt(peakLimit);
    let cities = 0, summits = 0, waters = 0;
    const waterLimit = zoom < 10 ? 3 : 6;
    const waterFont = "italic 500 11px system-ui";
    const candidates = continental ? atlas.continentalLabels : zoom < 8 ? atlas.regionalLabels : atlas.labels;
    for (const label of candidates) {
      if (!continental && label.country) continue;
      if (label.peak && summits >= peakLimit) continue;
      if (label.water && waters >= waterLimit) continue;
      if (!(label.water ? waterLabels : label.peak ? peaks : places).checked) continue;
      const city = !label.country && !label.peak && !label.neighborhood && !label.water;
      if (city && cities >= cityLimit) continue;
      if (names.has(label.name)) continue;
      const u = (label.x - originX) / stride, v = (label.y - originY) / stride;
      if (u < 0 || v < 0 || u > span || v > span) continue;
      const h = basin.bed[Math.round(v) * n + Math.round(u)];
      const p = new T.Vector3(u - half, h, v - half).project(camera);
      const x = (p.x + 1) * innerWidth / 2, y = (1 - p.y) * innerHeight / 2;
      if (label.peak && placed.some(b => b.peak && Math.hypot(x - b.x, y - b.y) < peakSpacing)) continue;
      const text = label.peak ? `▲ ${label.name}` : label.neighborhood ? label.name.toUpperCase() : label.name;
      const split = label.peak ? text.indexOf(" (") : label.neighborhood ? text.indexOf(" ") : -1;
      ink.font = label.water ? waterFont : label.country ? "600 15px system-ui" : "600 11px system-ui";
      const lines = text.length > 10 && split > 0 ? [text.slice(0, split), text.slice(split + 1)] : [text];
      const w = Math.max(...lines.map(line => ink.measureText(line).width)) / 2 + (city ? 10 : 5);
      const height = lines.length * 7;
      if (y < 42 || y > innerHeight - 80) continue;
      // Keep the city dot at its mapped position; try the name on either side.
      const offset = city ? w - 4 : 0;
      const positions = city ? [[x + offset, y], [x - offset, y]] : [[x, y], [x, y + 10], [x, y - 10]];
      const position = positions.find(([cx, cy]) => cx >= w && cx <= innerWidth - w &&
        !placed.some(b => Math.abs(cx - b.x) < w + b.w && Math.abs(cy - b.y) < height + b.h + 3));
      if (!position) continue;
      placed.push({ x: position[0], y: position[1], w, h: height, lines, peak: label.peak, water: label.water,
        neighborhood: label.neighborhood, dotX: city ? x : undefined });
      if (label.water) waters++;
      if (city) cities++;
      if (label.peak) summits++;
      names.add(label.name);
    }
    // Budget only collision-free neighborhoods, in Mapbox rank order. Leave sparse views alone.
    let remaining = Math.max(5, Math.round(placed.filter(b => b.neighborhood).length * .6));
    for (const { x, y, h, lines, peak, water, neighborhood, dotX } of placed) {
      if (neighborhood && remaining-- <= 0) continue;
      const country = continental && !peak;
      ink.font = water ? waterFont : country ? "600 15px system-ui" : "600 11px system-ui";
      ink.fillStyle = water ? "#145579" : peak ? "#493318" : country ? "#253b38" : neighborhood ? "#256351" : "#383838";
      if (dotX !== undefined) {
        ink.beginPath();
        ink.arc(dotX, y, 2.25, 0, Math.PI * 2);
        ink.stroke();
        ink.fill();
      }
      lines.forEach((line, i) => {
        const row = y - h + 10 + 13 * i;
        ink.strokeText(line, x, row);
        ink.fillText(line, x, row);
      });
    }
  }
  const cellAt = (z: number) => (size - 2) / (atlasSpan * 512 * 2 ** z);
  let center = atlas.center, zoom = atlas.zoom;
  let desired = center, desiredZoom = zoom;
  let originX = margin, originY = margin, stride = 1;
  let cellArea = 0;
  let loading = false, failed = false, moving = false, navigation = false;
  type Patch = typeof atlas;
  let reserve: Patch | undefined;
  let traveling = false;
  let visiting = false;
  let warmAfter = performance.now() + 150;
  const cuts = new Float32Array(n * n);
  const heights = new Float32Array(n * n);
  let vertical = 0, targetScale = 0, reliefDirty = false;
  let interacting = false, saveAfter = 0;
  const momentum = new PanMomentum();
  const zoomMomentum = new ZoomMomentum();
  let sampledX = 0, sampledZ = 0;
  orbit.addEventListener("start", () => {
    interacting = true;
    sampledX = orbit.target.x;
    sampledZ = orbit.target.z;
    momentum.start(performance.now());
  });
  orbit.addEventListener("end", () => {
    interacting = false;
    momentum.release(performance.now());
  });
  function saveView() {
    const { lat, lng } = center.toLngLat().wrap();
    const hash = `#${zoom.toFixed(2)}/${lat.toFixed(6)}/${lng.toFixed(6)}`;
    if (hash !== location.hash) history.replaceState(history.state, "", hash);
  }
  function crop(dx = 0, dy = 0, spacing = 1) {
    const cell = cellAt(atlas.zoom);
    const ratio = cellAt(zoom) / cell;
    // Keep the large Mercator coordinates in JS doubles. Crossfade adjacent
    // zoom levels so the waves stay anchored through pans and atlas swaps.
    const waveCell = cellAt(Math.floor(zoom));
    pool.material.uniforms.waterOrigin.value.set(
      (center.x / (256 * waveCell)) % 1, (center.y / (256 * waveCell)) % 1);
    pool.material.uniforms.waterScale.value = cellAt(zoom) / waveCell;
    originX = atlasSpan / 2 + (center.x - atlas.center.x) / cell - half * ratio;
    originY = atlasSpan / 2 + (center.y - atlas.center.y) / cell - half * ratio;
    stride = ratio;
    let low = Infinity, high = -Infinity;
    falling = false;
    openWater = false;
    spray.reset();
    for (let i = 0; i < bed.length; i++) {
      const x = T.MathUtils.clamp(originX + (i % n) * ratio, 0, atlasSpan - 0.0001);
      const y = T.MathUtils.clamp(originY + Math.floor(i / n) * ratio, 0, atlasSpan - 0.0001);
      const j = Math.floor(y) * atlasN + Math.floor(x);
      const u = x - Math.floor(x), v = y - Math.floor(y);
      const read = (a: Float32Array) =>
        (1 - v) * ((1 - u) * a[j] + u * a[j + 1]) +
        v * ((1 - u) * a[j + atlasN] + u * a[j + atlasN + 1]);
      heights[i] = read(atlas.bed);
      low = Math.min(low, heights[i]);
      high = Math.max(high, heights[i]);
      lakes[i] = read(atlas.lakes);
      const river = read(atlas.rivers);
      const vx = read(atlas.currents.x), vz = read(atlas.currents.z);
      riverFlow.setXYZ(i, vx, vz, read(atlas.currents.rapids));
      const foam = atlas.brink ? read(atlas.brink) : 0;
      const head = atlas.head ? read(atlas.head) : 0;
      if (i < n || i >= n * (n - 1) || i % n === 0 || i % n === span) {
        const inward = i < n ? atlasN : i >= n * (n - 1) ? -atlasN : i % n === 0 ? 1 : -1;
        const outward = -Math.sign(inward) * (Math.abs(inward) === atlasN ? vz : vx);
        let exits = outward > .05;
        if (river > .5 && !vx && !vz) {
          // Keep the terrain estimate for channels without a directed reach.
          const across = Math.abs(inward) === atlasN ? 1 : atlasN;
          let upstream = Infinity;
          for (let offset = -5; offset <= 5; offset++) {
            const k = j + inward * 4 + across * offset;
            if (Math.abs(k % atlasN - j % atlasN) > 5 || atlas.rivers[k] < .5 || k < 0 || k >= atlas.bed.length) continue;
            upstream = Math.min(upstream, atlas.bed[k]);
          }
          exits = upstream >= heights[i] - 1;
        }
        outlets[i] = river > .5 && exits ? .035 * river : 0;
        if (outlets[i]) falling = true;
      }
      flow.setXY(i, foam, head);
      if (foam || (lakes[i] > .5 && head > .01 && head < .99)) falling = true;
      cuts[i] = 1.2 * river + 0.45 * lakes[i];
      const distance = read(atlas.offshore) / ratio;
      bathymetry.setX(i, read(atlas.bathymetry));
      permanent.setX(i, lakes[i] * (0.45 + 2.6 * (1 - Math.exp(-distance / 46))));
      if (permanent.getX(i) > .22 || river > .28 || vx || vz) openWater = true;
      g.attributes.uv.setXY(i, (1 + x * (size - 2) / atlasSpan) / size, 1 - (1 + y * (size - 2) / atlasSpan) / size);
    }
    // Normalize against the visible land only: a distant peak entering the
    // prefetch margin must not make the entire visible landscape jump.
    // Keep mountain ranges legible at continental scale (five cells per km of elevation).
    targetScale = Math.min(Math.max(.005, atlas.scale / ratio), 45 / Math.max(1, high - low));
    flow.needsUpdate = true;
    riverFlow.needsUpdate = true;
    // Blend the Onion Map bands before cutting channels. Don't amplify tiny DEM variations on flats.
    const colorRange = Math.max(70, high - low);
    const colorScale = (ramp.length - 1) / colorRange;
    if (low !== minElevation || high !== maxElevation) {
      minElevation = low;
      maxElevation = high;
      legend.hidden = high - low < 1;
      legend.style.backgroundSize = `${100 * colorRange / Math.max(1, high - low)}% 6px`;
      updateLegend();
    }
    for (let i = 0; i < bed.length; i++) {
      heights[i] -= low;
      const level = heights[i] * colorScale;
      const band = Math.min(Math.floor(level), ramp.length - 2);
      shade.lerpColors(ramp[band], ramp[band + 1], level - band);
      tint.setXYZ(i, shade.r, shade.g, shade.b);
    }
    tint.needsUpdate = true;
    cellArea = (cellAt(zoom) / center.meterInMercatorCoordinateUnits()) ** 2;
    if (wet) basin.reframe(dx, dy, spacing, 1);
    permanent.needsUpdate = true;
    bathymetry.needsUpdate = true;
    g.attributes.uv.needsUpdate = true;
    reliefDirty = true;
  }
  function updateRelief(seconds: number) {
    const next = !vertical || reducedMotion.matches ? targetScale : easeRelief(vertical, targetScale, seconds);
    if (wet && vertical && next !== vertical) basin.rescaleDepth(next / vertical);
    vertical = next;
    bridges.scale.set(1 / stride, vertical, 1 / stride);
    bridges.position.set(-originX / stride - half, -minElevation * vertical, -originY / stride - half);
    sheet.scale.copy(bridges.scale);
    sheet.position.copy(bridges.position);
    for (let i = 0; i < bed.length; i++) bed[i] = heights[i] * vertical - cuts[i];
    sculpt();
    reliefDirty = false;
    redraw = true;
  }
  crop();
  // Keep the grid up until Three.js has actually drawn the replacement terrain.
  const onRendered: (() => void)[] = [];
  function terrainReady() {
    return new Promise<void>(resolve => onRendered.push(resolve));
  }
  function disposePatch(patch: Patch) {
    patch.print.dispose();
    patch.channels.dispose();
    patch.deck.dispose();
    patch.sheet.dispose();
  }
  function usePatch(patch: Patch, wide: boolean, revision = printRevision) {
    // Never recycle a travel patch printed before a settings change.
    if (!wide && !visiting && atlasRevision === printRevision &&
        (traveling || patch.zoom - atlas.zoom >= travelOffset)) {
      if (reserve) disposePatch(reserve);
      reserve = atlas;
    } else disposePatch(atlas);
    atlas = patch;
    atlasRevision = revision;
    traveling = wide;
    pool.material.uniforms.channels.value = patch.channels;
    bridges.geometry = patch.deck;
    sheet.geometry = patch.sheet;
    ground.material.map = pool.material.uniforms.paper.value = patch.print;
  }
  function distanceTo(patch: Patch, point: mapboxgl.MercatorCoordinate) {
    return Math.max(Math.abs(point.x - patch.center.x), Math.abs(point.y - patch.center.y));
  }
  function coverage(patch: Patch, level: number) {
    return atlasSpan * cellAt(patch.zoom) / 2 - half * cellAt(level);
  }
  const travelZoom = () => Math.max(2, desiredZoom - travelOffset);
  async function refresh(place?: [number, number], placeZoom = 14.8, wide = false) {
    visiting = !!place;
    if (place) {
      momentum.stop();
      zoomMomentum.stop();
      request.abort();
      if (reserve) disposePatch(reserve);
      reserve = undefined;
      failed = false;
      desired = mapboxgl.MercatorCoordinate.fromLngLat(place);
      desiredZoom = placeZoom;
    }
    request = new AbortController();
    const { signal } = request;
    loading = true;
    const next = desired, level = wide ? travelZoom() : desiredZoom;
    try {
      map.jumpTo({ center: next.toLngLat(), zoom: level });
      syncLandUse();
      const revision = printRevision;
      const patch = await sample(map, channelsReady, signal);
      if (!place && !signal.aborted) {
        await uploadPrint(renderer, patch.print, signal);
        await new Promise(requestAnimationFrame);
      }
      if (signal.aborted) { disposePatch(patch); return; }
      if (wide && !traveling && distanceTo(atlas, desired) <= coverage(atlas, desiredZoom) * .75) {
        if (reserve) disposePatch(reserve);
        reserve = patch;
        return;
      }
      if (!place && distanceTo(patch, center) > coverage(patch, desiredZoom) &&
          distanceTo(atlas, desired) <= coverage(atlas, desiredZoom)) {
        disposePatch(patch);
        return;
      }
      usePatch(patch, wide, revision);
      if (place) {
        release();
        center = desired = patch.center;
        zoom = desiredZoom = patch.zoom;
        soakTicks = 0;
        storm.reset();
        basin.clear();
        vertical = 0;
        wet = false;
        drying = 0;
        updateRainKey(0);
        frameRelief();
        orbit.update();
      }
      advance(true);
      if (place) saveView();
      hint.textContent = "";
      if (place) await terrainReady();
    } catch (error) {
      if (!signal.aborted) {
        if (wide && !traveling) {
          console.warn("Could not preload surrounding terrain.", error);
          warmAfter = performance.now() + 5000;
        } else {
          failed = true;
          hint.textContent = error instanceof Error ? error.message : "Terrain unavailable.";
        }
      }
    } finally {
      if (!signal.aborted) loading = visiting = false;
    }
  }
  function advance(swap = false) {
    const cell = cellAt(zoom);
    if (navigation) {
      navigation = false;
      desired = new mapboxgl.MercatorCoordinate(desired.x + orbit.target.x * cell,
        T.MathUtils.clamp(desired.y + orbit.target.z * cell, 0.001, 0.999));
      const delta = Math.log2(camera.zoom);
      if (delta && !reducedMotion.matches) zoomMomentum.move(delta, performance.now());
      desiredZoom = T.MathUtils.clamp(desiredZoom + delta, minZoom, 17);
      camera.position.sub(orbit.target);
      orbit.target.set(0, 6, 0);
      sampledX = sampledZ = 0;
      camera.position.add(orbit.target);
      camera.zoom = 1;
      camera.updateProjectionMatrix();
      saveAfter = performance.now() + 180;
    }
    // Switch to the already uploaded surrounding terrain before the detailed
    // patch runs out. A network request must not gate each quarter-view of pan.
    if (reserve && desiredZoom <= reserve.zoom + maxMagnification &&
        (desiredZoom < atlas.zoom - zoomOutMargin || distanceTo(atlas, desired) > coverage(atlas, desiredZoom) * .75) &&
        distanceTo(reserve, center) <= coverage(reserve, zoom) &&
        distanceTo(reserve, desired) < coverage(reserve, desiredZoom)) {
      usePatch(reserve, true);
      reserve = undefined;
      swap = true;
    }
    const level = T.MathUtils.clamp(desiredZoom, atlas.zoom - zoomOutMargin, atlas.zoom + maxMagnification);
    const room = Math.max(0, coverage(atlas, level));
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
    }
  }
  function navigate() {
    if (interacting) {
      if (camera.zoom !== 1) momentum.stop();
      momentum.move(orbit.target.x - sampledX, orbit.target.z - sampledZ, performance.now());
      sampledX = orbit.target.x;
      sampledZ = orbit.target.z;
    }
    failed = false;
    hint.textContent = "";
    navigation = true;
  }
  orbit.addEventListener("change", navigate);
  // WebKit on macOS can report a trackpad pinch as a cumulative GestureEvent.
  let nativeZoom = 0;
  canvas.addEventListener("gesturestart", e => {
    momentum.stop();
    zoomMomentum.stop();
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
    momentum.stop();
    if (nativeZoom) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.ctrlKey || e.deltaMode !== 0 || (!e.deltaX && Math.abs(e.deltaY) >= 100)) return;
    zoomMomentum.stop();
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
  function soak() {
    storm.reset();
    soakRate = defaultSoak;
    soakTicks = 135;
    rainTip.classList.add("dismissed");
  }
  function adjustRain(e: PointerEvent) {
    if (!throttle) return;
    soakRate = T.MathUtils.clamp(soakRate + (throttle.clientY - e.clientY) / 144, 0, 1);
    throttle = e;
    gauge.style.setProperty("--rate", `${Math.round(soakRate * 100)}%`);
  }
  function release(dump = false) {
    if (throttle) {
      if (!dump) soakTicks = 0;
      else if (soakRate !== defaultSoak || performance.now() - soakStarted > 250) soakTicks = fadeTicks;
      throttle = undefined;
      gauge.hidden = true;
    } else if (continuous) storm.reset();
    else if (pointer !== null || keyboard) {
      if (dump && halo.visible) {
        basin.burst(halo.position.x + half, halo.position.z + half, strength);
        drying = 0;
        storm.release(performance.now());
        rainTip.classList.add("dismissed");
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
  drain.onclick = () => {
    if (drying) return;
    release();
    soakTicks = 0;
    storm.reset();
    drying = reducedMotion.matches ? 1 : 144;
    canvas.focus({ preventScroll: true });
    wet = true;
  };
  canvas.addEventListener("pointerdown", e => {
    momentum.stop();
    zoomMomentum.stop();
    if (!e.isPrimary) { release(); return; }
    if (tool === "soak" && e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      aim(e);
      if (!halo.visible) return;
      halo.visible = false;
      orbit.enablePan = false;
      canvas.setPointerCapture(e.pointerId);
      soak();
      soakStarted = performance.now();
      throttle = e;
      gauge.hidden = false;
      gauge.style.left = `${T.MathUtils.clamp(e.clientX, 30, innerWidth - 30)}px`;
      gauge.style.top = `${T.MathUtils.clamp(e.clientY, 92, innerHeight - 92)}px`;
      gauge.style.setProperty("--rate", `${soakRate * 100}%`);
      return;
    }
    // Capture before OrbitControls interprets Shift-drag as rotation.
    if ((e.shiftKey || (tool === "pour" && !e.ctrlKey && !e.metaKey)) && e.button === 0) {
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
    if (tool === "soak") return;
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
    if (throttle?.pointerId === e.pointerId) adjustRain(e);
    else if (pointer === e.pointerId) aim(e);
    else if (press && Math.hypot(e.clientX - press.clientX, e.clientY - press.clientY) > 6) {
      clearTimeout(hold);
      press = undefined;
    }
  };
  canvas.onpointerup = e => {
    if (e.pointerId === pointer || e.pointerId === press?.pointerId || e.pointerId === throttle?.pointerId) release(true);
  };
  canvas.onlostpointercapture = canvas.onpointercancel = () => release();
  canvas.addEventListener("pointercancel", () => {
    momentum.stop();
    zoomMomentum.stop();
  }, true);
  window.addEventListener("blur", () => {
    momentum.stop();
    zoomMomentum.stop();
    interacting = false;
    release();
  });
  window.addEventListener("keydown", e => {
    if (e.code !== "Space" || (e.target !== document.body && e.target !== canvas)) return;
    e.preventDefault();
    if (e.repeat || pointer !== null || press || throttle) return;
    momentum.stop();
    zoomMomentum.stop();
    if (tool === "soak") { soak(); return; }
    continuous = tool === "pour";
    keyboard = halo.visible = true;
    halo.position.set(0, basin.bed[half * n + half], 0);
  });
  window.addEventListener("keyup", e => { if (e.code === "Space" && keyboard) release(true); });

  let last = performance.now(), budget = 0, lastRender = 0;
  renderer.setAnimationLoop(now => {
    if (reducedMotion.matches) {
      momentum.stop();
      zoomMomentum.stop();
    }
    const ms = Math.max(0, Math.min(50, now - last));
    const glide = momentum.step(ms);
    const coast = navigation ? 0 : zoomMomentum.step(ms, now, interacting || !!nativeZoom);
    if (coast) {
      desiredZoom = T.MathUtils.clamp(desiredZoom + coast, minZoom, 17);
      moving = true;
      saveAfter = now + 180;
    }
    if (glide) {
      const cell = cellAt(zoom);
      desired = new mapboxgl.MercatorCoordinate(desired.x + glide.dx * cell,
        T.MathUtils.clamp(desired.y + glide.dy * cell, .001, .999));
      moving = true;
      saveAfter = now + 180;
    }
    if (navigation || moving) advance();
    if (saveAfter && now >= saveAfter && !interacting && !nativeZoom && !moving) {
      saveAfter = 0;
      saveView();
    }
    if (!loading && !failed) {
      const distance = distanceTo(atlas, desired);
      const room = coverage(atlas, desiredZoom);
      if (atlasRevision !== printRevision ||
          (!saveAfter && !moving && (traveling || Math.abs(desiredZoom - atlas.zoom) > .22))) void refresh();
      else if (distance > room * (traveling ? .35 : .75) || zoom !== desiredZoom) {
        void refresh(undefined, undefined, zoom === desiredZoom && now >= warmAfter);
      } else if (!traveling && (!saveAfter || desiredZoom <= atlas.zoom) && now >= warmAfter && (!reserve ||
          distanceTo(reserve, desired) > coverage(reserve, desiredZoom) * .35 ||
          reserve.zoom > travelZoom() + .25 || desiredZoom > reserve.zoom + maxMagnification)) {
        void refresh(undefined, undefined, true);
      }
    }
    const elapsed = Math.min(0.08, (now - last) / 1000);
    if (reliefDirty || vertical !== targetScale) updateRelief(elapsed);
    budget += elapsed;
    last = now;
    const active = (pointer !== null || keyboard) && halo.visible;
    const pouring = active && continuous;
    const target = active || throttle ? 1 : 0;
    const light = pool.material.uniforms.stormLight;
    const changingLight = light.value !== target;
    if (changingLight) {
      const next = T.MathUtils.damp(light.value, target, target ? 4 : 2.5, elapsed);
      light.value = reducedMotion.matches || Math.abs(next - target) < .002 ? target : next;
      sun.position.lerpVectors(daylight, stormlight, light.value);
      document.body.style.setProperty("--storm", String(light.value));
    }
    if (active) soakTicks = 0;
    if (soakTicks) wet = true;
    const drift = openWater && !reducedMotion.matches && now - lastRender >= 1000 / 24;
    if (!drift && !changingLight && !wet && !active && !redraw && !storm.active && !drying && !falling && !spray.active) {
      budget = 0;
      return;
    }
    const namesChanged = redraw;
    redraw = false;
    const { x, z } = halo.position;
    if (active || soakTicks) drying = 0;
    if (pouring) rainTip.classList.add("dismissed");
    if (pouring || drying) wet = true;
    const update = surfaceDirty || (wet && budget >= 1 / 90);
    while (budget >= 1 / 90) {
      if (active) strength = Math.min(1, strength + 1 / (continuous ? 165 : 225));
      if (pouring) {
        basin.pour(x + half, z + half, 0.14 + 0.86 * strength);
      }
      if (soakTicks) {
        const rate = soakRate * Math.min(1, soakTicks / fadeTicks);
        if (rate) basin.soak(.008 * rate * rate);
        if (!throttle || soakTicks > fadeTicks) soakTicks--;
      }
      if (drying) {
        const factor = (drying - 1) / drying;
        for (let i = 0; i < basin.water.length; i++) {
          basin.water[i] = Math.max(0, basin.water[i] * factor - 0.003);
          basin.turbulence[i] *= .9;
          basin.spill[i] *= .9;
          basin.trickle[i] *= .94;
        }
        drying--;
        if (!drying) {
          basin.clear();
          spray.reset();
        }
      } else if (wet) basin.step();
      budget -= 1 / 90;
    }
    if (update) {
      surfaceDirty = false;
      wet = basin.draining;
      let summedDepth = 0;
      for (let i = 0; i < bed.length; i++) {
        const d = basin.water[i];
        summedDepth += basin.rainAt(i);
        // Restore the local waterline above the carved bed without adding runoff.
        surface.attributes.position.setY(i, basin.bed[i] + Math.max(cuts[i], d) + 0.012);
        if (d > 0.025 || basin.turbulence[i] > .01 || basin.spill[i] > .001) wet = true;
      }
      surface.attributes.position.needsUpdate = depth.needsUpdate = churn.needsUpdate = true;
      updateNormals(surface);
      // Undo the current relief exaggeration before integrating depth over the grid.
      updateRainKey(wet ? summedDepth / vertical * cellArea : 0);
    }
    if (soakTicks) storm.soak(now, soakRate * Math.min(1, soakTicks / fadeTicks));
    else storm.draw(now, halo.position, active, strength, pouring);
    spray.draw(now, surface.getAttribute("position") as T.BufferAttribute, flow, outlets);
    pool.material.uniforms.time.value = now / 1000;
    renderer.render(scene, camera);
    lastRender = now;
    if (namesChanged) drawNames();
    if (onRendered.length) onRendered.splice(0).forEach(ready => requestAnimationFrame(ready));
  });
  await terrainReady();
  return refresh;
}
