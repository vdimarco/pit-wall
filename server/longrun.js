// Practice: a long run on one set of tyres, next to the other tyres that suit the weather. Never scored.
import { TYRES } from './data.js';
import { carModel, simulateLap, wearPerLap, warmUp, fuelAt, validateBuild, geometry } from './sim.js';

export const LONG = { name: 'Long Run', unit: 'time', lowerWins: true, runs: 12, practice: true };
const LENGTHS = [10, 20];
const WORN = 0.65; // past this the grip falls away quickly, see carModel
const round3 = (x) => Math.round(x * 1000) / 1000;

function stint(build, geo, weather, compound, laps, attack, detail) {
  const out = { compound, laps: [], wear: [], cliff: null };
  if (detail) Object.assign(out, { fuel: [], lost: [] });
  let wear = 0;
  for (let lap = 1; lap <= laps; lap++) {
    const fuel = fuelAt(lap, laps);
    const time = (w) => simulateLap(carModel(build, geo, weather, { compound, fuel, wear: w, attack }), geo).time;
    const pace = time(wear);
    if (wear > WORN) out.cliff ??= lap;
    out.laps.push(round3(pace + (lap === 1 ? warmUp(compound, weather) : 0)));
    if (detail) {
      out.fuel.push(Math.round(fuel));
      out.lost.push(round3(pace - time(0)));
    }
    wear = Math.min(1, wear + wearPerLap(build, geo, weather, { compound, fuel, attack }));
    out.wear.push(Math.round(wear * 100));
  }
  out.total = round3(out.laps.reduce((a, b) => a + b, 0));
  return out;
}

export function runLong({ car, setup, compound, laps, attack }, info) {
  const build = validateBuild(car, setup);
  if (!TYRES[compound]) throw new Error('Pick a tyre');
  if (!LENGTHS.includes(laps)) throw new Error('A long run is 10 or 20 laps');
  if (!Number.isInteger(attack) || attack < 1 || attack > 5) throw new Error('Attack is 1 to 5');
  const geo = geometry(info.trackId);
  const { weather } = info;
  const suited = weather.rain ? ['inter', 'wet'] : ['soft', 'medium', 'hard'];
  const mine = stint(build, geo, weather, compound, laps, attack, true);
  const others = suited.filter((id) => id !== compound).map((id) => stint(build, geo, weather, id, laps, attack));
  const best = [mine, ...others].reduce((a, b) => (b.total < a.total ? b : a));

  const name = TYRES[compound].name.toLowerCase();
  const worn = mine.wear.at(-1);
  const lines = [{
    text: mine.cliff ? `The ${name} tyres fall off a cliff on lap ${mine.cliff}. Box me before that.`
      : worn < 35 ? `Only ${worn}% worn after ${laps} laps. This ${name} set can go much further.`
        : `${worn}% worn after ${laps} laps, and the ${name} tyres are still holding on.`,
  }];
  lines.push({ text: best === mine ? `Nothing else beats the ${name} tyres over ${laps} laps without a stop.`
    : `Over ${laps} laps without a stop, the ${TYRES[best.compound].name.toLowerCase()} tyres are ${(mine.total - best.total).toFixed(1)} s quicker in total.` });
  return { score: mine.total, tyres: [mine, ...others], attack, radio: { driver: build.parts.driver.name, lines } };
}
