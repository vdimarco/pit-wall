// Unscored practice. Rebuild the field from the submitted calls so a session can
// survive a reload or a new function instance without a server-side save.
import { MODES } from '../public/risk.js';
import { PARTS, SETUP, TYRES } from './data.js';
import { raceDay } from './grandprix.js';
import { rivals } from './rivals.js';
import { developmentFor, drive, pitLoss } from './command-lap.js';
import { opportunity, rivalCall, rivalPlan } from './command-strategy.js';
import { carModel, fuelAt, geometry, raceLaps, rng, simulateLap, telemetry, validateBuild } from './sim.js';

const round3 = (v) => Math.round(v * 1000) / 1000;
const tyre = (id) => typeof id === 'string' && Object.hasOwn(TYRES, id);
const validMode = mode => typeof mode === 'string' && Object.hasOwn(MODES, mode);
const validPace = pace => ['attack', 'balanced', 'protect'].includes(pace);

function readCalls(calls, laps) {
  if (!Array.isArray(calls) || calls.length > laps) throw new Error(`Use up to ${laps} lap calls`);
  return calls.map((call, i) => {
    if (!validMode(call?.mode)) throw new Error('Pick an engine mode');
    const { mode, pace = 'balanced', pit, changes = [] } = call;
    if (!validPace(pace)) throw new Error('Pick a driver pace');
    if (pit != null) {
      if (!i) throw new Error('Choose your starting tyre before the first lap');
      if (!tyre(pit)) throw new Error('Pick a tyre for the pit stop');
    }
    if (!Array.isArray(changes) || changes.length > 12) throw new Error('Use up to 12 changes per lap');
    let last = 0;
    const orders = changes.map(change => {
      if (!Number.isFinite(change?.at) || change.at < 0.01 || change.at > 0.99 || change.at <= last) {
        throw new Error('Order changes by lap fraction, from 0.01 to 0.99');
      }
      if (!validMode(change.mode) || !validPace(change.pace)) throw new Error('Pick an engine mode and pace for each change');
      if (change.pit != null) throw new Error('Pit stops are only available at the start of a lap');
      last = change.at;
      return { at: change.at, mode: change.mode, pace: change.pace };
    });
    return { mode, pace, pit, changes: orders };
  });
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

function referenceLap(player, geo, weather, laps) {
  const model = carModel(player.build, geo, weather, {
    compound: player.compound, fuel: fuelAt(1, laps), attack: player.attack, mode: MODES.normal,
  });
  return telemetry(simulateLap(model, geo).speeds, model.vLimit);
}

export function runCommand({ car, setup, compound, attack, calls = [], development }, info, { grid = 10, team = 'You', color = '#ff5148' } = {}) {
  const build = validateBuild(car, setup);
  if (!tyre(compound)) throw new Error('Pick a starting tyre');
  if (!Number.isInteger(attack) || attack < 1 || attack > 5) throw new Error('Attack is 1 to 5');
  const geo = geometry(info.trackId);
  const laps = raceLaps(geo);
  const orders = readCalls(calls, laps);

  // Qualifying supplies the field, never the daily Grand Prix strategies or results.
  const seed = `command-${info.number}`;
  const day = raceDay(info, laps, seed);
  const field = rivals(info.number, 'quali').toSorted((a, b) => a.score - b.score).map((r, i) => ({
    id: r.id, team: r.team, color: r.color, you: false, build: rivalBuild(r.input, i),
    ...rivalPlan(r.id, info.weather.rain),
  }));
  // A rival sheds debris just before a scheduled safety car. Pick by the
  // original grid so the player's decisions cannot reroll the incident.
  const accident = field[Math.floor(rng(`${seed}-debris`)() * field.length)];
  const player = { id: 'player', team, color, you: true, build, attack, compound, style: build.parts.driver.note };
  field.splice(grid - 1, 0, player);
  field.forEach((entry, i) => {
    const key = `${seed}-${entry.id}`;
    Object.assign(entry, { grid: i + 1, seed: key, random: rng(key), limit: rng(`${key}-engine`)(),
      bonus: developmentFor(entry.build.parts.driver, entry.you ? development : null),
      mode: 'normal', pace: 'balanced', pit: false, pitLoss: 0, flatSpot: false,
      total: 0, age: 0, stops: 0, wear: 0, heat: 0, strain: 0, sick: false });
  });
  const conditions = (lap) => ({ lap, weather: day.weatherAt(lap), neutral: day.neutral(lap) });
  const history = [];
  let film;
  for (const [i, call] of orders.entries()) {
    const now = conditions(i + 1);
    const { lap, neutral, weather } = now;
    const before = field.indexOf(player);
    const track = { ...now, laps };
    const times = field.map((entry, j) => {
      const chasing = j > 0 && entry.total - field[j - 1].total <= 1.2;
      const order = entry.you ? call : rivalCall(entry, track, day.change === lap, chasing);
      return drive(entry, order, track, geo, chasing, entry.you && orders.length === lap);
    });
    const incidents = times.flatMap(result => result.incidents);
    if (!neutral && day.neutral(lap + 1)) {
      times[field.indexOf(accident)].time += 6;
      accident.repair = true;
      incidents.unshift({ kind: 'damage', team: accident.team, text: `${accident.team} spun and shed debris. Safety car next lap.` });
    }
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
    film = times[before].film;
    if (lap === day.change) events.unshift(['Track drying', 'Damp track', 'Heavy rain'][weather.rain]);
    if (neutral !== day.neutral(lap - 1)) events.unshift(neutral ? 'Safety car deployed' : 'Green flag');
    history.push({ ...now, time, total: player.total, compound: player.compound, wear: Math.round(player.wear * 100),
      startMode: call.mode, startPace: call.pace, changes: call.changes, mode: player.mode, pace: player.pace, pit,
      events, incidents, position: field.indexOf(player) + 1, gap: round3(player.total - field[0].total),
      hot, heat: Math.round(player.heat), sick: player.sick, flatSpot: player.flatSpot });
  }
  const order = field.map(({ id, team, color, you, grid, total, compound, stops, style, build, wear, pit, pitLoss, mode, pace }) =>
    ({ id, team, color, you, grid, total, gap: round3(total - field[0].total), compound, stops, style,
      driver: build.parts.driver.name, wear: Math.round(wear * 100), pit, pitLoss, mode, pace }));
  const finished = history.length === laps;
  const next = finished ? null : conditions(history.length + 1);
  if (next) {
    next.pitLoss = pitLoss(player, next.neutral);
    next.opportunity = opportunity(player, next, field, laps);
  }
  return { laps, grid: player.grid, forecast: day.forecast, safety: day.safety, position: field.indexOf(player) + 1,
    order, history, finished, next, ...(film ?? referenceLap(player, geo, info.weather, laps)) };
}
