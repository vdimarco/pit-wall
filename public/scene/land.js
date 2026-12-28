// Ground, road, kerbs and water.
import * as THREE from 'three';
import { WIDTH } from './circuit.js';
import { BUMP, GLSL, fbm, noise, random, smooth } from './noise.js';

// distance from any point to the road, from a coarse grid
export function nearMap(c) {
  const pad = 900; const S = 24; const minX = Math.min(...c.x) - pad; const minZ = Math.min(...c.z) - pad; const W = Math.ceil((Math.max(...c.x) + pad - minX) / S); const H = Math.ceil((Math.max(...c.z) + pad - minZ) / S);
  const d = new Float32Array((W + 1) * (H + 1));
  for (let j = 0; j <= H; j++) for (let i = 0; i <= W; i++) { let b = 1e9; const px = minX + i * S; const pz = minZ + j * S; for (let k = 0; k < c.n; k += 6) { const q = (c.x[k] - px) ** 2 + (c.z[k] - pz) ** 2; if (q < b) b = q; } d[j * (W + 1) + i] = Math.sqrt(b); }
  const at = (x, z) => { const u = Math.max(0, Math.min(W - 0.001, (x - minX) / S)); const v = Math.max(0, Math.min(H - 0.001, (z - minZ) / S)); const i = Math.floor(u); const j = Math.floor(v); const f = u - i; const g = v - j; const q = (a, b) => d[b * (W + 1) + a]; return (q(i, j) * (1 - f) + q(i + 1, j) * f) * (1 - g) + (q(i, j + 1) * (1 - f) + q(i + 1, j + 1) * f) * g; };
  return { at, minX, minZ, maxX: minX + W * S, maxZ: minZ + H * S };
}
// exact version for placing things
export function roadDistance(c, x, z) { let b = 1e9; for (let k = 0; k < c.n; k += 2) { const q = (c.x[k] - x) ** 2 + (c.z[k] - z) ** 2; if (q < b) b = q; } return Math.sqrt(b); }

// Wind-blown dunes: a long rise, a sharp crest, a steep lee side. The shader draws the same shape, so crests stay crisp.
const wave = (p, q, L, A, h) => { const u = p / L + 0.33 * Math.sin((q / L) * 1.3 + h) + 0.15 * Math.sin((q / L) * 3.1 + h * 2); const k = Math.floor(u); const f = u - k; return A * (0.6 + 0.4 * Math.sin(q / (L * 1.9) + k * 2.4 + h)) * (f < 0.8 ? (f / 0.8) ** 1.7 : ((1 - f) / 0.2) ** 1.15); };
export const dune = (x, z) => wave(x * 0.766 + z * 0.643, z * 0.766 - x * 0.643, 230, 24, 1.3) + wave(x * 0.94 + z * 0.342, z * 0.94 - x * 0.342, 84, 6.5, 4.1);
const DUNE = `float wave(float p,float q,float L,float A,float h){ float u=p/L+.33*sin(q/L*1.3+h)+.15*sin(q/L*3.1+h*2.); float k=floor(u), f=u-k; return A*(.6+.4*sin(q/(L*1.9)+k*2.4+h))*(f<.8?pow(f/.8,1.7):pow((1.-f)/.2,1.15)); }
float dune(vec2 a){ return wave(a.x*.766+a.y*.643,a.y*.766-a.x*.643,230.,24.,1.3)+wave(a.x*.94+a.y*.342,a.y*.94-a.x*.342,84.,6.5,4.1); }`;

