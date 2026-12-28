import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createGame } from '../server/game.js';
import { sqliteStore } from '../server/store-sqlite.js';
import { route } from '../server/http.js';
import { raceLaps, geometry, runEvent, roundInfo } from '../server/sim.js';
import { TRACKS, PARTS } from '../server/data.js';

const DAY = 86_400_000;
let clock = Date.UTC(2026, 11, 27, 12);
const car = { engine: 'kestrel', aero: 'blade', suspension: 'steel', brakes: 'stock', driver: 'lindqvist', crew: 'solid' };
const setup = { fwing: 6, rwing: 6, gear: 6, ride: 6, stiff: 6, bias: 56, cooling: 6 };

async function world() {
  const now = () => clock;
  const game = createGame({ store: sqliteStore(':memory:', now), now });
  const a = (await game.join({ team: 'Alpha', color: '#ff0000' })).token;
  const b = (await game.join({ team: 'Bravo', color: '#00ff00' })).token;
  return { game, a, b };
}
const quali = async (game, token, extra = {}) =>
  game.run(token, { event: 'quali', round: (await game.state(token)).round.number, car, setup, compound: 'soft', ...extra });

test('same car gives the same lap, a different setup gives a different one', async () => {
  const { game, a, b } = await world();
  assert.equal((await quali(game, a)).result.score, (await quali(game, b)).result.score);
  assert.notEqual((await quali(game, a, { setup: { ...setup, rwing: 1 } })).result.score, (await quali(game, b)).result.score);
});

test('the server rejects cheating inputs', async () => {
  const { game, a } = await world();
  const rich = { engine: 'tornado', aero: 'anvil', suspension: 'hydra', brakes: 'carbon', driver: 'vasquez', crew: 'elite' };
  await assert.rejects(quali(game, a, { car: rich }), /Over budget/);
  await assert.rejects(quali(game, a, { setup: { ...setup, rwing: 40 } }), /out of range/);
  await assert.rejects(quali(game, a, { round: 1 }), /new round/);
  await assert.rejects(game.run('nope', { round: 1 }), /Sign in/);
  await assert.rejects(game.join({ team: 'alpha', color: '#ffffff' }), /taken/);
});

test('runs are limited per round', async () => {
  const { game, a } = await world();
  for (let i = 0; i < 12; i++) await quali(game, a);
  await assert.rejects(quali(game, a), /No runs left/);
});

test('new teams are limited per address', async () => {
  const { game } = await world();
  for (let i = 0; i < 20; i++) await game.join({ team: `Team ${i}`, color: '#ffffff' }, 'addr');
  await assert.rejects(game.join({ team: 'One More', color: '#ffffff' }, 'addr'), /Too many/);
});

test('race checks the plan and always finishes with every lap', async () => {
  const { game, a } = await world();
  const { round } = await game.state(a);
  const laps = round.laps;
  const tyre = ['soft', 'inter', 'wet'][round.weather.rain];
  const other = round.weather.rain ? tyre : 'medium';
  const body = { event: 'race', round: round.number, car, setup, attack: 3 };
  await assert.rejects(game.run(a, { ...body, stints: [{ compound: tyre, laps: laps - 1 }] }), /add up/);
  const stints = [{ compound: tyre, laps: 5 }, { compound: other, laps: laps - 5 }];
  const first = (await game.run(a, { ...body, stints })).result;
  assert.equal(first.laps.length, laps);
  assert.equal((await game.run(a, { ...body, stints })).result.score, first.score);
});

test('rival setups stay hidden until the round closes, then points are paid', async () => {
  const { game, a, b } = await world();
  await quali(game, a);
  await quali(game, b, { setup: { ...setup, rwing: 1, stiff: 11 } });
  const n = (await game.state(a)).round.number;
  assert.ok((await game.board(a, { event: 'quali' })).rows.every((r) => !r.input));
  assert.equal((await game.season(a, {})).rows.length, 0);
  clock += DAY;
  assert.ok((await game.board(a, { event: 'quali', round: n })).rows.every((r) => r.input));
  assert.deepEqual((await game.season(a, {})).rows.map((r) => [r.points, r.yesterday]), [[25, 25], [18, 18]]);
  clock += DAY;
  assert.deepEqual((await game.season(a, {})).rows.map((r) => [r.points, r.yesterday]), [[25, 0], [18, 0]]);
  clock -= 2 * DAY;
});

