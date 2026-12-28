// The circuit in metres: centre line, heights, racing line and the lap's clock. No drawing here.
export const WIDTH = 13; // metres of tarmac between the white lines
const STEP = 2; // metres between samples

// how much each place rises and falls, in metres
const RELIEF = { harbour: 5, velodrome: 7, summit: 26, marsh: 1.2, dunes: 8 };

export function buildCircuit(track, id) {
  const src = track.path;
  const m = src.length;
  // Catmull-Rom through the given points, then even spacing
  const dense = [];
  for (let i = 0; i < m; i++) {
    const [a, b, c, d] = [-1, 0, 1, 2].map((k) => src[(i + k + m) % m]);
    for (let j = 0; j < 12; j++) {
      const t = j / 12;
      const f = (k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3);
      dense.push([f(0), f(1)]);
    }
  }
  let total = 0;
  const cum = dense.map((p, i) => { const q = dense[(i + 1) % dense.length]; const at = total; total += Math.hypot(q[0] - p[0], q[1] - p[1]); return at; });
  const n = Math.round(track.length / STEP);
  const scale = track.length / total;
  let cx = 0; let cy = 0;
  for (const p of dense) { cx += p[0] / dense.length; cy += p[1] / dense.length; }
  let x = new Float64Array(n); let z = new Float64Array(n);
  for (let i = 0, j = 0; i < n; i++) {
    const s = (i / n) * total;
    while (j < dense.length - 1 && cum[j + 1] <= s) j++;
    const q = dense[(j + 1) % dense.length];
    const f = (s - cum[j]) / ((j + 1 < dense.length ? cum[j + 1] : total) - cum[j] || 1);
    x[i] = (dense[j][0] + (q[0] - dense[j][0]) * f - cx) * scale;
    z[i] = (dense[j][1] + (q[1] - dense[j][1]) * f - cy) * scale;
  }
  // take out the small wobble left by rounding, about 8 m wide
  const soften = (a, r, times) => { for (let t = 0; t < times; t++) { const b = new Float64Array(n); let sum = 0; for (let k = -r; k <= r; k++) sum += a[(k + n) % n]; for (let i = 0; i < n; i++) { b[i] = sum / (2 * r + 1); sum += a[(i + r + 1) % n] - a[(i - r + n) % n]; } a = b; } return a; };
  x = soften(x, 3, 3); z = soften(z, 3, 3);

  const relief = RELIEF[id] ?? 6;
  const height = (px, pz) => relief * (0.55 * Math.sin(px / 210 + 1.3) * Math.cos(pz / 260 - 0.4) + 0.3 * Math.sin((px + pz) / 170 + 2.1) + 0.15 * Math.cos((px - 2 * pz) / 230));
  const y = new Float64Array(n);
  const tx = new Float64Array(n); const tz = new Float64Array(n); const curv = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n; const b = (i + 1) % n;
    const l = Math.hypot(x[b] - x[a], z[b] - z[a]) || 1;
    tx[i] = (x[b] - x[a]) / l; tz[i] = (z[b] - z[a]) / l; y[i] = height(x[i], z[i]);
  }
  for (let i = 0; i < n; i++) { const a = (i - 2 + n) % n; const b = (i + 2) % n; curv[i] = Math.asin(Math.max(-1, Math.min(1, tx[a] * tz[b] - tz[a] * tx[b]))) / (4 * STEP); }
  const k = soften(curv, 3, 2); // positive turns towards the normal

  // Racing line: pull the path tight inside the white lines, long waves first.
  // The normal is (-tz, tx); offsets are metres along it.
  let line = new Float64Array(n);
  const room = WIDTH / 2 - 1.35;
  // each point moves to where the bend is spread most evenly (least curvature, not least distance)
  const px = (i) => x[i] - tz[i] * line[i]; const pz = (i) => z[i] + tx[i] * line[i];
  let next = new Float64Array(n);
  for (const [stride, rounds] of [[40, 500], [20, 400], [10, 300], [5, 120]]) {
    // Each pass uses the same neighbours. Reuse both buffers instead of
    // allocating an array at each of several million points per track.
    const offsets = [-2, -1, 1, 2].map((q) => (q * stride + n) % n);
    for (let r = 0; r < rounds; r++) {
      let [a2, a1, b1, b2] = offsets;
      for (let i = 0; i < n; i++) {
        const mx = (4 * (px(a1) + px(b1)) - px(a2) - px(b2)) / 6 - x[i];
        const mz = (4 * (pz(a1) + pz(b1)) - pz(a2) - pz(b2)) / 6 - z[i];
        const want = -mx * tz[i] + mz * tx[i];
        next[i] = Math.max(-room, Math.min(room, line[i] + (want - line[i]) * 0.45));
        if (++a2 === n) a2 = 0;
        if (++a1 === n) a1 = 0;
        if (++b1 === n) b1 = 0;
        if (++b2 === n) b2 = 0;
      }
      [line, next] = [next, line];
    }
  }
  line = soften(line, 4, 2);

  const wrap = (s) => ((s % track.length) + track.length) % track.length;
  const lerp = (a, s) => { const f = wrap(s) / track.length * n; const i = Math.floor(f) % n; return a[i] + (a[(i + 1) % n] - a[i]) * (f - Math.floor(f)); };
  // a point on the road: s metres into the lap, o metres along the normal
  const at = (s, o = 0) => { const ax = lerp(tx, s); const az = lerp(tz, s); const l = Math.hypot(ax, az) || 1;
    return { x: lerp(x, s) - (az / l) * o, y: lerp(y, s), z: lerp(z, s) + (ax / l) * o, tx: ax / l, tz: az / l, curv: lerp(k, s), line: lerp(line, s) }; };
  return { id, n, step: track.length / n, length: track.length, x, y, z, tx, tz, curv: k, line, height, at, wrap, corners: track.corners.map((c) => c * track.length), drs: track.drs.map((d) => ({ from: d.from * track.length, length: d.length * track.length })) };
}