export function shapeLand(c, place) {
  const near = nearMap(c); const base = Math.min(...c.y);
  const shore = Math.max(...c.z) + 34; // the sea lies beyond this line
  let lake = null; let fort = null; const buttes = [];
  if (place.sand) { // the rock stands where the drivers look at it most
    let best = -1; for (let x = near.minX + 600; x < near.maxX - 600; x += 24) for (let z = near.minZ + 600; z < near.maxZ - 600; z += 24) { const d = near.at(x, z); if (d < 150 || d > 420) continue; let sum = 0; for (let s = 0; s < c.length; s += 60) { const p = c.at(s); const ux = x - p.x; const uz = z - p.z; const l = Math.hypot(ux, uz); sum += Math.max(0, (ux * p.tx + uz * p.tz) / l - 0.6) * Math.exp(-l / 520) * (s < 500 ? 5 : 1); } if (sum > best) { best = sum; fort = { x, z, R: 72, H: 27 }; } }
    for (let i = 0; i < 11; i++) { const a = i * 0.571 + 0.2 + noise(i * 3.1, 2) * 0.35; const cx = (near.minX + near.maxX) / 2; const cz = (near.minZ + near.maxZ) / 2; for (let r = 500; r < 2200; r += 20) { const x = cx + Math.cos(a) * r; const z = cz + Math.sin(a) * r; if (x < near.minX + 60 || x > near.maxX - 60 || z < near.minZ + 60 || z > near.maxZ - 60) break; if (near.at(x, z) > 430 + noise(i, 7) * 330) { buttes.push({ x, z, R: 48 + noise(i * 5.7, 1) * 90, H: 62 + noise(i * 2.9, 4) * 78 }); break; } } }
  }
  if (place.lake) { let best = 0; for (let x = near.minX + 900; x < near.maxX - 900; x += 30) for (let z = near.minZ + 900; z < near.maxZ - 900; z += 30) { const d = near.at(x, z); if (fort && Math.hypot(x - fort.x, z - fort.z) < fort.R * 1.9 + d - 46) continue; if (d > best) { best = d; lake = { x, z, r: Math.min(130, d - 46) }; } } if (best < (place.sand ? 72 : 90)) lake = null; }
  // desert water sits below everything around it, so its sheet never shows past the shore
  const around = () => { let low = 1e9; for (let x = -1.6; x <= 1.61; x += 0.2) for (let z = -1.6; z <= 1.61; z += 0.2) low = Math.min(low, c.height(lake.x + x * lake.r, lake.z + z * lake.r)); return low; };
  const level = place.sea ? base - 2.6 : lake ? (place.sand ? around() - 2.2 : c.height(lake.x, lake.z) - 1.4) : -999;
  // how much dune there is at a spot: none by the road, the rock and the water
  const drift = (x, z) => { const d = near.at(x, z); let e = smooth(42, 120, d) * 0.3 + smooth(110, 330, d) * 0.7; if (fort) e *= smooth(fort.R * 1.5, fort.R * 3.2, Math.hypot(x - fort.x, z - fort.z)); if (lake) e *= smooth(lake.r * 1.1, lake.r * 2.6, Math.hypot(x - lake.x, z - lake.z)); return e; };
  const ground = (x, z) => {
    const d = near.at(x, z); let h = c.height(x, z) - 0.12 * smooth(5, 12, d) - 0.1;
    const far = smooth(place.hillFrom, place.hillFrom + 620, d);
    h += far * place.hills * (0.25 + 1.1 * fbm(x / 420 + 5, z / 420 + 9, 4)) * (place.sea ? smooth(-60, 260, shore - z) : 1);
    h += smooth(26, 90, d) * (fbm(x / 60, z / 60, 3) - 0.5) * (place.sand ? 2.2 : 3.2); if (place.sand) h += drift(x, z) * dune(x, z);
    if (place.sea) h = h + (level - 5 - h) * smooth(shore - 5, shore + 1, z);
    if (lake) { const q = Math.hypot(x - lake.x, z - lake.z) / (1 + 0.28 * Math.sin(Math.atan2(z - lake.z, x - lake.x) * 3 + 1)); h = h + (level - 2.5 - h) * (1 - smooth(lake.r * 0.82, lake.r * 1.12, q)); }
    return h;
  };
  for (const b of [fort, ...buttes]) if (b) b.y = ground(b.x, b.z);
  return { near, ground, level, lake, shore, fort, buttes, drift };
}

let patched = 0;
const patch = (m, uniforms, vert, frag, { vbegin = '', rough = '', normal = '', end = '' } = {}) => { const key = `land${patched++}`; m.customProgramCacheKey = () => key; m.onBeforeCompile = (s) => { Object.assign(s.uniforms, uniforms);
  s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${vert}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${vbegin}`);
  s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${vert.replace(/attribute[^;]+;/g, '')}\n${Object.keys(uniforms).map((k) => `uniform ${uniforms[k].type} ${k};`).join('\n')}\n${GLSL}${DUNE}${BUMP}`).replace('#include <map_fragment>', frag).replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${rough}`).replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${normal}`).replace('#include <opaque_fragment>', `${end}\n#include <opaque_fragment>`); }; return m; };
// metres from the centre line to where run-off tarmac ends and grass begins
export function verge(c, s, side) { const k = (q) => -c.at(q).curv * side; return 7.6 + 15 * Math.max(smooth(0.003, 0.009, k(s)), smooth(0.004, 0.01, k(s - 60)), smooth(0.004, 0.01, k(s + 30))); }
// how wooded a spot is, 0 to 1; the trees and the litter under them both follow it
export const woodAt = (x, z) => fbm(x / 130 + 3, z / 130 + 8, 3); export const woodEdge = (place) => (place.density > 2 ? 0.43 : place.density > 1 ? 0.5 : 0.55);
const col = (h) => ({ type: 'vec3', value: new THREE.Color(h) }); const num = (v) => ({ type: 'float', value: v });

