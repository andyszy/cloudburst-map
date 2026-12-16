const canvas = document.querySelector<HTMLCanvasElement>("#grid")!;
const ink = canvas.getContext("2d")!;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let frame = 0;

// Orthographic wire relief, available before the mapping bundle downloads.
function draw(now: number) {
  const w = innerWidth, h = innerHeight, dpr = Math.min(2, devicePixelRatio);
  if (canvas.width !== Math.round(w*dpr) || canvas.height !== Math.round(h*dpr)) {
    canvas.width = Math.round(w*dpr);
    canvas.height = Math.round(h*dpr);
  }
  ink.setTransform(dpr, 0, 0, dpr, 0, 0);
  ink.clearRect(0, 0, w, h);
  const portrait = w < h;
  const scale = Math.min(w / (portrait ? 254 : 282), h / 220);
  const angle = portrait ? .096 : .255;
  const c = Math.cos(angle), s = Math.sin(angle);
  const project = (x: number, z: number, height = 0) => {
    ink.lineTo(w/2 + scale*(c*x-s*z), h/2 + scale*((s*x+c*z)*(portrait ? .74 : .56) - height + 5));
  };
  const face = (color: string) => {
    ink.closePath();
    ink.fillStyle = color;
    ink.fill();
    ink.stroke();
  };
  ink.lineWidth = .85;
  ink.strokeStyle = "#ad824866";
  ink.beginPath();
  project(112,-112);
  project(112,112);
  project(112,112,-6);
  project(112,-112,-6);
  face("#d5ad70");
  ink.beginPath();
  project(-112,112);
  project(112,112);
  project(112,112,-6);
  project(-112,112,-6);
  face("#e1bf86");
  ink.beginPath();
  project(-112,-112);
  project(112,-112);
  project(112,112);
  project(-112,112);
  face("#f8e6bf");

  if (!reduced.matches) {
    const x = w/2, y = h/2 + 5*scale;
    const ripple = ink.createRadialGradient(x, y, 0, x, y, 160*scale);
    for (let i = 0; i <= 32; i++) {
      const wave = Math.cos(i * Math.PI/8 - now * .0016);
      ripple.addColorStop(i/32, `rgba(163, 117, 59, ${.42 + .12*wave})`);
    }
    ink.strokeStyle = ripple;
  }
  for (let i = -105; i < 112; i += 7) {
    ink.beginPath();
    project(-112,i);
    project(112,i);
    ink.stroke();
    ink.beginPath();
    project(i,-112);
    project(i,112);
    project(i,112,-6);
    ink.stroke();
  }
  if (!reduced.matches && document.body.classList.contains("loading")) frame = requestAnimationFrame(draw);
}

function update() {
  cancelAnimationFrame(frame);
  if (document.body.classList.contains("loading")) draw(performance.now());
}
new MutationObserver(update).observe(document.body, { attributes: true, attributeFilter: ["class"] });
window.addEventListener("resize", update);
reduced.addEventListener("change", update);
update();
import("./main").catch(() => {
  document.body.classList.remove("loading");
  const status = document.querySelector<HTMLElement>("#status")!;
  status.hidden = false;
  status.textContent = "Cloudburst Map could not start. Reload to try again.";
});
