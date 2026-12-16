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
    new T.MeshBasicMaterial({ color: 0x8ddfff, transparent: true, opacity: .76, depthWrite: false }), 700);
  shower.frustumCulled = false;
  scene.add(cloud, shadow, shower);
  const matrix = new T.Matrix4();
  let released = 0, amount = 0;
  const location = new T.Vector3();
  function reset() {
    released = 0;
    cloud.visible = shadow.visible = shower.visible = false;
  }
  reset();
  return {
    reset,
    get active() { return cloud.visible; },
    release(now: number) { released = now; },
    draw(now: number, anchor: T.Vector3, charging: boolean, strength: number, continuous: boolean) {
      if (charging) {
        released = 0;
        amount = strength;
        location.copy(anchor);
      } else if (!released || now - released >= 720) {
        reset();
        return;
      }
      const t = released ? (now - released) / 720 : 0;
      const radius = continuous ? 12 + 10 * amount : 12 + 33 * amount;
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
        const r = Math.sqrt(i / shower.count) * radius * (continuous ? .36 : .73);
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