export function groundMaterial(place, rain) {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, envMapIntensity: 0.55 });
  return patch(m, { gA: col(place.grass[0]), gB: col(place.grass[1]), gD: col(place.dirt), uRun: col(place.runoff), uSand: num(place.sand ? 1 : 0), uTown: num(place.sea ? 1 : 0), uWet: num(rain) }, 'attribute vec3 aKind; varying vec3 vW; varying vec3 vKind; varying float vUp;', `
    vec2 p = vW.xz; float far = length(vW - cameraPosition); float wide = fb(p*.011), mid = fb(p*.09+7.), fine = vn(p*2.7), blades = vn(p*vec2(17.,14.));
    float near = 1.-smoothstep(25., 120., far); vec3 g = mix(gA, gB, clamp(wide*.9+mid*.55-.32, 0., 1.)); g *= .84 + .3*mid + near*(fine-.5)*.26 + near*(blades-.5)*.3*(1.-uSand);
    float mow = smoothstep(-.12,.12, sin(vKind.z*.392)); g *= mix(1., mix(.93,1.06,mow), vKind.x*(1.-uSand));
    float bare = smoothstep(.70,.98, fb(p*.05+21.)*.9 + (1.-vUp)*2.6 + (vn(p*.9)-.5)*.12)*(1.-.75*vKind.x); g = mix(g, gD*(.75+.45*mid+near*(fine-.5)*.3), bare*(1.-uSand*.4));
    if(uSand<.5&&uTown<.5){ float open=1.-vKind.x*.4; float dry=smoothstep(.50,.74,fb(p*.027+40.)); g=mix(g,g*vec3(1.42,1.16,.62),dry*open*.8); float lush=smoothstep(.55,.75,fb(p*.041+11.)); g*=mix(vec3(1.),vec3(.70,.88,.72),lush*open*.8);
      float px=max(fwidth(p.x),fwidth(p.y)); float tuft=fb(p*.55+3.)*1.25-.12; g*=mix(1.,.62+.76*tuft,open*(1.-smoothstep(.5,2.2,px))); float seed=h21(floor(p*2.6)+7.); vec2 fl=fract(p*2.6)-.5; float bloom=step(.955,seed)*step(.5,fb(p*.06+90.))*(1.-smoothstep(.10,.17,length(fl)))*(1.-smoothstep(.05,.12,px)); g=mix(g,seed>.98?vec3(.62,.60,.52):vec3(.60,.46,.06),bloom*(1.-vKind.x)); }
    if(uSand>.5){ float pxs=max(fwidth(p.x),fwidth(p.y)); vec2 wd=vec2(.77,.64); float bend=fb(p*.05)*14.; float r1=sin(dot(p,wd)*15.+bend*3.+fb(p*.7)*5.), r2=sin(dot(p,wd)*2.1+bend+fb(p*.21)*7.)*smoothstep(.35,.7,fb(p*.03+31.)); g=mix(gA,gB,clamp(wide*1.1+mid*.4-.3,0.,1.))*(.9+.16*mid); g*=mix(vec3(.80,.70,.63),vec3(1.07,1.06,1.05),smoothstep(.30,.62,fb(p*.017+3.)))*mix(.93,1.05,smoothstep(.35,.65,fb(p*.13+50.))); g*=1.+.075*r1*(1.-smoothstep(.04,.14,pxs))+.022*r2*(1.-smoothstep(.5,1.6,pxs))+near*(h21(floor(p*60.))-.5)*.12; float pebbles=smoothstep(.62,.8,fb(p*.035+9.))*(1.-vKind.x)*smoothstep(0.,.2,vKind.z)*clamp(1.-vKind.z,0.,1.); g=mix(g,gD*(.72+.5*vn(p*3.1)),pebbles*.42); }
    float floorw=(1.-vKind.x)*vKind.y; vec3 litter=mix(vec3(.052,.040,.024),vec3(.115,.082,.045),fine*.6+mid*.4); if(uSand>.5) litter=mix(vec3(.12,.145,.05),vec3(.22,.21,.09),fine*.6+mid*.4); g=mix(g,litter,clamp(floorw*(.45+.9*mid),0.,.85)); g*=1.-floorw*.18;
    if(uTown>.5){ vec3 pave = vec3(.30,.285,.26)*(.8+.3*mid+near*(fine-.5)*.25); float joint = near*max(smoothstep(.46,.5,abs(fract(p.x*.5)-.5)),smoothstep(.46,.5,abs(fract(p.y*.5)-.5))); pave *= 1.-joint*.25; g = mix(g, pave, max(vKind.x, smoothstep(.62,.5,fb(p*.018+4.))*smoothstep(.55,.9,vUp))); }
    vec3 tar = uRun*(.86+.22*mid+near*(h21(floor(p*42.))-.5)*.22); if(uSand>.5) tar=mix(tar,g,smoothstep(.42,.72,fb(p*.11+2.))*.75); g = mix(g, tar, vKind.x*smoothstep(-.12,.12, vKind.y));
    // where cars ran wide: a pair of ruts beyond the run-off, worn down to the dirt
    float rut = 0.; if(vKind.x>.99&&uTown<.5&&far<140.){ float out2=-vKind.y, along=vKind.z; float mid2=1.9+1.1*sin(along*.023)+.5*sin(along*.071+2.); float ran=smoothstep(.54,.66,fb(vec2(along*.011,3.)))*smoothstep(.1,.7,out2); float a2=abs(out2-mid2), w2=abs(a2-.8); rut=ran*smoothstep(.24+fwidth(out2),.05,w2)*(.75+.5*fine); g=mix(g,gD*(.5+.35*fine),clamp(rut,0.,1.)*mix(.7,.35,uSand)); }
    diffuseColor.rgb = g*(1.-.28*min(uWet,1.));`, { vbegin: 'vW = (modelMatrix*vec4(position,1.)).xyz; vKind = aKind; vUp = abs(normal.y);', end: `if(uWet<.5){ vec3 sheen=reflectedLight.directSpecular; outgoingLight+=(vec3(dot(sheen,vec3(.2126,.7152,.0722)))*vec3(.96,1.,1.05)*.22-sheen)*vKind.x*smoothstep(-.12,.12,vKind.y); }`, rough: 'roughnessFactor = mix(1., .55, min(uWet,1.)*vKind.x*smoothstep(-.12,.12,vKind.y)*(1.-uSand*.8));',
      normal: `if(far<90.){ float turf=(1.-uSand)*(1.-uTown)*(1.-vKind.x*smoothstep(-.12,.12,vKind.y)); float foot2=max(fwidth(p.x),fwidth(p.y)); normal=bump(normal,-vViewPosition,(turf*(.030*fine*(1.-smoothstep(.10,.34,foot2))+.006*blades*(1.-smoothstep(.02,.07,foot2))+.16*mid)-.05*rut)*(1.-smoothstep(45.,90.,far))); } if(uSand>.5){ vec2 a=vW.xz; float d2=length(vW-cameraPosition); float e=max(.5,max(fwidth(a.x),fwidth(a.y))); vec2 sl=vec2(0.); vec3 flatUp=normalize((viewMatrix*vec4(0.,1.,0.,0.)).xyz); if(vKind.x>.5||vKind.z<=.01) normal=flatUp; else { float h0=dune(a); sl=vec2(dune(a+vec2(e,0.))-h0,dune(a+vec2(0.,e))-h0)/e*vKind.z; normal=normalize((viewMatrix*vec4(-sl.x,1.,-sl.y,0.)).xyz); } vec2 wd=vec2(.77,.64); float bend=fb(a*.05)*14.; float px2=max(fwidth(a.x),fwidth(a.y)); float c1=cos(dot(a,wd)*15.+bend*3.+fb(a*.7)*5.)*.17*(1.-smoothstep(.04,.14,px2)), c2=cos(dot(a,wd)*2.1+bend+fb(a*.21)*7.)*.075*smoothstep(.35,.7,fb(a*.03+31.))*(1.-smoothstep(.5,1.6,px2)); float onSand=vKind.x>.5?smoothstep(.12,-.4,vKind.y):1.; normal=normalize(normal-(viewMatrix*vec4(wd.x*(c1+c2)*onSand,0.,wd.y*(c1+c2)*onSand,0.)).xyz); }` });
}

