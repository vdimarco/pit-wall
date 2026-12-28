// What the driver says on the radio. It comes from re-running the lap with one thing changed,
// so the advice is true to the simulation. Better drivers notice more things and judge how big they are.
import { BUDGET, PARTS, SETUP, TYRES } from './data.js';
import { carModel, simulateLap } from './sim.js';

const SAY = {
  fwing: { up: 'There is time in the corners. I want more front wing.', down: 'We are quicker with less front wing. Take some out.' },
  rwing: { up: 'I need more grip in the fast stuff. Give me more rear wing.', down: 'We are dragging a parachute down the straights. Trim the rear wing.' },
  gear: { up: 'I run out of revs before the braking zone. Longer gears.', down: 'It bogs down out of the slow corners. Shorter gears.' },
  ride: { up: 'The floor keeps hitting the ground. Raise it.', down: 'We are sitting too high and losing downforce. Lower it.' },
  stiff: { up: 'It rolls and wallows on turn-in. Stiffen it up.', down: 'It skips over every bump. Soften it.' },
  bias: { up: 'The rears lock on the way in. Brake bias forward.', down: 'I keep locking the fronts. Brake bias rearward.' },
  cooling: { up: 'Engine temps are through the roof, I am losing power. Open the cooling.', down: 'Temps are very comfortable. Close the bodywork a bit.' },
};

// Reports kept from before the direction was sent along get it back from their words.
export const wayOf = (line) => line.way ?? ['up', 'down'].find((w) => SAY[line.part]?.[w] === line.text);

// The quickest car within two part swaps and the budget, with the setup left as it is.
// When two swaps are not enough, any car in the budget, set up again from here.
const SLOTS = Object.keys(PARTS);
export function betterCar(event, build, value) {
  const { parts, tune } = build;
  // over a race, tyre care, stops and mistakes count too
  const worth = (p, t = tune) => value({ parts: p, tune: t }) + (event === 'race' ? 0.6 / p.driver.care + p.crew.stop / 12 + (1 - p.driver.steady) * 1.2 : 0);
  const now = worth(parts);
  let best = null;
  const consider = (p, t, swaps, gain) => {
    // A second swap has to earn its place.
    if (!swaps.length || gain - swaps.length * 0.04 <= (best ? best.gain - best.swaps.length * 0.04 : 0.05)) return;
    best = { gain, build: { parts: p, tune: t }, retune: t !== tune,
      swaps: swaps.map((slot) => ({ slot, from: parts[slot].name, to: p[slot].name })) };
  };
  const attempt = (p) => {
    if (SLOTS.reduce((sum, slot) => sum + p[slot].cost, 0) > BUDGET) return;
    const swaps = SLOTS.filter((slot) => p[slot] !== parts[slot]);
    consider(p, tune, swaps, now - worth(p));
  };
  // Simulate each single swap once, then every distinct pair.
  for (const [n, a] of SLOTS.entries()) for (const i of PARTS[a].items) {
    if (i === parts[a]) continue;
    const single = { ...parts, [a]: i };
    attempt(single);
    for (const b of SLOTS.slice(n + 1)) for (const j of PARTS[b].items) {
      if (j !== parts[b]) attempt({ ...single, [b]: j });
    }
  }
  if (best?.gain > 0.15) return best;
  let cars = [{}];
  for (const slot of SLOTS) {
    // only a race has pit stops
    const items = slot === 'crew' && event !== 'race' ? PARTS.crew.items.slice(0, 1) : PARTS[slot].items;
    cars = cars.flatMap((c) => items.map((i) => ({ ...c, [slot]: i })));
  }
  cars = cars.filter((c) => SLOTS.reduce((sum, slot) => sum + c[slot].cost, 0) <= BUDGET).map((c) => ({ c, v: worth(c) })).sort((a, b) => a.v - b.v).slice(0, 10);
  for (const { c, v } of cars) {
    let t = tune;
    let low = v;
    for (const step of [2, 1]) for (let moved = true; moved;) {
      moved = false;
      for (const s of SETUP) for (const d of [-step, step]) {
        const x = t[s.id] + d;
        if (x < s.min || x > s.max) continue;
        const w = worth(c, { ...t, [s.id]: x });
        if (w < low - 1e-4) { low = w; t = { ...t, [s.id]: x }; moved = true; }
      }
    }
    const swaps = SLOTS.filter((slot) => c[slot].id !== parts[slot].id && !(slot === 'crew' && event !== 'race' && SLOTS.reduce((sum, x) => sum + (x === 'crew' ? parts.crew : c[x]).cost, 0) <= BUDGET));
    consider(c, t, swaps, now - low);
  }
  return best;
}
const LOOK = { engine: 'the engine', aero: 'the aero package', suspension: 'the suspension', brakes: 'the brakes', driver: 'the driver, and yes, that hurts to say', crew: 'the pit crew' };
function partsLine(event, better, feel) {
  // a rookie only knows where it hurts
  if (feel < 2) return { part: 'parts', text: `The setup is close. The time is in ${LOOK[better.swaps[0].slot]}.`, size: null };
  const list = better.swaps.map((s) => `${s.from} for ${s.to}`);
  const swaps = list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0];
  const worth = event === 'trap' ? `${(better.gain * 10).toFixed(1)} km/h` : `${better.gain.toFixed(1)} s a lap`;
  return { part: 'parts', text: `The setup is close. Now the car itself is holding us back. Swap ${swaps}. I make that about ${worth}, inside the budget.${better.retune ? ' Set her up again after, I will talk you through it.' : ''}`, size: better.gain > 0.4 ? 'big' : better.gain > 0.15 ? 'medium' : 'small' };
}