test('a long run wears the tyres, is limited, and never scores', async () => {
  const { game, a } = await world();
  const { round } = await game.state(a);
  const body = { event: 'long', round: round.number, car, setup, compound: 'soft', attack: 3 };
  await assert.rejects(game.run(a, { ...body, laps: 15 }), /10 or 20/);
  for (const laps of [10, 20]) {
    const { result } = await game.run(a, { ...body, laps });
    const [mine] = result.tyres;
    assert.equal(mine.laps.length, laps);
    assert.ok(mine.wear.every((w, i) => i === 0 || w >= mine.wear[i - 1]));
    assert.equal(mine.lost[0], 0);
    assert.ok(mine.lost.at(-1) > 0.2);
  }
  for (let i = 0; i < 10; i++) await game.run(a, { ...body, laps: 10 });
  await assert.rejects(game.run(a, { ...body, laps: 10 }), /No runs left/);
  await assert.rejects(game.board(a, { event: 'long' }), /Unknown competition/);
  clock += DAY;
  assert.equal((await game.season(a, {})).rows.length, 0);
  clock -= DAY;
});

test('the AI teams are hard to beat with the starter car, and never change during a round', async () => {
  const { rivals } = await import('../server/rivals.js');
  for (const round of [359, 360, 361, 362, 363]) {
    const info = roundInfo(round);
    const starter = runEvent('quali', { car, setup, compound: ['soft', 'inter', 'wet'][info.weather.rain] }, info, 'x').score;
    const field = rivals(round, 'quali').map((r) => r.score);
    assert.equal(field.length, 9);
    assert.ok(field.filter((f) => f < starter).length >= 6, `round ${round}: ${starter} against ${field}`);
  }
  assert.equal(rivals(340, 'quali').length, 5);
});

test('ten races are open each day, each with its own runs and board', async () => {
  const { game, a, b } = await world();
  const states = await Promise.all(Array.from({ length: 10 }, (_, race) => game.state(a, { race: String(race) })));
  assert.equal(new Set(states.map((s) => s.round.number)).size, 10);
  assert.equal(new Set(states.slice(0, 5).map((s) => s.round.track.name)).size, 5);
  assert.equal(new Set(states.map((s) => s.round.endsAt)).size, 1);
  const go = (token, s, extra = {}) => game.run(token, { event: 'quali', round: s.round.number, car, setup, compound: 'soft', ...extra });
  for (let i = 0; i < 12; i++) await go(a, states[0]);
  await assert.rejects(go(a, states[0]), /No runs left/);
  assert.equal((await go(a, states[1])).left, 11);
  assert.equal((await game.state(a, { race: 2 })).events.quali.left, 12);
  await assert.rejects(game.state(a, { race: 10 }), /No such race/);
  await assert.rejects(go(a, { round: { number: states[0].round.day * 10 } }), /new round/);
  await assert.rejects(go(a, { round: { number: states[1].round.number + 10 } }), /new round/);
  // b wins one race; a wins the other: one best result each, not a sum over races
  await go(b, states[0], { setup: { ...setup, rwing: 1, stiff: 11 } });
  await go(b, states[2]);
  await go(a, states[2], { setup: { ...setup, rwing: 1, stiff: 11 } });
  // nobody else entered this one, so it pays nothing
  await go(b, states[4], { event: 'trap' });
  clock += DAY;
  const rows = (await game.season(a, {})).rows;
  assert.deepEqual(rows.map((r) => [r.points, r.wins]), [[25, 1], [25, 1]]);
  const next = await game.state(a, { race: 3 });
  assert.equal(next.round.previous, states[3].round.number);
  assert.ok((await game.board(a, { event: 'quali', round: states[1].round.number })).closed);
  clock -= DAY;
});

test('leagues only show their members, and only to members', async () => {
  const { game, a, b } = await world();
  const { code } = await game.createLeague(a, { name: 'Friends' });
  await quali(game, a);
  await quali(game, b);
  await assert.rejects(game.board(b, { event: 'quali', league: code }), /not in that league/);
  await game.joinLeague(b, { code: code.toLowerCase() });
  assert.deepEqual((await game.board(b, { event: 'quali', league: code })).rows.map((r) => r.team), ['Alpha', 'Bravo']);
});

