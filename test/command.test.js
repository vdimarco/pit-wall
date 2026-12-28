import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engineRisk } from '../public/risk.js';
import { runCommand } from '../server/command.js';
import { createGame } from '../server/game.js';
import { raceDay } from '../server/grandprix.js';
import { route } from '../server/http.js';
import { roundInfo, runEvent, validateBuild } from '../server/sim.js';
import { sqliteStore } from '../server/store-sqlite.js';

const car = { engine: 'kestrel', aero: 'blade', suspension: 'steel', brakes: 'stock', driver: 'lindqvist', crew: 'solid' };
const setup = { fwing: 6, rwing: 6, gear: 6, ride: 6, stiff: 6, bias: 56, cooling: 6 };
const plan = { car, setup, compound: 'soft', attack: 3 };
const info = roundInfo(361);
const calls = (n, mode = 'normal') => Array.from({ length: n }, () => ({ mode }));
const practice = (calls, options = {}) => runCommand({ ...plan, calls, ...options }, info);

test('the setup preview matches scored Grand Prix risk and cooling on both rule dates', () => {
  for (const number of [360, 361, 374]) for (const engine of ['kestrel', 'aurora', 'tornado']) {
    const round = roundInfo(number);
    const { laps } = runCommand(plan, round);
    const stints = [{ compound: 'soft', laps: 4 }, { compound: 'hard', laps: laps - 4 }];
    for (const mode of ['save', 'normal', 'push']) {
      const input = { ...plan, car: { ...car, engine }, mode, stints, attack: 5 };
      const item = validateBuild(input.car, setup).parts.engine;
      const preview = engineRisk(item, setup.cooling, input.attack, mode, round.weather.temp, number);
      const scored = runEvent('race', input, round, `gp-${number}`);
      assert.equal(preview.risk, scored.risk);
      assert.equal(preview.hot, scored.hot);
      assert.equal(preview.need > setup.cooling, scored.hot);
    }
  }
});

test('practice rebuilds a full race without rewriting completed laps or exposing daily outcomes', () => {
  const start = practice([]);
  assert.equal(start.grid, 10);
  assert.equal(start.order.filter(r => r.you).length, 1);
  assert.equal(start.next.lap, 1);
  assert.equal(start.history.length, 0);
  assert.notDeepEqual(start.forecast, raceDay(info, start.laps).forecast);

  const moves = calls(start.laps);
  moves[3].mode = 'save';
  moves[7] = { mode: 'push', pit: 'wet' };
  const result = practice(moves);
  assert.ok(result.finished && !result.next);
  assert.equal(result.history.length, start.laps);
  assert.deepEqual(result, practice(moves));
  for (const [i, lap] of result.history.entries()) {
    const partial = practice(moves.slice(0, i));
    assert.deepEqual(partial.history, result.history.slice(0, i));
    const { pitLoss, opportunity, ...next } = partial.next;
    assert.deepEqual(next, { lap: lap.lap, weather: lap.weather, neutral: lap.neutral });
    assert.ok(pitLoss > 0 && (opportunity === null || typeof opportunity === 'string'));
    if (lap.pit) assert.ok(Math.abs(pitLoss - lap.pit) <= 0.201);
    assert.equal(partial.order[partial.position - 1].you, true);
    assert.ok(lap.wear >= 0 && lap.wear <= 100);
  }
  assert.equal(result.history[7].weather.rain, 2);
  assert.equal(result.history[7].compound, 'wet');
  assert.ok(result.history[7].wear < result.history[6].wear);
  assert.equal(result.order[result.position - 1].stops, 1);
  assert.ok(result.position < practice(calls(start.laps)).position);
  const total = result.history.reduce((s, l) => s + l.time, 0);
  assert.equal(result.order[result.position - 1].total, Number(total.toFixed(3)));
  assert.equal(result.order[0].gap, 0);
  for (const [i, row] of result.order.entries()) {
    assert.equal(row.gap, Number((row.total - result.order[0].total).toFixed(3)));
    if (i) assert.ok(row.total >= result.order[i - 1].total);
  }
});