// The lap's clock from the speed trace: distance and speed at any second of the lap.
export function lapClock(trace, length, seconds, launch = 0) {
  const n = trace.length;
  const sampled = (s) => { const f = ((s / length) % 1 + 1) % 1 * n - 0.5; const i = Math.floor(f); const u = f - i; const g = (j) => trace[(j + n) % n] / 3.6; return g(i) + (g(i + 1) - g(i)) * u; };
  // The flying-lap trace has no launch. Only Race Command starts at rest.
  const limit = s => Math.sqrt(2 * launch * Math.max(0, s));
  const launching = s => launch > 0 && sampled(s) > limit(s);
  const speed = launch ? s => Math.min(sampled(s), limit(s)) : sampled;
  const cells = 2400; const ds = length / cells; const t = new Float64Array(cells + 1);
  for (let i = 0; i < cells; i++) t[i + 1] = t[i] + ds / speed((i + 0.5) * ds);
  const fix = seconds ? seconds / t[cells] : 1; // the shown lap time is the exact one
  for (let i = 0; i <= cells; i++) t[i] *= fix;
  if (seconds) t[cells] = seconds;
  const find = (a, v) => { let lo = 0; let hi = cells; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (a[mid] <= v) lo = mid; else hi = mid; } return lo; };
  return { total: t[cells], speed, launching, distance: (sec) => { const c = Math.max(0, Math.min(t[cells], sec)); const i = find(t, c); return (i + (c - t[i]) / (t[i + 1] - t[i])) * ds; }, time: (s) => { const f = Math.max(0, Math.min(cells, s / ds)); const i = Math.min(cells - 1, Math.floor(f)); return t[i] + (t[i + 1] - t[i]) * (f - i); } };
}
