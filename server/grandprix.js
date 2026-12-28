// The Grand Prix from day 360 on: grid slots, a safety car, changing weather, engine modes and breakdowns.
// What happens in a race (rain, safety car, luck) depends on the race only, so it is the same for every player.
import { TYRES } from './data.js';
import { MODES, RELIABLE_FROM, engineRisk } from '../public/risk.js';
import { dayOf } from './calendar.js';
import { carModel, simulateLap, wearPerLap, warmUp, fuelAt, raceLaps, checkStrategy, rng, telemetry } from './sim.js';

export const GP_FROM = 360; // the first day with these rules
export const GRID = 10; // nine AI teams and you
export const CALLS_FROM = 362; // the first day a scored race may carry calls made during the race
export const DNF = 90_000; // scores from here up are cars that did not finish
export { MODES };
// seconds lost for each car ahead of you on the grid, and how often the safety car comes out
const TRAFFIC = { harbour: 1.7, summit: 1.2, marsh: 1, dunes: 1.3, velodrome: 0.7 };
const SAFETY = { harbour: 0.6, summit: 0.4, marsh: 0.3, dunes: 0.4, velodrome: 0.3 };
const SAFETY_LAPS = 3;
const round3 = (x) => Math.round(x * 1000) / 1000;

// Calls made while the race is on. One made during lap 5 can bring the car in at the end of lap 5;
// a new engine mode or attack level counts from lap 6. Everything before the call stays as it was.
function checkCalls(calls, laps) {
  if (!Array.isArray(calls) || calls.length > laps) throw new Error('Too many calls');
  let last = 0;
  for (const c of calls) {
    if (!Number.isInteger(c?.lap) || c.lap <= last || c.lap >= laps) throw new Error('A call must be made before the last lap');
    if (c.pit !== undefined && c.pit !== 'stay' && !TYRES[c.pit]) throw new Error('Pick a tyre');
    if (c.mode !== undefined && !MODES[c.mode]) throw new Error('Pick an engine mode');
    if (c.attack !== undefined && (!Number.isInteger(c.attack) || c.attack < 1 || c.attack > 5)) throw new Error('Attack is 1 to 5');
    last = c.lap;
  }
  return new Map(calls.map((c) => [c.lap, c]));
}

// What the race will bring. Only `forecast` and `safety` may be shown before a run.
export function raceDay(info, laps, seed = `gp-day-${info.number}`) {
  const random = rng(seed);
  const { rain } = info.weather;
  const chance = [0.1, 0.3, 0.5, 0.7, 0.9][Math.floor(random() * 5)];
  const changes = random() < chance;
  const lap = 3 + Math.floor(random() * (laps - 5)); // the first lap in the new weather
  const from = Math.max(2, lap - Math.floor(random() * 4));
  const roll = random();
  const to = rain === 0 ? (roll < 0.65 ? 1 : 2) : rain === 1 ? (roll < 0.5 ? 0 : 2) : 1;
  const safe = random() < SAFETY[info.trackId];
  const out = 2 + Math.floor(random() * (laps - SAFETY_LAPS - 2));
  return {
    forecast: { chance, from, until: Math.min(laps, from + 3), rain: to },
    safety: SAFETY[info.trackId],
    change: changes ? lap : null,
    weatherAt: (n) => (changes && n >= lap ? { rain: to, temp: info.weather.temp - (to - rain) * 3 } : info.weather),
    neutral: (n) => safe && n >= out && n < out + SAFETY_LAPS,
  };
}

const slick = (id) => id !== 'inter' && id !== 'wet';
// the tyre the team fits when the weather turns, or null to stay out
function betterTyre(current, rain, left) {
  // with a few laps left, a stop costs more than the wrong tyre
  if (rain === 0) return slick(current) || left < 5 ? null : left > 9 ? 'medium' : 'soft';
  const want = rain === 2 ? 'wet' : 'inter';
  return slick(current) || (current !== want && left > 9) ? want : null;
}