test('pit lane is cheaper under safety car and fresh tyres reset the wear', () => {
  const moves = calls(6);
  moves[3].pit = 'medium';
  moves[5].pit = 'hard';
  const { history } = practice(moves);
  const safety = history[3];
  const green = history[5];
  assert.ok(safety.neutral && !green.neutral);
  assert.ok(green.pit - safety.pit > 9.5 && green.pit - safety.pit < 10.5);
  assert.ok(safety.wear < history[2].wear);
  assert.ok(safety.events.some(e => /Medium/.test(e)));
  assert.ok(history[4].events.includes('Green flag'));
});

test('a live mode call changes pace and an overheating practice engine still reaches the flag', () => {
  assert.ok(practice(calls(1, 'push')).history[0].time < practice(calls(1, 'save')).history[0].time);
  const full = practice(calls(11, 'push'), { car: { ...car, engine: 'tornado' }, setup: { ...setup, cooling: 1 }, attack: 5 });
  assert.ok(full.finished && full.history.at(-1).hot && full.history.at(-1).sick);
});

test('no malformed calls, extra laps, first-lap stops or overbudget cars', () => {
  assert.throws(() => practice(calls(12)), /lap calls/);
  assert.throws(() => practice([{ mode: 'normal', pit: 'soft' }]), /first lap/);
  assert.throws(() => practice([{ mode: 'normal' }, { mode: 'push', pit: ['soft'] }]), /tyre/);
  assert.throws(() => practice([{ mode: 'constructor' }]), /engine mode/);
  assert.throws(() => practice([], { compound: 'constructor' }), /starting tyre/);
  assert.throws(() => practice([], { attack: 1.5 }), /Attack/);
  assert.throws(() => practice([], { car: { ...car, driver: 'vasquez', engine: 'tornado' } }), /budget/);
});

test('the practice endpoint uses the signed-in team and leaves daily runs and scores alone', async () => {
  const now = () => Date.UTC(2026, 11, 28, 12);
  const game = createGame({ store: sqliteStore(':memory:', now), now });
  const { token } = await game.join({ team: 'Practice GP', color: '#118833' });
  const before = await game.state(token);
  const body = { ...plan, grid: 4, round: before.round.number, calls: calls(before.round.laps) };
  const send = (token, body) => route(game, { token, body, method: 'POST', path: '/api/command' });
  const { status, out } = await send(token, body);
  assert.equal(status, 200);
  assert.ok(out.finished);
  assert.equal(out.order.find(r => r.you).team, 'Practice GP');
  assert.equal(out.grid, 4);
  const moves = [{ mode: 'normal', changes: [{ at: 0.5, mode: 'push', pace: 'balanced' }] }];
  const preview = await send(token, { ...body, calls: moves });
  const upgraded = await send(token, { ...body, calls: moves, development: { wing: 2, turbo: 3 } });
  assert.equal(preview.out.history[0].mode, 'push');
  assert.equal(Math.round(1000 * (preview.out.history[0].time - upgraded.out.history[0].time)), 230);
  assert.deepEqual((await game.state(token)).events, before.events);
  assert.equal((await send(null, body)).status, 401);
  assert.equal((await send(token, { ...body, round: 360 })).status, 409);
  assert.equal((await send(token, { ...body, calls: [null] })).status, 400);
});

test('sustained Push builds heat, cooling recovers it, and a late sprint gains time', () => {
  const round = roundInfo(3615); // dry Altamira Ring, no safety car
  const drive = (calls, cooling = 6) => runCommand({ ...plan, compound: 'hard', calls, setup: { ...setup, cooling } }, round).history;
  const pushed = drive(calls(11, 'push'));
  const saving = drive([...calls(4, 'push'), { mode: 'save' }]);
  const normal = drive([...calls(4, 'push'), { mode: 'normal' }]);
  assert.ok(pushed[1].events.some(e => /Heat rising/.test(e)));
  assert.ok(pushed[2].heat > 80 && pushed[2].hot);
  assert.ok(drive(calls(3, 'push'), 11)[2].heat < 60);
  assert.ok(saving[4].heat < 80 && saving[4].heat < normal[4].heat);
  assert.ok(saving[4].wear < pushed[4].wear);
  const sprint = drive([...calls(8), ...calls(3, 'push')]);
  assert.ok(sprint.at(-1).total < drive(calls(11)).at(-1).total);
  assert.ok(sprint.at(-1).total < pushed.at(-1).total);
});

