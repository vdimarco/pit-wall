// The lap as television: one world, one car driving the real lap data, and a director cutting between cameras.
import * as THREE from 'three';
import { buildCar } from './car.js';
import { buildCircuit, lapClock } from './circuit.js';
import { fieldOf, follow, positions, spread } from './replay.js';
import { PLACES, WET, gradeOf } from './place.js';
import { buildSky } from './sky.js';
import { shapeLand, buildLand, buildWater } from './land.js';
import { buildTrees } from './trees.js';
import { buildDesert } from './desert.js';
import { buildTrackside } from './trackside.js';
import { buildFilm, markCar } from './film.js';
import { buildPack } from './pack.js';
import { smooth } from './noise.js';
import { buildDust, buildRain, buildSparks } from './rain.js';
import { buildGrass } from './life.js';
import { verge } from './land.js';

// the other teams out on the same track, a few seconds up or down the road; these colours stand in when no rivals are given
const NUMBERS = [14, 8, 41, 63];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)); const deg = 180 / Math.PI;
export const TIERS = { phone: { reach: 0.05, ratio: 1.5, trees: 0.45, rain: 0.5, dust: 90, shadow: 2048, soft: 1.4, taps: 8, samples: 2, grass: 4500, stands: 2, close: 2 }, desk: { reach: 1, ratio: 2, trees: 1, rain: 1, dust: 240, shadow: 4096, soft: 2.6, taps: 20, samples: 4, grass: 16000, stands: 6, close: 4 } };
export const tierFor = () => (matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 700 ? 'phone' : 'desk');

// A circuit owns its instanced buffers and tree detail levels. The cars travel
// to the next circuit, so remove them before releasing the scenery.
function disposeScenery(scene) {
  const resources = new Set();
  scene.traverse((o) => {
    if (o.isInstancedMesh) o.dispose();
    if (o.geometry) resources.add(o.geometry);
    for (const geometry of o.userData.pair ?? []) resources.add(geometry);
    for (const m of [o.material].flat()) if (m) {
      if (m.map) resources.add(m.map);
      resources.add(m);
    }
  });
  for (const resource of resources) resource?.dispose();
}

