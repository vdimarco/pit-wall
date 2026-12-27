// The car, in metres. +x is forward, +y up, +z the car's right. Front axle at x 1.8, rear at -1.8.
// Parts and wing settings change the shape, so the garage and the replay show what you built.
import * as THREE from 'three';
import { skin, keyed, rod, merge, both, geometryOf } from './mesh.js';

const TAU = Math.PI * 2;
export const RADIUS = 0.36;

// a rounded box ring in the y-z plane; e near 2 is an ellipse, higher is squarer
function ring(x, zc, half, lo, hi, { e = 2.6, under = 1, count = 44, lean = 0 } = {}) {
  const mid = (lo + hi) / 2; const h = (hi - lo) / 2;
  return Array.from({ length: count }, (_, j) => {
    const t = (j / count) * TAU; const c = Math.cos(t); const s = Math.sin(t);
    const zz = Math.sign(c) * Math.abs(c) ** (2 / e); const yy = Math.sign(s) * Math.abs(s) ** (2 / e);
    const pinch = yy < 0 ? 1 - (1 - under) * Math.min(1, -yy * 1.15) : 1; // the undercut
    return [x, mid + yy * h, zc + zz * half * pinch + yy * lean];
  });
}
const steps = (from, to, count) => Array.from({ length: count + 1 }, (_, i) => from + ((to - from) * i) / count);

function tub() {
  // x, half width, bottom, top
  const rows = [[3.06, 0.05, 0.215, 0.262], [2.98, 0.1, 0.19, 0.3], [2.6, 0.135, 0.2, 0.385], [2.1, 0.165, 0.235, 0.475], [1.8, 0.185, 0.245, 0.52], [1.2, 0.235, 0.22, 0.585], [0.75, 0.3, 0.13, 0.632], [0.3, 0.345, 0.08, 0.66], [-0.3, 0.36, 0.07, 0.69], [-0.7, 0.33, 0.07, 0.7], [-1.3, 0.22, 0.08, 0.56], [-1.9, 0.12, 0.12, 0.42], [-2.2, 0.07, 0.2, 0.36]];
  return skin(steps(3.06, -2.2, 92).map((x) => {
    const [w, lo, hi] = keyed(rows, x);
    const r = ring(x, 0, w, lo, hi, { e: x > 1 ? 3.2 : 3.6, count: 48 });
    // the cockpit opening
    const inside = Math.min(1, Math.max(0, (0.52 - x) / 0.05)) * Math.min(1, Math.max(0, (x + 0.52) / 0.05));
    if (inside > 0) for (const p of r) if (p[1] > (lo + hi) / 2) { const edge = 0.245 - Math.max(0, x - 0.1) * 0.22; if (Math.abs(p[2]) < edge) p[1] = Math.min(p[1], hi - 0.3 * inside * Math.min(1, (edge - Math.abs(p[2])) / 0.03)); }
    return r;
  }));
}

function spine() { // roll hoop, airbox and engine cover
  const rows = [[-0.42, 0.075, 0.7, 0.9], [-0.5, 0.115, 0.62, 0.965], [-0.7, 0.13, 0.55, 0.975], [-1.0, 0.13, 0.45, 0.9], [-1.4, 0.1, 0.35, 0.755], [-1.8, 0.065, 0.3, 0.6], [-2.15, 0.035, 0.28, 0.47]];
  return skin(steps(-0.42, -2.15, 30).map((x) => { const [w, lo, hi] = keyed(rows, x); return ring(x, 0, w, lo, hi, { e: 2.3, count: 32 }); }));
}

function fin() {
  const top = [[-0.75, 0.972], [-1.1, 0.93], [-1.5, 0.87], [-1.95, 0.82], [-2.02, 0.79]]; const g = [];
  const rings = steps(-0.75, -2.02, 24).map((x) => { const hi = keyed(top, x)[0]; const lo = 0.5; const w = 0.007; return [[x, lo, -w], [x, lo, w], [x, hi, w], [x, hi, -w]]; });
  g.push(skin(rings)); return g;
}

