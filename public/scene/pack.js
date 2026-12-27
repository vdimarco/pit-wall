// The rest of the field: every other car on track, drawn together. The nearest rivals are full models.
import * as THREE from 'three';
import { buildCar, paintOf } from './car.js';

export function buildPack(most) {
  const model = buildCar({ car: { engine: 'aurora', aero: 'blade' }, setup: { fwing: 6, rwing: 6 }, color: '#ffffff', number: '', ring: '#ffd23f' });
  model.pose({ speed: 80 }); model.root.updateMatrixWorld(true);
  const groups = { paint: [], rest: [] };
  model.root.traverse((o) => { if (!o.isMesh) return; const m = o.material; const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(o.matrixWorld); const n = g.attributes.position.count; const c = m.color.clone(); if (m.map) c.setRGB(0.011, 0.011, 0.012); const tint = new Float32Array(n * 3); for (let i = 0; i < n; i++) { tint[i * 3] = c.r; tint[i * 3 + 1] = c.g; tint[i * 3 + 2] = c.b; } groups[m === model.paint ? 'paint' : 'rest'].push({ g, tint, n }); });
  const join = (list) => { const n = list.reduce((s, q) => s + q.n, 0); const out = new THREE.BufferGeometry(); const p = new Float32Array(n * 3); const r = new Float32Array(n * 3); const t = new Float32Array(n * 3); let a = 0; for (const q of list) { p.set(q.g.attributes.position.array, a); r.set(q.g.attributes.normal.array, a); t.set(q.tint, a); a += q.n * 3; q.g.dispose(); } out.setAttribute('position', new THREE.BufferAttribute(p, 3)); out.setAttribute('normal', new THREE.BufferAttribute(r, 3)); out.setAttribute('color', new THREE.BufferAttribute(t, 3)); return out; };
  const art = paintOf('#ffffff', '');
  const make = (g, m) => { const o = new THREE.InstancedMesh(g, m, most); o.castShadow = o.receiveShadow = true; o.frustumCulled = false; o.count = 0; o.instanceMatrix.setUsage(THREE.DynamicDrawUsage); return o; };
  const paint = make(join(groups.paint), art.material); const rest = make(join(groups.rest), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, side: THREE.DoubleSide }));
  paint.geometry.deleteAttribute('color'); model.dispose();
  const root = new THREE.Group(); root.add(paint, rest); const tint = new THREE.Color();
  return { root, paint, rest, triangles: (paint.geometry.attributes.position.count + rest.geometry.attributes.position.count) / 3,
    // list of { matrix, color }
    put(list) { list.slice(0, most).forEach((q, i) => { paint.setMatrixAt(i, q.matrix); rest.setMatrixAt(i, q.matrix); paint.setColorAt(i, tint.set(q.color)); }); paint.count = rest.count = Math.min(most, list.length); paint.instanceMatrix.needsUpdate = rest.instanceMatrix.needsUpdate = true; if (paint.instanceColor) paint.instanceColor.needsUpdate = true; },
    dispose() { for (const o of [paint, rest]) { o.geometry.dispose(); o.material.dispose(); o.dispose(); } art.dispose(); } };
}
