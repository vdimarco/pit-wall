// Checks every circuit's shape: tightest corner, wobble, road overlap, slope and the lap clock.
import { TRACKS } from '../server/data.js';
import { geometry, runEvent } from '../server/sim.js';
import { buildCircuit, lapClock, WIDTH } from '../public/scene/circuit.js';
export const trackOf = (id) => { const geo = geometry(id); return { name: geo.track.name, length: geo.track.length, bump: geo.track.bump, path: geo.pts.filter((_, i) => i % 3 === 0), corners: geo.corners.map((i) => i / geo.count), drs: geo.drs.map((z) => ({ from: z.from / geo.count, length: z.length / geo.count })) }; };
for (const t of TRACKS) {
  const c = buildCircuit(trackOf(t.id), t.id);
  let radius = 1e9, jerk = 0, slope = 0, near = 1e9, lineRadius = 1e9;
  for (let i = 0; i < c.n; i++) {
    const j = (i + 1) % c.n;
    radius = Math.min(radius, 1 / Math.abs(c.curv[i])); jerk = Math.max(jerk, Math.abs(c.curv[j] - c.curv[i])); slope = Math.max(slope, Math.abs(c.y[j] - c.y[i]) / c.step);
    for (let q = i + 40; q < c.n; q += 3) if (c.n - q + i > 40) near = Math.min(near, Math.hypot(c.x[i] - c.x[q], c.z[i] - c.z[q]));
    const p = [-6, 0, 6].map((d) => c.at(i * c.step + d, c.at(i * c.step + d).line)); const [a, b, e] = p;
    const cr = Math.abs((b.x - a.x) * (e.z - a.z) - (b.z - a.z) * (e.x - a.x)) * 2 / (Math.hypot(b.x - a.x, b.z - a.z) * Math.hypot(e.x - b.x, e.z - b.z) * Math.hypot(e.x - a.x, e.z - a.z)); lineRadius = Math.min(lineRadius, 1 / cr);
  }
  const lap = runEvent('quali', { car: { engine: 'kestrel', aero: 'blade', suspension: 'steel', brakes: 'stock', driver: 'lindqvist', crew: 'solid' }, setup: { fwing: 6, rwing: 6, gear: 6, ride: 6, stiff: 6, bias: 56, cooling: 6 }, compound: 'soft' }, { trackId: t.id, weather: { rain: 0, temp: 24 } }, 'x');
  const clock = lapClock(lap.trace, c.length, lap.score);
  const span = [Math.max(...c.x) - Math.min(...c.x), Math.max(...c.z) - Math.min(...c.z)].map(Math.round);
  console.log(t.id.padEnd(10), 'size', span.join('x'), 'm | tightest', radius.toFixed(1), 'm, on the line', lineRadius.toFixed(1), '| wobble', (jerk * 1000).toFixed(2), '| steepest', (slope * 100).toFixed(1) + '% | nearest road', near.toFixed(0), 'm | lap', clock.total.toFixed(3), lap.score, '| sector times', lap.sectors.join(' '), '| corners', c.corners.length);
}
console.log('road width', WIDTH);
