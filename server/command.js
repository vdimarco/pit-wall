// Unscored practice. Rebuild the field from the submitted calls so a session can
// survive a reload or a new function instance without a server-side save.
import { engineRisk, MODES } from '../public/risk.js';
import { PARTS, SETUP, TYRES } from './data.js';
import { raceDay, driveLap } from './grandprix.js';
import { rivals } from './rivals.js';
import { geometry, raceLaps, rng, validateBuild } from './sim.js';

const round3 = (v) => Math.round(v * 1000) / 1000;
const tyre = (id) => typeof id === 'string' && Object.hasOwn(TYRES, id);
const wetTyre = (rain) => rain === 2 ? 'wet' : 'inter';
const slick = id => id !== 'wet' && id !== 'inter';

function validateCalls(calls, laps) {
  if (!Array.isArray(calls) || calls.length > laps) throw new Error(`Use up to ${laps} lap calls`);
  for (const [i, call] of calls.entries()) {
    if (typeof call?.mode !== 'string' || !Object.hasOwn(MODES, call.mode)) throw new Error('Pick an engine mode');
    if (call.pit == null) continue;
    if (!i) throw new Error('Choose your starting tyre before the first lap');
    if (!tyre(call.pit)) throw new Error('Pick a tyre for the pit stop');
  }
}

// Keep the frontrunners' qualifying pace. Practice also fields less experienced
// teams with off-the-shelf setups, so the starter car has rivals to race.
function rivalBuild(input, i) {
  if (i < 3) return validateBuild(input.car, input.setup);
  const car = Object.fromEntries(Object.entries(PARTS).map(([slot, group]) => [slot, group.items[0].id]));
  if (i < 7) {
    car.aero = 'blade';
    car.driver = ['tanaka', 'moreau', 'lindqvist', 'okafor'][i - 3];
    if (i % 2) car.engine = 'aurora';
  }
  const share = (8 - i) / 8;
  const tune = Object.fromEntries(SETUP.map(s => [s.id, Math.round(s.def + share * (input.setup[s.id] - s.def))]));
  return validateBuild(car, tune);
}

// Some teams attempt a long hard stint, others start fast and stop sooner.
// They react to the current conditions, with slower crews a lap late.
function rivalCall(car, { lap, laps, weather, neutral }, day) {
  const { rain } = weather;
  const left = laps - lap + 1;
  const mode = neutral ? 'save' : left <= 3 && car.grid % 2 ? 'push' : 'normal';
  if (lap === 1 || (lap === day.change && car.grid % 3 === 0)) return { mode };
  let pit;
  if (rain) {
    const wrong = car.compound !== wetTyre(rain);
    const worthSwitching = slick(car.compound) ? left >= 2 : left >= (neutral ? 4 : 6);
    if ((wrong && worthSwitching) || (car.wear > 0.73 && left >= 4)) pit = wetTyre(rain);
  } else if (!slick(car.compound)) {
    if (left >= 3) pit = left > 7 ? 'hard' : 'medium';
  } else if (left >= 3) {
    const projected = car.wear + left * car.wear / car.age;
    if ((neutral && car.wear > 0.36 && projected > 0.72) || (car.wear > 0.54 && projected > 0.85)) {
      pit = left > 6 ? 'hard' : 'medium';
    }
  }
  return { mode, pit };
}

// Practice engine heat is recoverable. A cool setup buys more consecutive
// Push laps. This is distinct from the chance of permanent engine damage.
function engineMode(car, mode, risk, neutral, events) {
  const old = car.heat;
  const deficit = Math.max(-4, Math.min(3, risk.need - car.build.tune.cooling));
  const change = mode === 'push' ? 22 + 3 * deficit : mode === 'save' ? -39 + 2 * deficit : -8 + deficit;
  car.heat = Math.max(0, Math.min(100, old + change - (neutral ? 8 : 0)));
  // Give a full lap of warning even if Push would cross 60% and 80% at once.
  const warning = Math.min(60, 81 - change);
  if (car.heat > 80 && old <= 80) events.push('Power limited by heat. Switch to Save to cool down.');
  else if (car.heat >= warning && old < warning) events.push('Heat rising. Above 80% we lose power.');
  else if (car.heat <= 80 && old > 80) events.push('Engine cooled. Heat limit cleared.');
  const setting = MODES[mode];
  if (car.heat <= 80) return setting;
  return { ...setting, power: setting.power * (1 - 0.04 * (car.heat - 80) / 20) };
}

