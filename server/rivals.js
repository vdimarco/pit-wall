// AI teams, fixed per round. An engineer first looks for the best car of the day; each team then gets
// close to it according to its skill, so the front of the field is hard to beat everywhere.
import { PARTS, SETUP } from './data.js';
import { roundInfo, geometry, raceLaps, runEvent, rng, validateBuild, carModel, simulateLap } from './sim.js';

const SHARP_FROM = 359; // earlier rounds keep the rivals they were raced against
const TEAMS = [
  ['Ironclad', '#8d99ae', 0.88], ['Sable Works', '#9b5de5', 0.85], ['Blue Heron', '#00b4d8', 0.82], ['Marigold', '#f4a261', 0.77], ['Night Ferry', '#2a9d8f', 0.72],
  ['Redshift', '#e63946', 0.64], ['Halden GP', '#adc178', 0.55], ['Corsa Lupo', '#ffafcc', 0.45], ['Tin Rocket', '#cdb4db', 0.35],
];

function bestCar(event, info) {
  const geo = geometry(info.trackId);
  const { weather } = info;
  const compound = weather.rain === 2 ? 'wet' : weather.rain === 1 ? 'inter' : event === 'race' ? 'medium' : 'soft';
  const load = event === 'race' ? { fuel: 14, wear: 0.3, attack: 3 } : { fuel: event === 'trap' ? 5 : 8, attack: 5 };
  const cost = (car, setup) => {
    let build;
    try { build = validateBuild(car, setup); } catch { return Infinity; }
    const lap = simulateLap(carModel(build, geo, weather, { compound, ...load }), geo, { drs: event !== 'race' && !weather.rain });
    // over a race, tyre care, stops and mistakes count too
    const { driver, crew } = build.parts;
    return event === 'trap' ? -lap.top : lap.time + (event === 'race' ? 0.6 / driver.care + crew.stop / 12 + (1 - driver.steady) * 1.2 : 0);
  };
  let car = { engine: 'aurora', aero: 'blade', suspension: 'steel', brakes: 'stock', driver: 'lindqvist', crew: 'weekend' };
  let setup = Object.fromEntries(SETUP.map((s) => [s.id, s.def]));
  let best = cost(car, setup);
  const attempt = (c, s) => {
    const v = cost(c, s);
    if (v < best - 1e-6) { best = v; car = c; setup = s; return true; }
    return false;
  };
  const tune = () => {
    for (const step of [3, 1]) for (let moved = true; moved;) {
      moved = false;
      for (const s of SETUP) for (const d of [-step, step]) {
        const v = setup[s.id] + d;
        if (v >= s.min && v <= s.max && attempt(car, { ...setup, [s.id]: v })) moved = true;
      }
    }
  };
  const slots = Object.keys(PARTS);
  const shop = () => {
    for (const a of slots) for (const b of slots) if (a < b) {
      for (const i of PARTS[a].items) for (const j of PARTS[b].items) attempt({ ...car, [a]: i.id, [b]: j.id }, setup);
    }
  };
  tune(); shop(); tune(); shop(); tune();
  return { car, setup };
}

// Grand Prix plans, the obvious ones first. Better teams compare more of them.
function racePlans(laps, rain, wetTyre) {
  const base = { attack: 3, mode: 'normal', onRain: 'switch', onSafety: 'pit' };
  const two = (share, a, b) => { const n = Math.round(laps * share); return [{ compound: a, laps: n }, { compound: b, laps: laps - n }]; };
  if (rain) {
    const whole = [{ compound: wetTyre, laps }];
    return [{ stints: two(0.5, wetTyre, wetTyre) }, { stints: whole }, { stints: whole, mode: 'push' }, { stints: whole, attack: 2 },
      { stints: whole, onRain: 'stay' }, { stints: two(0.5, wetTyre, wetTyre), attack: 4 }].map((p) => ({ ...base, ...p }));
  }
  return [{ stints: two(0.5, 'medium', 'hard') }, { stints: two(0.4, 'soft', 'hard') }, { stints: two(0.45, 'soft', 'medium') }, { stints: two(0.5, 'medium', 'hard'), mode: 'push' },
    { stints: two(0.6, 'hard', 'medium') }, { stints: two(0.45, 'soft', 'medium'), attack: 4, mode: 'push' }].map((p) => ({ ...base, ...p }));
}

// Where a hot lap lines up against the AI teams. No hot lap starts last.
export const gridSlot = (round, score) => 1 + (score === undefined ? TEAMS.length : rivals(round, 'quali').filter((r) => r.score < score).length);