function pod(engine) { // right side; the left is its mirror
  const big = { kestrel: 0, aurora: -0.03, tornado: 0.045 }[engine] ?? 0;
  // x, centre z, half width, bottom, top, undercut
  const rows = [[0.62, 0.5, 0.2, 0.36, 0.635, 0.95], [0.5, 0.5, 0.245 + big, 0.27, 0.655, 0.72], [0.2, 0.5, 0.27 + big, 0.13, 0.66, 0.5], [-0.3, 0.47, 0.285 + big, 0.08, 0.63, 0.5], [-0.8, 0.39, 0.27 + big, 0.07, 0.55, 0.66], [-1.25, 0.27, 0.2, 0.07, 0.43, 0.85], [-1.62, 0.15, 0.11, 0.08, 0.32, 1]];
  return skin(steps(0.62, -1.62, 44).map((x) => { const [zc, w, lo, hi, un] = keyed(rows, x); return ring(x, zc, w, lo, hi, { e: 3, under: un, count: 36, lean: -0.03 }); }));
}
function podInlet(engine) {
  const big = { kestrel: 0, aurora: -0.03, tornado: 0.045 }[engine] ?? 0;
  return skin([ring(0.632, 0.51, 0.165 + big * 0.5, 0.42, 0.605, { e: 3.4, count: 40 }), ring(0.45, 0.5, 0.12, 0.44, 0.58, { e: 3, count: 40 })]);
}

function floor() {
  const half = [[1.0, 0.36], [0.85, 0.62], [0.55, 0.735], [0, 0.76], [-0.8, 0.755], [-1.2, 0.7], [-1.42, 0.5], [-1.75, 0.47]];
  const g = [skin(steps(1.0, -1.75, 34).map((x) => { const w = keyed(half, x)[0]; const y = 0.05 + Math.max(0, x - 0.55) * 0.2; const k = 0.022;
    return [[x, y, -w], [x, y, w], [x, y + k, w], [x, y + k, -w]]; }))];
  // the raised edge and its small cuts
  for (const s of [-1, 1]) {
    g.push(skin(steps(0.7, -1.2, 40).map((x) => { const w = keyed(half, x)[0] * s; const y = 0.06 + 0.055 * Math.sin(Math.min(1, (0.7 - x) / 0.3) * Math.PI / 2) * (0.8 + 0.2 * Math.cos(x * 9)); return [[x, 0.055, w], [x, y, w + 0.03 * s], [x, y + 0.012, w + 0.024 * s], [x, 0.075, w - 0.03 * s]]; }), { flip: s < 0 }));
    for (let i = 0; i < 4; i++) g.push(skin(steps(0.86 - i * 0.05, 0.3, 10).map((x) => { const t = (0.86 - x) / 0.56; const z = s * (0.4 + i * 0.075 + t * t * 0.09); const hi = 0.075 + 0.085 * Math.sin(Math.min(1, t * 1.3) * 1.57) * (1 - i * 0.1); return [[x, 0.05, z - 0.004], [x, 0.05, z + 0.004], [x, hi, z + 0.004], [x, hi, z - 0.004]]; })));
  }
  // diffuser
  g.push(skin(steps(-1.45, -2.2, 12).map((x) => { const t = (-1.45 - x) / 0.75; const y = 0.055 + 0.25 * t ** 1.4; const w = 0.5 + 0.02 * t; return [[x, y, -w], [x, y, w], [x, y + 0.012, w], [x, y + 0.012, -w]]; })));
  for (const z of [-0.5, -0.3, -0.12, 0.12, 0.3, 0.5]) g.push(skin(steps(-1.5, -2.2, 8).map((x) => { const t = (-1.5 - x) / 0.7; const y = 0.06 + 0.25 * t ** 1.4; return [[x, 0.05, z - 0.004], [x, 0.05, z + 0.004], [x, y, z + 0.004], [x, y, z - 0.004]]; })));
  return g;
}

// one wing blade: chord, thickness and angle along the span; path(t) gives the leading edge
function blade(path, chord, angle, thick = 0.1, spans = 40) {
  const profile = []; const N = 6;
  for (let i = 0; i <= N; i++) { const c = (1 - Math.cos((i / N) * Math.PI)) / 2; profile.push([c, 1]); }
  for (let i = N - 1; i > 0; i--) { const c = (1 - Math.cos((i / N) * Math.PI)) / 2; profile.push([c, -1]); }
  return skin(steps(0, 1, spans).map((t) => {
    const [x, y, z] = path(t); const c = typeof chord === 'function' ? chord(t) : chord; const a = typeof angle === 'function' ? angle(t) : angle;
    return profile.map(([u, side]) => {
      const camber = -0.09 * 4 * u * (1 - u); const th = thick * 5 * (0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u ** 3 - 0.1036 * u ** 4);
      const px = -u * c; const py = (camber + side * th * 0.5) * c;
      return [x + px * Math.cos(a) - py * Math.sin(a) * -1, y - px * Math.sin(a) + py * Math.cos(a), z];
    });
  }), { flip: true });
}