test('routes answer with the right status', async () => {
  const { game } = await world();
  assert.equal((await route(game, { method: 'GET', path: '/api/state' })).status, 401);
  assert.equal((await route(game, { method: 'GET', path: '/api/nothing' })).status, 404);
});

test('every circuit gives a sensible lap', () => {
  for (const t of TRACKS) {
    for (const rain of [0, 1, 2]) {
      const lap = runEvent('quali', { car, setup, compound: ['soft', 'inter', 'wet'][rain] }, { trackId: t.id, weather: { rain, temp: 24 } }, 'x');
      const kmh = (t.length / lap.score) * 3.6;
      assert.ok(kmh > 130 && kmh < 340, `${t.name} rain ${rain}: ${Math.round(kmh)} km/h`);
    }
    assert.ok(raceLaps(geometry(t.id)) >= 8);
  }
});

const dry = { trackId: 'summit', weather: { rain: 0, temp: 24 } };
const radio = (extra, driver = 'tanaka', info = dry) =>
  runEvent('quali', { car: { ...car, driver }, setup: { ...setup, ...extra }, compound: 'soft' }, info, 'x', { feedback: true }).radio;

test('the driver reports what is actually wrong', () => {
  assert.match(radio({ cooling: 1 }).lines[0].text, /Open the cooling/);
  assert.match(radio({ fwing: 1, rwing: 11 }).lines.map((l) => l.text).join(' '), /front wing|rear wing/);
  assert.ok(radio({ cooling: 1, bias: 62, gear: 11 }, 'okafor').lines.length === 1, 'a rookie notices one thing');
  assert.ok(radio({ cooling: 1, bias: 62, gear: 11 }).lines.length === 3, 'a metronome notices three');
  assert.match(radio({}, 'tanaka', { trackId: 'summit', weather: { rain: 2, temp: 18 } }).lines[0].text, /slicks/);
});

test('when the setup is right, the driver looks at the parts, and the advice works', () => {
  const info = { trackId: 'velodrome', weather: { rain: 2, temp: 18 } };
  const mine = { engine: 'tornado', aero: 'anvil', suspension: 'steel', brakes: 'stock', driver: 'lindqvist', crew: 'solid' };
  const tuned = { bias: 56, gear: 5, ride: 3, fwing: 2, rwing: 2, stiff: 7, cooling: 7 };
  const run = (c) => runEvent('quali', { car: c, setup: tuned, compound: 'wet' }, info, 'x', { feedback: true });
  const first = run(mine);
  assert.equal(first.radio.lines[0].part, 'parts');
  const byName = Object.fromEntries(Object.entries(PARTS).flatMap(([slot, g]) => g.items.map((i) => [i.name, [slot, i.id]])));
  const next = { ...mine };
  for (const [, to] of first.radio.lines[0].text.matchAll(/ for ((?:[A-Z]\. )?[A-Za-z ]+?)(?=, | and |\. I make)/g)) { const [slot, id] = byName[to]; next[slot] = id; }
  assert.notDeepEqual(next, mine);
  assert.ok(run(next).score < first.score - 0.3, `${first.score} -> ${run(next).score}`);
  assert.match(run({ ...mine, driver: 'okafor' }).radio.lines[0].text, /The time is in/);
});

test('following the driver makes the car faster', () => {
  const lap = (s) => runEvent('quali', { car, setup: s, compound: 'soft' }, dry, 'x', { feedback: true });
  let tune = { ...setup, cooling: 1, fwing: 11, rwing: 2 };
  const start = lap(tune).score;
  for (let i = 0; i < 10; i++) {
    const [line] = lap(tune).radio.lines;
    if (!line.part || line.part === 'parts') break;
    const up = /more|Longer|Raise|Stiffen|forward|Open/.test(line.text);
    tune = { ...tune, [line.part]: Math.max(1, Math.min(line.part === 'bias' ? 62 : 11, tune[line.part] + (up ? 2 : -2))) };
  }
  assert.ok(lap(tune).score < start - 0.5, `${start} -> ${lap(tune).score}`);
});

