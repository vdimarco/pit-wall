// The living and loose things: spectators, boats, grass by the road, rocks.
import * as THREE from 'three';
import { merge, skin, rod } from './mesh.js';
import { GLSL, fbm, random, smooth } from './noise.js';

const box = (w, h, d, x = 0, y = 0, z = 0) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; };
// merges [geometry, value] pairs and keeps one number per vertex under the given name
const tagged = (pairs, name) => {
  const g = merge(pairs.map((p) => p[0])); const v = new Float32Array(g.attributes.position.count); let at = 0;
  for (const [q, t] of pairs) { const n = q.attributes.position.count; v.fill(t, at, at + n); at += n; }
  g.setAttribute(name, new THREE.BufferAttribute(v, 1)); return g;
};
const UP = new THREE.Vector3(0, 1, 0);

// ---- spectators: real figures in the stands a shot can see closely, painted rows in the rest ----
export const SHIRTS = [0xa9a59c, 0x7a332e, 0x2a3850, 0x9c7f45, 0x2f3238, 0x616b76, 0x7d5139, 0xbdb8ad, 0x46543f, 0x583240, 0x3a4a64, 0x85847f, 0x1f232a, 0x505a67];
export function buildCrowd(standAt, { length, rows, rise, run, foot, far, farMaterial, most }) {
  const group = new THREE.Group(); const rnd = random(77); const clock = { value: 0 };
  const torso = skin([[0.40, 0.15, 0.11], [0.62, 0.17, 0.12], [0.86, 0.2, 0.115], [0.95, 0.1, 0.07]].map(([y, w, d]) => Array.from({ length: 7 }, (_, i) => { const a = (-i / 7) * Math.PI * 2; return [Math.cos(a) * w, y, Math.sin(a) * d]; })));
  const head = new THREE.SphereGeometry(0.105, 8, 7); head.scale(0.92, 1.15, 1); head.translate(0, 1.09, -0.01);
  const arm = (s) => box(0.075, 0.42, 0.085, s * 0.235, 0.68, -0.03); const thigh = (s) => box(0.13, 0.13, 0.44, s * 0.095, 0.43, -0.2); const shin = (s) => box(0.1, 0.42, 0.11, s * 0.095, 0.2, -0.38);
  const body = tagged([[torso, 0], [head, 1], [arm(-1), 2], [arm(1), 2], [thigh(-1), 3], [thigh(1), 3], [shin(-1), 3], [shin(1), 3]], 'aPart');
  const look = new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide }); look.customProgramCacheKey = () => 'crowd';
  look.onBeforeCompile = (s) => {
    s.uniforms.uT = clock;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aPart; uniform float uT; varying vec3 vCloth;').replace('#include <begin_vertex>', `#include <begin_vertex>
      float who=fract(sin(dot(instanceMatrix[3].xz,vec2(12.9,78.2)))*437.5), who2=fract(who*57.3);
      if(aPart>1.5&&aPart<2.5&&who>.9){ transformed.y=.9+(.9-transformed.y)*1.05; transformed.x+=(transformed.y-.9)*sin(uT*4.+who*400.)*.35; }
      if(aPart<2.5){ transformed.x+=sin(uT*(.7+who)+who*50.)*.025*position.y; transformed.z-=.06*who2*position.y; }
      vec3 skinc=mix(vec3(.62,.38,.25),vec3(.13,.065,.04),who2*who2); vec3 hair=who<.35?vec3(.03,.02,.015):who<.6?vec3(.12,.07,.035):who<.8?instanceColor*.9:vec3(.55);
      vCloth=aPart<.5?instanceColor:aPart<1.5?((position.y>1.13||position.z>.045)?hair:skinc):aPart<2.5?(who2<.5?skinc:instanceColor):mix(vec3(.03,.045,.08),vec3(.16,.14,.11),step(.6,who2));`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vCloth;').replace('#include <color_fragment>', 'diffuseColor.rgb=vCloth;');
  };
  const seats = []; const people = []; const pitch = 0.56; const across = Math.floor((length - 0.8) / pitch);
  for (let r = 0; r < rows; r++) for (let i = 0; i < across; i++) {
    const x = (i - (across - 1) / 2) * pitch; if (Math.abs(x) < 0.6) continue; const y = foot + r * rise; const z = r * run; seats.push([x, y, z]);
    if (rnd() < 0.84) people.push([x + (rnd() - 0.5) * 0.08, y, z + 0.1, (rnd() - 0.5) * 0.5, 0.92 + rnd() * 0.16, SHIRTS[Math.floor(rnd() * SHIRTS.length)]]);
  }
  const M = new THREE.Matrix4(); const Q = new THREE.Quaternion(); const C = new THREE.Color();
  const crowd = new THREE.InstancedMesh(body, look, people.length); people.forEach(([x, y, z, a, s, c], i) => { M.compose(new THREE.Vector3(x, y, z), Q.setFromAxisAngle(UP, a), new THREE.Vector3(s, s, s)); crowd.setMatrixAt(i, M); crowd.setColorAt(i, C.set(c)); }); crowd.computeBoundingSphere();
  const chair = merge([box(0.46, 0.05, 0.4, 0, 0.36, 0.05), box(0.46, 0.42, 0.05, 0, 0.58, 0.27)]); const plastic = new THREE.MeshStandardMaterial({ color: 0x2f4d74, roughness: 0.55 });
  const bench = new THREE.InstancedMesh(chair, plastic, seats.length); seats.forEach((p, i) => bench.setMatrixAt(i, M.makeTranslation(...p))); bench.computeBoundingSphere();
  const share = (o) => { const c = new THREE.InstancedMesh(o.geometry, o.material, o.count); c.instanceMatrix = o.instanceMatrix; c.instanceColor = o.instanceColor; c.boundingSphere = o.boundingSphere; c.receiveShadow = true; return c; };
  const stands = standAt.map(([x, y, z, turn]) => {
    const place = (o) => { o.position.set(x, y, z); o.rotation.y = turn; o.receiveShadow = true; group.add(o); return o; };
    return { at: new THREE.Vector3(x, y + 4, z), card: place(new THREE.Mesh(far, farMaterial)), close: [place(share(crowd)), place(share(bench))] };
  });
  const near = (points, range) => {
    const list = stands.map((s) => ({ s, d: Math.min(...points.map((p) => p.distanceTo(s.at))) })).sort((a, b) => a.d - b.d);
    list.forEach(({ s, d }, i) => { const on = i < most && d < range; s.card.visible = !on; for (const o of s.close) o.visible = on; });
  };
  near([new THREE.Vector3(1e6, 0, 0)], 1);
  return { group, near, tick: (t) => { clock.value = t; } };
}

// ---- boats, built in metres with the bow along +x ----
const PAINT = [[0.9, 0.9, 0.88], [0.028, 0.045, 0.09], [0.012, 0.018, 0.024], [0.42, 0.27, 0.15], [0.55, 0.57, 0.58], [0.45, 0.05, 0.035], [0.72, 0.7, 0.64]]; // white, navy, glass, teak, steel, antifoul, canvas
function hull(L, beam, high, { flare = 0.1, sheer = 0.4, stern = 0.9 } = {}) {
  const N = 18; const range = Array.from({ length: N + 1 }, (_, i) => i / N);
  const half = (t) => (beam / 2) * (t < 0.42 ? stern + (1 - stern) * Math.sin((t / 0.42) * Math.PI / 2) : Math.max(0.015, 1 - ((t - 0.42) / 0.58) ** 2.3));
  const top = (t) => high * (1 + sheer * t ** 2.2); const x = (t, u) => (t - 0.5) * L + flare * L * u * t ** 3; const open = { closed: false, caps: false };
  const shell = (u0, u1) => skin(range.map((t) => { const line = [u0, (u0 + u1) / 2, u1].map((u) => [x(t, u), -0.35 + (top(t) + 0.35) * u, half(t) * (0.62 + 0.38 * Math.min(1, u * 1.5) ** 0.7)]); return [...line.map((p) => [p[0], p[1], -p[2]]).reverse(), ...line]; }), open);
  // the two sides are separate skins, so no sheet runs across the boat between them
  const sides = (u0, u1) => [1, -1].map((s) => skin(range.map((t) => [u0, (u0 + u1) / 2, u1].map((u) => [x(t, u), -0.35 + (top(t) + 0.35) * u, s * half(t) * (0.62 + 0.38 * Math.min(1, u * 1.5) ** 0.7)])), open));
  const deck = skin(range.map((t) => [-1, 1].map((s) => [x(t, 0.93), top(t) * 0.93, s * half(t) * 0.97])), open);
  const back = skin([0, 1].map((u) => [-1, 1].map((s) => [x(0, 0) + 0.01, -0.35 + (top(0) + 0.35) * u, s * half(0) * (u ? 1 : 0.7)])), open);
  return { parts: [[shell(0, 0.24), 5], ...sides(0.24, 0.32).map((g) => [g, 1]), ...sides(0.32, 1).map((g) => [g, 0]), [deck, 3], [back, 0]], half, top, x };
}
// a cabin block that leans in: from x0 to x1 at the foot, narrower and raked at the top
const block = (x0, x1, y0, y1, w0, w1, front = 0.6, rear = 0.15) => skin([[y0, 0, w0], [y1, 1, w1]].map(([y, u, w]) => { const a = x0 + u * rear; const b = x1 - u * front; const n = b - (b - a) * 0.16; return [[a, y, -w / 2], [n, y, -w / 2], [b, y, -w * 0.3], [b, y, w * 0.3], [n, y, w / 2], [a, y, w / 2]]; }));
const railing = (h, from, to, high) => {
  const out = [];
  for (const s of [-1, 1]) { const line = Array.from({ length: 9 }, (_, i) => { const t = from + ((to - from) * i) / 8; return [h.x(t, 1), h.top(t) + high, s * h.half(t) * 0.94]; }); out.push([rod(line, 0.02, 0.02, 4), 4]); for (const p of line) out.push([rod([[p[0], p[1] - high - 0.05, p[2]], p], 0.016, 0.016, 3), 4]); }
  return out;
};
function motorYacht() {
  const h = hull(24, 5.8, 2.1); const y = 1.95; const dome = new THREE.SphereGeometry(0.42, 10, 7); dome.translate(-4.1, y + 5.75, -0.8);
  const fenders = [-5, 0].flatMap((q) => [-1, 1].map((s) => { const g = new THREE.CylinderGeometry(0.17, 0.17, 0.8, 7); g.translate(q, 1.1, s * 2.98); return [g, 1]; }));
  return tagged([...h.parts, [block(-8.2, 5.6, y, y + 2.1, 4.7, 4.3, 2.4), 0], [block(-7.6, 5.5, y + 0.85, y + 1.6, 4.78, 4.5, 1.05, 0.05), 2], [block(-9.6, 3.2, y + 2.1, y + 2.25, 5, 5, 0.3, 0), 0],
    [block(-5.6, 2.4, y + 2.25, y + 4, 3.9, 3.5, 1.9), 0], [block(-5.2, 2.35, y + 2.85, y + 3.5, 4, 3.75, 0.75, 0.05), 2], [block(-7.4, 0.9, y + 4, y + 4.14, 4.1, 4.1, 0.3, 0), 0],
    [box(0.35, 1.3, 3.2, -4.1, y + 4.7, 0), 0], [box(1.1, 0.16, 0.24, -3.9, y + 5.45, 0.9), 4], [rod([[-4.1, y + 5.3, 0], [-4.4, y + 7.6, 0]], 0.05, 0.05, 5), 4], [dome, 0], [box(2.2, 0.5, 3, -6.9, y + 2.5, 0), 6], [box(1.2, 0.35, 1.9, 7, y + 0.35, 0), 6], ...railing(h, 0.45, 0.97, 0.85), ...fenders], 'aPaint');
}
function sailBoat() {
  const h = hull(13, 3.9, 1.15, { sheer: 0.22, stern: 0.78 }); const y = 1.05; const boom = [[0.7, y + 1.75, 0], [-5, y + 1.6, 0]];
  const stays = [[6.6, 0], [-6.3, 0], [0.4, 1.85], [0.4, -1.85]].map(([a, b]) => [rod([[a, y + 0.1, b], [0.75, y + 16.6, 0]], 0.012, 0.012, 3), 4]);
  return tagged([...h.parts, [block(-1.6, 3.4, y, y + 0.55, 2.3, 1.9, 1.3), 0], [block(-1.2, 3.2, y + 0.17, y + 0.4, 2.36, 2.1, 0.9), 2], [rod([[0.8, y, 0], [0.75, y + 17, 0]], 0.085, 0.06, 7), 4], [rod(boom, 0.07, 0.07, 6), 4], [rod(boom.map((p) => [p[0], p[1] + 0.2, 0]), 0.2, 0.17, 7), 1],
    ...stays, ...[5.5, 11].map((q) => [rod([[0.78, y + q, -1.15], [0.78, y + q, 1.15]], 0.03, 0.03, 4), 4]), [rod([[6.5, y + 0.4, 0], [1, y + 15.6, 0]], 0.09, 0.07, 5), 6], [box(0.1, 0.9, 0.9, -4.6, y + 0.5, 0), 4], ...railing(h, 0.04, 0.96, 0.6)], 'aPaint');
}
function runabout() {
  const h = hull(7.6, 2.5, 0.95, { sheer: 0.3 }); const y = 0.88;
  return tagged([...h.parts, [block(-0.2, 1.3, y, y + 0.62, 1.7, 1.4, 1), 2], [box(0.7, 0.5, 1.7, -1.4, y + 0.2, 0), 6], [box(0.6, 0.45, 1.9, -2.7, y + 0.2, 0), 6], [box(0.55, 0.85, 0.45, -4, y + 0.1, 0), 1], ...railing(h, 0.62, 0.96, 0.3)], 'aPaint');
}
export function buildBoats(land, minX, maxX) {
  const group = new THREE.Group(); const rnd = random(31); const clock = { value: 0 }; const kinds = [motorYacht(), sailBoat(), runabout()]; const long = [24, 13, 7.6]; const beam = [5.8, 3.9, 2.5]; const lists = [[], [], []];
  const m = new THREE.MeshStandardMaterial({ roughness: 0.32, side: THREE.DoubleSide }); m.customProgramCacheKey = () => 'boats';
  m.onBeforeCompile = (s) => {
    s.uniforms.uT = clock; s.uniforms.uPaint = { value: PAINT.map((p) => new THREE.Vector3(...p)) };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aPaint; uniform float uT; uniform vec3 uPaint[7]; varying vec3 vPaint; varying float vGlass;').replace('#include <begin_vertex>', `#include <begin_vertex>
      float ph=instanceMatrix[3].x*.7+instanceMatrix[3].z*.31; transformed.y+=sin(uT*.9+ph)*.07; transformed.z+=position.y*sin(uT*.7+ph)*.012; int pk=int(aPaint+.5); vPaint=uPaint[pk]; vGlass=pk==2?1.:0.;
      float own=fract(sin(ph*7.1)*91.7); if(pk==1&&own>.6) vPaint=own>.85?vec3(.35,.04,.03):vec3(.03,.13,.15); if(pk==0&&own<.14&&position.y<2.) vPaint=vec3(.03,.05,.1);
      if(pk==4){ float away=length((modelViewMatrix*instanceMatrix[3]).xyz); transformed+=normal*clamp(away/(projectionMatrix[1][1]*620.)-.012,0.,.22); }`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vPaint; varying float vGlass;').replace('#include <color_fragment>', 'diffuseColor.rgb=vPaint;').replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor=mix(roughnessFactor,.07,vGlass);');
  };
  for (let x = minX - 60; x < maxX + 60;) {
    const u = rnd(); const k = u < 0.5 ? 0 : u < 0.86 ? 1 : 2; const s = k === 0 ? 0.62 + rnd() ** 2 * 0.95 : 0.85 + rnd() * 0.35; const wide = beam[k] * s; x += wide / 2 + 0.7;
    lists[k].push([x, land.shore + 13 + (long[k] * s) / 2, -Math.PI / 2 + (rnd() - 0.5) * 0.05 + (rnd() < 0.3 ? Math.PI : 0), s]); x += wide / 2 + 0.5 + (rnd() < 0.1 ? 9 : 0);
  }
  const out = [];
  for (let i = 0; i < 60 && out.length < 42; i++) { const x = minX - 300 + rnd() * (maxX - minX + 600); const z = land.shore + 105 + rnd() ** 1.4 * 700; if (out.some(([a, b]) => (a - x) ** 2 + (b - z) ** 2 < 1600)) continue; out.push([x, z]); const k = rnd() < 0.45 ? 1 : rnd() < 0.7 ? 0 : 2; lists[k].push([x, z, 0.7 + rnd() * 0.5, 0.8 + rnd() * 0.5]); }
  const M = new THREE.Matrix4(); const Q = new THREE.Quaternion();
  lists.forEach((l, k) => { const o = new THREE.InstancedMesh(kinds[k], m, l.length); l.forEach(([x, z, a, s], i) => { M.compose(new THREE.Vector3(x, land.level, z), Q.setFromAxisAngle(UP, a), new THREE.Vector3(s, s, s)); o.setMatrixAt(i, M); }); o.computeBoundingSphere(); o.castShadow = o.receiveShadow = true; group.add(o); });
  return { group, tick: (t) => { clock.value = t; } };
}

// ---- grass: blades planted for each shot, where its camera can make them out ----
export function buildGrass(c, land, place, { back, avoid, verge, rain, count }) {
  if (place.sea) return null; const rnd = random(9); const pos = []; const idx = []; const nor = [];
  for (let b = 0; b < 9; b++) {
    const a = b * 2.4 + rnd(); const lean = 0.16 + rnd() * 0.42; const r = rnd() * 0.17; const h = 0.6 + rnd() * 0.4; const w = 0.012 + rnd() * 0.008; const ox = Math.cos(a * 1.7) * r; const oz = Math.sin(a * 1.7) * r; const dx = Math.cos(a); const dz = Math.sin(a); const at = pos.length / 3;
    for (const [u, k] of [[0, 1], [0.55, 0.75], [1, 0]]) { const out = lean * u * u; for (const s of k ? [-1, 1] : [0]) { pos.push(ox + dx * out - dz * s * w * k, h * u, oz + dz * out + dx * s * w * k); nor.push(dx * 0.25, 0.95, dz * 0.25); } }
    idx.push(at, at + 1, at + 2, at + 1, at + 3, at + 2, at + 2, at + 3, at + 4);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx); const clock = { value: 0 };
  const m = new THREE.MeshStandardMaterial({ roughness: 1, envMapIntensity: 0.55, side: THREE.DoubleSide }); m.customProgramCacheKey = () => 'grass';
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uT: clock, gA: { value: new THREE.Color(place.sand ? 0x8d8350 : place.grass[0]) }, gB: { value: new THREE.Color(place.sand ? 0xa8965e : place.grass[1]) }, uWet: { value: Math.min(1, rain) } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uT; varying vec3 vG; varying float vTall; varying float vOwn;').replace('#include <begin_vertex>', `#include <begin_vertex>
      vec3 root=instanceMatrix[3].xyz; float gust=sin(uT*1.7+root.x*.21+root.z*.17)+.5*sin(uT*4.3+root.x*1.3); transformed.xz+=vec2(.07,.045)*gust*position.y*position.y; transformed.y*=1.-smoothstep(150.,260.,length(root-cameraPosition)); vG=root; vTall=position.y; vOwn=fract(sin(dot(root.xz,vec2(41.3,28.9)))*375.5);`);
    // the same colours as the ground under it, darker at the root and paler at the tip
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform vec3 gA,gB; uniform float uWet; varying vec3 vG; varying float vTall; varying float vOwn;\n${GLSL}`).replace('#include <color_fragment>', 'vec2 p=vG.xz; float wide=fb(p*.011), mid=fb(p*.09+7.); vec3 gc=mix(gA,gB,clamp(wide*.9+mid*.55-.32+(vOwn-.5)*.5,0.,1.))*(.84+.3*mid)*mix(.5,1.55,vTall); gc=mix(gc,gc*vec3(1.5,1.25,.7),step(.86,vOwn)*vTall); diffuseColor.rgb=gc*(1.-.28*uWet);').replace('#include <normal_fragment_begin>', 'vec3 normal=normalize(vNormal); vec3 nonPerturbedNormal=normal;')
      // looking towards the sun, thin blades light up from behind; directLight still carries the shadow here
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n#if NUM_DIR_LIGHTS > 0\n { float through=pow(max(dot(-directionalLights[0].direction,normalize(vViewPosition)),0.),3.); reflectedLight.directDiffuse+=diffuseColor.rgb*vec3(1.2,1.12,.45)*directLight.color*through*vTall*.4; }\n#endif');
  };
  const o = new THREE.InstancedMesh(g, m, count); o.receiveShadow = true; o.frustumCulled = false; o.count = 0; const M = new THREE.Matrix4(); const Q = new THREE.Quaternion(); const sown = new Map();
  // eyes: where the camera will be during the shot; s0..s1 is the stretch of road it covers
  // low: tall desert grass right at the lens would hide the cars
  function sow(eyes, s0, s1, reach) {
    const list = []; const r = random(Math.round(s0) + 5); const low = place.sand && eyes.some((q) => q.y - c.height(q.x, q.z) < 1.6); const span = s1 - s0 + reach * 2;
    for (let t = 0; t < count * 9 && list.length < count; t++) {
      const s = s0 - reach + r() * span; const side = r() < 0.5 ? -1 : 1; const lim = back[side].at(s); const out = 7.2 + r() * (lim + 12 - 7.2); const edge = verge(c, s, side); if (out < edge + 0.15 || Math.abs(out - lim) < 0.2) continue;
      const p = c.at(s, out * side); let d = 1e9; for (const e of eyes) d = Math.min(d, (e.x - p.x) ** 2 + (e.z - p.z) ** 2); d = Math.sqrt(d); if (d > reach || r() > 1 / (1 + (d / (reach * 0.33)) ** 2)) continue;
      const wild = out > lim; if (wild && avoid(p.x, p.z)) continue; const clump = fbm(p.x / 3.1, p.z / 3.1, 2); if (r() > (place.sand ? smooth(0.62, 0.72, clump) : 0.35 + clump)) continue;
      if (d < 16 && low && r() > 0.12) continue; const e = smooth(8, 24, out); const y = c.at(s).y * (1 - e) + c.height(p.x, p.z) * e - 0.11; const rim = out < edge + 0.7 || Math.abs(out - lim) < 0.6; const h = wild ? 0.3 + clump * 0.55 : rim ? 0.14 + r() * 0.12 : 0.085 + r() * 0.05;
      list.push([p.x, y, p.z, r() * 6.28, wild ? 1.1 + r() * 0.6 : 0.85 + r() * 0.5, place.sand ? h * 1.2 + 0.1 : h + 0.03]);
    }
    return list;
  }
  const plant = (key, eyes, s0, s1, reach) => {
    if (!sown.has(key)) sown.set(key, sow(eyes, s0, s1, reach)); const list = sown.get(key);
    list.forEach(([x, y, z, a, w, h], i) => { M.compose(new THREE.Vector3(x, y, z), Q.setFromAxisAngle(UP, a), new THREE.Vector3(w, h, w)); o.setMatrixAt(i, M); }); o.count = list.length; o.instanceMatrix.needsUpdate = true;
  };
  return { mesh: o, plant, forget: () => sown.clear(), tick: (t) => { clock.value = t; } };
}

// a boulder: a ball with flat faces struck off it
export function rockShape(seed) {
  const r = random(seed); const g = new THREE.IcosahedronGeometry(1, 1); const p = g.attributes.position; const cut = Array.from({ length: 7 }, () => new THREE.Vector3(r() - 0.5, r() * 0.8 - 0.2, r() - 0.5).normalize()); const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); for (const n of cut) { const d = v.dot(n); if (d > 0.68) v.addScaledVector(n, 0.68 - d); } p.setXYZ(i, v.x * 1.25, v.y * 0.75, v.z); }
  g.computeVertexNormals(); return g;
}
