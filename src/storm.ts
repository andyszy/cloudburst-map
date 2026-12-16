import * as T from "three";

// Ray-march only the small volume above the pointer, not the whole sky.
function cloudMaterial() {
  const noise = new T.Data3DTexture(crypto.getRandomValues(new Uint8Array(32 ** 3)), 32, 32, 32);
  noise.format = T.RedFormat;
  noise.minFilter = noise.magFilter = T.LinearFilter;
  noise.wrapS = noise.wrapT = noise.wrapR = T.RepeatWrapping;
  noise.needsUpdate = true;
  return new T.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: {
      field: { value: noise }, time: { value: 0 }, charge: { value: 0 }, fade: { value: 1 },
    },
    vertexShader: `
      varying vec3 start;
      varying vec3 ray;
      void main() {
        start = position;
        ray = transpose(mat3(viewMatrix)) * vec3(0.,0.,-1.);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform highp sampler3D field;
      uniform float charge, time, fade;
      varying vec3 start;
      varying vec3 ray;
      float density(vec3 p) {
        vec3 q = p * vec3(1.,1.12,1.25);
        float body = min(length((q-vec3(0.,-.14,0.))*vec3(.72,1.7,1.))-.57,
                         length(q-vec3(-.14,.11,.01))-.51);
        body = min(body, length(q-vec3(.36,.02,.09))-.39);
        body = min(body, length(q-vec3(-.54,-.02,.03))-.29);
        if (body > .21) return 0.;
        vec3 v = p*.136 + vec3(-time*.013,-time*.009,.37);
        float detail = .56*texture(field,v).r + .27*texture(field,v*2.36).r
                     + .12*texture(field,v*5.12).r + .05*texture(field,v*11.1).r;
        return smoothstep(-.04,.17, -body + .71*(detail-.53) - .24*(1.-fade));
      }
      void main() {
        vec3 sun = normalize(vec3(-.8,1.,-.5));
        vec3 p = start + ray * .055 * fract(sin(dot(gl_FragCoord.xy,vec2(42.1,12.34)))*4252.);
        vec3 rgb = vec3(0.);
        float alpha = 0.;
        for (int i=0;i<48;i++) {
          float d = density(p);
          if (d > .001) {
            float shade = density(p+sun*.11) + density(p+sun*.26)*.8 + density(p+sun*.48)*.55;
            float light = exp(-1.65*shade);
            vec3 base = mix(vec3(.49,.56,.70),vec3(.055,.09,.19),charge);
            vec3 c = mix(base,vec3(.94,.96,1.),smoothstep(-.34,.57,p.y)*.81);
            c += vec3(1.,.77,.48)*light*.92;
            float a = (1.-alpha)*(1.-exp(-d*.47));
            rgb += a*c;
            alpha += a;
            if(alpha>.992) break;
          }
          p += ray*.056;
          if(any(greaterThan(abs(p),vec3(1.001)))) break;
        }
        if(alpha < .005) discard;
        gl_FragColor = vec4(rgb/alpha, alpha*fade);
        #include <colorspace_fragment>
      }`,
  });
}