test('a plan is rebuilt from known fields, and tyres must be plain names', async () => {
  const { cleanInput } = await import('../server/input.js');
  const race = cleanInput('race', { car: { ...car, note: 'x' }, setup, stints: [{ compound: 'soft', laps: 6, spam: 1 }, { compound: ['soft'], laps: 6 }], attack: 3, junk: 'y' });
  assert.deepEqual(race.stints, [{ compound: 'soft', laps: 6 }, { compound: null, laps: 6 }]);
  assert.equal(race.junk, undefined);
  assert.equal(race.car.note, undefined);
  assert.throws(() => runEvent('race', race, dry, 'x'), /needs a tyre/);
  assert.equal(cleanInput('quali', { car, setup, compound: 'constructor' }).compound, null);
});

// ---- Grand Prix rules, from day 360 ----
const { raceDay, DNF } = await import('../server/grandprix.js');
const gpRounds = Array.from({ length: 300 }, (_, i) => 3601 + i).filter((n) => n % 10).map((n) => {
  const info = roundInfo(n);
  const laps = raceLaps(geometry(info.trackId));
  return { n, info, laps, day: raceDay(info, laps) };
});
const plan = { car, setup, attack: 3, mode: 'normal', onRain: 'switch', onSafety: 'pit' };
const gp = ({ n, info }, extra, grid = 1) => runEvent('race', { ...plan, ...extra }, info, `gp-${n}`, { grid, feedback: true });
const dryPlan = (laps) => [{ compound: 'medium', laps: Math.ceil(laps / 2) }, { compound: 'hard', laps: Math.floor(laps / 2) }];

test('races before day 360 keep the old rules', () => {
  assert.equal(roundInfo(359).gp, undefined);
  assert.equal(roundInfo(3599).gp, undefined);
  assert.equal(roundInfo(360).gp, true);
  assert.equal(roundInfo(3601).gp, true);
});

test('a better grid slot is worth time, and comes from your hot lap', async () => {
  const r = gpRounds.find((x) => !x.info.weather.rain && !gp(x, { stints: dryPlan(x.laps) }).dnf);
  const stints = dryPlan(r.laps);
  assert.ok(gp(r, { stints }, 1).score < gp(r, { stints }, 10).score - 3);
  const { game, a } = await world();
  const before = (await game.state(a)).round;
  assert.deepEqual([before.gp.grid, before.gp.hotLap], [10, false]);
  await quali(game, a, { compound: ['soft', 'inter', 'wet'][before.weather.rain] });
  assert.equal((await game.state(a)).round.gp.hotLap, true);
});

test('the forecast is shown but the outcome is not', async () => {
  const { game, a } = await world();
  assert.deepEqual(Object.keys((await game.state(a)).round.gp).sort(), ['forecast', 'grid', 'hotLap', 'of', 'safety']);
});

test('when rain arrives, boxing for the right tyre beats staying out', () => {
  const wet = gpRounds.filter((x) => !x.info.weather.rain && x.day.change && x.day.change < x.laps - 4);
  assert.ok(wet.length > 5);
  for (const r of wet.slice(0, 20)) {
    const stints = dryPlan(r.laps);
    const [box, stay] = [gp(r, { stints }), gp(r, { stints, onRain: 'stay' })];
    if (box.dnf) continue;
    assert.ok(box.score < stay.score, `${r.n}: ${box.score} ${stay.score}`);
    assert.equal(box.laps.length, r.laps);
    assert.equal(box.stints.reduce((s, x) => s + x.laps, 0), r.laps);
  }
});

test('pushing the engine is faster but breaks more often, and a retirement never wins', () => {
  let push = 0;
  let save = 0;
  for (const r of gpRounds) {
    const stints = r.info.weather.rain ? [{ compound: 'inter', laps: r.laps }] : dryPlan(r.laps);
    const hot = { stints, car: { ...car, engine: 'tornado', suspension: 'steel', crew: 'weekend' } };
    const [p, s] = [gp(r, { ...hot, mode: 'push' }), gp(r, { ...hot, mode: 'save' })];
    push += !!p.dnf;
    save += !!s.dnf;
    if (p.dnf) assert.ok(p.score >= DNF && p.laps.length < r.laps);
    if (!p.dnf && !p.sick) assert.ok(p.score < s.score);
  }
  assert.ok(push > save * 2 && push > 10, `${push} against ${save}`);
});