test('the safety car lets a team cool the engine without losing time on track', () => {
  const push = practice(calls(4, 'push')).history;
  const save = practice([{ mode: 'push' }, ...calls(3, 'save')]).history;
  assert.ok(save.at(-1).neutral);
  assert.equal(save.at(-1).total, push.at(-1).total);
  assert.ok(save.at(-1).heat < push.at(-1).heat);
});

test('a dry one-stop beats non-stop Hards on twisty streets but loses on a low-wear track', () => {
  for (const [number, stopQuicker] of [[3637, true], [3615, false]]) {
    const round = roundInfo(number);
    const { laps } = runCommand(plan, round);
    const moves = calls(laps);
    const long = runCommand({ ...plan, compound: 'hard', calls: moves }, round);
    moves[Math.floor(laps / 2)].pit = 'hard';
    const stop = runCommand({ ...plan, compound: 'medium', calls: moves }, round);
    assert.equal(stop.history.at(-1).total < long.history.at(-1).total, stopQuicker);
  }
});

test('mid-lap changes blend running costs and splice telemetry at the requested distance', () => {
  const start = { mode: 'normal', pace: 'protect' };
  const end = { mode: 'push', pace: 'attack' };
  const changes = [{ at: 0.5, ...end }];
  const first = practice([start]);
  const last = practice([end]);
  const mixed = practice([{ ...start, changes }]);
  const lap = mixed.history[0];
  assert.deepEqual(lap.changes, changes);
  assert.equal(lap.startMode, start.mode);
  assert.equal(lap.startPace, start.pace);
  assert.equal(lap.mode, end.mode);
  assert.equal(lap.pace, end.pace);
  assert.ok(first.history[0].time > lap.time && lap.time > last.history[0].time);
  assert.ok(first.history[0].wear < lap.wear && lap.wear < last.history[0].wear);
  for (const key of ['time', 'wear', 'heat']) {
    const mean = (first.history[0][key] + last.history[0][key]) / 2;
    assert.ok(Math.abs(lap[key] - mean) <= (key === 'time' ? 0.001 : 1));
  }
  const grid = practice([]);
  for (const key of ['trace', 'gears']) {
    assert.equal(grid[key].length, 240);
    assert.ok(grid[key].every(value => Number.isFinite(value) && value > 0));
    assert.deepEqual(mixed[key], first[key].slice(0, 120).concat(last[key].slice(120)));
  }
  const longer = practice([{ ...start, changes }, ...calls(5)]);
  assert.deepEqual(longer.history[0], lap);
  const redundant = [{ ...start, changes: [{ at: 0.6, ...start }] }, ...calls(5)];
  const repeated = practice(redundant);
  repeated.history[0].changes = [];
  assert.deepEqual(repeated, practice([start, ...calls(5)]));
});

test('live changes are bounded, strictly increasing and cannot request a second pit stop', () => {
  const order = { at: 0.5, mode: 'push', pace: 'attack' };
  assert.throws(() => practice([{ mode: 'save', pace: 'fastest' }]), /pace/);
  for (const changes of [null, {}, [null], Array(13).fill(order), [order, order], [order, { ...order, at: 0.1 }],
    [{ ...order, at: '0.2' }], [{ ...order, at: 0 }], [{ ...order, at: 1 }], [{ ...order, at: NaN }],
    [{ ...order, pace: undefined }], [{ ...order, mode: 'constructor' }], [{ ...order, pit: 'soft' }]]) {
    assert.throws(() => practice([{ mode: 'save', changes }]), /changes|pace|Pit stops/);
  }
});

