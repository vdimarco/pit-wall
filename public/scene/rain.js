// What hangs in the air: falling rain, the spray, dust and smoke behind a car, and sparks.
import * as THREE from 'three';
import { random } from './noise.js';

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const keepMask = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor };
// Soft round puffs facing the camera. aAt is the centre and size; aLook is strength, seed, the height of the
// ground under the puff (it thins out there, so no puff is cut off by the road) and red light from the rain lamp.
function buildPuffs(n, uniforms) {
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.instanceCount = n;
  const [at, look] = ['aAt', 'aLook'].map((name) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; });
  const u = { uLight: { value: null }, uSun: { value: new THREE.Vector3() }, uGlow: { value: new THREE.Color(0, 0, 0) }, ...uniforms };
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ ...keepMask, uniforms: u,
    vertexShader: 'attribute vec4 aAt, aLook; varying vec2 vP; varying vec3 vL; varying float vUp; varying vec3 vRay; void main(){ vP=position.xy; vL=aLook.xyw; vec4 v=viewMatrix*vec4(aAt.xyz,1.); float s=aAt.w; v.xy+=position.xy*s; vL.x*=smoothstep(1.5,5.,-v.z); vec3 w=(vec4(v.xyz-viewMatrix[3].xyz,0.)*viewMatrix).xyz; vUp=(w.y-aLook.z)/(.25+s*.35); vRay=w-cameraPosition; gl_Position=projectionMatrix*v; }',
    // looking towards the sun, light comes through the thin edges of a puff
    fragmentShader: `varying vec2 vP; varying vec3 vL,vRay; varying float vUp; uniform vec3 uLight,uSun,uGlow; float h(vec2 p){ return fract(sin(dot(p,vec2(41.3,289.1)))*4375.5); } float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
      void main(){ float r=length(vP); float a=smoothstep(1.,.1,r)*(.45+.75*vn(vP*2.2+vL.y*37.))*smoothstep(0.,1.,vUp); vec3 c=uLight*(1.02+.12*vP.y); c+=uGlow*pow(max(dot(normalize(vRay),uSun),0.),6.)*(.35+.65*r); c+=vec3(2.6,.10,.06)*vL.z; gl_FragColor=vec4(c,min(1.,a*vL.x*(1.+vL.z*1.5))); }` }));
  mesh.frustumCulled = false; mesh.renderOrder = 7; return { mesh, at, look };
}
// Dry air: sand lifted off a desert track, dirt off the edge of any other, and smoke from tyres under hard braking.
export function buildDust(n, { colour, sun, glow, sand }) {
  const { mesh, at, look } = buildPuffs(n, { uLight: { value: colour }, uSun: { value: sun }, uGlow: { value: glow } }); const rnd = random(23); const seeds = Array.from({ length: n }, () => [rnd(), rnd(), rnd(), rnd()]); const LIFE = 1.3; const STEPS = 20;
  return { mesh, tick(time, cars) { const trails = cars.map((where) => Array.from({ length: STEPS }, (_, i) => where((i / (STEPS - 1)) * LIFE)));
    for (let i = 0; i < n; i++) {
      const trail = trails[i % 5 < 3 || cars.length < 2 ? 0 : 1 + (i % (cars.length - 1))]; const [a, b, c, d] = seeds[i]; const cycle = time / LIFE + a; const age = cycle - Math.floor(cycle); const f = age * (STEPS - 1); const k = Math.min(STEPS - 2, Math.floor(f)); const w = f - k; const p = trail[k]; const q = trail[k + 1]; const mix = (key) => p[key] + (q[key] - p[key]) * w;
      const right = i % 2 ? 1 : -1; const fast = clamp01((p.v - 14) / 46); const edge = clamp01((Math.abs(p.off) - 4.3) / 1.1) * (Math.sign(p.off) === right ? 1 : 0.15); const lock = clamp01((-p.accel - 30) / 14) * (c > 0.5 ? 1 : 0.25);
      const strong = Math.max((sand ? 0.1 + 0.18 * edge : 0.22 * edge) * fast * (1 - 0.45 * fast), 0.26 * lock * clamp01((p.v - 12) / 20));
      const wheel = right * (0.78 + age * 0.35) + (b - 0.5) * (0.35 + age * 1.8); const back = lock > edge ? 1.5 - c * 0.4 : -1.9 - c * 0.8; const cs = Math.cos(p.yaw); const sn = -Math.sin(p.yaw); const size = 0.28 + fast * 0.35 + age * (1.5 + d * 1.6 + fast * 1.2); const y = mix('y'); // a fast car leaves its puffs further apart, so they are wider and thinner
      at.setXYZW(i, mix('x') + cs * back - sn * wheel + age * 0.7, y + 0.06 + size * 0.4 + age * d * 0.8, mix('z') + sn * back + cs * wheel, size); look.setXYZW(i, strong * Math.min(1, age * 11) * (1 - age) ** 1.5, d, y, 0);
    } at.needsUpdate = look.needsUpdate = true; } };
}
// Sparks off the floor when a fast car touches the road.
export function buildSparks(n) {
  const g = new THREE.BufferGeometry(); const at = new THREE.BufferAttribute(new Float32Array(n * 6), 3); const hot = new THREE.BufferAttribute(new Float32Array(n * 2), 1); at.setUsage(THREE.DynamicDrawUsage); hot.setUsage(THREE.DynamicDrawUsage); g.setAttribute('position', at); g.setAttribute('aHot', hot);
  const mesh = new THREE.LineSegments(g, new THREE.ShaderMaterial({ ...keepMask, blendDst: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor, vertexShader: 'attribute float aHot; varying float vH; void main(){ vH=aHot; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }', fragmentShader: 'varying float vH; void main(){ if(vH<.01) discard; gl_FragColor=vec4(mix(vec3(9.,2.2,.4),vec3(16.,10.,5.),vH),vH); }' })); mesh.frustumCulled = false; mesh.renderOrder = 9;
  const rnd = random(5); const seeds = Array.from({ length: n }, () => Array.from({ length: 6 }, rnd)); const LIFE = 0.55;
  return { mesh, tick(time, cars) { const trails = cars.map((where) => Array.from({ length: 14 }, (_, i) => where((i / 13) * LIFE)));
    for (let i = 0; i < n; i++) { const trail = trails[i % 4 < 3 || cars.length < 2 ? 0 : 1 + ((i >> 2) % (cars.length - 1))]; const [a, b, c, d, e, f] = seeds[i]; const cycle = time / LIFE + a; const age = (cycle - Math.floor(cycle)) * LIFE; const p = trail[Math.min(13, Math.round((age / LIFE) * 13))]; const beat = Math.sin(p.s * 0.021) + Math.sin(p.s * 0.057 + 2) * 0.8; const go = p.v > 68 && beat > 0.75 ? 1 : 0; const cs = Math.cos(p.yaw); const sn = -Math.sin(p.yaw);
      const spot = (t) => { const along = -1.7 - f * 0.5 + p.v * (0.35 + c * 0.45) * t * (1 - t * 0.6); const wide = (b - 0.5) * 0.7 + (d - 0.5) * 7 * t; const y = 0.05 + Math.abs(e * 4.2 * t - 4.9 * t * t); return [p.x + cs * along - sn * wide, p.y + y, p.z + sn * along + cs * wide]; };
      at.setXYZ(i * 2, ...spot(age)); at.setXYZ(i * 2 + 1, ...spot(Math.max(0, age - 0.022))); const h = go * (1 - age / LIFE) ** 1.5; hot.setX(i * 2, h); hot.setX(i * 2 + 1, h * 0.3); }
    at.needsUpdate = hot.needsUpdate = true; } };
}
export function buildRain(level, light, amount = 1) {
  const group = new THREE.Group(); const rnd = random(11); const drops = Math.round((level === 2 ? 1500 : 500) * amount);
  const seed = new Float32Array(drops * 3 * 2); const end = new Float32Array(drops * 2); for (let i = 0; i < drops; i++) { const p = [rnd(), rnd(), rnd()]; for (let k = 0; k < 2; k++) { seed.set(p, (i * 2 + k) * 3); end[i * 2 + k] = k; } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(seed, 3)); g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
  const u = { uTime: { value: 0 }, uEye: { value: new THREE.Vector3() }, uLight: { value: light }, uA: { value: level === 2 ? 0.3 : 0.17 } };
  const lines = new THREE.LineSegments(g, new THREE.ShaderMaterial({ ...keepMask, blendDstAlpha: THREE.OneMinusSrcAlphaFactor, uniforms: u, vertexShader: `attribute float aEnd; uniform float uTime; uniform vec3 uEye; varying float vA; void main(){ vec3 box=vec3(26.,15.,26.); vec3 fall=vec3(1.3,-9.5,.6); vec3 p=position*box+fall*uTime; p=mod(p-uEye+box*.5,box)-box*.5+uEye; p-=fall*aEnd*.045; vec4 v=viewMatrix*vec4(p,1.); vA=smoothstep(.8,3.,-v.z)*smoothstep(14.,8.,-v.z)*(1.-aEnd*.8); gl_Position=projectionMatrix*v; }`, fragmentShader: 'varying float vA; uniform vec3 uLight; uniform float uA; void main(){ gl_FragColor=vec4(uLight*1.25,vA*uA); }' }));
  lines.frustumCulled = false; lines.renderOrder = 8; group.add(lines);
  const n = Math.round(420 * amount); const puffs = buildPuffs(n, { uLight: { value: light } }); const { mesh: mist, at, look } = puffs; group.add(mist);
  const seeds = Array.from({ length: n }, () => [rnd(), rnd(), rnd(), rnd()]); const LIFE = 1.15;
  return { group, tick(time, eye) { u.uTime.value = time; u.uEye.value.copy(eye); },
    // where(age) gives the car as it was that long ago, so the plume lies along the road it drove
    spray(time, cars, blink = 0) { const trails = cars.map((where) => Array.from({ length: 24 }, (_, i) => where((i / 23) * LIFE))); const lamps = trails.map(([p]) => [p.x - 2.6 * Math.cos(p.yaw), p.z + 2.6 * Math.sin(p.yaw)]); for (let i = 0; i < n; i++) { const trail = trails[i % 5 < 3 || cars.length < 2 ? 0 : 1 + (i % (cars.length - 1))]; const [a, b, c, d] = seeds[i]; const cycle = time / LIFE + a; const age = cycle - Math.floor(cycle); const f = age * 23; const k = Math.min(22, Math.floor(f)); const w = f - k; const p = trail[k]; const q2 = trail[k + 1]; const lamp = lamps[trails.indexOf(trail)]; const wheel = (i % 2 ? 0.78 : -0.78) * (1 + age * 0.9) + (b - 0.5) * (0.5 + age * 2.2); const back = -2.3 - c * 1.2; const x = p.x + (q2.x - p.x) * w; const y = p.y + (q2.y - p.y) * w; const z = p.z + (q2.z - p.z) * w; const cs = Math.cos(p.yaw); const sn = -Math.sin(p.yaw); const size = 0.4 + age * (2.5 + d * 1.7);
      at.setXYZW(i, x + cs * back - sn * wheel, y + 0.18 + size * 0.45 + age * (0.5 + d * 1.5), z + sn * back + cs * wheel, size); const v = Math.min(1, Math.max(0, (p.v - 12) / 55)); look.setXYZW(i, v * v * Math.min(1, age * 9) * (1 - age) ** 1.4 * (level === 2 ? 0.2 : 0.08), d, y, blink && 0.8 * Math.exp(-((at.getX(i) - lamp[0]) ** 2 + (at.getZ(i) - lamp[1]) ** 2) / 9)); } at.needsUpdate = look.needsUpdate = true; },
    mist };
}
