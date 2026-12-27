// Small geometry helpers.
import * as THREE from 'three';

export function geometryOf(pos, idx, uv) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// Skins a list of rings (same point count) into one surface. closed joins each ring end to end.
export function skin(rings, { closed = true, caps = true, flip = false } = {}) {
  const pos = []; const idx = []; const uv = []; const m = rings[0].length;
  rings.forEach((r, i) => r.forEach((p, j) => { pos.push(...p); uv.push(i / (rings.length - 1), j / m); }));
  const span = closed ? m : m - 1;
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < span; j++) {
    const a = i * m + j; const b = i * m + (j + 1) % m; const c = a + m; const d = b + m;
    if (flip) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
  }
  if (caps && closed) for (const [ri, dir] of [[0, 1], [rings.length - 1, -1]]) {
    const r = rings[ri]; const base = pos.length / 3; const mid = [0, 1, 2].map((k) => r.reduce((s, p) => s + p[k], 0) / m);
    pos.push(...mid); uv.push(0, 0); r.forEach((p) => { pos.push(...p); uv.push(0, 0); });
    for (let j = 0; j < m; j++) { const a = base + 1 + j; const b = base + 1 + (j + 1) % m; if ((dir > 0) !== flip) idx.push(base, b, a); else idx.push(base, a, b); }
  }
  return geometryOf(pos, idx, uv);
}

// smooth interpolation through keyed rows [x, a, b, ...]
export function keyed(rows, x) {
  let i = 0; while (i < rows.length - 2 && x < rows[i + 1][0]) i++;
  const [p, q] = [rows[i], rows[i + 1]]; const o = rows[Math.max(0, i - 1)]; const r = rows[Math.min(rows.length - 1, i + 2)];
  const t = Math.max(0, Math.min(1, (x - p[0]) / (q[0] - p[0] || 1))); const h = q[0] - p[0];
  return p.slice(1).map((v, k) => {
    const w = q[k + 1]; const m0 = o === p ? (w - v) : ((w - o[k + 1]) / (q[0] - o[0] || 1)) * h; const m1 = r === q ? (w - v) : ((r[k + 1] - v) / (r[0] - p[0] || 1)) * h;
    const lim = (mm) => (Math.sign(mm) !== Math.sign(w - v) ? 0 : Math.sign(mm) * Math.min(Math.abs(mm), 3 * Math.abs(w - v)));
    const [a, b] = [lim(m0), lim(m1)]; return (2 * t ** 3 - 3 * t * t + 1) * v + (t ** 3 - 2 * t * t + t) * a + (3 * t * t - 2 * t ** 3) * w + (t ** 3 - t * t) * b;
  });
}

// a tube along points; the profile is an ellipse, wide along the travel direction for wing-like rods
export function rod(points, a, b = a, sides = 10, smooth = false) {
  const V = points.map((p) => new THREE.Vector3(...p));
  const curve = smooth ? new THREE.CatmullRomCurve3(V) : null; const count = smooth ? points.length * 6 : points.length;
  const rings = []; let last = null;
  for (let i = 0; i < count; i++) {
    const p = curve ? curve.getPoint(i / (count - 1)) : V[i];
    const dir = curve ? curve.getTangent(i / (count - 1)) : V[Math.min(i + 1, count - 1)].clone().sub(V[Math.max(0, i - 1)]).normalize();
    const flat = last ? last.clone().addScaledVector(dir, -dir.dot(last)) : new THREE.Vector3(1, 0, 0).addScaledVector(dir, -dir.x);
    if (flat.length() < 0.2) flat.set(0, 0, 1).addScaledVector(dir, -dir.z); flat.normalize(); last = flat;
    const up = new THREE.Vector3().crossVectors(dir, flat);
    rings.push(Array.from({ length: sides }, (_, j) => { const t = (j / sides) * Math.PI * 2; return [0, 1, 2].map((k) => p.getComponent(k) + flat.getComponent(k) * Math.cos(t) * a + up.getComponent(k) * Math.sin(t) * b); }));
  }
  return skin(rings);
}

export function merge(list) {
  const parts = list.map((g) => (g.index ? g : g.clone().setIndex([...Array(g.attributes.position.count).keys()])));
  const v = parts.reduce((s, g) => s + g.attributes.position.count, 0); const t = parts.reduce((s, g) => s + g.index.count, 0);
  const pos = new Float32Array(v * 3); const nor = new Float32Array(v * 3); const uv = new Float32Array(v * 2); const idx = new Uint32Array(t);
  let a = 0; let b = 0;
  for (const g of parts) {
    pos.set(g.attributes.position.array, a * 3); nor.set(g.attributes.normal.array, a * 3); if (g.attributes.uv) uv.set(g.attributes.uv.array, a * 2);
    for (let i = 0; i < g.index.count; i++) idx[b + i] = g.index.array[i] + a;
    a += g.attributes.position.count; b += g.index.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); out.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}
export const mirror = (g) => { const m = g.clone(); m.scale(1, 1, -1); const i = m.index.array; for (let k = 0; k < i.length; k += 3) [i[k], i[k + 1]] = [i[k + 1], i[k]]; m.computeVertexNormals(); return m; };
export const both = (g) => [g, mirror(g)];
