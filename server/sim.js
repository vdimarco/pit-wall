// Quasi-static point-mass lap simulation. Deterministic: same inputs, same result.
import { PARTS, TYRES, TRACKS, SETUP, BUDGET } from './data.js';
import { dayOf, raceOf } from './calendar.js';
import { driverFeedback } from './feedback.js';
import { GP_FROM, runGrandPrix, raceRadio } from './grandprix.js';
import { MODES, coolingDemand } from '../public/risk.js';

const G = 9.81;
const RHO = 1.2;
const STEP = 6; // metres

export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function rng(seed) {
  let a = hash(seed);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- track geometry ----
const geometryCache = new Map();

export function geometry(trackId) {
  if (geometryCache.has(trackId)) return geometryCache.get(trackId);
  const track = TRACKS.find((t) => t.id === trackId);
  const P = track.pts;
  const n = P.length;
  const dense = [];
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [P[(i - 1 + n) % n], P[i], P[(i + 1) % n], P[(i + 2) % n]];
    for (let j = 0; j < 40; j++) {
      const t = j / 40;
      const c = (k) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t +
        (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t +
        (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t * t * t);
      dense.push([c(0), c(1)]);
    }
  }
  const cum = [0];
  for (let i = 1; i <= dense.length; i++) {
    const a = dense[i - 1];
    const b = dense[i % dense.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = cum[dense.length];
  const count = Math.round(track.length / STEP);
  const pts = [];
  for (let i = 0, j = 0; i < count; i++) {
    const s = (i / count) * total;
    while (cum[j + 1] < s) j++;
    const a = dense[j];
    const b = dense[(j + 1) % dense.length];
    const f = (s - cum[j]) / (cum[j + 1] - cum[j] || 1);
    pts.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
  }
  const scale = track.length / total; // metres per drawing unit
  const raw = pts.map((p, i) => {
    const a = pts[(i - 3 + count) % count];
    const c = pts[(i + 3) % count];
    const ab = Math.hypot(p[0] - a[0], p[1] - a[1]);
    const bc = Math.hypot(c[0] - p[0], c[1] - p[1]);
    const ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
    const cross = Math.abs((p[0] - a[0]) * (c[1] - a[1]) - (p[1] - a[1]) * (c[0] - a[0]));
    return (2 * cross) / (ab * bc * ca || 1) / scale; // 1/m
  });
  // smooth, and cap at a 14 m radius hairpin
  const curv = raw.map((_, i) => {
    let sum = 0;
    for (let k = -4; k <= 4; k++) sum += raw[(i + k + count) % count];
    return Math.min(sum / 9, 1 / 14);
  });
  const geo = { track, pts, curv, ds: track.length / count, count, ...features(curv) };
  geometryCache.set(trackId, geo);
  return geo;
}

// Corner apexes, and the two longest straights (where the rear wing may open).
function features(curv) {
  const n = curv.length;
  const corners = [];
  for (let i = 0; i < n; i++) {
    if (curv[i] < 1 / 140) continue;
    let apex = true;
    for (let k = -10; k <= 10; k++) if (curv[(i + k + n) % n] > curv[i]) apex = false;
    if (apex && !corners.some((c) => Math.min(Math.abs(c - i), n - Math.abs(c - i)) < 14)) corners.push(i);
  }
  const straight = curv.map((k) => k < 1 / 450);
  const runs = [];
  const first = straight.indexOf(false);
  for (let j = 0, start = -1; j <= n; j++) {
    const i = (first + j) % n;
    if (straight[i] && j < n) { if (start < 0) start = j; }
    else if (start >= 0) { runs.push({ from: (first + start) % n, length: j - start }); start = -1; }
  }
  const drs = runs.sort((a, b) => b.length - a.length).slice(0, 2).filter((r) => r.length > 30)
    .map((r) => ({ from: (r.from + 8) % n, length: r.length - 16 }));
  return { corners, drs };
}

// ---- input checking ----
export function validateBuild(car, setup) {
  if (!car || typeof car !== 'object' || !setup || typeof setup !== 'object') throw new Error('Missing car or setup');
  const parts = {};
  let cost = 0;
  for (const [slot, group] of Object.entries(PARTS)) {
    const item = group.items.find((i) => i.id === car[slot]);
    if (!item) throw new Error(`Pick a ${group.label.toLowerCase()}`);
    parts[slot] = item;
    cost += item.cost;
  }
  if (cost > BUDGET) throw new Error(`Over budget: ${cost} of ${BUDGET}`);
  const tune = {};
  for (const s of SETUP) {
    const v = setup[s.id];
    if (!Number.isInteger(v) || v < s.min || v > s.max) throw new Error(`${s.label} is out of range`);
    tune[s.id] = v;
  }
  return { parts, tune, cost };
}

// ---- car model ----
export function carModel({ parts, tune }, geo, weather, { compound, fuel, wear = 0, attack = 3, mode = { power: 1, heat: 1 } }) {
  const tyre = TYRES[compound];
  const { bump } = geo.track;
  const { rain, temp } = weather;

  const optStiff = 9.5 - bump * 7 - rain * 1.2;
  const minRide = 1 + (bump * 6) / parts.suspension.tol - (tune.stiff - 6) * 0.4 + rain * 0.6;
  const bottoming = Math.max(0, minRide - tune.ride);
  const optBias = 56.5 - rain * 1.8;

  let grip = tyre.grip[rain] * parts.suspension.grip * parts.driver.pace;
  grip *= 1 - 0.0014 * (tune.stiff - optStiff) ** 2;
  grip *= 1 - 0.008 * bottoming;
  grip *= 1 - 0.00004 * (temp - tyre.ideal) ** 2;
  grip *= 1 - 0.09 * wear - 0.35 * Math.max(0, wear - 0.65);
  grip *= 1 + 0.0035 * (attack - 3);
  if (rain) grip *= parts.driver.wet;

  const wing = (tune.fwing + tune.rwing) / 2 - 1;
  const clA = parts.aero.cl * (0.76 + 0.048 * wing) * (1.09 - 0.014 * (tune.ride - 1));
  // the rear wing costs more drag than the front
  const cdA = parts.aero.cd * (0.6 + 0.055 * (tune.rwing - 1) + 0.03 * (tune.fwing - 1)) + 0.012 * tune.cooling + 0.004 * (tune.ride - 1);
  // positive: more front than the driver wants, so the rear steps out. negative: the nose washes wide.
  const balance = 0.011 * (tune.fwing - tune.rwing) - parts.driver.pref + 0.006 * rain;

  const coolingNeed = coolingDemand(parts.engine, attack, mode, temp);
  const overheat = Math.max(0, coolingNeed - tune.cooling);
  const derate = overheat * 0.028;
  const power = parts.engine.power * 1000 * (1 - derate) * (1.035 - 0.0065 * (tune.gear - 1)) * mode.power;

  return {
    grip,
    brake: parts.brakes.brake * (1 - 0.002 * (tune.bias - optBias) ** 2),
    traction: 0.74 - 0.004 * (tune.stiff - 6) * (bump + rain * 0.5) + 0.002 * (tune.bias - 56),
    clA,
    cdA,
    power,
    balance,
    overheat,
    vLimit: (330 + 9 * (tune.gear - 1)) / 3.6,
    mass: 798 + parts.engine.mass + fuel,
  };
}

// Eight gears, as fractions of the rev-limited top speed.
const RATIOS = [0.27, 0.37, 0.47, 0.57, 0.68, 0.79, 0.89, 1];

export function gearAt(v, vLimit) {
  // The first gear below the limiter gives the highest usable revs. This runs
  // twice per track sample on every trial lap, including the AI's setup search.
  for (let i = 0; i < RATIOS.length; i++) {
    const revs = v / (RATIOS[i] * vLimit);
    if (revs > 1.001) continue;
    const factor = 1 - 0.55 * (1 - Math.max(revs, 0.5)) ** 2;
    return { gear: i + 1, factor };
  }
  return { gear: 8, factor: 0 };
}

export function simulateLap(model, geo, { drs = false } = {}) {
  const { curv, ds, count } = geo;
  const { grip, clA, cdA, power, mass, vLimit, brake, traction, balance } = model;
  const open = new Array(count).fill(false);
  if (drs) for (const z of geo.drs) for (let j = 0; j < z.length; j++) open[(z.from + j) % count] = true;
  const aero = 0.5 * RHO * clA;
  const drag = 0.5 * RHO * cdA;
  // an unbalanced car loses most where the wings are working hardest
  const muAt = (v) => {
    const load = (aero * v * v) / (mass * G);
    return grip * (1 - 0.022 * load) * (1 - balance * balance * (1.6 + 5 * Math.min(load, 2)));
  };
  const corner = curv.map((k) => {
    let v = vLimit;
    for (let i = 0; i < 4; i++) {
      const mu = muAt(v);
      const den = mass * k - mu * aero;
      v = den <= 0 ? vLimit : Math.min(vLimit, Math.sqrt((mu * mass * G) / den));
    }
    return v;
  });
  const spare = (v, k) => {
    const max = muAt(v) * (G + (aero * v * v) / mass);
    return max * Math.sqrt(Math.max(0, 1 - ((v * v * k) / max) ** 2));
  };
  const v = corner.slice();
  for (let n = 1; n < count * 2; n++) { // accelerate
    const i = n % count;
    const p = (n - 1) % count;
    const u = v[p];
    // a loose rear cannot put the power down
    const drive = spare(u, curv[p]) * traction * (1 - 1.2 * Math.max(0, balance) * Math.min(1, curv[p] * 90));
    const a = Math.min((power * gearAt(u, vLimit).factor) / (mass * Math.max(u, 12)), drive) -
      (drag * (open[p] ? 0.86 : 1) * u * u) / mass - 0.15;
    v[i] = Math.min(v[i], Math.sqrt(Math.max(64, u * u + 2 * a * ds)));
  }
  for (let n = count * 2 - 2; n >= 0; n--) { // brake
    const i = n % count;
    const q = (n + 1) % count;
    const u = v[q];
    const a = spare(u, curv[q]) * brake * 0.92 + (drag * u * u) / mass;
    v[i] = Math.min(v[i], Math.sqrt(u * u + 2 * a * ds));
  }
  const sectors = [0, 0, 0];
  let top = 0;
  for (let i = 0; i < count; i++) {
    sectors[Math.floor((i * 3) / count)] += ds / ((v[i] + v[(i + 1) % count]) / 2);
    top = Math.max(top, v[i]);
  }
  return { time: sectors[0] + sectors[1] + sectors[2], sectors, top: top * 3.6, speeds: v };
}

// ---- events ----
const SAMPLES = 240;
export const telemetry = (speeds, vLimit) => {
  const picked = Array.from({ length: SAMPLES }, (_, i) => speeds[Math.floor((i * speeds.length) / SAMPLES)]);
  return { trace: picked.map((v) => Math.round(v * 3.6)), gears: picked.map((v) => gearAt(v, vLimit).gear) };
};
const round3 = (x) => Math.round(x * 1000) / 1000;

export const raceLaps = (geo) => Math.round(62000 / geo.track.length);

export function runQuali(build, geo, weather, compound) {
  if (!TYRES[compound]) throw new Error('Pick a tyre');
  const model = carModel(build, geo, weather, { compound, fuel: 8, attack: 5 });
  const lap = simulateLap(model, geo, { drs: !weather.rain });
  return { score: round3(lap.time), sectors: lap.sectors.map(round3), top: Math.round(lap.top), ...telemetry(lap.speeds, model.vLimit) };
}

export function runTrap(build, geo, weather, compound) {
  if (!TYRES[compound]) throw new Error('Pick a tyre');
  const model = carModel(build, geo, weather, { compound, fuel: 5, attack: 5 });
  const lap = simulateLap(model, geo, { drs: !weather.rain });
  return { score: Math.round(lap.top * 100) / 100, top: Math.round(lap.top), ...telemetry(lap.speeds, model.vLimit) };
}

export function checkStrategy(stints, laps, rain) {
  if (!Array.isArray(stints) || stints.length < 1 || stints.length > 4) throw new Error('Use 1 to 4 stints');
  for (const s of stints) {
    if (!TYRES[s?.compound] || !Number.isInteger(s.laps) || s.laps < 1) throw new Error('Each stint needs a tyre and at least 1 lap');
  }
  const total = stints.reduce((a, s) => a + s.laps, 0);
  if (total !== laps) throw new Error(`Stints add up to ${total} laps, the race is ${laps}`);
  if (rain === 0 && new Set(stints.map((s) => s.compound)).size < 2) throw new Error('Dry races need two different tyres');
}

// shared by the race and the long run
export const fuelAt = (lap, laps) => 4 + (laps - lap) * 1.9;
export const warmUp = (compound, weather) => WARMUP[compound] * (weather.temp < 22 ? 1.4 : 1);
export function wearPerLap(build, geo, weather, { compound, fuel, attack }) {
  const wrongTyre = weather.rain === 0 && (compound === 'wet' || compound === 'inter') ? 2 : 1;
  return (TYRES[compound].wear * wrongTyre * (1 + 0.2 * (attack - 3)) *
    (1 + Math.max(0, weather.temp - 28) * 0.02) * (1 + 0.025 * Math.max(0, 6 - (build.tune.fwing + build.tune.rwing) / 2)) *
    (1 + 2.5 * Math.abs(carModel(build, geo, weather, { compound, fuel }).balance))) / build.parts.driver.care;
}

export function runRace(build, geo, weather, stints, attack, seed) {
  const laps = raceLaps(geo);
  checkStrategy(stints, laps, weather.rain);
  if (!Number.isInteger(attack) || attack < 1 || attack > 5) throw new Error('Attack is 1 to 5');
  const random = rng(seed);
  const { driver, crew } = build.parts;
  const lapTimes = [];
  const events = [];
  let total = 0;
  let film = null; // the final lap, for the replay
  let lapNo = 0;
  const wearEnd = [];
  stints.forEach((stint, idx) => {
    let wear = 0;
    for (let i = 0; i < stint.laps; i++) {
      lapNo++;
      const fuel = fuelAt(lapNo, laps);
      const model = carModel(build, geo, weather, { compound: stint.compound, fuel, wear, attack });
      const lap = simulateLap(model, geo);
      if (lapNo === laps) film = telemetry(lap.speeds, model.vLimit);
      let time = lap.time;
      // cold tyres on the first lap of a stint, plus the standing start on lap one
      if (i === 0) time += warmUp(stint.compound, weather) + (lapNo === 1 ? 3.2 : 0);
      // one draw per lap, so changing strategy does not reshuffle luck
      const luck = random();
      const size = random();
      const risk = (1 - driver.steady) * (0.35 + 0.16 * (attack - 1) + weather.rain * 0.3 + Math.max(0, wear - 0.6));
      if (luck < risk) {
        const lost = 0.6 + size * 2.4;
        time += lost;
        events.push({ lap: lapNo, text: `${driver.name} ran wide (+${lost.toFixed(1)}s)` });
      }
      wear = Math.min(1, wear + wearPerLap(build, geo, weather, { compound: stint.compound, fuel, attack }));
      lapTimes.push(round3(time));
      total += time;
    }
    wearEnd.push(Math.round(wear * 100));
    if (idx < stints.length - 1) {
      const stop = crew.stop + random() * 0.4;
      total += 19 + stop;
      events.push({ lap: lapNo, text: `Pit stop ${stop.toFixed(1)}s, on to ${TYRES[stints[idx + 1].compound].name}` });
    }
  });
  return {
    score: round3(total), laps: lapTimes, events, ...film,
    stints: stints.map((s, i) => ({ compound: s.compound, laps: s.laps, wear: wearEnd[i] })),
  };
}

const WARMUP = { soft: 0.5, medium: 0.9, hard: 1.5, inter: 0.7, wet: 0.6 };

export const EVENTS = {
  quali: { name: 'Hot Lap', unit: 'time', lowerWins: true, runs: 12 },
  race: { name: 'Grand Prix', unit: 'time', lowerWins: true, runs: 6 },
  trap: { name: 'Speed Trap', unit: 'kmh', lowerWins: false, runs: 6 },
};

export function roundInfo(number) {
  const random = rng(`round-${number}`);
  const track = TRACKS[(dayOf(number) + raceOf(number)) % TRACKS.length];
  const roll = random();
  const rain = roll < 0.68 ? 0 : roll < 0.88 ? 1 : 2;
  let temp = Math.round(16 + random() * 16 - rain * 3);
  if (track.id === 'dunes') temp += 9;
  return { number, trackId: track.id, weather: { rain, temp }, ...(dayOf(number) >= GP_FROM && { gp: true }) };
}

function report(event, build, geo, input, info, result, seed) {
  const race = event === 'race';
  const gp = race && info.gp;
  const tyre = race ? input.stints[0].compound : input.compound;
  const load = race ? { fuel: fuelAt(1, raceLaps(geo)), attack: input.attack, mode: gp ? MODES[input.mode] : undefined }
    : { fuel: event === 'trap' ? 5 : 8, attack: 5 };
  // Verify promising changes over the same weather, tyres, traffic and engine luck.
  const raceGain = gp && !result.dnf ? (other) => {
    const trial = runGrandPrix(other, geo, info, input, { seed, grid: result.grid });
    return (result.score - trial.score) / result.laps.length;
  } : null;
  return driverFeedback(event, build, geo, info.weather, tyre, result, load, raceGain);
}

// The driver's report on a run that was saved before, with today's advice.
export function reviewRun(event, input, info, result) {
  return report(event, validateBuild(input.car, input.setup), geometry(info.trackId), input, info, result, `gp-${info.number}`);
}

export function runEvent(event, input, info, seed, { feedback = false, grid = 10 } = {}) {
  const { car, setup, compound, stints, attack } = input;
  const build = validateBuild(car, setup);
  const geo = geometry(info.trackId);
  let result;
  if (event === 'quali') result = runQuali(build, geo, info.weather, compound);
  else if (event === 'trap') result = runTrap(build, geo, info.weather, compound);
  else if (event === 'race' && info.gp) result = runGrandPrix(build, geo, info, input, { seed, grid });
  else if (event === 'race') result = runRace(build, geo, info.weather, stints, attack, seed);
  else throw new Error('Unknown competition');
  if (feedback) {
    result.radio = report(event, build, geo, input, info, result, seed);
    if (event === 'race' && info.gp) result.radio.lines.unshift(...raceRadio(result, info));
  }
  return result;
}