function plate(points, z, k = 0.006) { // a thin upright panel from x-y points
  const s = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth: k * 2, bevelEnabled: false, curveSegments: 8 }); g.translate(0, 0, z - k); return g;
}

function frontWing(level) {
  const paint = []; const carbon = []; const steep = (level - 6) * 0.018;
  const span = 0.94;
  for (let i = 0; i < 4; i++) {
    const path = (t) => { const z = (t * 2 - 1) * span; const r = Math.abs(z) / span; const mid = Math.exp(-((z / 0.24) ** 2));
      return [2.98 - i * 0.105 - r * r * 0.3 - (i ? 0 : 0), 0.085 + i * (0.035 + steep * 0.4) * (0.35 + 0.65 * Math.min(1, r * 1.6)) * (1 - 0.25 * r) + mid * 0.045 + (i === 0 ? 0 : 0.008), z]; };
    const g = blade(path, (t) => 0.155 - 0.015 * i + 0.02 * Math.sin(t * Math.PI), (t) => (0.03 + i * (0.12 + steep)) * (0.45 + 0.55 * Math.min(1, Math.abs(t * 2 - 1) * 1.8)), 0.09, 34);
    (i >= 2 ? paint : carbon).push(g);
  }
  for (const s of [-1, 1]) paint.push(skin(steps(0, 1, 14).map((t) => { const x = 2.74 - t * 0.52; const lo = 0.055 + 0.01 * t; const hi = 0.1 + 0.2 * Math.sin(Math.min(1, t * 1.25) * Math.PI / 2); const z = s * (span + 0.006 + 0.035 * t); const k = 0.006;
    return [[x, lo, z - k], [x, lo, z + k], [x, hi, z + k + s * 0.02 * t], [x, hi, z - k + s * 0.02 * t]]; })));
  for (const s of [-1, 1]) carbon.push(rod([[2.86, 0.23, s * 0.085], [2.84, 0.12, s * 0.1]], 0.05, 0.008));
  return { paint, carbon };
}

function rearWing(level, aero) {
  const paint = []; const carbon = []; const up = (level - 6) * 0.022; const deep = { needle: 0.82, blade: 1, anvil: 1.18 }[aero] ?? 1;
  const w = 0.5; const y0 = 0.865;
  const curve = (t) => { const z = (t * 2 - 1); const e = Math.max(0, Math.abs(z) - 0.82) / 0.18; return { z: z * w, drop: e * e * 0.055 }; };
  carbon.push(blade((t) => { const c = curve(t); return [-2.02, y0 - c.drop - 0.012 * Math.cos((t * 2 - 1) * 1.5), c.z]; }, 0.21 * deep, 0.12 + up, 0.11, 26));
  // the flap turns about its own rear edge, so it can open on the straights
  const flap = blade((t) => { const c = curve(t); return [0, -c.drop, c.z * 0.985]; }, 0.145 * deep, 0.52 + up * 1.4, 0.09, 26);
  flap.translate(0, 0, 0);
  const plateShape = [[-1.93, 0.42], [-1.9, 0.62], [-1.93, 0.84], [-2.0, 0.925], [-2.38, 0.955], [-2.4, 0.7], [-2.33, 0.45], [-2.2, 0.4]];
  for (const s of [-1, 1]) paint.push(plate(plateShape, s * (w + 0.006), 0.007));
  for (const s of [-1, 1]) carbon.push(rod([[-2.1, 0.32, s * 0.05], [-2.12, 0.6, s * 0.055], [-2.1, 0.86, s * 0.055]], 0.05, 0.009));
  carbon.push(blade((t) => [-1.98, 0.42, (t * 2 - 1) * w], 0.13, 0.2, 0.1, 12), blade((t) => [-2.08, 0.475, (t * 2 - 1) * w], 0.1, 0.45, 0.1, 12));
  return { paint, carbon, flap, hinge: [-2.02 - 0.185 * deep, y0 + 0.03 + up * 0.25, 0] };
}