export function buildLand(c, land, place, rain) {
  const group = new THREE.Group(); const { near, ground } = land; const mat = groundMaterial(place, rain);
  { // the wide ground
    const cells = place.sand ? 380 : 230; const w = near.maxX - near.minX; const h = near.maxZ - near.minZ; const pos = []; const kind = []; const idx = [];
    for (let j = 0; j <= cells; j++) for (let i = 0; i <= cells; i++) { const x = near.minX + (i / cells) * w; const z = near.minZ + (j / cells) * h; const d = near.at(x, z); pos.push(x, ground(x, z) - 1.6 * (1 - smooth(26, 40, d)), z); if (place.sand) { const wet = land.lake ? 1 - smooth(land.lake.r * 1.0, land.lake.r * 1.5, Math.hypot(x - land.lake.x, z - land.lake.z)) : 0; kind.push(0, Math.max(wet, 0.8 * smooth(0.6, 0.68, woodAt(x, z)) * smooth(34, 60, d) * (1 - smooth(200, 300, d))), land.drift(x, z)); } else kind.push(0, place.sea ? 0 : smooth(woodEdge(place) - 0.05, woodEdge(place) + 0.06, woodAt(x, z)) * smooth(34, 60, d), 0); }
    for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) { const a = j * (cells + 1) + i; idx.push(a, a + cells + 1, a + 1, a + 1, a + cells + 1, a + cells + 2); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 3)); g.setIndex(idx); g.computeVertexNormals(); const m = new THREE.Mesh(g, mat); m.receiveShadow = true; group.add(m);
  }
  // strips beside the road, from the edge to 34 m out: run-off on the outside of corners, mown grass elsewhere
  for (const side of [-1, 1]) {
    const lanes = [WIDTH / 2 - 0.3, WIDTH / 2 + 1.7, 11, 15, 20, 24, 29, 40]; const pos = []; const kind = []; const idx = []; const rows = Math.floor(c.n / 2);
    for (let i = 0; i <= rows; i++) { const s = ((i % rows) * 2) * c.step; const p = c.at(s); const bend = c.at(s).curv * side; // positive when this side is the inside
      const outside = smooth(0.003, 0.009, -bend) + 0.0; const run = Math.max(outside, smooth(0.004, 0.01, -c.at(s - 60).curv * side), smooth(0.004, 0.01, -c.at(s + 30).curv * side));
      lanes.forEach((o, k) => { const lim = Math.min(o, bend > 0.004 ? 0.86 / bend : 99); const x = p.x - p.tz * lim * side; const z = p.z + p.tx * lim * side; const ease = smooth(8, 24, o); const g = k > 6 ? ground(x, z) - 0.05 : p.y * (1 - ease) + c.height(x, z) * ease - (k ? 0.03 + k * 0.012 : 0.02); pos.push(x, g, z); kind.push(1, (7.6 + run * 15 - o) , s); }); }
    const L = lanes.length; for (let i = 0; i < rows; i++) for (let k = 0; k < L - 1; k++) { const a = i * L + k; if (side < 0) idx.push(a, a + L, a + 1, a + 1, a + L, a + L + 1); else idx.push(a, a + 1, a + L, a + 1, a + L + 1, a + L); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 3)); g.setIndex(idx); g.computeVertexNormals(); const m = new THREE.Mesh(g, mat); m.receiveShadow = true; group.add(m);
  }
  const tarmac = road(c, rain, place); group.userData.mirror = tarmac.userData.mirror; group.add(tarmac, kerbs(c, place, rain));
  return group;
}

