// Hill-climbs the best build per track and weather, to catch one-answer balance.
import { PARTS, SETUP, TRACKS, TYRES } from '../server/data.js';
import { geometry, validateBuild, runQuali, runTrap, runRace, raceLaps, rng } from '../server/sim.js';

const random = rng('balance');
const pick = (l) => l[Math.floor(random() * l.length)];

function legal() {
  for (;;) {
    const car = Object.fromEntries(Object.entries(PARTS).map(([k, g]) => [k, pick(g.items).id]));
    const setup = Object.fromEntries(SETUP.map((s) => [s.id, s.min + Math.floor(random() * (s.max - s.min + 1))]));
    try { validateBuild(car, setup); return { car, setup }; } catch { /* retry */ }
  }
}

function climb(score) {
  let best = null;
  for (let restart = 0; restart < 6; restart++) {
    let cur = legal();
    let value = score(cur);
    for (let i = 0; i < 500; i++) {
      const next = structuredClone(cur);
      if (random() < 0.3) {
        const slot = pick(Object.keys(PARTS));
        next.car[slot] = pick(PARTS[slot].items).id;
      } else {
        const s = pick(SETUP);
        next.setup[s.id] = Math.min(s.max, Math.max(s.min, next.setup[s.id] + pick([-2, -1, 1, 2])));
      }
      try {
        const v = score(next);
        if (v < value) { cur = next; value = v; }
      } catch { /* over budget */ }
    }
    if (!best || value < best.value) best = { ...cur, value };
  }
  return best;
}

const show = (label, b) => console.log(label.padEnd(8), b.value.toFixed(2).padStart(9),
  Object.values(b.car).join(','), '|', Object.entries(b.setup).map(([k, v]) => `${k}${v}`).join(' '));

for (const track of TRACKS) {
  const geo = geometry(track.id);
  for (const weather of [{ rain: 0, temp: 24 }, { rain: 2, temp: 18 }]) {
    console.log(`\n${track.name} rain=${weather.rain}`);
    const tyre = weather.rain ? 'wet' : 'soft';
    show('quali', climb((c) => runQuali(validateBuild(c.car, c.setup), geo, weather, tyre).score));
    show('trap', climb((c) => -runTrap(validateBuild(c.car, c.setup), geo, weather, tyre).score));
  }
  const weather = { rain: 0, temp: 24 };
  const { car, setup } = climb((c) => runQuali(validateBuild(c.car, c.setup), geo, weather, 'soft').score);
  const laps = raceLaps(geo);
  const build = validateBuild(car, setup);
  const plans = [];
  for (const a of ['soft', 'medium', 'hard']) for (const b of ['soft', 'medium', 'hard']) {
    if (a === b) continue;
    for (let n = 2; n < laps - 1; n++) plans.push([{ compound: a, laps: n }, { compound: b, laps: laps - n }]);
  }
  const third = Math.floor(laps / 3);
  plans.push(['soft', 'soft', 'medium'].map((c, i) => ({ compound: c, laps: i < 2 ? third : laps - 2 * third })));
  const results = plans.map((p) => ({ p, t: runRace(build, geo, weather, p, 3, 'x').score })).sort((a, b) => a.t - b.t);
  console.log('race', laps, 'laps, best', results.slice(0, 3).map((r) => `${r.p.map((s) => TYRES[s.compound].name[0] + s.laps).join('-')} ${r.t.toFixed(1)}`).join('  '));
}