function sharpRivals(event, round, info) {
  const laps = raceLaps(geometry(info.trackId));
  const ideal = bestCar(event, info);
  const { rain } = info.weather;
  const wetTyre = rain === 2 ? 'wet' : 'inter';
  const order = info.gp && event === 'race' ? rivals(round, 'quali').map((r) => r.score).sort((a, b) => a - b) : null;
  return TEAMS.map(([team, color, skill], n) => {
    const random = rng(`rival-${round}:${event}-${n}`);
    const slack = (1 - skill) * (0.6 + random() * 0.8); // good and bad days
    const setup = Object.fromEntries(SETUP.map((s) => {
      const off = Math.round((random() < 0.5 ? -1 : 1) * random() * slack * 11);
      return [s.id, Math.min(s.max, Math.max(s.min, ideal.setup[s.id] + off))];
    }));
    // weaker teams also buy something that is not the best
    let { car } = ideal;
    for (let tries = 0, left = Math.round(slack * 3); left > 0 && tries < 40; tries++) {
      const slot = Object.keys(PARTS)[Math.floor(random() * 6)];
      const { items } = PARTS[slot];
      const other = { ...car, [slot]: items[Math.floor(random() * items.length)].id };
      try { validateBuild(other, setup); car = other; left--; } catch { /* over budget, look again */ }
    }
    const input = { car, setup, compound: rain ? wetTyre : 'soft' };
    const seed = `${round}:${event}-${n}`;
    let result;
    if (order) {
      const grid = 1 + order.indexOf(rivals(round, 'quali')[n].score);
      for (const plan of racePlans(laps, rain, wetTyre).slice(0, 2 + Math.round(skill * 5))) {
        const tried = runEvent(event, { ...input, ...plan }, info, seed, { grid });
        if (!result || tried.score < result.score) { result = tried; Object.assign(input, plan); }
      }
    } else if (event === 'race') {
      // better teams compare more race plans
      const plans = [[0.5, 'medium', 'hard'], [0.4, 'soft', 'hard'], [0.45, 'soft', 'medium'], [0.6, 'hard', 'medium']].slice(0, 1 + Math.round(skill * 3));
      for (const [share, first, second] of plans) {
        const a = Math.round(laps * share);
        const stints = rain ? [{ compound: wetTyre, laps: a }, { compound: wetTyre, laps: laps - a }] : [{ compound: first, laps: a }, { compound: second, laps: laps - a }];
        const plan = { stints: rain && share !== 0.5 ? [{ compound: wetTyre, laps }] : stints, attack: share === 0.4 ? 4 : 3 };
        const tried = runEvent(event, { ...input, ...plan }, info, seed);
        if (!result || tried.score < result.score) { result = tried; Object.assign(input, plan); }
      }
    } else result = runEvent(event, input, info, seed);
    return { id: `bot${n}`, team, color, bot: true, score: result.score, result, input };
  });
}

// The first five teams, as they were before the rivals got sharper.
function oldRivals(event, round, info) {
  const laps = raceLaps(geometry(info.trackId));
  return TEAMS.slice(0, 5).map(([team, color], n) => {
    const random = rng(`bot-${round}:${event}-${n}`);
    const pick = (list) => list[Math.floor(random() * list.length)];
    let car;
    let setup;
    for (;;) {
      car = Object.fromEntries(Object.entries(PARTS).map(([slot, g]) => [slot, pick(g.items).id]));
      setup = Object.fromEntries(SETUP.map((s) => [s.id, Math.round(s.def + (random() - 0.5) * 6)]));
      try { validateBuild(car, setup); break; } catch { /* over budget, roll again */ }
    }
    const { rain } = info.weather;
    const compound = rain === 2 ? 'wet' : rain === 1 ? 'inter' : 'soft';
    const first = Math.round(laps * (0.35 + random() * 0.2));
    const stints = [{ compound: rain ? compound : 'medium', laps: first }, { compound: rain ? compound : 'hard', laps: laps - first }];
    const attack = 2 + Math.floor(random() * 3);
    const result = runEvent(event, { car, setup, compound, stints, attack }, info, `${round}:${event}-${n}`);
    return { id: `bot${n}`, team, color, bot: true, score: result.score, result, input: { car, setup, compound, stints, attack } };
  });
}

const cache = new Map();
export function rivals(round, event) {
  const key = `${round}:${event}`;
  if (!cache.has(key)) {
    if (cache.size > 60) cache.clear();
    cache.set(key, (round < SHARP_FROM ? oldRivals : sharpRivals)(event, round, roundInfo(round)));
  }
  return cache.get(key);
}
