import * as T from "three";
import { crests } from "./niagara";

// The relief grid can hold only one height per cell. Give the falling sheet
// its own along-crest and flight-time coordinates instead.
export function curtain(project: (lng: number, lat: number) => T.Vector3, meters: number) {
  const points: number[] = [], uv: number[] = [], indices: number[] = [];
  for (const crest of crests) {
    const curve = new T.CatmullRomCurve3(crest.map(([lng, lat]) => project(lng, lat)));
    const width = curve.getLength() * meters;
    const steps = Math.ceil(width / 2);
    for (let i = 0; i <= steps; i++) {
      const p = curve.getPointAt(i / steps), dir = curve.getTangentAt(i / steps);
      for (let j = 0; j <= 20; j++) {
        const t = j / 20;
        const reach = (19 * t + 22 * t ** 12) / meters;
        const k = points.length / 3;
        points.push(p.x - dir.z * reach, 155.6 - 58 * Math.min(1, t * t * 1.23), p.z + dir.x * reach);
        uv.push(width * i / steps, t);
        if (i && j) indices.push(k - 22, k - 21, k, k, k - 1, k - 22);
      }
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(points, 3));
  geometry.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  return geometry;
}

export function fallsMaterial(time: T.IUniform<number>, half: number) {
  return new T.ShaderMaterial({
    uniforms: { time, halfSpan: { value: half } },
    side: T.DoubleSide, transparent: true, depthWrite: false,
    vertexShader: `
      varying vec2 sheet;
      varying vec2 locationXZ;
      void main() {
        sheet = uv;
        locationXZ = (modelMatrix * vec4(position,1.)).xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      uniform float time, halfSpan;
      varying vec2 sheet;
      varying vec2 locationXZ;
      float hash(vec2 p) { return fract(sin(dot(p,vec2(41.31,289.1))) * 43758.54); }
      float noise(vec2 p) {
        vec2 a = floor(p), b = smoothstep(0.,1.,fract(p));
        return mix(mix(hash(a),hash(a+vec2(1,0)),b.x),
                   mix(hash(a+vec2(0,1)),hash(a+1.),b.x),b.y);
      }
      void main() {
        if (max(abs(locationXZ.x),abs(locationXZ.y)) > halfSpan) discard;
        float t = sheet.y, x = sheet.x;
        float flight = t - time * .31;
        float folds = noise(vec2(x*.055,flight*2.));
        float veil = noise(vec2(x*.39+folds*2.,flight*7.));
        float spray = noise(vec2(x*.18,flight*29.));
        float air = smoothstep(.04,.94,t + .4*(folds-.5));
        vec3 tint = mix(vec3(.018,.44,.46),vec3(.48,.88,.86),folds);
        vec3 col = mix(tint, vec3(.97,1.,.98), clamp(air*.74+veil*.44+spray*.2,0.,1.));
        float alpha = smoothstep(0.,.13,t) * (1.-smoothstep(.91,1.,t+.045*(spray-.5)));
        gl_FragColor = vec4(col,alpha);
        #include <colorspace_fragment>
      }`,
  });
}