function suspension() {
  const g = [];
  for (const s of [-1, 1]) {
    const f = [1.8, 0.36, s * 0.76]; const r = [-1.8, 0.36, s * 0.7]; // hub ends
    for (const [a, b] of [[[1.98, 0.475, s * 0.15], [f[0], 0.5, f[2]]], [[1.45, 0.52, s * 0.2], [f[0], 0.5, f[2]]], [[2.02, 0.29, s * 0.16], [f[0], 0.24, f[2]]], [[1.42, 0.27, s * 0.22], [f[0], 0.24, f[2]]], [[1.66, 0.5, s * 0.18], [f[0] - 0.02, 0.28, f[2]]], [[1.92, 0.43, s * 0.16], [f[0] + 0.12, 0.45, f[2]]],
      [[-1.42, 0.47, s * 0.14], [r[0], 0.5, r[2]]], [[-1.98, 0.42, s * 0.09], [r[0], 0.5, r[2]]], [[-1.4, 0.2, s * 0.16], [r[0], 0.23, r[2]]], [[-2.0, 0.24, s * 0.09], [r[0], 0.23, r[2]]], [[-1.55, 0.44, s * 0.14], [r[0] + 0.03, 0.27, r[2]]], [[-1.8, 0.33, s * 0.08], [r[0], 0.36, r[2]]]]) g.push(rod([a, b], 0.03, 0.009, 8));
    g.push(rod([[0.42, 0.67, s * 0.33], [0.46, 0.74, s * 0.55]], 0.018, 0.006)); // mirror stalk
  }
  return g;
}

function wheel(width) { // axis along z, outer face at +z
  const h = width / 2; const R = RADIUS;
  const profile = [[0.232, -h * 0.9], [0.245, -h * 0.98], [0.29, -h], [0.328, -h * 0.965], [0.348, -h * 0.88], [0.3575, -h * 0.74], [R, -h * 0.5], [R + 0.0005, 0], [R, h * 0.5], [0.3575, h * 0.74], [0.348, h * 0.88], [0.328, h * 0.965], [0.29, h], [0.245, h * 0.98], [0.232, h * 0.9]];
  const turn = (rows, seg = 56) => skin(rows.map(([r, z]) => Array.from({ length: seg }, (_, j) => { const t = (j / seg) * TAU; return [Math.cos(t) * r, Math.sin(t) * r, z]; })), { caps: false, flip: false });
  const tyre = turn(profile); { const p = tyre.attributes.position; const uv = tyre.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, 0.5 + p.getX(i) / (2 * R + 0.02), 0.5 + p.getY(i) / (2 * R + 0.02)); }
  const rim = turn([[0.232, h * 0.9], [0.226, h * 0.74], [0.205, h * 0.7], [0.12, h * 0.8], [0.07, h * 0.84], [0.045, h * 0.98], [0.001, h * 1.0]]); { const p = rim.attributes.position; const uv = rim.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, 0.5 + p.getX(i) / 0.47, 0.5 + p.getY(i) / 0.47); }
  const back = turn([[0.001, -h * 0.6], [0.2, -h * 0.65], [0.232, -h * 0.9]]);
  return { tyre, rim, back };
}

// ---- paint ----
export const BRANDS = ['KESTREL', 'AURORA', 'NORDVIK', 'HALCYON', 'TORQ', 'MERIDIAN'];
const shade = (hex, f) => { const c = new THREE.Color(hex); const h = {}; c.getHSL(h); c.setHSL(h.h, h.s, Math.max(0, Math.min(1, h.l * f))); return `#${c.getHexString()}`; };
const bright = (hex) => { const c = new THREE.Color(hex); return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; };