function drive(car, call, conditions, geo) {
  const { lap, laps, weather, neutral } = conditions;
  const { build, attack } = car;
  const events = [];
  let pit = 0;
  if (call.pit) {
    pit = round3((neutral ? 9 : 19) + build.parts.crew.stop + rng(`${car.seed}-pit-${lap}`)() * 0.4);
    car.compound = call.pit;
    car.wear = 0;
    car.age = 0;
    car.stops++;
    events.push(`Boxed for ${TYRES[call.pit].name} (+${pit.toFixed(1)} s)`);
  }

  // Accumulate the share of risk taken on each lap. An engine problem in
  // practice costs power for the rest of the session, never a retirement.
  const risk = engineRisk(build.parts.engine, build.tune.cooling, attack, call.mode, weather.temp);
  car.strain += risk.trouble / laps;
  if (!car.sick && car.strain > car.limit) {
    car.sick = true;
    events.push('Engine trouble. Down on power to the flag.');
  }
  const mode = engineMode(car, call.mode, risk, neutral, events);
  const result = driveLap(build, geo, {
    ...conditions, grid: car.grid, compound: car.compound, age: car.age, wear: car.wear,
    attack, mode, sick: car.sick,
  }, car.random);
  // A dry green lap works the slicks in every major corner. Street circuits
  // and twisty tracks reward an extra stop, low-load tracks favour staying out.
  if (!neutral && !weather.rain && slick(car.compound)) {
    const scuff = geo.corners.length * 0.003 + geo.track.length * 0.000002;
    const load = call.mode === 'push' ? 1.1 : call.mode === 'save' ? 0.9 : 1;
    result.worn = Math.min(1, result.worn + scuff * load);
  }
  if (result.lost) events.push(`${build.parts.driver.name} ran wide (+${result.lost.toFixed(1)} s)`);
  if (car.wear <= 0.65 && result.worn > 0.65 && lap < laps) events.push('Tyre grip is falling away');
  car.wear = result.worn;
  car.age++;
  return { time: result.time, pit, events, hot: result.hot || car.heat > 80 };
}

export function runCommand({ car, setup, compound, attack, calls = [] }, info, { grid = 10, team = 'You', color = '#ff5148' } = {}) {
  const build = validateBuild(car, setup);
  if (!tyre(compound)) throw new Error('Pick a starting tyre');
  if (!Number.isInteger(attack) || attack < 1 || attack > 5) throw new Error('Attack is 1 to 5');
  const geo = geometry(info.trackId);
  const laps = raceLaps(geo);
  validateCalls(calls, laps);

  // Qualifying supplies the field, never the daily Grand Prix strategies or results.
  const seed = `command-${info.number}`;
  const day = raceDay(info, laps, seed);
  const field = rivals(info.number, 'quali').toSorted((a, b) => a.score - b.score).map((r, i) => ({
    id: r.id, team: r.team, color: r.color, you: false, build: rivalBuild(r.input, i),
    attack: i % 2 ? 3 : 2, compound: info.weather.rain ? wetTyre(info.weather.rain) : ['medium', 'soft', 'hard'][i % 3],
  }));
  const player = { id: 'player', team, color, you: true, build, attack, compound };
  field.splice(grid - 1, 0, player);
  field.forEach((entry, i) => {
    const key = `${seed}-${entry.id}`;
    Object.assign(entry, { grid: i + 1, seed: key, random: rng(key), limit: rng(`${key}-engine`)(),
      total: 0, age: 0, stops: 0, wear: 0, heat: 0, strain: 0, sick: false });
  });
  const conditions = (lap) => ({ lap, weather: day.weatherAt(lap), neutral: day.neutral(lap) });
  const history = [];
  for (const [i, call] of calls.entries()) {
    const now = conditions(i + 1);
    const { lap, neutral, weather } = now;
    const before = field.indexOf(player);
    const track = { ...now, laps };
    const times = field.map((entry) => drive(entry, entry.you ? call : rivalCall(entry, track, day), track, geo));
    // Behind the safety car everyone runs at a common pace. Compress gaps
    // without letting cars pass on track. Stops still cost time in the lane.
    const paces = neutral ? times.filter((_, j) => j !== before).map(r => r.time).sort((a, b) => a - b) : [];
    const pace = paces[Math.floor(paces.length / 2)];
    const leader = field[0].total;
    field.forEach((entry, j) => {
      const running = neutral ? pace - Math.min(5, (entry.total - leader) * 0.3) : times[j].time;
      times[j].time = round3(running + times[j].pit);
      entry.total = round3(entry.total + times[j].time);
    });
    field.sort((a, b) => a.total - b.total);
    const { time, pit, events, hot } = times[before];
    if (lap === day.change) events.unshift(['Track drying', 'Damp track', 'Heavy rain'][weather.rain]);
    if (neutral !== day.neutral(lap - 1)) events.unshift(neutral ? 'Safety car deployed' : 'Green flag');
    history.push({ ...now, time, total: player.total, compound: player.compound, wear: Math.round(player.wear * 100),
      mode: call.mode, pit, events, position: field.indexOf(player) + 1, gap: round3(player.total - field[0].total), hot, heat: player.heat, sick: player.sick });
  }
  const order = field.map(({ team, color, you, grid, total, compound, stops }) =>
    ({ team, color, you, grid, total, gap: round3(total - field[0].total), compound, stops }));
  const finished = history.length === laps;
  return { laps, grid: player.grid, forecast: day.forecast, safety: day.safety, position: field.indexOf(player) + 1,
    order, history, finished, next: finished ? null : conditions(history.length + 1) };
}