export function createShow(canvas, { tier = tierFor() } = {}) {
  const T = TIERS[tier]; const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.setClearColor(0, 1); renderer.shadowMap.enabled = true; renderer.info.autoReset = false;
  const film = buildFilm(renderer, { samples: T.samples, taps: T.taps }); const camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.25, 6500);
  let world = null; let blob = null; let others = null; let rivals = null; let field = []; let pack = null; let rivalKey = 'null'; const rear = { target: new THREE.WebGLRenderTarget(...(tier === 'desk' ? [640, 128] : [320, 64]), { type: THREE.HalfFloatType, samples: 2 }), camera: new THREE.PerspectiveCamera(13, 5, 1.2, 2600), glass: null, plain: null, tick: 0 }; rear.camera.layers.set(2); rear.glass = new THREE.MeshBasicMaterial({ map: rear.target.texture, fog: false, color: 0xc4ccd2 }); markCar(new THREE.Mesh(undefined, rear.glass)); const mirror = { target: new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }), camera: new THREE.PerspectiveCamera() }; mirror.camera.layers.set(1); const pool = tier === 'desk' ? { target: new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }), camera: new THREE.PerspectiveCamera(), plane: new THREE.Plane(), turn: 0, edge: new THREE.Vector4(), corner: new THREE.Vector4() } : null; pool?.camera.layers.set(1); let car = null; let lap = null; let shots = []; let lastShot = null; const was = new THREE.Matrix4(); const move = new THREE.Matrix4(); const eye = new THREE.Vector3(); const aim = new THREE.Vector3();

  function dropWorld() {
    if (!world) return;
    car?.root.removeFromParent();
    for (const o of others ?? []) o.root.removeFromParent();
    pack?.root.removeFromParent();
    world.drop();
    world = null;
    lap = null;
    shots = [];
    film.cut();
  }
  function setWorld({ track, id, rain }) {
    const key = `${id}:${rain}`; if (world?.key === key) return; dropWorld();
    const c = buildCircuit(track, id); const place = PLACES[id]; const storm = place.sand && rain === 1; const wet = storm ? { sun: 3.4, sky: 0.9, fog: 0.00022 } : place.sand && rain ? { ...WET[2], fog: 0.0008 } : WET[rain]; const scene = new THREE.Scene(); const sky = buildSky(renderer, place, rain);
    scene.background = sky.texture; scene.environment = sky.env; scene.environmentIntensity = [0.75, 0.8, 0.95][rain]; scene.fog = new THREE.FogExp2(sky.horizon, wet.fog * 3);
    const land = shapeLand(c, place); const ground = buildLand(c, land, place, rain); scene.add(ground); const water = buildWater(land, sky, place, rain); if (water) scene.add(water); const seen = water && pool && !rain ? watchWater(water) : null;
    const side = buildTrackside(c, land, place, rain, { most: T.stands }); scene.add(side); const trees = buildTrees(c, land, place, rain, { avoid: (x, z) => side.userData.avoid(x, z) || [land.fort, ...land.buttes].some((b) => b && Math.hypot(x - b.x, z - b.z) < b.R * 2.1), amount: T.trees }); scene.add(trees); if (place.sand) scene.add(buildDesert(c, land, rain, tier === 'desk'));
    const grass = buildGrass(c, land, place, { back: side.userData.back, avoid: side.userData.avoid, verge, rain, count: T.grass }); if (grass) scene.add(grass.mesh);
    if (rain || seen) { side.traverse((o) => { if (o.isMesh && !o.material.transparent) o.layers.enable(1); }); if (tier === 'desk') trees.traverse((o) => o.layers.enable(1)); }
    const sparks = rain ? null : buildSparks(tier === 'desk' ? 260 : 140); if (sparks) scene.add(sparks.mesh); const dust = rain ? null : buildDust(T.dust, { colour: sky.horizon.clone().lerp(new THREE.Color(place.dirt), place.sand ? 0.45 : 0.25), sun: sky.sun, glow: new THREE.Color(place.warm).multiplyScalar(0.9), sand: place.sand }); if (dust) scene.add(dust.mesh); const wetAir = rain ? buildRain(rain, sky.horizon.clone(), T.rain) : null; if (wetAir) scene.add(wetAir.group);
    const sun = new THREE.DirectionalLight(new THREE.Color(place.warm).lerp(new THREE.Color(0xc9d2da), storm ? 0.05 : rain / 2), rain === 2 ? 0.1 : wet.sun); const R = 85; sun.castShadow = true; sun.shadow.mapSize.set(T.shadow, T.shadow); Object.assign(sun.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: 1, far: 620 }); sun.shadow.normalBias = 0.05; sun.shadow.bias = -0.0002; sun.shadow.radius = T.soft; scene.add(sun, sun.target); sun.layers.enable(1); sun.layers.enable(2); ground.traverse((o) => o.layers.enable(2)); side.traverse((o) => o.layers.enable(2)); if (tier === 'desk') trees.traverse((o) => o.layers.enable(2)); if (seen) ground.traverse((o) => o.layers.enable(1));
    // the shadow box moves in whole texels, so edges stand still while it follows the car
    const right = new THREE.Vector3(0, 1, 0).cross(sky.sun).normalize(); const up = sky.sun.clone().cross(right).normalize(); const texel = (2 * R) / T.shadow;
    const follow = (p) => { const a = Math.round(p.dot(right) / texel) * texel; const b = Math.round(p.dot(up) / texel) * texel; const d = p.dot(sky.sun); sun.target.position.set(0, 0, 0).addScaledVector(right, a).addScaledVector(up, b).addScaledVector(sky.sun, d); sun.position.copy(sun.target.position).addScaledVector(sky.sun, 300); };
    const grade = gradeOf(place, rain); film.grade(grade); film.settings.uExp.value = [0.76, 0.86, 0.95][rain];
    world = { key, c, land, scene, grade, seen, water: water?.userData.mirror, dust, lit: () => sun.shadow.map !== null, weather: { clear: storm ? 0.7 : rain ? 0 : 1, sun: sky.sun, warm: new THREE.Color(place.warm) }, grass, tarmac: ground.userData.mirror, near(points, range) { trees.userData.near(points, range * T.reach); side.userData.near(points, range * 0.2); }, far() { side.userData.near([new THREE.Vector3(1e6, 0, 0)], 1); }, back: side.userData.back, follow, rain, air: wetAir, tick(t) { water?.userData.tick(t); trees.userData.tick(t); side.userData.tick(t); grass?.tick(t); }, sparks, drop() { seen?.drop(); disposeScenery(scene); sun.shadow.dispose(); sky.dispose(); } };
  }
  function setCar(spec) { livery = spec.color; if (car) { blob?.removeFromParent(); car.root.removeFromParent(); car.dispose(); } car = buildCar(spec); markCar(car.root); if (!blob) { const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d'); g.filter = 'blur(7px)'; g.fillStyle = 'rgba(0,0,0,.8)'; g.fillRect(34, 38, 178, 52); g.fillStyle = '#000'; for (const x of [48, 212]) for (const y of [24, 104]) g.fillRect(x - 11, y - 8, 22, 16); const t = new THREE.CanvasTexture(c); const geo = new THREE.PlaneGeometry(6.5, 2.75); geo.rotateX(-Math.PI / 2); blob = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: t, color: 0, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor })); blob.position.set(-0.05, 0.006, 0); blob.renderOrder = 2; } car.root.add(blob); reflect(car.root); }
  // Asks the GPU whether any of the water reached the screen. The answer comes a frame or two late, which is soon
  // enough: the lake is only drawn twice while somebody can see it.
  function watchWater(water) {
    const gl = renderer.getContext(); const query = gl.createQuery(); let asked = false; let counting = false; const eye = { on: false, drop: () => gl.deleteQuery(query) };
    water.renderOrder = 1; // after everything solid, so hidden water counts as hidden
    water.onBeforeRender = (r, s, from) => { if (from !== camera) return; if (asked) { if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return; eye.on = Boolean(gl.getQueryParameter(query, gl.QUERY_RESULT)); } gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE, query); asked = counting = true; };
    water.onAfterRender = () => { if (counting) { gl.endQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE); counting = false; } };
    return eye;
  }
  const reflect = (root) => root.traverse((o) => { if (o !== blob && !o.userData.shade) o.layers.enable(1); });
  // list: { team, color, over } for every other car, in seconds at the line (positive: behind you)
  function setRivals(list) { const key = JSON.stringify(list ?? null); if (key === rivalKey) return; rivalKey = key; rivals = list; for (const o of others ?? []) { o.root.removeFromParent(); o.dispose(); } others = null; }
  function makeOthers() {
    // slot 1 is the car in front, slot -1 the one behind; the field keeps this order, so nobody swerves round anybody
    field = fieldOf(rivals); const near = [...field].sort((a, b) => Math.abs(a.slot) - Math.abs(b.slot) || b.slot - a.slot).slice(0, T.close);
    others = near.map((q, i) => { const color = q.team.color; const o = buildCar({ car: { engine: ['kestrel', 'aurora', 'tornado'][i % 3], aero: ['blade', 'needle', 'anvil'][i % 3] }, setup: { fwing: 4 + i, rwing: 8 - i }, color, number: NUMBERS[i], ring: ['#ffd23f', '#ff4d4d', '#f4f4f4'][i % 3] }); markCar(o.root); const shade = blob.clone(); shade.userData.shade = true; o.root.add(shade); reflect(o.root); o.root.traverse((m) => m.layers.enable(2)); q.model = o; return { ...o, of: q }; });
    if (field.length > near.length && !pack) { pack = buildPack(24); if (tier === 'phone') pack.rest.castShadow = false; /* the painted body is shadow enough */ markCar(pack.root); pack.shade = new THREE.InstancedMesh(blob.geometry, blob.material, 24); pack.shade.renderOrder = 2; pack.shade.frustumCulled = false; pack.root.add(pack.shade); pack.root.traverse((m) => m.layers.enable(2)); pack.paint.layers.enable(1); pack.rest.layers.enable(1); }
  }

  // ---- where the car is and how it sits at one moment ----
  // The field runs in one line on the racing line, the way cars do at speed. It leaves the start in grid order,
  // two by two, and closes up or stretches out until every car crosses the line at its real gap to you.
  let commandGaps, offsets;
  // In a replay the order changes as it did in the run. A car that gains or loses a place slides to its new
  // spot over about a second, on its own side of the road, so nobody drives through anybody.
  let live = null; let flow = new Map();
  function race(p, t, dt, cut) {
    const goal = follow(field, live.leads(p), lap, world.c.length, t); const u = cut ? 1 : 1 - Math.exp(-dt / 0.45);
    if (cut) flow = new Map();
    for (const q of field) { const to = goal.get(q); const had = flow.get(q); const at = had ? had.at + (to - had.at) * u : to; const move = to - at; const side = Math.sign(move) * smooth(0.8, 4, Math.abs(move)); flow.set(q, { at, lane: had ? had.lane + (side - had.lane) * (1 - Math.exp(-dt / 0.2)) : 0, gone: live.gone(q.team, p) }); }
  }
  const gapsAt = (t) => {
    if (!commandGaps) return live && flow.size ? new Map([...flow].map(([q, v]) => [q, v.at])) : spread(field, lap, world.c.length, t);
    // Allow rivals to pull alongside. Separate bunched cars on the same
    // side of the road, without changing the timing tower's intervals.
    if (offsets) return offsets;
    offsets = new Map();
    const sorted = field.map(q => [q, commandGaps.get(q.team.grid)]).sort((a, b) => a[1] - b[1]);
    let previous = -Infinity;
    for (const [q, distance] of sorted) {
      previous = Math.max(previous + 7, distance);
      offsets.set(q, previous);
    }
    return offsets;
  };
  const settled = (s) => (rivals?.[0]?.fixed ? 0 : 1 - smooth(60, 520, s)); // from the grid columns on to the racing line, gently
  const carAt = (t) => { const s = lap.distance(t); return onRoad(s, 1.9 * settled(s)); };
  function onRoad(s0, lane) {
    const { c } = world; const s = c.wrap(s0); const put = (x) => { const l = c.at(x).line; return clamp((commandGaps ? Math.min(l, 2.5) : l) + lane, -5.6, 5.6); }; const p = c.at(s, put(s)); const b0 = c.at(s - 3.2, put(s - 3.2)); const b1 = c.at(s + 3.2, put(s + 3.2));
    const { v, accel, side, curv } = ride.at(s);
    const open = world.rain ? 0 : c.drs.some((z) => c.wrap(s - z.from) < z.length) ? 1 : 0; const buzz = Math.sin(s * 0.11) * 0.0011 + Math.sin(s * 0.047 + 1) * 0.0014; // long, shallow waves: a stiff car floats a few millimetres, it does not hop
    return { s, v, accel, off: put(s), p, x: p.x, y: p.y, z: p.z, yaw: -Math.atan2(b1.z - b0.z, b1.x - b0.x), climb: Math.atan2(b1.y - b0.y, 6.4), pose: { rolled: s / 0.36, steer: clamp(-curv * 3.9, -0.3, 0.3), open, speed: v, roll: side * 0.0007, pitch: -accel * 0.00055, heave: buzz * clamp(v / 60, 0, 1), rain: world.rain > 0 } };
  }
  // the same lap, driven early or late; before the start and after the line it runs on into the next lap
  const otherAt = (q, time, gaps = gapsAt(time)) => {
    const lead = gaps.get(q);
    const s = lap.distance(time) + lead;
    let lane = (q.slot % 2 ? -1.9 : 1.9) * settled(Math.max(0, lap.distance(time)));
    if (commandGaps) {
      lane = 3 * (1 - smooth(9, 30, Math.abs(lead)));
    } else if (live && flow.has(q)) {
      const near = 1 - smooth(5, 8, Math.abs(lead)); // alongside you: keep to the outside
      lane = 2.6 * flow.get(q).lane * (1 - near) + 3 * near;
    }
    return onRoad(s, lane);
  };
  const turn = new THREE.Quaternion(); const tilt = new THREE.Euler(); const one = new THREE.Vector3(1, 1, 1); const SEEN = { phone: 420, desk: 900 }[tier];
  // the cars the camera can see, or whose shadow it might; the onboard view also needs the ones in its mirrors
  const ahead = new THREE.Vector3(); let looksBack = false;
  function inShot(k) { const dx = k.x - eye.x; const dz = k.z - eye.z; if (Math.hypot(dx, dz) > SEEN) return false; if (looksBack) return true; ahead.copy(aim).sub(eye).setY(0).normalize(); const far = dx * ahead.x + dz * ahead.z; const off = Math.abs(dx * ahead.z - dz * ahead.x); return far > -14 && off < Math.max(0, far) * Math.tan((camera.fov / 2) / deg) * Math.max(1, camera.aspect) * 1.15 + 14; }
  function putOthers(t, time, gaps) { const rest = []; for (const q of field) { const o = q.model; if (live && !commandGaps && flow.get(q)?.gone) { if (o) o.root.visible = false; continue; } const k = otherAt(q, t, gaps); if (o) { o.root.position.set(k.x, k.y + 0.012, k.z); o.root.rotation.set(0, k.yaw, k.climb, 'YXZ'); o.pose({ ...k.pose, time: time + q.slot }); o.root.updateMatrixWorld(true); } else if (inShot(k)) rest.push({ matrix: new THREE.Matrix4().compose(new THREE.Vector3(k.x, k.y + 0.012, k.z), turn.setFromEuler(tilt.set(0, k.yaw, k.climb, 'YXZ')), one), color: q.team.color }); } if (pack) { pack.put(rest); pack.shade.count = rest.length; rest.forEach((q, i) => pack.shade.setMatrixAt(i, q.matrix.clone().multiply(low))); pack.shade.instanceMatrix.needsUpdate = true; } }
  const low = new THREE.Matrix4().makeTranslation(-0.05, 0.006, 0);
  // the wet road shows the world from under it: the scene drawn once more from a camera flipped through the road
  const nrm = new THREE.Vector3(); const spot = new THREE.Vector3(); const tip = new THREE.Vector3();
  function drawMirror(k) { const m = mirror.camera; const see = world.tarmac; if (!see) return; if (!world.rain || !world.lit()) { see.uMirOn.value = 0; return; } nrm.set(-Math.sin(k.climb) * Math.cos(k.yaw), Math.cos(k.climb), Math.sin(k.climb) * Math.sin(k.yaw)); spot.set(k.x, k.y, k.z); const flip = (v) => v.addScaledVector(nrm, -2 * v.clone().sub(spot).dot(nrm)); m.position.copy(flip(eye.clone())); tip.set(0, 1, 0).applyQuaternion(camera.quaternion); m.up.copy(tip.addScaledVector(nrm, -2 * tip.dot(nrm))); m.lookAt(flip(aim.clone())); m.projectionMatrix.copy(camera.projectionMatrix); m.projectionMatrixInverse.copy(camera.projectionMatrixInverse); m.updateMatrixWorld(true);
    see.uMirOn.value = 0; const auto = renderer.shadowMap.autoUpdate; renderer.shadowMap.autoUpdate = false; renderer.setRenderTarget(mirror.target); renderer.clear(); renderer.render(world.scene, m); renderer.setRenderTarget(null); renderer.shadowMap.autoUpdate = auto; see.uMir.value = mirror.target.texture; see.uMirM.value.multiplyMatrices(m.projectionMatrix, m.matrixWorldInverse); see.uMirOn.value = 1; }
  // Lakes and the sea do the same on a dry day, for the banks and buildings. The near plane is tilted on to the
  // water, so nothing below the surface shows up in it.
  function drawPool() {
    const see = world.water; if (!pool || !see) return; if (!world.seen?.on || !world.lit()) { see.uMirOn.value = 0; return; }
    if (see.uMirOn.value && pool.turn++ % 2) return; // the picture is fixed to the world, so every other frame is enough
    const m = pool.camera; const level = world.land.level; const flip = (v) => { v.y = 2 * level - v.y; return v; };
    m.position.copy(flip(spot.copy(eye))); tip.set(0, 1, 0).applyQuaternion(camera.quaternion); tip.y *= -1; m.up.copy(tip); m.lookAt(flip(spot.copy(aim))); m.projectionMatrix.copy(camera.projectionMatrix); m.updateMatrixWorld(true); see.uMirM.value.multiplyMatrices(m.projectionMatrix, m.matrixWorldInverse);
    const e = m.projectionMatrix.elements; const { edge, corner } = pool; pool.plane.setComponents(0, 1, 0, -level - 0.05).applyMatrix4(m.matrixWorldInverse); edge.set(pool.plane.normal.x, pool.plane.normal.y, pool.plane.normal.z, pool.plane.constant);
    corner.set((Math.sign(edge.x) + e[8]) / e[0], (Math.sign(edge.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]); edge.multiplyScalar(2 / edge.dot(corner)); e[2] = edge.x; e[6] = edge.y; e[10] = edge.z + 1; e[14] = edge.w; m.projectionMatrixInverse.copy(m.projectionMatrix).invert();
    const auto = renderer.shadowMap.autoUpdate; renderer.shadowMap.autoUpdate = false; renderer.setRenderTarget(pool.target); renderer.clear(); renderer.render(world.scene, m); renderer.setRenderTarget(null); renderer.shadowMap.autoUpdate = auto; see.uMir.value = pool.target.texture; see.uMirOn.value = 1;
  }
  // the car's mirrors: the road behind, drawn small and only while the onboard camera can see them
  function drawRear(k, on) { const [l] = car.glasses; rear.plain ??= l.material; if (l.material !== rear.glass) for (const g of car.glasses) g.userData.plain = g.material; for (const g of car.glasses) g.material = on ? rear.glass : g.userData.plain; if (!on || !world.lit() || (tier === 'phone' && rear.tick++ % 2)) return; const m = rear.camera; local(k, -0.2, 1.05, 0, m.position); local(k, -40, 0.4, 0, tip); m.up.set(0, 1, 0); m.lookAt(tip); m.updateMatrixWorld(true); const see = world.tarmac; if (see) see.uMirOn.value = 0; const auto = renderer.shadowMap.autoUpdate; renderer.shadowMap.autoUpdate = false; renderer.setRenderTarget(rear.target); renderer.clear(); renderer.render(world.scene, m); renderer.setRenderTarget(null); renderer.shadowMap.autoUpdate = auto; }
  const CLOSE = { pod: 0.25, nose: 0.25, wheel: 0.3, chase: 0.6, drop: 0.6, poster: 0.6 }; const OPEN = { long: 0.0042, low: 0.0034, pan: 0.003, wheel: 0.0012 };
  function putCar(k, time) { car.root.position.set(k.x, k.y + 0.012, k.z); car.root.rotation.set(0, k.yaw, k.climb, 'YXZ'); car.pose({ ...k.pose, time }); car.root.updateMatrixWorld(true); }

  // ---- cameras. Each sets eye, aim and lens for a moment of the lap. ----
  const fixed = (s, side, high, wide, up = 0.55) => { const { c, back } = world; const off = (back[side].at(s) - 1.1) * side; const f = c.at(s, off); const y = c.at(s).y; return (k) => { eye.set(f.x, y + high, f.z); aim.set(k.x, k.y + up, k.z); const d = eye.distanceTo(aim); return clamp(2 * Math.atan(wide / 2 / d) * deg, 5, 58); }; };
  const clear = (s, side, high, t0, t1) => { const { c, back } = world; const f = c.at(s, (back[side].at(s) - 1.1) * side); const y = c.at(s).y + high; let seen = 0; for (let i = 0; i < 9; i++) { const k = carAt(t0 + ((t1 - t0) * i) / 8); let ok = 1; for (let u = 0.08; u < 0.97; u += 0.06) { const x = f.x + (k.x - f.x) * u; const z = f.z + (k.z - f.z) * u; const h = y + (k.y + 0.5 - y) * u; let bd = 1e9; let bi = 0; for (let j = 0; j < c.n; j += 4) { const q = (c.x[j] - x) ** 2 + (c.z[j] - z) ** 2; if (q < bd) { bd = q; bi = j; } } const o = (x - c.x[bi]) * -c.tz[bi] + (z - c.z[bi]) * c.tx[bi]; const lim = back[o > 0 ? 1 : -1].at(bi * c.step); if (Math.abs(o) > lim - 0.3 && h < c.y[bi] + 4.2) { ok = 0; break; } } seen += ok; } return seen / 9; };
  const placed = (q) => { const base = { long: [q.s + 95, 3.4, 7.6, 1.05], pan: [q.s, 1.6, 7.8, 0.95], low: [q.s + 14, 0.75, 6.6, 1.05] }[q.kind]; let best = null; for (const slide of [0, -20, 25, -45, 45, -70, -95]) for (const side of [q.side, -q.side]) for (const lift of q.end ? [0] : [0, 4.5]) { const seen = clear(base[0] + slide, side, base[1] + lift, q.from, q.to); const score = seen - Math.abs(slide) * 0.0012 - lift * 0.02 - (side === q.side ? 0 : 0.05); if (!best || score > best.score) best = { score, seen, cam: () => fixed(base[0] + slide, side, base[1] + lift, base[2], base[3]) }; } q.seen = best.seen; return best.cam(); };
  const local = (k, x, y, z, out) => { const a = Math.cos(k.yaw); const b = -Math.sin(k.yaw); return out.set(k.x + a * x - b * z, k.y + y + x * Math.sin(k.climb), k.z + b * x + a * z); };
  const CAMS = {
    long: (s, side) => fixed(s + 95, side, 3.4, 9.5), pan: (s, side) => fixed(s, side, 1.9, 11), low: (s, side) => fixed(s + 14, side, 0.55, 9, 0.7),
    heli: (s) => { const town = world.c.id === 'harbour'; const f = world.c.at(s + 30, town ? 46 : 62); return (k) => { const g = world.c.at(k.s * 0.55 + (s + 30) * 0.45, town ? 46 : 62); const x = (g.x + f.x) / 2; const z = (g.z + f.z) / 2; eye.set(x, town ? k.y + 52 : Math.max(k.y + 31, world.land.ground(x, z) + 24), z); aim.set(k.x, k.y, k.z); return clamp(2 * Math.atan(17 / eye.distanceTo(aim)) * deg, 10, 50); }; },
    // from high behind the grid down to the chase view, in one move
    drop: (s, side) => { const chase = CAMS.chase(); return (k) => { const lens = chase(k); const u = 1 - smooth(0.2, 3.4, k.t); if (u > 0) { local(k, -5.6 - 23 * u, 1.5 + 15 * u, side * 4.5 * u, tip); eye.lerp(tip, Math.min(1, u * 4)); local(k, 9 - 3 * u, 0.5, -1.5 * u, tip); aim.copy(tip); } return lens; }; },
    // the race screen: sky for the title, the car in the middle, clear road under it for the controls
    poster: () => (k) => { const tall = camera.aspect < 0.8; local(k, tall ? -10 : -8.4, tall ? 2.6 : 1.9, tall ? 0 : 2.4, eye); local(k, 10, tall ? 0.57 : 2.7, tall ? 0 : -1.2, aim); return tall ? 58 : 40; },
    wheel: (s, side) => (k) => { local(k, -3.9, 0.5, side * 1.75, eye); local(k, camera.aspect < 1 ? 0.6 : 5, 0.6, side * 0.2, aim); return 62; },
    chase: () => (k) => { const h = carAt(Math.max(0, k.t - 0.12)); local({ ...k, yaw: h.yaw }, -5.6, 1.5, 0, eye); local(k, 9, 0.55, 0, aim); return 58; },
    pod: () => (k) => { local(k, -0.62, 1.2, 0, eye); local(k, 14, 0.25, 0, aim); return camera.aspect < 1 ? 62 : 74; },
    nose: () => (k) => { local(k, 3.4, 0.75, 1.9, eye); local(k, -0.6, 0.55, 0, aim); return 46; },
  };
  // A Grand Prix: one shot for every lap, from the grid to the flag. Each runs at real speed; the cuts skip the rest.
  function directRace(laps) {
    const { c } = world; const L = c.length; const end = lap.total; const bends = c.corners.map((s) => ({ s, k: c.at(s).curv, t: lap.time(s) })).filter((b) => b.t > 6 && b.t < end - 6).sort((a, b) => Math.abs(b.k) - Math.abs(a.k)).slice(0, 7).sort((a, b) => a.t - b.t);
    const styles = ['long', 'chase', 'heli', 'pod', 'low', 'chase', 'wheel']; const list = [{ kind: 'drop', s: 0, side: -1, from: 0, to: 4.6, lap: 1 }]; const seen = new Map();
    for (let n = 2; n < laps; n++) { const kind = styles[(n - 2) % styles.length]; const b = bends[((n - 2) * 3) % bends.length] ?? { s: L / 2, k: 1, t: end / 2 }; const key = kind + b.s; const known = seen.get(key); const q = { kind, s: b.s, side: -Math.sign(b.k) || 1, from: b.t - 1.5, to: b.t + 1.2, lap: n }; if (known) q.cam = known; list.push(q); if (!known) { q.cam = ['long', 'low'].includes(kind) ? placed(q) : CAMS[kind](q.s, q.side); seen.set(key, q.cam); } }
    list.push({ kind: 'nose', s: 0, side: 1, from: end - 6.4, to: end - 3.6, lap: laps }, { kind: 'long', end: true, s: L - 125, side: -1, from: end - 3.6, to: end, lap: laps });
    let at = 0; for (const q of list) { q.cam ??= q.kind === 'long' ? placed(q) : CAMS[q.kind](q.s, q.side); q.at = at; at += q.to - q.from; } shots = list; shots.total = at;
  }
  function direct() { // about half a minute: the best corners at real speed, the line at the end
    const { c } = world; const L = c.length; const end = lap.total; const bends = c.corners.map((s) => ({ s, k: c.at(s).curv, t: lap.time(s) })).filter((b) => b.t > 9 && b.t < end - 9);
    const tight = [...bends].sort((a, b) => Math.abs(b.k) - Math.abs(a.k)); const picked = []; for (const b of tight) if (picked.length < 6 && picked.every((q) => Math.abs(q.t - b.t) > 7)) picked.push(b); picked.sort((a, b) => a.t - b.t);
    const styles = ['long', 'pod', 'low', 'wheel', 'heli', 'chase']; const list = [{ kind: 'drop', s: 0, side: -1, from: 0, to: 5.6 }];
    picked.forEach((b, i) => { const kind = styles[i % 6]; const lead = kind === 'pod' ? 2.1 : kind === 'long' ? 2 : 1.7; list.push({ kind, s: b.s, side: -Math.sign(b.k) || 1, from: b.t - lead, to: b.t + (kind === 'long' ? 1.3 : 1.8) }); });
    list.push({ kind: 'nose', s: 0, side: 1, from: end - 5.8, to: end - 3.6 }, { kind: 'long', end: true, s: L - 125, side: -1, from: end - 3.6, to: end });
    let at = 0; for (let i = 0; i < list.length; i++) { const q = list[i]; if (i && q.from < list[i - 1].to) q.from = list[i - 1].to; q.cam = ['long', 'pan', 'low'].includes(q.kind) ? placed(q) : CAMS[q.kind](q.s, q.side); q.at = at; at += Math.max(0, q.to - q.from); } shots = list.filter((q) => q.to > q.from); shots.total = at;
  }
  // How the car leans, dives and squats along the lap. Speed comes as 240 steps, so its slope is smoothed over
  // about 60 m: brakes come on over a car length or five, never as a jolt.
  let ride = null;
  function smoothRide(clock, c) {
    const n = Math.round(c.length / 4); const step = c.length / n; const box = (a, r, times) => { for (let q = 0; q < times; q++) { const b = new Float64Array(n); let sum = 0; for (let k = -r; k <= r; k++) sum += a[(k + n) % n]; for (let i = 0; i < n; i++) { b[i] = sum / (2 * r + 1); sum += a[(i + r + 1) % n] - a[(i - r + n) % n]; } a = b; } return a; };
    const v = box(Float64Array.from({ length: n }, (_, i) => clock.speed(i * step)), 3, 2); const curv = box(Float64Array.from({ length: n }, (_, i) => c.at(i * step).curv), 3, 2);
    const accel = box(v.map((x, i) => clamp(((v[(i + 1) % n] - v[(i - 1 + n) % n]) / (2 * step)) * x, -50, 18)), 4, 3); const side = box(v.map((x, i) => clamp(x * x * curv[i], -45, 45)), 4, 2);
    const read = (a, s) => { const f = c.wrap(s) / step; const i = Math.floor(f) % n; return a[i] + (a[(i + 1) % n] - a[i]) * (f - Math.floor(f)); };
    return { at: (s) => ({ v: read(v, s), accel: read(accel, s), side: read(side, s), curv: read(curv, s) }) };
  }
  function setLap({ trace, seconds, live: order = null }) { live = order; flow = new Map(); commandGaps = null; world.grass?.forget(); lap = lapClock(trace, world.c.length, seconds); ride = smoothRide(lap, world.c); if (live?.laps > 1) directRace(live.laps); else direct(); lastShot = null; }

  // ---- one frame of the show; sec is show time, dt the step since the last frame ----
  // Continuous onboard or chase coverage. Refresh nearby scenery in short
  // sections, keeping time continuous through every corner and braking zone.
  function commandFrame({ lap: clock, t, gaps }, kind, dt) {
    commandGaps = gaps;
    offsets = null;
    live = null;
    if (lap !== clock || shots[0]?.kind !== kind) {
      lap = clock;
      ride = smoothRide(lap, world.c);
      lastShot = null;
      world.grass?.forget();
      shots = [];
      for (let from = 0; from < lap.total; from += 4) {
        shots.push({ kind, from, at: from, to: Math.min(from + 4, lap.total), cam: CAMS[kind]() });
      }
      shots.total = lap.total;
    }
    frame(t, dt);
  }
  function frame(sec, dt = 1 / 60) {
    if (!lap || !car) return null; onTrack(); if (!others) makeOthers(); for (const o of [...others, ...(pack ? [pack] : [])]) { if (o.root.parent !== world.scene) world.scene.add(o.root); o.root.visible = true; } const at = clamp(sec, 0, shots.total - 1e-4); const shot = shots.findLast((q) => q.at <= at) ?? shots[0]; const t = shot.from + at - shot.at; const cut = shot !== lastShot; lastShot = shot; const p = sec >= shots.total ? live?.laps ?? 1 : shot.lap ? shot.lap - 1 + t / lap.total : lap.distance(t) / world.c.length; if (live) race(p, t, dt, cut);
    const aimAt = (time) => { const k = { ...carAt(time), t: time }; putCar(k, sec); const fov = shot.cam(k); camera.fov = fov; camera.near = CLOSE[shot.kind] ?? 1.3; camera.position.copy(eye); camera.up.set(0, 1, 0); camera.lookAt(aim); camera.updateProjectionMatrix(); camera.updateMatrixWorld(true); return k; };
    if (cut) { film.cut(); if (world.water) world.water.uMirOn.value = 0; was.identity(); const pts = []; let far = 170; for (let i = 0; i < 4; i++) { const k = { ...carAt(shot.from + ((shot.to - shot.from) * i) / 3), t: shot.from + ((shot.to - shot.from) * i) / 3 }; const lens = shot.cam(k); pts.push(eye.clone()); far = Math.max(far, clamp((170 * 26) / lens, 170, tier === 'desk' ? 1000 : 380)); } world.near(pts, far); if (shot.kind === 'heli') world.far(); if (world.grass) { const n = shot.kind === 'drop' || shot.kind === 'wheel' || shot.kind === 'chase' || shot.kind === 'pod' || shot.kind === 'nose' ? 10 : 4; const eyes = Array.from({ length: n }, (_, i) => { const at2 = shot.from + ((shot.to - shot.from) * i) / (n - 1); shot.cam({ ...carAt(at2), t: at2 }); return eye.clone(); }); const a = carAt(shot.from).s; const b = carAt(shot.to).s; world.grass.plant(shot, eyes, Math.min(a, b), Math.max(a, b), clamp(far * 0.28, 48, 110)); } } const k = aimAt(t); world.follow(car.root.position); world.tick(sec); if (world.air) { world.air.tick(sec, camera.position); world.air.mist.visible = true; world.air.spray(t, [(age) => carAt(Math.max(0, t - age)), ...others.map((o) => (age) => otherAt(o.of, t - age))], Math.floor(sec * 4) % 2 === 0 ? 1 : 0); } if (world.dust) { world.dust.mesh.visible = true; world.dust.tick(t, [(age) => carAt(Math.max(0, t - age)), ...others.map((o) => (age) => otherAt(o.of, t - age))]); } world.sparks?.tick(t, [(age) => carAt(Math.max(0, t - age)), ...others.map((o) => (age) => otherAt(o.of, t - age))]); const spreadNow = gapsAt(t); looksBack = shot.kind === 'pod'; putOthers(t, sec, spreadNow); drawRear(k, shot.kind === 'pod'); drawMirror(k); drawPool(); renderer.info.reset();
    if (cut) was.copy(car.root.matrixWorld); move.copy(was).multiply(car.root.matrixWorld.clone().invert()); film.render(world.scene, camera, { carMove: move, shutter: Math.min(shot.kind === 'poster' ? 12 : 1, 0.013 / dt), weather: world.weather, time: sec, focus: eye.distanceTo(aim), open: OPEN[shot.kind] ?? 0 }); was.copy(car.root.matrixWorld);
    const done = sec >= shots.total;
    const share = done ? 1 : k.s / world.c.length;
    return { lap: t, s: k.s, speed: k.v * 3.6, share, progress: p, whole: p / (live?.laps ?? 1), shot: shot.kind, cut,
      field: positions(field, spreadNow, world.c.length, share, done ? 1 : t / lap.total), done };
  }
  // ---- the garage: the car alone under soft lights ----
  let livery = '#ff5a36'; let bay = null;
  // a tall screen looks down on the car, so that it runs the length of the picture
  const TALL = { car: [5.9, 5.0, 1.55, 0.35, -0.75, 27], front: [7.4, 1.2, 1.55, 0.7, 0.42, 21] };
  const VIEWS = { front: [6.6, 1.15, 3.6, 0.35, 0.62, 24], car: [5.0, 1.5, 5.6, 0.25, 0.42, 34], aero: [5.6, 1.2, 2.9, 1.3, 0.45, 25], engine: [-3.4, 1.7, 4.4, -0.9, 0.55, 27], brakes: [3.6, 0.8, 2.9, 1.5, 0.4, 25], suspension: [4.2, 1.0, 2.6, 1.6, 0.42, 24], driver: [2.4, 1.9, 2.7, -0.1, 0.72, 25], crew: [-5, 1.6, 3.6, -0.6, 0.5, 30], rear: [-5.4, 1.5, 3.1, -1.3, 0.6, 26] }; let seat = null;
  function makeBay() {
    const room = new THREE.Scene(); const glow = (w, h, d, x, y, z, v) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(v, v, v * 1.03) })); m.position.set(x, y, z); room.add(m); };
    room.background = new THREE.Color(0.035, 0.038, 0.045); for (const z of [-3, 0, 3]) glow(11, 0.1, 0.75, 0, 5, z, 4.6); glow(0.1, 2.4, 9, 9, 2, 0, 1.6); glow(0.1, 1.6, 7, -9, 2.2, 0, 1); glow(14, 1.2, 0.1, 0, 1.6, 8, 0.9);
    const pm = new THREE.PMREMGenerator(renderer); const env = pm.fromScene(room, 0.02); pm.dispose(); const scene = new THREE.Scene(); scene.environment = env.texture; scene.environmentIntensity = 1; scene.background = new THREE.Color(0.012, 0.014, 0.018); scene.fog = new THREE.Fog(scene.background, 9, 20);
    const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d'); g.fillStyle = '#2b2e33'; g.fillRect(0, 0, 512, 512); const q = g.createRadialGradient(256, 256, 40, 256, 256, 256); q.addColorStop(0, 'rgba(255,255,255,.08)'); q.addColorStop(1, 'rgba(0,0,0,.92)'); g.fillStyle = q; g.fillRect(0, 0, 512, 512); g.save(); g.filter = 'blur(9px)'; g.fillStyle = 'rgba(0,0,0,.85)'; g.fillRect(256 - 512 * 2.5 / 22, 256 - 512 * 0.72 / 22, 512 * 5 / 22, 512 * 1.44 / 22); g.restore(); g.fillStyle = 'rgba(0,0,0,.0)'; const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(22, 22), new THREE.MeshStandardMaterial({ map, roughness: 0.52, metalness: 0, envMapIntensity: 0.32 })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
    const key = new THREE.SpotLight(0xfff4e6, 170, 20, 0.62, 0.8, 2); key.position.set(3.5, 7, 4.5); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02; const rim = new THREE.SpotLight(0xbfd4ff, 190, 20, 0.7, 0.9, 2); rim.position.set(-5, 4.5, -5); scene.add(key, key.target, rim, rim.target);
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(11, 11, 6, 48, 1, true), new THREE.MeshStandardMaterial({ color: 0x1d2025, roughness: 0.8, side: THREE.BackSide, fog: false })); wall.position.y = 3; scene.add(wall); bay = { scene, floor, env, key, wall, rim };
  }
  // the studio is painted in the team's colour; very dark and very pale teams get a middle shade of it
  function paintBay() {
    if (bay.livery === livery) return; bay.livery = livery;
    const paint = new THREE.Color(livery); const hsl = paint.getHSL({}); paint.setHSL(hsl.h, hsl.s, clamp(hsl.l, 0.2, 0.55)); const deep = paint.clone().multiplyScalar(0.5);
    bay.scene.background = deep; bay.scene.fog = new THREE.Fog(deep, 7, 17); bay.wall.material.color.copy(paint).multiplyScalar(0.8); bay.wall.material.fog = true; bay.floor.material.color.copy(paint).multiplyScalar(3.4); bay.floor.scale.setScalar(1.6);
    bay.key.intensity = 210; bay.rim.color.copy(paint).lerp(new THREE.Color(1, 1, 1), 0.35); bay.rim.intensity = 110;
  }
  function garage(sec, view = 'car', still = false) {
    if (!car) return; if (!bay) makeBay(); paintBay(); if (car.root.parent !== bay.scene) bay.scene.add(car.root); car.root.position.set(0, 0, 0); car.root.rotation.set(0, 0, 0); car.pose({ steer: 0.12, time: sec }); car.root.updateMatrixWorld(true);
    const goal = (camera.aspect < 0.8 && (TALL[view] ?? TALL.car)) || VIEWS[view] || VIEWS.car; seat ??= [...goal]; for (let i = 0; i < 6; i++) seat[i] += (goal[i] - seat[i]) * (still ? 1 : 0.09); const sway = Math.sin(sec * 0.22) * 0.32; const cs = Math.cos(sway); const sn = Math.sin(sway); eye.set(seat[3] + (seat[0] - seat[3]) * cs - seat[2] * sn, seat[1], (seat[0] - seat[3]) * sn + seat[2] * cs); aim.set(seat[3], seat[4], 0);
    const held = film.settings.uExp.value; film.settings.uExp.value = 0.72; film.grade(); camera.near = 0.25; camera.fov = clamp(seat[5] * Math.max(1, 1.5 / camera.aspect), 10, 60); camera.position.copy(eye); camera.up.set(0, 1, 0); camera.lookAt(aim); camera.updateProjectionMatrix(); camera.updateMatrixWorld(true); film.render(bay.scene, camera, { shutter: 0 }); film.settings.uExp.value = held; if (world) film.grade(world.grade); lastShot = null;
  }
  const onTrack = () => { if (car && world && car.root.parent !== world.scene) world.scene.add(car.root); };
  // ---- between runs: your car on the start straight, slowed almost to a still ----
  let cruise = null;
  function poster(sec, step) {
    if (cruise?.world !== world) cruise = { world, lap: lapClock(Array(240).fill(285), world.c.length) };
    if (lap !== cruise.lap) { live = null; commandGaps = null; world.grass?.forget(); lap = cruise.lap; ride = smoothRide(lap, world.c); shots = [{ kind: 'poster', at: 0, from: 2.3, to: 4.4, cam: CAMS.poster() }]; shots.total = 2.1; lastShot = null; }
    const pace = Math.exp(-sec / 14); return frame(0.1 + 1.7 * (1 - pace), Math.max(1e-4, (step * 1.7 * pace) / 14));
  }
  const half = new THREE.Vector2();
  function resize(w, h, ratio = Math.min(devicePixelRatio || 1, T.ratio)) { renderer.setPixelRatio(ratio); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); film.resize(); renderer.getDrawingBufferSize(half); mirror.target.setSize(Math.max(4, half.x >> 1), Math.max(4, half.y >> 1)); pool?.target.setSize(Math.max(4, half.x >> 1), Math.max(4, half.y >> 1)); lastShot = null; }
  return { setWorld, setCar, setRivals, setLap, setOrder: (order) => { live = order; }, commandFrame, frame, poster, garage, resize, renderer, get length() { return shots.total ?? 0; }, get shots() { return shots; }, dispose() {
    dropWorld();
    car?.root.removeFromParent();
    if (bay) { disposeScenery(bay.scene); bay.env.dispose(); bay.key.shadow.dispose(); }
    car?.dispose();
    blob?.material.map.dispose();
    for (const o of others ?? []) o.dispose();
    pack?.shade.dispose();
    pack?.dispose();
    mirror.target.dispose(); pool?.target.dispose(); rear.target.dispose(); rear.glass.dispose(); film.dispose(); renderer.dispose();
  } };
}
export { smooth };