// Two flat pictures, the side and the top, projected onto the body. 1 m is 170 px.
function livery(color, number) {
  const PX = 170; const W = Math.round(5.8 * PX); const make = (h) => { const c = document.createElement('canvas'); c.width = W * 2; c.height = h * 2; const g = c.getContext('2d'); g.scale(2, 2); return [c, g]; };
  const X = (x) => (3.2 - x) * PX; // nose at the left
  const dark = '#0c0d10'; const light = bright(color) > 0.45; const ink = light ? '#0c0d10' : '#f4f5f7'; const second = light ? '#15171c' : '#f1f2f4';
  const plain = (g, s, x, y, size, fill, skew = -0.18, align = 'center') => { g.save(); g.translate(x, y); g.transform(1, 0, skew, 1, 0, 0); g.font = `800 ${size}px "Saira Condensed", "Arial Narrow", Arial, sans-serif`; g.textAlign = align; g.textBaseline = 'middle'; g.fillStyle = fill; g.fillText(s, 0, 0); g.restore(); };
  const Y = (y) => (1.08 - y) * PX;
  const paintSide = (flip) => {
  const [side, s] = make(1.1 * PX);
  const text = (g, str, x, y, ...rest) => { if (!flip) return plain(g, str, x, y, ...rest); g.save(); g.translate(x, y); g.scale(-1, 1); plain(g, str, 0, 0, ...rest); g.restore(); };
  s.fillStyle = color; s.fillRect(0, 0, W, 1.1 * PX);
  // dark lower body with a rising edge, and a thin line above it
  const sweep = (off) => { s.beginPath(); s.moveTo(X(3.2), Y(0.235 + off)); s.bezierCurveTo(X(2), Y(0.27 + off), X(1.2), Y(0.36 + off), X(0.6), Y(0.4 + off)); s.bezierCurveTo(X(0.1), Y(0.42 + off), X(-0.4), Y(0.2 + off), X(-1.0), Y(0.2 + off)); s.bezierCurveTo(X(-1.5), Y(0.2 + off), X(-1.9), Y(0.36 + off), X(-2.6), Y(0.6 + off)); s.lineTo(X(-2.6), Y(0)); s.lineTo(X(3.2), Y(0)); s.closePath(); };
  sweep(0.018); s.fillStyle = second; s.fill(); sweep(0); s.fillStyle = dark; s.fill();
  // engine cover slash
  s.beginPath(); s.moveTo(X(-0.95), Y(1.05)); s.lineTo(X(-1.2), Y(1.05)); s.lineTo(X(-1.75), Y(0.3)); s.lineTo(X(-1.5), Y(0.3)); s.closePath(); s.fillStyle = second; s.fill();
  s.beginPath(); s.moveTo(X(-1.24), Y(1.05)); s.lineTo(X(-2.6), Y(1.05)); s.lineTo(X(-2.6), Y(0.3)); s.lineTo(X(-1.79), Y(0.3)); s.closePath(); s.fillStyle = shade(color, 0.72); s.fill();
  text(s, BRANDS[0], X(-0.3), Y(0.425), 27, ink); text(s, BRANDS[2], X(-0.98), Y(0.745), 19, ink); text(s, BRANDS[4], X(1.45), Y(0.475), 17, ink); text(s, String(number), X(-1.72), Y(0.7), 38, ink); text(s, BRANDS[3], X(-0.2), Y(0.235), 15, '#d9dbe0');
  return side; };
  const [top, t] = make(2.1 * PX); const Z = (z) => (z + 1.05) * PX;
  t.fillStyle = color; t.fillRect(0, 0, W, 2.1 * PX);
  t.fillStyle = second; t.beginPath(); t.moveTo(X(3.2), Z(-0.03)); t.lineTo(X(0.8), Z(-0.13)); t.lineTo(X(0.8), Z(0.13)); t.lineTo(X(3.2), Z(0.03)); t.closePath(); t.fill();
  t.save(); t.translate(X(1.95), Z(0)); t.scale(-1, 1); t.rotate(-Math.PI / 2); plain(t, String(number), 0, 0, 38, light ? '#f4f5f7' : '#0c0d10', 0); t.restore();
  for (const z of [-0.45, 0.45]) { t.save(); t.translate(X(-0.1), Z(z)); t.scale(z > 0 ? -1 : 1, z > 0 ? 1 : -1); plain(t, BRANDS[1], 0, 0, 26, ink); t.restore(); }
  const tex = (c) => { const x = new THREE.CanvasTexture(c); x.colorSpace = THREE.SRGBColorSpace; x.anisotropy = 8; return x; };
  return { left: tex(paintSide(false)), right: tex(paintSide(true)), top: tex(top) };
}