test('a planned stop never fits the wrong tyre for the weather, and one safety car means one early stop', () => {
  let checked = 0;
  for (const r of gpRounds.filter((x) => !x.info.weather.rain)) {
    const a = Math.floor(r.laps / 3);
    for (const stints of [[{ compound: 'inter', laps: a * 2 }, { compound: 'medium', laps: r.laps - a * 2 }], [{ compound: 'soft', laps: a }, { compound: 'soft', laps: a }, { compound: 'medium', laps: r.laps - 2 * a }]]) {
      const result = gp(r, { stints });
      assert.ok(result.events.filter((e) => /under the safety car/.test(e.text)).length <= 1);
      let lap = 0;
      for (const s of result.stints.slice(0, -1)) {
        lap += s.laps;
        if (!r.day.change || lap < r.day.change) continue;
        checked++;
        const next = result.stints[result.stints.indexOf(s) + 1];
        assert.ok(['inter', 'wet'].includes(next.compound), `${r.n} lap ${lap}`);
      }
      if (!result.dnf) assert.equal(result.stints.reduce((n, s) => n + s.laps, 0), r.laps);
    }
  }
  assert.ok(checked > 20);
});

test('beating a rival who retired still pays', async () => {
  const { game, a, b } = await world();
  let found = false;
  for (let d = 0; d < 40 && !found; d++) {
    const race = gpRounds.filter((x) => Math.floor(x.n / 10) === 360 + d && !x.info.weather.rain)
      .find((x) => !gp(x, { stints: dryPlan(x.laps), mode: 'save' }, 10).dnf && gp(x, { stints: dryPlan(x.laps), mode: 'push', car: { ...car, engine: 'tornado', crew: 'weekend' }, setup: { ...setup, cooling: 1 } }, 10).dnf);
    if (!race) continue;
    found = true;
    const start = clock;
    clock = Date.UTC(2026, 0, 1, 12) + (360 + d) * DAY;
    await game.run(a, { ...plan, event: 'race', round: race.n, stints: dryPlan(race.laps), mode: 'save' });
    const lost = await game.run(b, { ...plan, event: 'race', round: race.n, stints: dryPlan(race.laps), mode: 'push', car: { ...car, engine: 'tornado', crew: 'weekend' }, setup: { ...setup, cooling: 1 } });
    assert.ok(lost.result.dnf);
    clock += DAY;
    assert.deepEqual((await game.season(a, {})).rows.map((x) => [x.team, x.points, x.wins]), [['Alpha', 25, 1]]);
    clock = start;
  }
  assert.ok(found);
});

test('the state says where you stand in every event and which way the advice points', async () => {
  const { game, a } = await world();
  const before = (await game.state(a)).events;
  for (const id of ['quali', 'race', 'trap']) assert.deepEqual([before[id].place.position, before[id].place.field > 5, before[id].place.leader.score > 0], [0, true, true]);
  assert.equal(before.long.place, undefined); // practice has no board
  const out = await quali(game, a);
  const { quali: now, trap } = (await game.state(a)).events;
  assert.deepEqual([now.place.position, now.place.field, now.place.ahead], [out.position, out.field, out.ahead]);
  assert.equal(trap.place.position, 0);
  const lines = now.best.result.radio.lines.filter((l) => l.part && setup[l.part] !== undefined);
  assert.ok(lines.length && lines.every((l) => l.way === 'up' || l.way === 'down'));
});

test('the code and the styles name the same set of screens', () => {
  const read = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  assert.equal(read('app.js').match(/sameRelease\('(\d+)'\)/)[1], read('style.css').match(/--screens: (\d+)/)[1]);
});

test('telemetry sends nine ordered AI speed traces, without revealing setups or human runs', async () => {
  const { game, a, b } = await world();
  await quali(game, b);
  const round = (await game.state(a)).round.number;
  const get = token => route(game, { token, path: '/api/telemetry', method: 'GET', query: { round: String(round) } });
  assert.equal((await get(null)).status, 401);
  const { status, out } = await get(a);
  assert.equal(status, 200);
  assert.equal(out.length, 9);
  for (const [i, rival] of out.entries()) {
    assert.deepEqual(Object.keys(rival).sort(), ['score', 'sectors', 'team', 'trace']);
    assert.notEqual(rival.team, 'Bravo');
    assert.equal(rival.trace.length, 240);
    assert.equal(rival.sectors.length, 3);
    if (i) assert.ok(rival.score >= out[i - 1].score);
  }
});