// Both the scored Grand Prix and interactive practice use the same on-track model.
// Pit lane time and engine failures are handled by the individual race rules.
export function driveLap(build, geo, { lap, laps, grid, weather, neutral, compound, age, wear, attack, mode, sick }, random) {
  const { driver } = build.parts;
  const fuel = fuelAt(lap, laps);
  const model = carModel(build, geo, weather, { compound, fuel, wear, attack, mode });
  if (sick) model.power *= 0.95;
  const run = simulateLap(model, geo);
  let time = run.time;
  if (neutral) time *= 1.35;
  if (age === 0) time += warmUp(compound, weather) + (lap === 1 ? 3.2 : 0);
  time += (grid - 1) * TRAFFIC[geo.track.id] * 0.4 * 0.6 ** (lap - 1); // fades as the field spreads out
  // two draws every lap, so changing the plan does not reshuffle the luck
  const luck = random();
  const size = random();
  const slip = (1 - driver.steady) * (0.35 + 0.16 * (attack - 1) + weather.rain * 0.3 + Math.max(0, wear - 0.6));
  const lost = !neutral && luck < slip ? 0.6 + size * 2.4 : 0;
  time += lost;
  const worn = Math.min(1, wear + wearPerLap(build, geo, weather, { compound, fuel, attack }) * (neutral ? 0.4 : 1));
  return { time, lost, run, vLimit: model.vLimit, worn, hot: model.overheat > 0 };
}

export function runGrandPrix(build, geo, info, { stints, attack, mode, onRain, onSafety, calls = [] }, { seed, grid }) {
  const laps = raceLaps(geo);
  checkStrategy(stints, laps, info.weather.rain);
  if (!Number.isInteger(attack) || attack < 1 || attack > 5) throw new Error('Attack is 1 to 5');
  if (!MODES[mode]) throw new Error('Pick an engine mode');
  const ordered = checkCalls(calls, laps);
  let called = 0; // the lap of the last word on tyres
  const day = raceDay(info, laps);
  const { crew } = build.parts;
  const random = rng(seed);

  // One draw decides how much this engine will take. The plan decides how much you ask of it.
  const fate = random();
  const failLap = 4 + Math.floor(random() * (laps - 5));
  const engineNow = () => engineRisk(build.parts.engine, build.tune.cooling, attack, mode, info.weather.temp, dayOf(info.number));
  let { risk, hot } = engineNow();
  let trouble = null;

  const plan = stints.map((s) => ({ ...s }));
  const out = { laps: [], events: [], stints: [], rain: [], neutral: [], wears: [] };
  const say = (lap, text) => out.events.push({ lap, text });
  let total = 0;
  let film = null; // the last lap at racing speed, for the replay
  let wear = 0;
  let age = 0;
  let early = false; // one early stop per safety car
  let tyre = plan.shift();
  const endStint = () => out.stints.push({ compound: tyre.compound, laps: age, wear: Math.round(wear * 100) });

  for (let lap = 1; lap <= laps; lap++) {
    const weather = day.weatherAt(lap);
    const neutral = day.neutral(lap);
    if (lap === day.change) say(lap, ['The track is drying', weather.rain > info.weather.rain ? 'Rain arrives' : 'The rain eases', 'Heavy rain arrives'][weather.rain]);
    if (neutral && !day.neutral(lap - 1)) say(lap, 'Safety car');
    if (lap === failLap) { // how the engine is being used by now decides it
      const { failure, trouble: threshold } = engineNow();
      trouble = fate < failure ? 'stops' : fate < threshold ? 'sick' : null;
    }
    if (lap === failLap && trouble === 'stops') { say(lap, 'The engine lets go. Out of the race'); break; }
    if (lap === failLap && trouble === 'sick') say(lap, 'Engine trouble, down on power to the end');

    const compound = tyre.compound;
    const { time, lost, run, vLimit, worn } = driveLap(build, geo, {
      lap, laps, grid, weather, neutral, compound, age, wear, attack, mode: MODES[mode], sick: trouble === 'sick' && lap >= failLap,
    }, random);
    if (lost) say(lap, `${build.parts.driver.name} ran wide (+${lost.toFixed(1)}s)`);
    if (!neutral) film = [run.speeds, vLimit];
    wear = worn;
    age++;
    total += time;
    out.laps.push(round3(time));
    out.rain.push(weather.rain);
    out.neutral.push(neutral);
    out.wears.push(Math.round(worn * 100));

    // ---- box at the end of this lap? ----
    const left = laps - lap;
    if (!left) break;
    const order = ordered.get(lap);
    if (order) {
      attack = order.attack ?? attack;
      mode = order.mode ?? mode;
      ({ risk, hot } = engineNow());
      if (order.pit) { called = lap; plan.length = 0; tyre.laps = age + left; }
    }
    const due = tyre.laps - age;
    // the pit wall's own call stands until the weather changes again
    const wanted = onRain === 'switch' && day.change && lap >= day.change && called < day.change && left > 1 ? betterTyre(compound, weather.rain, left) : null;
    let next = null;
    let why = '';
    if (order?.pit && order.pit !== 'stay') {
      next = { compound: order.pit, laps: left };
      why = ' on your call';
    } else if (wanted) {
      next = { compound: wanted, laps: left };
      plan.length = 0;
      why = ' for the weather';
    } else if (due <= 0) next = plan.shift();
    else if (neutral && !early && age > 1 && onSafety === 'pit' && plan.length && due <= 6) {
      next = plan.shift();
      next.laps += due;
      early = true;
      why = ' under the safety car';
    }
    // a planned tyre that no longer suits the weather is not fitted
    const misfit = next && !wanted && !order?.pit && onRain === 'switch' && day.change && lap >= day.change ? betterTyre(next.compound, weather.rain, Math.max(left, 5)) : null;
    if (misfit) {
      plan.length = 0;
      const lasts = wear + (wear / age) * left < 0.65;
      if (lasts && !betterTyre(compound, weather.rain, 10)) { tyre.laps = age + left; next = null; } else next = { compound: misfit, laps: left };
    }
    if (next) {
      const stop = crew.stop + rng(`${seed}-stop-${lap}`)() * 0.4;
      total += (neutral ? 9 : 19) + stop;
      say(lap, `Pit stop ${stop.toFixed(1)}s${why}, on to ${TYRES[next.compound].name}`);
      endStint();
      tyre = next;
      wear = 0;
      age = 0;
    }
  }
  if (age) endStint();
  const dnf = out.laps.length < laps;
  if (called && !dnf && !info.weather.rain && !out.rain.some(Boolean) && new Set(out.stints.map((s) => s.compound)).size < 2) throw new Error('A dry race needs two different tyres. Stop for another kind.');
  return { ...out, ...(film && telemetry(...film)), score: dnf ? DNF + (laps - out.laps.length) * 100 : round3(total), grid, risk, hot, ...(dnf && { dnf }), ...(trouble === 'sick' && { sick: true }),
    traffic: Math.round((grid - 1) * TRAFFIC[info.trackId] * 10) / 10 };
}