function wheelArt(ring, blur) { // sidewall and cover pictures; blur is the same thing spinning
  const S = 512; const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'); const k = S / (2 * RADIUS + 0.02); const mid = S / 2;
  g.fillStyle = '#131315'; g.fillRect(0, 0, S, S);
  g.strokeStyle = ring; g.lineWidth = 0.009 * k; g.globalAlpha = blur ? 0.85 : 1;
  if (blur) { g.beginPath(); g.arc(mid, mid, 0.318 * k, 0, TAU); g.stroke(); g.globalAlpha = 0.2; g.lineWidth = 0.034 * k; g.beginPath(); g.arc(mid, mid, 0.288 * k, 0, TAU); g.stroke(); } else {
    for (const a of [0.12, 0.12 + Math.PI]) { g.beginPath(); g.arc(mid, mid, 0.318 * k, a + 0.42, a + Math.PI - 0.42); g.stroke(); }
    g.font = `800 ${0.042 * k}px Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = ring;
    for (const base of [0, Math.PI]) [...'ORBITAL'].forEach((ch, i) => { g.save(); g.translate(mid, mid); g.rotate(base + (i - 3) * 0.135 + 0.12 - Math.PI / 2 + Math.PI / 2); g.fillText(ch, 0, -0.302 * k); g.restore(); });
  }
  const r = document.createElement('canvas'); r.width = r.height = S; const q = r.getContext('2d'); const u = S / 0.47;
  q.fillStyle = '#17181b'; q.fillRect(0, 0, S, S); q.translate(mid, mid);
  if (blur) { const gr = q.createRadialGradient(0, 0, 0.03 * u, 0, 0, 0.23 * u); [[0, '#4a4c52'], [0.15, '#1d1e22'], [0.5, '#26272b'], [0.8, '#1b1c1f'], [0.93, '#3a3b40'], [1, '#131416']].forEach(([a, b]) => gr.addColorStop(a, b)); q.fillStyle = gr; q.beginPath(); q.arc(0, 0, 0.235 * u, 0, TAU); q.fill(); } else {
    for (let i = 0; i < 10; i++) { q.save(); q.rotate((i / 10) * TAU); q.fillStyle = '#0b0b0d'; q.beginPath(); q.moveTo(0.06 * u, -0.012 * u); q.lineTo(0.195 * u, -0.045 * u); q.lineTo(0.2 * u, 0.03 * u); q.closePath(); q.fill(); q.strokeStyle = '#3c3e44'; q.lineWidth = 2; q.stroke(); q.restore(); }
    q.strokeStyle = '#4b4d53'; q.lineWidth = 0.008 * u; q.beginPath(); q.arc(0, 0, 0.215 * u, 0, TAU); q.stroke();
  }
  q.fillStyle = '#9a7a3a'; q.beginPath(); q.arc(0, 0, 0.026 * u, 0, TAU); q.fill();
  return [c, r].map((x) => { const t = new THREE.CanvasTexture(x); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; });
}

// projects the side and top pictures by the direction each surface faces
function paintMaterial(art) {
  const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 0.6 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uLeft = { value: art.left }; s.uniforms.uRight = { value: art.right }; s.uniforms.uTop = { value: art.top };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vBody; varying vec3 vFace;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvBody = position; vFace = normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uLeft, uRight, uTop; varying vec3 vBody; varying vec3 vFace;').replace('#include <map_fragment>', `
      vec2 su = vec2((3.2 - vBody.x) / 5.8, 1.0 - (1.08 - vBody.y) / 1.1);
      if (abs(vBody.z) < 0.4 && vBody.x < 0.35 && vBody.x > -1.35 && vBody.y < 0.64) su.y = 1.0 - (1.08 - 0.645) / 1.1;
      vec3 sideC = vBody.z > 0.0 ? texture2D(uRight, su).rgb : texture2D(uLeft, su).rgb; vec3 topC = texture2D(uTop, vec2((3.2 - vBody.x) / 5.8, 1.0 - (vBody.z + 1.05) / 2.1)).rgb;
      diffuseColor.rgb *= mix(sideC, topC, smoothstep(0.62, 0.72, abs(normalize(vFace).y)));
      if (abs(vBody.z) < 0.262 && vBody.x < 0.52 && vBody.x > -0.52 && vBody.y < 0.655 && vBody.y > 0.3) diffuseColor.rgb = vec3(0.012);`);
  };
  return m;
}

export function paintOf(color, number) { const art = livery(color, number); return { material: paintMaterial(art), dispose() { for (const t of [art.left, art.right, art.top]) t.dispose(); } }; }

export function buildCar({ car, setup, color, number = 27, ring: band = '#ff4d4d' }) {
  const root = new THREE.Group(); const body = new THREE.Group(); root.add(body);
  const art = livery(color, number); const paint = paintMaterial(art);
  const carbon = new THREE.MeshPhysicalMaterial({ color: 0x0b0c0e, roughness: 0.55, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.35, specularIntensity: 0.6 });
  const matte = new THREE.MeshStandardMaterial({ color: 0x08080a, roughness: 0.9 });
  const add = (geos, mat) => { const m = new THREE.Mesh(merge(geos), mat); m.castShadow = m.receiveShadow = true; body.add(m); return m; };
  const fw = frontWing(setup.fwing); const rw = rearWing(setup.rwing, car.aero);
  add([tub(), spine(), ...fin(), ...both(pod(car.engine)), ...fw.paint, ...rw.paint, ...both(skin(steps(0, 1, 8).map((t) => ring(0.52 - t * 0.12, 0.6, 0.085 * Math.sin(0.5 + t * 1.6), 0.74 - 0.035 * Math.sin(0.5 + t * 1.6), 0.76 + 0.03 * Math.sin(0.5 + t * 1.6), { count: 20 }))))], paint);
  add([...floor(), ...fw.carbon, ...rw.carbon, ...suspension(), rod([[0.68, 0.61, 0], [0.55, 0.77, 0], [0.42, 0.855, 0]], 0.03, 0.014, 12, true), rod([[-0.5, 0.7, -0.29], [-0.32, 0.815, -0.285], [0.05, 0.86, -0.235], [0.33, 0.868, -0.12], [0.43, 0.868, 0], [0.33, 0.868, 0.12], [0.05, 0.86, 0.235], [-0.32, 0.815, 0.285], [-0.5, 0.7, 0.29]], 0.028, 0.026, 14, true)], carbon);
  add([...both(podInlet(car.engine)), skin([ring(-0.41, 0, 0.055, 0.775, 0.885, { count: 24 }), ring(-0.5, 0, 0.04, 0.79, 0.87, { count: 24 })])], matte);
  // seat, headrest and driver
  add([skin(steps(-0.24, -0.5, 6).map((x) => ring(x, 0, 0.19, 0.56, 0.735, { count: 24 })))], matte);
  const suit = new THREE.MeshStandardMaterial({ color: shade(color, 0.6), roughness: 0.85 });
  add([skin(steps(0.2, -0.25, 8).map((x) => ring(x, 0, 0.17 + 0.03 * Math.sin((0.2 - x) * 5), 0.38, 0.53 + 0.05 * (0.2 - x), { count: 24 })))], suit);
  const helm = new THREE.SphereGeometry(0.135, 28, 20); helm.scale(1.12, 1.02, 0.94); helm.translate(-0.08, 0.7, 0);
  const helmet = new THREE.Mesh(helm, new THREE.MeshPhysicalMaterial({ color: bright(color) > 0.45 ? 0x1b2a4a : 0xf0f0ee, roughness: 0.25, clearcoat: 1 })); helmet.castShadow = true; body.add(helmet);
  helmet.material.onBeforeCompile = (q) => { q.uniforms.uTeam = { value: new THREE.Color(color) }; q.vertexShader = q.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vHel;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvHel = position;'); q.fragmentShader = q.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vHel; uniform vec3 uTeam;').replace('#include <map_fragment>', '#include <map_fragment>\n float hz=abs(vHel.z); diffuseColor.rgb=mix(diffuseColor.rgb,uTeam,smoothstep(.034,.030,hz)); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.02),smoothstep(.040,.043,hz)*smoothstep(.055,.052,hz)); diffuseColor.rgb=mix(diffuseColor.rgb,uTeam,smoothstep(.085,.09,hz));'); };
  const glasses = [];
  for (const side of [-1, 1]) { const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.125, 0.05), new THREE.MeshStandardMaterial({ color: 0xaab4bc, metalness: 1, roughness: 0.06 })); glass.rotation.y = -Math.PI / 2; glass.position.set(0.385, 0.775, side * 0.545); { const uv = glass.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, (side > 0 ? 0.5 : 1) - uv.getX(i) * 0.5); } glasses.push(glass); body.add(glass); }
  const vis = new THREE.SphereGeometry(0.139, 30, 8, Math.PI - 1.15, 2.3, 1.22, 0.42); vis.scale(1.12, 1.02, 0.94); vis.translate(-0.08, 0.7, 0);
  body.add(new THREE.Mesh(vis, new THREE.MeshPhysicalMaterial({ color: 0x0a0a0c, roughness: 0.08, metalness: 0.6, clearcoat: 1 })));
  add([skin([ring(-0.55, 0, 0.03, 0.98, 1.0, { count: 12 }), ring(-0.62, 0, 0.035, 0.97, 1.0, { count: 12 })]), skin(steps(-0.53, -0.67, 4).map((x) => ring(x, 0, 0.095, 1.005, 1.04, { count: 20 })))], new THREE.MeshStandardMaterial({ color: 0xd8ff2e, roughness: 0.5 }));
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.1, 0.06), new THREE.MeshBasicMaterial({ color: 0x3a0508 })); lamp.position.set(-2.2, 0.34, 0); body.add(lamp);
  const flap = new THREE.Mesh(rw.flap, paint); flap.position.set(...rw.hinge); flap.castShadow = true; body.add(flap);

  const [still, cover] = wheelArt(band, false); const [spun, coverSpun] = wheelArt(band, true); const wheels = [];
  for (const [x, z, w] of [[1.8, 0.82, 0.305], [1.8, -0.82, 0.305], [-1.8, 0.775, 0.405], [-1.8, -0.775, 0.405]]) {
    const parts = wheel(w); const hub = new THREE.Group(); const spin = new THREE.Group(); hub.position.set(x, RADIUS, z); hub.add(spin);
    const rubber = new THREE.MeshStandardMaterial({ map: still, roughness: 0.88 }); rubber.onBeforeCompile = (q) => { q.vertexShader = q.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vTy; varying float vWall;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvTy = position; vWall = abs(normal.z);'); q.fragmentShader = q.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vTy; varying float vWall;').replace('#include <map_fragment>', 'vec2 tu = vec2(vTy.z < 0. ? -vTy.x : vTy.x, vTy.y) / ' + (2 * RADIUS + 0.02).toFixed(4) + ' + .5; vec3 wallc = texture2D(map, tu).rgb; diffuseColor.rgb = mix(vec3(.0085), wallc, smoothstep(.35, .7, vWall) * step(length(vTy.xy), ' + (RADIUS - 0.012).toFixed(4) + '));'); }; const disc = new THREE.MeshStandardMaterial({ map: cover, roughness: 0.45, metalness: 0.35 });
    for (const [g, m] of [[parts.tyre, rubber], [parts.rim, disc], [parts.back, matte]]) { m.side = THREE.DoubleSide; const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = true; spin.add(o); }
    root.add(hub); wheels.push({ hub, spin, rubber, disc, front: x > 0, side: Math.sign(z) });
  }
  let turned = 0; let fast = null;
  return {
    glasses, root, body, flap, lamp, wheels, paint,
    // metres rolled, steering in radians, wing open 0..1, metres per second
    pose({ rolled = 0, steer = 0, open = 0, speed = 0, roll = 0, pitch = 0, heave = 0, rain = false, time = 0 }) {
      turned = -rolled / RADIUS;
      for (const w of wheels) { w.spin.rotation.z = turned * w.side; w.hub.rotation.y = (w.front ? steer : 0) + (w.side < 0 ? Math.PI : 0); }
      const blur = speed > 14; if (blur !== fast) { fast = blur; for (const w of wheels) { w.rubber.map = blur ? spun : still; w.disc.map = blur ? coverSpun : cover; } }
      flap.rotation.z = open * 0.5; body.rotation.set(roll, 0, pitch); body.position.y = heave;
      lamp.material.color.setHex(rain && Math.floor(time * 4) % 2 === 0 ? 0xff2020 : 0x3a0508).multiplyScalar(rain ? 6 : 1);
    },
    dispose() { root.traverse((o) => { o.geometry?.dispose(); if (o.material) o.material.dispose(); }); for (const t of [still, cover, spun, coverSpun, art.left, art.right, art.top]) t.dispose(); },
  };
}