export function driverFeedback(event, build, geo, weather, compound, result, load, raceGain) {
  const { driver } = build.parts;
  // The race radio explains how to finish. A partial race can't prove a pace gain.
  if (result.dnf) return { driver: driver.name, lines: [] };
  const lapOf = (b, tyre = compound) => {
    const model = carModel(b, geo, weather, { compound: tyre, ...load });
    return simulateLap(model, geo, { drs: event !== 'race' && !weather.rain });
  };
  const lap = (tune) => lapOf({ parts: build.parts, tune });
  // lower is better for every event
  const value = (r) => (event === 'trap' ? -r.top / 10 : r.time);
  const base = value(lap(build.tune));
  const ideas = [];
  for (const s of SETUP) {
    let best = null;
    for (const step of [-2, 2]) {
      const v = Math.min(s.max, Math.max(s.min, build.tune[s.id] + step));
      if (v === build.tune[s.id]) continue;
      const tune = { ...build.tune, [s.id]: v };
      const estimate = base - value(lap(tune));
      if (estimate <= 0.03) continue;
      const gain = raceGain ? raceGain({ parts: build.parts, tune }) : estimate;
      if (gain > 0.03 && (!best || gain > best.gain)) best = { id: s.id, way: step > 0 ? 'up' : 'down', gain };
    }
    if (best) ideas.push(best);
  }
  ideas.sort((a, b) => b.gain - a.gain);

  const lines = ideas.slice(0, driver.feel).map((i) => ({
    part: i.id,
    way: i.way,
    text: SAY[i.id][i.way],
    size: driver.feel < 2 ? null : i.gain > 0.4 ? 'big' : i.gain > 0.15 ? 'medium' : 'small',
  }));
  // A new team can have a lot of unused budget. If a single upgrade beats
  // all the slider changes, tell the player which option to look at in Car.
  const overheated = ideas.some(i => i.id === 'cooling' && i.way === 'up' && i.gain > .4);
  if (event === 'quali' && !overheated && driver.feel >= 2 && build.cost < BUDGET && ideas[0]?.gain >= .15) {
    let best = null;
    for (const slot of SLOTS) for (const item of PARTS[slot].items) {
      const extra = item.cost - build.parts[slot].cost;
      if (extra <= 0 || extra + build.cost > BUDGET || slot === 'crew') continue;
      const gain = base - value(lapOf({ ...build, parts: { ...build.parts, [slot]: item } }));
      if (gain > (best?.gain ?? ideas[0].gain)) best = { gain, slot, item, extra };
    }
    if (best) {
      const { gain, slot, item, extra } = best;
      lines.unshift({ part: 'parts', suggest: { slot, id: item.id }, size: gain > .4 ? 'big' : 'medium',
        text: `Try ${item.name} for ${extra} more credits. On that setup we could gain about ${gain.toFixed(1)} s.` });
      lines.splice(driver.feel);
    }
  }
  // once the setup is close, the parts are what is left
  if (!ideas.length || ideas[0].gain < 0.15) {
    const better = betterCar(event, build, (b) => value(lapOf(b)));
    if (better && raceGain) better.gain = raceGain(better.build);
    if (better?.gain > 0.05) { lines.unshift(partsLine(event, better, driver.feel)); lines.splice(Math.max(1, driver.feel)); }
  }
  if (event !== 'race' && !(weather.rain > 0 && ['soft', 'medium', 'hard'].includes(compound)) && !(weather.rain === 0 && ['inter', 'wet'].includes(compound))) {
    const [tyre, gain] = Object.keys(TYRES).map((t) => [t, base - value(lapOf(build, t))]).sort((a, b) => b[1] - a[1])[0];
    if (gain > 0.1) { lines.unshift({ part: 'tyres', text: `Wrong tyre. ${TYRES[tyre].name} would be quicker today.`, size: gain > 0.4 ? 'big' : 'medium' }); lines.splice(Math.max(1, driver.feel)); }
  }
  if (!lines.length) lines.push({ part: null, text: 'That is everything. I can’t find time in the setup or in any part we can afford.', size: null });

  if (event === 'race') {
    const tired = result.stints.reduce((a, b) => (b.wear > a.wear ? b : a));
    const worst = tired.wear;
    const fix = [result.stints.length < 4 && tired.laps > 1 && 'Make that stint shorter', ['soft', 'medium'].includes(tired.compound) && 'use a harder tyre'].filter(Boolean).join(' or ');
    if (worst > 65) lines.push({ part: 'tyres', text: `The tyres fell off a cliff, ${worst}% worn.${fix ? ` ${fix[0].toUpperCase()}${fix.slice(1)}.` : ''}`, size: null });
    else if (worst < 35) lines.push({ part: 'tyres', text: `Tyres had loads left, only ${worst}% worn.${['medium', 'hard'].includes(tired.compound) ? ' Try a softer one.' : ' It could run longer.'}`, size: null });
  }
  if (weather.rain === 0 && (compound === 'inter' || compound === 'wet')) lines.unshift({ part: 'tyres', text: 'It’s dry! Get these rain tyres off.', size: 'big' });
  if (weather.rain > 0 && ['soft', 'medium', 'hard'].includes(compound)) lines.unshift({ part: 'tyres', text: 'It’s wet out here and I’m on slicks!', size: 'big' });
  return { driver: driver.name, lines };
}