function road(c, rain, place) {
  const lanes = 9; const pos = []; const uv = []; const nor = []; const idx = []; const ln = []; const n = c.n;
  for (let i = 0; i <= n; i++) { const k = i % n; const load = Math.min(1, Math.abs(c.curv[k]) * 60 + Math.max(0, Math.abs(c.curv[(k + 25) % n]) - Math.abs(c.curv[k])) * 70);
    for (let j = 0; j < lanes; j++) { const o = (j / (lanes - 1) - 0.5) * WIDTH; pos.push(c.x[k] - c.tz[k] * o, c.y[k] + 0.012 * (1 - (2 * o / WIDTH) ** 2), c.z[k] + c.tx[k] * o); uv.push(o, i * c.step); nor.push(0, 1, 0); ln.push(c.line[k], load); } }
  for (let i = 0; i < n; i++) for (let j = 0; j < lanes - 1; j++) { const a = i * lanes + j; idx.push(a, a + 1, a + lanes, a + 1, a + lanes + 1, a + lanes); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('aLine', new THREE.Float32BufferAttribute(ln, 2)); g.setIndex(idx);
  const m = new THREE.MeshStandardMaterial({ roughness: 0.93, envMapIntensity: rain ? (place.sand ? 0.16 : 0.3) : 0.6 });
  const seen = { uMir: { type: 'sampler2D', value: null }, uMirM: { type: 'mat4', value: new THREE.Matrix4() }, uMirOn: num(0) };
  patch(m, { uDrift: num(place.sand ? 1 : 0), uWet: num(rain), uLen: num(c.length), ...seen }, 'attribute vec2 aLine; varying vec2 vR; varying vec2 vLine; varying vec3 vW;', `
    float far = length(vW-cameraPosition), near = 1.-smoothstep(5., 30., far), midd = 1.-smoothstep(60.,260.,far); vec2 q = vR;
    float grain = h21(floor(vW.xz*85.)), grain2 = vn(vW.xz*38.), blot = fb(vec2(q.x*.35, q.y*.045)), patchy = fb(vW.xz*.03);
    vec3 a = vec3(.150,.152,.157)*(.82+.32*blot+.16*patchy); a *= 1. + near*(grain-.5)*.3 + near*(grain2-.5)*.22 + (1.-smoothstep(40.,120.,far))*(vn(vW.xz*7.)-.5)*.1; { vec2 cellp = vec2(floor((q.x+6.5)/4.35), floor(q.y/47.)); float newer = step(.8, h21(cellp+5.)); a *= mix(1., .86, newer); }
    float off = q.x - vLine.x; float groove = exp(-off*off/3.2); a *= 1. - groove*(.17+.22*vLine.y);
    float foot = fwidth(q.x) + .001; float thread = 0.; for(int i=0;i<5;i++){ float fi=float(i); float seg=floor(q.y/(38.+fi*17.)); float r=h21(vec2(seg,fi*7.3)); float x0=vLine.x+(r-.5)*4.4+ (fb(vec2(q.y*.02,fi*3.))-.5)*2.2; float w=.09+.05*r; float on=step(.45-.35*vLine.y,h21(vec2(seg,fi+40.))); float f=fract(q.y/(38.+fi*17.)); thread=max(thread, on*smoothstep(0.,.18,f)*smoothstep(1.,.6,f)*(w/(w+foot))*max(smoothstep(w+foot,w*.3,abs(q.x-x0)),smoothstep(w+foot,w*.3,abs(q.x-x0-1.62)))); }
    a *= 1. - thread*.42*midd;
    float seam = (.03/(.03+foot))*smoothstep(.035+foot,.012,abs(q.x-.06*sin(q.y*.05)))*step(.4,h21(vec2(floor(q.y/60.),3.))); a *= 1.-seam*.3*midd;
    float px = fwidth(q.x)*.7+.004; float edge = smoothstep(.07+px,.07-px,abs(abs(q.x)-6.32)); vec3 paint = vec3(.66,.66,.64)*(.8+.25*grain2)*(1.-.25*blot);
    float start = q.y > uLen*.5 ? q.y-uLen : q.y; float py = fwidth(q.y)*.7+.004;
    float chk = mod(floor(q.x/.45)+floor((start+.9)/.45),2.); float box = smoothstep(.9+py,.9-py,abs(start))*step(abs(q.x),6.2);
    float grid = 0.; float back = -start-6.; if(back>-1. && back<88.){ float slot=floor((back+1.)/8.); float at=back-slot*8.; float s2=mod(slot,2.)*2.-1.; float gx=q.x*s2-3.; grid=max(smoothstep(.1+py,.1-py,abs(at))*step(abs(gx),1.35), smoothstep(.09+px,.09-px,abs(abs(gx)-1.35))*step(0.,at)*step(at,1.6)); }
    a = mix(a, paint, max(edge, grid)*(1.-groove*.35*edge)); a = mix(a, mix(vec3(.03),paint,chk), box);
    float pud = 0.; float shine = 0.; if(uWet>0.){ pud = smoothstep(.44-.10*uWet,.86-.1*uWet, fb(uDrift>.5?vec2(q.x*.42+3.,q.y*.016):vW.xz*vec2(.16,.13)+3.)+.05*vn(vW.xz)); if(uDrift>.5) pud*=.75; shine = clamp(.55*uWet,0.,.9); a *= mix(.62,.42,min(uWet-1.,1.)*.6+.0); a = mix(a, a*.72, pud); a *= 1.-groove*.0; a *= 1.-.28*uDrift; }
    if(uDrift>.5){ float over=smoothstep(4.4,7.2,abs(q.x)+(fb(vW.xz*.24)-.5)*4.4), tail=smoothstep(.56,.82,fb(vec2(q.x*.5+q.y*.07,q.y*.028)))*.34; a=mix(a,vec3(.47,.33,.19)*(.88+.24*grain2)*(uWet>0.?.42:1.),clamp(over*.62+tail*.6*(1.-groove),0.,.8)*(uWet>0.?.55:1.)); }
    diffuseColor.rgb = a;`, { vbegin: 'vW = (modelMatrix*vec4(position,1.)).xyz; vR = uv; vLine = aLine;', rough: 'if(uWet>0.) roughnessFactor = mix(mix(.55,.3,uWet-1.), .045, pud); else roughnessFactor = .90-.20*groove+(grain2-.5)*.18*near;', end: `if(uWet<.5){ vec3 sheen=reflectedLight.directSpecular; outgoingLight+=(vec3(dot(sheen,vec3(.2126,.7152,.0722)))*vec3(.96,1.,1.05)*.22-sheen)*1.; } if(uWet>0.) outgoingLight-=reflectedLight.indirectSpecular*.78*uDrift; if(uWet>0.&&uMirOn<.5){ vec3 up2=normalize(cameraPosition-vW); float g2=.05+.95*pow(1.-clamp(up2.y,0.,1.),4.); outgoingLight=mix(outgoingLight,fogColor,clamp(g2*mix(.5,.8,pud)+.05*pud,0.,.42)*(1.-.55*uDrift)); } if(uWet>0.&&uMirOn>.5){ vec3 toEye=normalize(cameraPosition-vW); float graze=.03+.97*pow(1.-clamp(toEye.y,0.,1.),5.); vec2 wob=vec2(vn(vW.xz*5.),vn(vW.xz*5.+19.))-.5; vec4 mp=uMirM*vec4(vW+vec3(wob.x,0.,wob.y)*mix(.5,.07,pud),1.); vec2 mu=mp.xy/mp.w*.5+.5; float soft=mix(3.4,.9,pud)+uDrift*3.*smoothstep(12.,60.,far); float run=mix(.028,.006,pud);
      vec3 mir=vec3(0.); for(int i=-2;i<=2;i++) mir+=min(textureLod(uMir,mu+vec2(0.,float(i)*run),soft).rgb,vec3(7.))*(i==0?.32:abs(float(i))<1.5?.22:.12); outgoingLight=mix(outgoingLight,mir,clamp(graze*mix(.34+.08*uWet,mix(.82,.5,uDrift),pud),0.,mix(.5,mix(.27,.12,smoothstep(20.,90.,far)),uDrift))*(1.-smoothstep(70.,240.,far))); }`, normal: 'if(uWet<.5){ vec2 w=vW.xz*46.; vec2 foot=fwidth(w); float fine2=1.-smoothstep(.25,.8,max(foot.x,foot.y)); float mid2=1.-smoothstep(1.,3.4,max(foot.x,foot.y)); float n0=vn(w),n1=vn(vW.xz*11.); normal=normalize(normal+(viewMatrix*vec4((vec3(vn(w+vec2(.7,0.))-n0,0.,vn(w+vec2(0.,.7))-n0)*.4*fine2+vec3(vn(vW.xz*11.+vec2(.6,0.))-n1,0.,vn(vW.xz*11.+vec2(0.,.6))-n1)*.16*mid2)*near,0.)).xyz); } if(uWet>0.){ float e=.02; vec2 w=vW.xz*9.; float n0=vn(w); vec3 b=vec3(vn(w+vec2(.6,0.))-n0,0.,vn(w+vec2(0.,.6))-n0)*(1.-pud)*.16*near; normal = normalize(normal + (viewMatrix*vec4(b,0.)).xyz); }' });
  const mesh = new THREE.Mesh(g, m); mesh.receiveShadow = true; mesh.userData.mirror = seen; return mesh;
}

function kerbs(c, place, rain) {
  const S = 1024; const cv = document.createElement('canvas'); cv.width = S; cv.height = 128; const g2 = cv.getContext('2d'); const rnd = random(5);
  for (let i = 0; i < 8; i++) { g2.fillStyle = place.kerb[i % 2]; g2.fillRect(i * 128, 0, 128, 128); }
  for (let i = 0; i < 260; i++) { g2.fillStyle = `rgba(20,20,22,${0.02 + rnd() * 0.12})`; const y = 40 + rnd() * 88; g2.fillRect(rnd() * S, y, 40 + rnd() * 260, 1 + rnd() * 5); }
  for (let i = 0; i < 900; i++) { g2.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,.12)' : 'rgba(255,255,255,.1)'; g2.fillRect(rnd() * S, rnd() * 128, 1 + rnd() * 4, 1 + rnd() * 3); }
  for (let i = 0; i <= 8; i++) { g2.fillStyle = 'rgba(0,0,0,.35)'; g2.fillRect(i * 128 - 1, 0, 2, 128); }
  g2.fillStyle = 'rgba(225,225,220,.95)'; g2.fillRect(0, 118, S, 10);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 16;
  const pos = []; const uv = []; const idx = []; const prof = [[-0.12, 0.004, 1], [0.05, 0.02, 0.92], [0.7, 0.062, 0.45], [1.3, 0.075, 0.06], [1.42, -0.03, 0]];
  for (const side of [-1, 1]) { let run = null; const want = (i) => { const k = (i + c.n) % c.n; const here = c.curv[k] * side; const apex = here > 0.0065; const exit = c.curv[(k - 22 + c.n) % c.n] * side < -0.0075 && here > -0.0085; return apex || exit; };
    const on = Array.from({ length: c.n }, (_, i) => want(i)); let first = on.indexOf(false); if (first < 0) first = 0;
    for (let q = 0; q <= c.n; q++) { const i = (first + q) % c.n; const use = on[i] && q < c.n; if (!use) { run = null; continue; }
      const len = run ? run.len + c.step : 0; const start = pos.length / 3; let left = 0; while (left < 6 && on[(i + left) % c.n]) left++; const taper = Math.min(1, len / 6, left / 5);
      for (const [o, h, v] of prof) { const w = (WIDTH / 2 + o * (0.35 + 0.65 * taper)) * side; pos.push(c.x[i] - c.tz[i] * w, c.y[i] + h * taper, c.z[i] + c.tx[i] * w); uv.push((len + c.step * 0) / 12, v); }
      if (run) for (let k = 0; k < 4; k++) { const a = run.at + k; const b = start + k; if (side < 0) idx.push(a, b, a + 1, a + 1, b, b + 1); else idx.push(a, a + 1, b, a + 1, b + 1, b); }
      run = { len, at: start }; } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  // raised ribs across the kerb; paint has a sheen, the rubber laid over it is dull
  const mat = new THREE.MeshStandardMaterial({ map: t, roughness: rain ? 0.25 : 0.72, color: rain ? 0xaaaaaa : 0xffffff }); mat.customProgramCacheKey = () => 'kerb';
  mat.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${BUMP}`)
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n float shown=max(diffuseColor.r,max(diffuseColor.g,diffuseColor.b)); roughnessFactor*=mix(1.2,.84,smoothstep(.12,.55,shown));')
    .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n { float m2=vMapUv.x*24.; float w3=fwidth(m2); float r3=fract(m2); normal=bump(normal,-vViewPosition,.016*smoothstep(0.,.34,r3)*smoothstep(1.,.4,r3)*(1.-smoothstep(.12,.45,w3))*(1.-smoothstep(.8,.95,vMapUv.y))); }'); };
  const m = new THREE.Mesh(g, mat); m.receiveShadow = true; return m;
}

export function buildWater(land, sky, place, rain) {
  if (land.level < -900) return null;
  const size = place.sea ? 5200 : land.lake.r * 3; const g = new THREE.PlaneGeometry(size, size); g.rotateX(-Math.PI / 2);
  const u = { uTime: { value: 0 }, uSky: { value: sky.texture }, uSun: { value: sky.sun }, uFog: { value: sky.horizon }, uRain: { value: rain }, uDeep: { value: new THREE.Color(place.sea ? 0x0b3a4c : 0x1b3227) }, uBig: { value: place.sea ? 1 : 0.35 }, uMir: { value: null }, uMirM: { value: new THREE.Matrix4() }, uMirOn: { value: 0 } };
  const m = new THREE.ShaderMaterial({ uniforms: u, vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix*vec4(position,1.); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }',
    fragmentShader: `varying vec3 vW; uniform float uTime,uRain,uBig,uMirOn; uniform sampler2D uSky,uMir; uniform mat4 uMirM; uniform vec3 uSun,uFog,uDeep; ${GLSL}
      vec2 slope(vec2 p, float d){ vec2 s=vec2(0.); float a=.45; float f=.16; for(int i=0;i<5;i++){ float fi=float(i); float fade=1.-smoothstep(.12/f,1.1/f,d*.012); vec2 dir=vec2(cos(fi*2.4+.5),sin(fi*2.4+.5)); vec2 q=p*f+dir*uTime*(.12+.1*fi)+fi*13.; float e=.35; float n=vn(q); s+=vec2(vn(q+vec2(e,0.))-n, vn(q+vec2(0.,e))-n)*a*fade; f*=2.35; a*=.82; } return s; }
      void main(){ vec3 v=cameraPosition-vW; float d=length(v); v/=d; vec2 s=slope(vW.xz,d)*(.16+.2*uBig); vec3 n=normalize(vec3(-s.x,1.,-s.y)); vec3 r=reflect(-v,n); r.y=abs(r.y)+.01; r=normalize(r);
        vec2 uv=vec2(atan(r.z,r.x)/6.2831853+.5, asin(r.y)/3.14159265+.5); vec3 sky=min(textureLod(uSky,uv,2.5).rgb,vec3(3.));
        // the banks, buildings and boats, broken up by the same waves; ripples stretch a reflection towards the eye
        if(uMirOn>.5){ vec4 mp=uMirM*vec4(vW,1.); vec2 mu=mp.xy/mp.w*.5+.5+s*vec2(.22,.5)*min(1.,40./d); float in2=smoothstep(0.,.04,mu.x)*smoothstep(1.,.96,mu.x)*smoothstep(0.,.04,mu.y)*smoothstep(1.,.96,mu.y); vec3 mir=vec3(0.); for(int i=-1;i<=1;i++) mir+=min(textureLod(uMir,mu+vec2(0.,float(i)*.006),1.).rgb,vec3(3.))*(i==0?.5:.25); sky=mix(sky,mir,in2); } float fr=.02+.98*pow(1.-max(dot(n,v),0.),5.); fr=min(fr,.72);
        vec3 body=uDeep*(.55+.5*max(uSun.y,0.))*(1.-.4*uRain*.5); body+=vec3(.02,.06,.06)*uBig*(s.x+s.y)*2.;
        vec3 c=mix(body,sky,fr); float spec=pow(max(dot(r,uSun),0.),420.)*14.*(uRain>0.?0.:1.); c+=vec3(1.,.93,.8)*spec; c=mix(c,uFog,1.-exp(-d*d*.00000009)); gl_FragColor=vec4(c,1.); }` });
  const mesh = new THREE.Mesh(g, m); mesh.position.set(place.sea ? 0 : land.lake.x, land.level, place.sea ? land.shore + size / 2 - 30 : land.lake.z); mesh.userData.tick = (t) => { u.uTime.value = t; }; mesh.userData.mirror = u; return mesh;
}
export { fbm, noise };
