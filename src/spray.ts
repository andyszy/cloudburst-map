import * as T from "three";
import type { Basin } from "./basin";

export function createSpray(scene: T.Scene, basin: Basin, field: T.Data3DTexture) {
  const n = basin.size, half = (n - 1) / 2;
  const time = { value: 0 };
  const matrix = new T.Matrix4();
  const mist = new T.InstancedMesh(new T.SphereGeometry(1, 12, 8), new T.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { field: { value: field }, time },
    vertexShader: `
      varying vec3 entry, ray, offset;
      void main() {
        entry = position;
        offset = instanceMatrix[3].xyz;
        ray = transpose(mat3(viewMatrix))*vec3(0.,0.,-1.);
        gl_Position = projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      uniform highp sampler3D field;
      uniform float time;
      varying vec3 entry, ray, offset;
      void main() {
        float stepSize = max(0., -2.*dot(entry, ray))/10.;
        float density = 0.;
        for(int i=0;i<10;i++) {
          vec3 p = entry + ray * (float(i)+.5)*stepSize;
          vec3 q = p*.09 + offset*.031 - vec3(.012,.06,0.)*time;
          float fog = .7*texture(field,q).r+.3*texture(field,2.5*q).r;
          density += max(0.,fog-.27)*(1.-dot(p,p))*stepSize;
        }
        gl_FragColor=vec4(.87,.97,1.,1.-exp(-density*1.35));
        #include <colorspace_fragment>
      }`,
  }), 64);
  const drops = new T.InstancedMesh(new T.IcosahedronGeometry(1, 0),
    new T.MeshBasicMaterial({ color: 0xe2e9ec, transparent: true, opacity: .86, depthWrite: false }), 1200);
  const ribbons = new T.InstancedMesh(new T.PlaneGeometry(1, 1, 1, 12), new T.ShaderMaterial({
    side: T.DoubleSide, transparent: true, depthWrite: false, uniforms: { time, field: { value: field } },
    vertexShader: `
      varying vec2 sheet;
      void main() {
        float t = 1.-uv.y;
        vec3 p = vec3(position.x, -t*t, t*2.4);
        vec4 world = instanceMatrix*vec4(p,1.);
        vec2 tangent = normalize(instanceMatrix[0].xz);
        sheet = vec2(dot(world.xz, tangent), t);
        gl_Position = projectionMatrix*modelViewMatrix*world;
      }`,
    fragmentShader: `
      varying vec2 sheet;
      uniform highp sampler3D field;
      uniform float time;
      void main() {
        float t = sheet.y;
        float fall = t - time*1.15;
        float swell = texture(field,vec3(sheet.x*.007,fall*.12,time*.018)).r - .5;
        float foam = texture(field,vec3(sheet.x*.039+swell*.05,fall*.26,time*.031)).r - .5;
        float spray = 1.5*swell + 1.2*foam;
        float alpha = (1.-smoothstep(.42,1.,t+.19*spray))*.94;
        gl_FragColor=vec4(mix(vec3(.09,.20,.27),vec3(.83,.88,.91),.25+.5*t+.2*spray),alpha);
        #include <colorspace_fragment>
      }`,
  }), 4 * n);
  const streams = new T.InstancedMesh(new T.PlaneGeometry(), new T.ShaderMaterial({
    side: T.DoubleSide, uniforms: { time },
    vertexShader: `
      varying vec3 p;
      void main() {
        p = (instanceMatrix * vec4(position,1.)).xyz;
        gl_Position = projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader: `
      varying vec3 p;
      uniform float time;
      void main() {
        float glint = sin(p.y*3.4+time*11.+sin(p.x*.8+p.z*.6));
        gl_FragColor=vec4(mix(vec3(.10,.21,.29),vec3(.88,.92,.94),.64+.35*glint),1.);
        #include <colorspace_fragment>
      }`,
  }), 6000);
  const meshes = [mist, drops, ribbons, streams];
  for (const mesh of meshes) {
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    scene.add(mesh);
  }
  const particles: { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number }[] = [];
  let previous = 0;
  function reset() {
    particles.length = 0;
    for (const mesh of meshes) mesh.count = 0;
  }
  function draw(now: number, height: T.BufferAttribute, flow: T.BufferAttribute, outlets: Float32Array) {
    const dt = Math.min(.06, (now - previous) / 1000);
    previous = now;
    time.value = now / 1000;
    for (const mesh of meshes) mesh.count = 0;
    const { turbulence, spill } = basin;
    for (let i = 0; i < turbulence.length; i++) {
      const x = i % n - half, z = Math.floor(i / n) - half;
      const runoff = basin.trickle[i], j = basin.downhill[i];
      if (runoff > .035 && basin.water[i] < .025 && j !== i && streams.count < streams.instanceMatrix.count) {
        const dx = j % n - half - x, dz = Math.floor(j/n) - half - z;
        const y = height.getY(i), dy = height.getY(j) - y;
        const w = Math.min(.95, Math.sqrt(runoff)*1.85) / Math.hypot(dx,dz);
        matrix.set(-dz*w, dx*1.18, 0, x+dx*.5,
          0, dy*1.18, 1, y+dy*.5+.14,
          dx*w, dz*1.18, 0, z+dz*.5,
          0, 0, 0, 1);
        streams.setMatrixAt(streams.count++, matrix);
      }
      const out = spill[i] + outlets[i];
      if (out > .001) {
        const horizontal = Math.abs(z) === half;
        const dx = horizontal ? Math.sign(z) : 0, dz = horizontal ? 0 : -Math.sign(x);
        const step = dx + dz*n;
        const along = x*dx + z*dz;
        const limit = horizontal ? half : half - 1;
        const left = along > -limit && spill[i-step] + outlets[i-step] > .001;
        const right = along < limit && spill[i+step] + outlets[i+step] > .001;
        // Meet wet neighbors at a shared lip, but keep exposed trickles narrow.
        const width = Math.min(1, Math.sqrt(out)*9);
        const start = left ? -.5 : -.5*width, end = right ? .5 : .5*width;
        const y = height.getY(i);
        const y0 = left ? (y + height.getY(i-step))*.5 : y;
        const y1 = right ? (y + height.getY(i+step))*.5 : y;
        const center = (start + end)*.5;
        matrix.set(dx*(end-start), 0, -dz, x + dx*center,
          y1-y0, left || right ? 24 : 9 + 15*width, 0, (y0+y1)*.5,
          dz*(end-start), 0, dx, z + dz*center,
          0, 0, 0, 1);
        ribbons.setMatrixAt(ribbons.count++, matrix);
        if (particles.length < 1200 && Math.random() < dt*(left && right ? 3 : 12)*width) {
          const fraction = Math.random();
          const offset = start + fraction*(end-start);
          const speed = 2 + Math.random()*2;
          particles.push({ x: x + dx*offset, y: y0 + fraction*(y1-y0), z: z + dz*offset,
            vx: -dz*speed, vy: -6, vz: dx*speed, life: .9 });
        }
      }
      const energy = Math.max(turbulence[i], flow.getX(i) * (1 - flow.getY(i)));
      if (energy < .08) continue;
      const y = height.getY(i);
      if (energy > .21 && i % 3 === 0 && Math.floor(i/n) % 3 === 0 && mist.count < 64) {
        const r = 3.8 * Math.sqrt(energy - .21);
        matrix.makeScale(r,r,r);
        matrix.setPosition(x, y + r*.45, z);
        mist.setMatrixAt(mist.count++,matrix);
      }
      if (particles.length < 1200 && Math.random() < dt * energy * 5) {
        const a = Math.random() * 2 * Math.PI;
        particles.push({ x, y: y+.2, z, vx: Math.cos(a)*5, vy: 4+12*energy, vz: Math.sin(a)*5, life: .24+.4*energy });
      }
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles[i] = particles[particles.length - 1];
        particles.pop();
        continue;
      }
      p.x += dt*p.vx;
      p.z += dt*p.vz;
      p.vy -= dt*46;
      p.y += dt*p.vy;
      const r = Math.min(.15, p.life);
      matrix.makeScale(r, r*(1+Math.abs(p.vy)*.1), r);
      matrix.setPosition(p.x,p.y,p.z);
      drops.setMatrixAt(drops.count++,matrix);
    }
    for (const mesh of meshes) {
      if (!mesh.count) continue;
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
  return { draw, reset, get active() { return particles.length > 0; } };
}
