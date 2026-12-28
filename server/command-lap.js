// Only the unranked race uses mid-lap orders, career development and recoverable heat.
import { engineRisk, MODES } from '../public/risk.js';
import { TYRES } from './data.js';
import { driveLap } from './grandprix.js';
import { rng, telemetry } from './sim.js';
import { slick } from './command-strategy.js';

const round3 = v => Math.round(v * 1000) / 1000;
const stage = n => Number.isInteger(n) && n >= 0 && n <= 3 ? n : 0;

export function developmentFor(driver, development) {
  const signed = development?.signed === true ? driver.id : null;
  return {
    green: stage(development?.wing) * 0.04 + (signed === 'tanaka' ? 0.1 : 0),
    push: stage(development?.turbo) * 0.1 + (signed === 'vasquez' ? 0.2 : 0),
    wet: signed === 'moreau' ? 0.2 : 0,
    crew: stage(development?.crew) * 0.3,
    wear: 1 - stage(development?.factory) * 0.03 - (signed === 'lindqvist' ? 0.05 : 0),
    mistake: signed === 'okafor' ? 0.75 : 1,
  };
}

export function pitLoss(car, neutral, variation = 0.2) {
  return round3((neutral ? 9 : 19) + car.build.parts.crew.stop + variation - car.bonus.crew + (car.repair ? 2.5 : 0));
}

// A cool setup buys more consecutive Push laps. This is distinct from the
// chance of permanent engine damage. Use unrounded heat across a lap boundary.
function engineMode(car, mode, risk, neutral, share, events) {
  const old = car.heat;
  const deficit = Math.max(-4, Math.min(3, risk.need - car.build.tune.cooling));
  const change = mode === 'push' ? 22 + 3 * deficit : mode === 'save' ? -39 + 2 * deficit : -8 + deficit;
  car.heat = Math.max(0, Math.min(100, old + share * (change - (neutral ? 8 : 0))));
  // Give a full lap of warning even if Push would cross 60% and 80% at once.
  const warning = Math.min(60, 81 - change);
  if (car.heat > 80 && old <= 80) events.push('Power limited by heat. Switch to Save to cool down.');
  else if (car.heat >= warning && old < warning) events.push('Heat rising. Above 80% we lose power.');
  else if (car.heat <= 80 && old > 80) events.push('Engine cooled. Heat limit cleared.');
  const setting = MODES[mode];
  if (car.heat <= 80) return setting;
  return { ...setting, power: setting.power * (1 - 0.04 * (car.heat - 80) / 20) };
}

// Repeating the same order must never change the result by splitting a segment.
function segments(call) {
  const orders = [{ at: 0, mode: call.mode, pace: call.pace }];
  for (const change of call.changes ?? []) {
    const prev = orders.at(-1);
    if (change.mode !== prev.mode || change.pace !== prev.pace) orders.push(change);
  }
  return orders;
}