test('driver effort trades early time for wear and a flat spot lasts until the next stop', () => {
  const moves = Array.from({ length: 6 }, () => ({ mode: 'normal', pace: 'attack' }));
  const hard = practice(moves);
  const gentle = practice(moves.map(c => ({ ...c, pace: 'protect' })));
  assert.ok(hard.history[0].time < gentle.history[0].time && hard.history[0].wear > gentle.history[0].wear);
  assert.equal(gentle.history.at(-1).flatSpot, false);
  assert.equal(hard.history.at(-1).flatSpot, true);
  assert.match(hard.next.opportunity, /Flat spot/);
  assert.equal(practice([...moves, { mode: 'save' }]).history.at(-1).flatSpot, true);
  assert.equal(practice([...moves, { mode: 'save', pit: 'medium' }]).history.at(-1).flatSpot, false);
});

test('rivals have stable identities, react to rain and repair safety car damage in the pit lane', () => {
  const start = practice([]);
  const race = practice(calls(2));
  const rain = practice(calls(8).map(c => ({ ...c, pace: 'attack' })));
  const dry = runCommand(plan, roundInfo(3615));
  assert.equal(new Set(start.order.map(row => row.id)).size, 10);
  for (const row of race.order) {
    assert.equal(row.style, dry.order.find(x => x.id === row.id).style);
    assert.equal(row.pit, row.pitLoss > 0);
    assert.ok(row.driver);
  }
  assert.match(practice(calls(1)).next.opportunity, /Safety car/);
  const incident = race.history[0].incidents.find(i => i.kind === 'damage');
  assert.ok(race.history[1].incidents.some(i => i.team === incident.team && i.kind === 'repair'));
  assert.ok(race.order.find(row => row.team === incident.team).pitLoss > race.next.pitLoss);
  assert.match(practice(calls(7)).next.opportunity, /Wets/);
  assert.ok(rain.order.some(row => !row.you && row.compound === 'wet' && row.pit));
  assert.ok(rain.order.some(row => !row.you && row.compound !== 'wet'));
  const locked = rain.history[5].incidents.find(i => i.kind === 'lock');
  assert.ok(locked && !rain.history[6].incidents.some(i => i.team === locked.team && i.kind === 'pit'));
});

test('career parts affect only their actions and cannot exceed stage three', () => {
  const moves = [{ mode: 'normal', changes: [{ at: 0.25, mode: 'push', pace: 'balanced' }] }, { mode: 'save', pit: 'hard' }];
  const baseline = practice(moves);
  const developed = practice(moves, { development: { wing: 2, turbo: 2, crew: 3, factory: 3 } });
  assert.equal(Math.round(1000 * (baseline.history[0].time - developed.history[0].time)), 230);
  assert.ok(developed.history[0].wear < baseline.history[0].wear);
  assert.equal(Math.round(1000 * (baseline.history[1].pit - developed.history[1].pit)), 900);
  assert.equal(Math.round(1000 * (baseline.next.pitLoss - developed.next.pitLoss)), 900);
  const neutralPush = [{ mode: 'normal' }, { mode: 'push' }];
  assert.deepEqual(practice(neutralPush, { development: { turbo: 3 } }), practice(neutralPush));
  const invalid = { signed: 'yes', wing: 4, turbo: -1, crew: '3', factory: false };
  assert.deepEqual(practice(moves, { development: invalid }), baseline);
});

test('each contracted driver earns the advertised bonus in the right conditions', () => {
  const run = (driver, signed, orders, round = info) => runCommand({
    ...plan, car: { ...car, driver }, calls: orders, development: { signed },
  }, round).history.at(-1);
  const gain = (driver, orders, round) => Math.round(1000 * (run(driver, false, orders, round).time - run(driver, true, orders, round).time));
  assert.equal(gain('moreau', calls(1)), 0);
  assert.equal(gain('moreau', calls(1), roundInfo(3612)), 200);
  assert.equal(gain('vasquez', calls(1)), 0);
  assert.equal(gain('vasquez', calls(1, 'push')), 200);
  assert.equal(gain('tanaka', calls(1)), 100);
  assert.ok(run('lindqvist', true, calls(1)).wear < run('lindqvist', false, calls(1)).wear);
  assert.equal(gain('okafor', calls(1)), 0);
  const ordinary = run('okafor', false, calls(6));
  assert.match(ordinary.events.join(' '), /ran wide/);
  assert.ok(gain('okafor', calls(6)) > 600 && gain('okafor', calls(6)) < 675);
});
