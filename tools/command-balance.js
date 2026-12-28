// Run with node tools/command-balance.js [days]. Strategies only react to weather
// and safety flags when a player can see them. The tuned benchmark deliberately
// uses the best AI qualifying setup on pole as a reference, not a human playtest.
import { runCommand } from '../server/command.js';
import { raceId } from '../server/calendar.js';
import { raceDay } from '../server/grandprix.js';
import { roundInfo, geometry, raceLaps } from '../server/sim.js';
import { rivals } from '../server/rivals.js';
import { SETUP } from '../server/data.js';

const car = { engine: 'kestrel', aero: 'blade', suspension: 'steel', brakes: 'stock', driver: 'lindqvist', crew: 'solid' };
const setup = Object.fromEntries(SETUP.map(s => [s.id, s.def]));
const days = Number(process.argv[2] ?? 6);
if (!Number.isSafeInteger(days) || days < 1) throw new Error('Choose a positive number of days');
const results = [];
const time = run => run.total;
for (let day = 361; day < 361 + days; day++) for (let race = 0; race < 10; race++) {
  const info = roundInfo(raceId(day, race));
  const laps = raceLaps(geometry(info.trackId));
  const sim = raceDay(info, laps, `command-${info.number}`);
  const track = Array.from({ length: laps }, (_, i) => ({ lap: i + 1, rain: sim.weatherAt(i + 1).rain, neutral: sim.neutral(i + 1) }));
  const session = ({ mode = () => 'normal', pace = () => 'balanced', tyre = 'hard', pit = 'weather', grid = 10, ...build } = {}) => {
    const compound = [tyre, 'inter', 'wet'][info.weather.rain];
    let stopped = false;
    const calls = track.map((lap, i) => {
      const call = { mode: mode(lap), pace: pace(lap) };
      if (i && pit !== 'stay' && lap.rain !== track[i - 1].rain) {
        call.pit = [laps - i > 7 ? 'hard' : 'medium', 'inter', 'wet'][lap.rain];
        stopped = true;
      } else if (!stopped && !lap.rain && (pit === 'half' || pit === 'early') &&
        (i === Math.floor(laps / 2) || (pit === 'early' && lap.neutral && i >= 3))) {
        call.pit = 'hard';
        stopped = true;
      }
      return call;
    });
    return runCommand({ car, setup, attack: 3, ...build, compound, calls }, info, { grid }).history.at(-1);
  };
  const push = () => 'push';
  const pushGreen = ({ neutral }) => neutral ? 'save' : 'push';
  const fastest = [...rivals(info.number, 'quali')].sort((a, b) => a.score - b.score)[0].input;
  const runs = {
    normal: session(), push: session({ mode: push }), save: session({ mode: () => 'save' }),
    pushGreen: session({ mode: pushGreen }),
    sprint: session({ mode: ({ neutral, lap }) => neutral ? 'save' : lap > laps - 3 ? 'push' : 'normal' }),
    alternate: session({ mode: ({ neutral, lap }) => neutral || lap % 3 === 0 ? 'save' : 'push' }),
    noStop: session({ pit: 'stay' }), soft: session({ tyre: 'soft', pit: 'stay' }),
    medium: session({ tyre: 'medium' }), half: session({ tyre: 'medium', pit: 'half' }),
    early: session({ tyre: 'medium', pit: 'early' }),
    protectPace: session({ pace: () => 'protect' }), attackPace: session({ pace: () => 'attack' }),
    lateAttack: session({ pace: ({ lap }) => lap > laps - 2 ? 'attack' : 'balanced' }),
    career: session({ development: { wing: 3, turbo: 3, factory: 3, crew: 3, signed: true } }),
    gentle: session({ attack: 1 }), attack: session({ attack: 5 }),
    pole: session({ grid: 1 }), pricey: session({ car: { ...car, driver: 'vasquez' } }),
    tuned: session({ ...fastest, attack: 2, grid: 1, mode: pushGreen }),
  };
  results.push({ info, change: sim.change, safety: track.some(l => l.neutral), runs });
}

const mean = xs => xs.length ? (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2) : 'n/a';
console.log(`${results.length} sessions, ${new Set(results.map(r => r.info.trackId)).size} tracks. Baseline: starter P10, attack 3, Normal, Hard in the dry, change with weather.`);
console.table(Object.keys(results[0].runs).map(name => {
  const trials = results.map(r => r.runs[name]);
  return { name, 's vs baseline': mean(results.map(({runs}) => time(runs[name]) - time(runs.normal))),
    'mean finish': mean(trials.map(t => t.position)), wins: trials.filter(t => t.position === 1).length,
    'power losses': trials.filter(t => t.sick).length };
}));
const compare = (a, b, filter = () => true) => {
  const delta = results.filter(filter).map(({runs}) => time(runs[a]) - time(runs[b]));
  console.log(`${a} vs ${b} over ${delta.length} races: ${delta.filter(x => x < 0).length} faster, ${delta.filter(x => x > 0).length} slower, mean ${mean(delta)} s`);
};
compare('push', 'normal');
compare('sprint', 'normal');
compare('sprint', 'push');
compare('save', 'push');
compare('pushGreen', 'push', r => r.safety);
compare('alternate', 'push');
compare('noStop', 'normal', r => r.change);
compare('early', 'half', r => r.safety && !r.info.weather.rain);
compare('half', 'medium', r => !r.change && !r.info.weather.rain);
compare('half', 'normal', r => !r.change && !r.info.weather.rain);
compare('protectPace', 'normal');
compare('attackPace', 'normal');
compare('lateAttack', 'normal');
compare('career', 'normal');
compare('gentle', 'attack');
compare('pricey', 'normal');
compare('pole', 'normal');
