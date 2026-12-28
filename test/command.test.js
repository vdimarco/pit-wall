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
    assert.deepEqual(partial.next, { lap: lap.lap, weather: lap.weather, neutral: lap.neutral });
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
  assert.deepEqual((await game.state(token)).events, before.events);
  assert.equal((await send(null, body)).status, 401);
  assert.equal((await send(token, { ...body, round: 360 })).status, 409);
  assert.equal((await send(token, { ...body, calls: [null] })).status, 400);
});