// Radio lines about the race itself. The setup lines come from feedback.js.
export function raceRadio(result, info) {
  const lines = [];
  if (result.dnf && dayOf(info.number) >= RELIABLE_FROM) {
    lines.push({ part: 'mode', text: `${result.hot ? 'The engine overheated.' : 'The engine let go.'} A Kestrel in Save with cooling at 10 will get us home.`, size: 'big' });
  } else if (result.dnf) lines.push({ text: `She just died on me. ${result.hot ? 'It was cooking: open the cooling or turn the engine down.' : 'Turn the engine down, or buy one that lasts.'}`, size: 'big' });
  else if (result.sick) lines.push({ part: 'mode', text: result.risk === 0 ? 'We lost power, but Save got us to the flag.' : 'I lost power in the race. We are asking too much of this engine.', size: 'medium' });
  const lap = result.laps.length;
  let bad = 0;
  let n = 0;
  for (const s of result.stints) for (let i = 0; i < s.laps && n < lap; i++, n++) {
    if (slick(s.compound) ? result.rain[n] > 0 : result.rain[n] === 0) bad++;
  }
  if (bad > 1) lines.push({ part: 'tyres', text: `${bad} laps on the wrong tyres for the weather. Plan the stop around it.`, size: 'big' });
  if (result.grid > 3) lines.push({ part: 'grid', text: `Starting P${result.grid} cost us about ${result.traffic} s in traffic. A better hot lap fixes that.`, size: result.traffic > 6 ? 'big' : 'medium' });
  return lines.slice(0, 2);
}