export function drive(car, call, conditions, geo, chasing, record) {
  const { lap, laps, weather, neutral } = conditions;
  const { build, bonus } = car;
  const { driver } = build.parts;
  const events = [], incidents = [];
  const radio = (kind, own, rival) => {
    if (car.you) events.push(own);
    else incidents.push({ kind, team: car.team, text: `${car.team} ${rival}` });
  };
  car.pit = Boolean(call.pit);
  car.pitLoss = 0;
  if (car.pit) {
    car.pitLoss = pitLoss(car, neutral, rng(`${car.seed}-pit-${lap}`)() * 0.4);
    car.compound = call.pit;
    car.wear = 0;
    car.age = 0;
    car.stops++;
    const name = TYRES[call.pit].name;
    radio(car.repair ? 'repair' : 'pit', `Boxed for ${name} (+${car.pitLoss.toFixed(1)} s)`,
      `${car.repair ? 'repaired a broken wing and ' : ''}boxed for ${name}.`);
    car.flatSpot = car.repair = false;
  }

  // Each configuration runs on the same fuel, tyre age and pair of slip draws.
  // Weight its lap costs by distance driven. Only the latest player lap needs
  // telemetry, assembled from the matching distance range of each speed trace.
  const luck = car.random(), size = car.random();
  const orders = segments(call);
  const checkpoints = [];
  let time = 0, wear = 0, lost = 0, attacking = 0, hot = false, film;
  for (const [index, { at, mode, pace }] of orders.entries()) {
    const end = orders[index + 1]?.at ?? 1;
    const share = end - at;
    const effort = pace === 'attack' ? 1 : pace === 'protect' ? -1 : 0;
    const attack = Math.max(1, Math.min(5, car.attack + effort));
    const risk = engineRisk(build.parts.engine, build.tune.cooling, attack, mode, weather.temp);
    car.strain += share * risk.trouble / laps;
    if (!car.sick && car.strain > car.limit) {
      car.sick = true;
      radio('engine', 'Engine trouble. Down on power to the flag.', 'reported an engine problem.');
    }
    const setting = engineMode(car, mode, risk, neutral, share, events);
    let draw = 0;
    const result = driveLap(build, geo, {
      ...conditions, grid: car.grid, compound: car.compound, age: car.age, wear: car.wear,
      attack, mode: setting, sick: car.sick,
    }, () => draw++ ? size : luck);
    if (record) {
      const { speeds } = result.run;
      const lapFilm = telemetry(neutral ? speeds.map(v => v / 1.35) : speeds, result.vLimit);
      if (!film) film = lapFilm;
      else {
        const start = Math.ceil(at * film.trace.length);
        for (const key of ['trace', 'gears']) film[key].splice(start, Infinity, ...lapFilm[key].slice(start));
      }
    }
    let seconds = result.time - result.lost;
    let worn = result.worn - car.wear;
    if (!neutral) {
      seconds -= bonus.green + (mode === 'push' ? bonus.push : 0) + (weather.rain ? bonus.wet : 0);
      if (pace === 'attack') {
        attacking += share;
        seconds -= chasing && !car.pit ? 0.45 : 0.12;
      } else if (pace === 'protect') seconds += 0.26;
      // A dry green lap works the slicks in every major corner.
      if (!weather.rain && slick(car.compound)) {
        const scuff = geo.corners.length * 0.003 + geo.track.length * 0.000002;
        worn += scuff * (mode === 'push' ? 1.1 : mode === 'save' ? 0.9 : 1);
      }
    }
    time += share * seconds;
    wear += share * worn * (1 + 0.08 * effort);
    lost += share * result.lost * bonus.mistake;
    if (record && end < 1) checkpoints.push({ at: end, heat: round3(car.heat),
      wear: round3(Math.min(1, car.wear + bonus.wear * wear) * 100) });
    car.mode = mode;
    car.pace = pace;
    hot = result.hot || car.heat > 80;
  }
  if (lost) radio('wide', `${driver.name} ran wide (+${lost.toFixed(1)} s)`, 'ran wide.');
  if (!neutral && car.flatSpot) time += 1.2;
  // Pushing the braking point on worn rubber is fast in a duel but can damage
  // the tyre for the rest of the stint. This draw never reshuffles other luck.
  const lock = (1 - driver.steady) * (0.3 + car.wear + 0.25 * weather.rain);
  if (!car.flatSpot && attacking && rng(`${car.seed}-braking-${lap}`)() < lock * attacking) {
    car.flatSpot = true;
    lost += 1.6 * bonus.mistake;
    wear += 0.10;
    radio('lock', `${driver.name} locked up. Flat spot costs 1.2 s per green lap until we box.`, 'locked up and flat-spotted a tyre.');
  }
  const worn = Math.min(1, car.wear + bonus.wear * wear);
  if (car.wear <= 0.65 && worn > 0.65 && lap < laps) events.push('Tyre grip is falling away');
  car.wear = worn;
  car.age++;
  if (film) film.checkpoints = checkpoints;
  return { time: time + lost, pit: car.pitLoss, events, incidents, hot, film };
}