export function createStorm(scene: T.Scene, ground: T.BufferGeometry) {
  const cloud = new T.Mesh(new T.BoxGeometry(2, 2, 2), cloudMaterial());
  const shadow = new T.Mesh(ground, new T.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
    uniforms: { center: { value: new T.Vector2() }, radius: { value: 1 }, opacity: { value: 0 } },
    vertexShader: `
      varying vec2 point;
      void main(){ point=position.xz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `
      varying vec2 point;
      uniform vec2 center;
      uniform float radius, opacity;
      void main(){ gl_FragColor=vec4(.10,.17,.30,opacity*(1.-smoothstep(.12,1.,length(point-center)/radius))); }`,
  }));
  const shower = new T.InstancedMesh(new T.CylinderGeometry(.095, .2, 1, 4),
    new T.MeshBasicMaterial({ color: 0xb2c4d0, transparent: true, opacity: .68, depthWrite: false }), 700);
  shower.frustumCulled = false;
  const sky = new T.Mesh(new T.PlaneGeometry(2, 2), new T.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: {
      field: cloud.material.uniforms.field, time: { value: 0 }, cover: { value: 0 }, aspect: { value: 1 },
    },
    vertexShader: `
      varying vec2 point;
      void main() {
        point = vec2(uv.x, 1. - uv.y);
        gl_Position = vec4(position.x, 1. - .56 * point.y, 0., 1.);
      }`,
    fragmentShader: `
      uniform highp sampler3D field;
      uniform float time, cover, aspect;
      varying vec2 point;
      void main() {
        vec3 p = vec3((point.x - .5)*aspect*.32 - time*.016, point.y*.09, time*.009);
        float billow = .55*texture(field,p).r + .27*texture(field,p*2.2).r
                     + .13*texture(field,p*4.7).r + .05*texture(field,p*10.).r;
        float edge = .63*cover + (billow-.5)*.9 - point.y;
        float alpha = smoothstep(-.16,.14,edge)*smoothstep(0.,.35,cover);
        vec3 shade = mix(vec3(.79,.83,.87), vec3(.12,.17,.24), cover);
        vec3 light = mix(shade,vec3(1.,.97,.89), smoothstep(.32,.85,billow)*.68);
        gl_FragColor = vec4(light, alpha*.86);
        #include <colorspace_fragment>
      }`,
  }));
  sky.frustumCulled = false;
  sky.renderOrder = 100;
  // Fill the gap between the screen-space cloud bank and the back of the
  // relief. Far-plane depth keeps these darker streaks off the terrain.
  const distantRain = new T.Mesh(new T.PlaneGeometry(2, 2), new T.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: {
      time: sky.material.uniforms.time, aspect: sky.material.uniforms.aspect, rate: { value: 0 },
    },
    vertexShader: `
      varying vec2 point;
      void main() {
        point = vec2(uv.x, 1. - uv.y);
        gl_Position = vec4(position.x, 1. - point.y, 1., 1.);
      }`,
    fragmentShader: `
      uniform float time, aspect, rate;
      varying vec2 point;
      float hash(vec2 p) { return fract(sin(dot(p,vec2(41.3,289.1)))*43758.54); }
      void main() {
        vec2 p = point * vec2(68.*aspect, 7.);
        float width = max(.035, fwidth(p.x)*.55);
        p.y -= time * (3.6 + hash(vec2(floor(p.x), 1.)) * 2.);
        vec2 cell = floor(p);
        if (hash(cell) > rate * .68) discard;
        vec2 d = fract(p) - (.16 + .68*vec2(hash(cell+31.),hash(cell+57.)));
        float streak = (1.-smoothstep(0.,width,abs(d.x))) * (1.-smoothstep(.02,.15,abs(d.y)));
        float fade = smoothstep(0.,.12,point.y)*(1.-smoothstep(.64,1.,point.y));
        gl_FragColor = vec4(.23,.29,.35,streak * fade * .72);
      }`,
  }));
  distantRain.frustumCulled = false;
  distantRain.renderOrder = -1;
  scene.add(cloud, shadow, shower, sky, distantRain);
  const matrix = new T.Matrix4();
  const positions = ground.getAttribute("position");
  const drops = Array.from({ length: shower.count }, () => Math.floor(Math.random() * positions.count));
  let released = 0, amount = 0;
  const location = new T.Vector3();
  function reset() {
    released = 0;
    cloud.visible = shadow.visible = shower.visible = sky.visible = distantRain.visible = false;
    sky.material.uniforms.cover.value = 0;
  }
  reset();
  return {
    noise: cloud.material.uniforms.field.value as T.Data3DTexture,
    reset,
    get active() { return cloud.visible; },
    release(now: number) { released = now; },
    soak(now: number, rate: number) {
      sky.visible = distantRain.visible = true;
      distantRain.material.uniforms.rate.value = rate;
      const u = sky.material.uniforms;
      u.time.value = now / 1000;
      u.aspect.value = innerWidth / innerHeight;
      u.cover.value += (rate - u.cover.value) * .12;
      shower.visible = true;
      shower.count = Math.round(drops.length * rate);
      shower.material.opacity = .48 + .4 * rate;
      for (let i = 0; i < shower.count; i++) {
        const vertex = drops[i];
        const phase = (now * .0025 + i * .38197) % 1;
        matrix.makeScale(1, 3 + 4 * phase, 1);
        matrix.setPosition(positions.getX(vertex), positions.getY(vertex) + 38 * (1 - phase), positions.getZ(vertex));
        shower.setMatrixAt(i, matrix);
      }
      shower.instanceMatrix.needsUpdate = true;
    },
    draw(now: number, anchor: T.Vector3, charging: boolean, strength: number, continuous: boolean) {
      if (charging) {
        sky.visible = distantRain.visible = false;
        released = 0;
        amount = strength;
        location.copy(anchor);
      } else if (!released || now - released >= 720) {
        reset();
        return;
      }
      const t = released ? (now - released) / 720 : 0;
      const rainRadius = continuous ? 12 + 10 * amount : 12 + 33 * amount;
      const radius = continuous ? 2 * rainRadius : rainRadius;
      const height = 23 + radius * .79;
      cloud.visible = shadow.visible = true;
      cloud.position.copy(location);
      cloud.position.y += height + Math.sin(now * .004) * .8;
      cloud.scale.setScalar(radius * (1 + t * .13));
      const u = cloud.material.uniforms;
      u.time.value = now / 1000;
      u.charge.value = amount * (1 - t);
      u.fade.value = 1 - t;
      const s = shadow.material.uniforms;
      s.center.value.set(location.x + 3, location.z + 2);
      s.radius.value = radius;
      s.opacity.value = (.18 + amount * .28) * (1 - t);
      shower.visible = continuous || released > 0;
      if (!shower.visible) return;
      shower.material.opacity = .86 * (1 - t);
      shower.count = Math.round(continuous ? 45 + 115 * amount : 140 + 560 * amount);
      for (let i = 0; i < shower.count; i++) {
        const a = i * 2.39996;
        const r = Math.sqrt(i / shower.count) * rainRadius * (continuous ? .36 : .73);
        const phase = ((continuous ? now * .003 : t * 2.6) + i * .38197) % 1;
        matrix.makeScale(1, 3 + 7 * phase, 1);
        matrix.setPosition(location.x + r * Math.cos(a), location.y + height * .8 * (1 - phase ** 2),
          location.z + .82 * r * Math.sin(a));
        shower.setMatrixAt(i, matrix);
      }
      shower.instanceMatrix.needsUpdate = true;
    },
  };
}
