import { test } from 'node:test';
import assert from 'node:assert/strict';
import { raceId, dayOf, raceOf, isRaceId } from '../server/calendar.js';
import { createGame } from '../server/game.js';
import { sqliteStore } from '../server/store-sqlite.js';

const plan = {
  event: 'quali', round: 360, compound: 'soft',
  car: { engine: 'kestrel', aero: 'blade', suspension: 'steel', brakes: 'stock', driver: 'lindqvist', crew: 'solid' },
  setup: { fwing: 6, rwing: 6, gear: 6, ride: 6, stiff: 6, bias: 56, cooling: 6 },
};

async function world(t, day = 360) {
  const now = () => Date.UTC(2026, 0, 1 + day, 12);
  const store = sqliteStore(':memory:', now);
  t.after(() => store.close());
  const game = createGame({ store, now });
  const { token } = await game.join({ team: 'Ace', color: '#123456' });
  return { game, store, token, nextDay: () => day++ };
}

test('a failed standings read after the flag does not turn a counted run into an error', async (t) => {
  const { game, store, token } = await world(t);
  const warning = t.mock.method(console, 'warn', () => {});
  const read = store.bestRuns;
  store.bestRuns = async () => { throw new Error('board temporarily unavailable'); };
  const saved = await game.run(token, plan);
  assert.equal(saved.left, 11);
  assert.equal(warning.mock.callCount(), 1);
  assert.ok(saved.result.score > 0);
  store.bestRuns = read;
  const { events } = await game.state(token);
  assert.equal(events.quali.left, saved.left);
  assert.equal(events.quali.best.score, saved.result.score);

  const repeat = await game.run(token, plan);
  assert.equal(repeat.left, 10);
  assert.deepEqual(repeat.place, events.quali.place);
  assert.equal(repeat.position, repeat.place.position);
});

test('standings need no practice laps or telemetry, state still includes the player’s replay', async (t) => {
  const { game, store, token } = await world(t);
  const rival = (await game.join({ team: 'Bee', color: '#654321' })).token;
  const { result } = await game.run(token, plan);
  await game.run(rival, plan);
  await game.run(token, { ...plan, event: 'long', attack: 3, laps: 20 });
  const scores = await store.bestRuns(360, 360, { scores: true });
  assert.deepEqual(scores.map((r) => r.event), ['quali', 'quali']);
  assert.ok(scores.every((r) => !r.input && !r.result));
  const { events } = await game.state(token);
  assert.deepEqual(events.quali.best.result.trace, result.trace);
  assert.equal(events.long.left, 11);
  const { rows } = await game.board(token, { event: 'quali' });
  assert.deepEqual(rows.find((r) => r.you).sectors, result.sectors);
  assert.ok(rows.every((r) => !r.input));
});

test('a one-race day only offers its own race and pays nothing before rollover', async (t) => {
  const { game, token, nextDay } = await world(t, 30);
  const { round } = await game.state(token);
  assert.equal(round.races, 1);
  await assert.rejects(game.state(token, { race: 1 }), /No such race/);
  await game.run(token, { ...plan, round: round.number });
  assert.deepEqual((await game.season(token, {})).rows, []);
  nextDay();
  assert.equal((await game.season(token, {})).rows[0].points, 25);
});

test('when day numbers reach the first multi-race IDs, race one keeps a unique ID and pays once', async (t) => {
  const { game, token, nextDay } = await world(t, 3589);
  for (const day of [3589, 3590, 3591]) {
    const { round } = await game.state(token);
    assert.equal(round.day, day);
    for (let slot = 0; slot < 10; slot++) {
      const id = raceId(day, slot);
      assert.ok(isRaceId(id));
      assert.equal(dayOf(id), day);
      assert.equal(raceOf(id), slot);
    }
    await game.run(token, { ...plan, round: round.number });
    nextDay();
    assert.equal((await game.season(token, {})).rows[0].points, (day - 3588) * 25);
  }
});

test('the race picker lists today’s opening weather and closed boards show their own circuit', async t => {
  const { game, token } = await world(t, 361);
  const { round } = await game.state(token);
  assert.equal(round.schedule.length, 10);
  assert.deepEqual(round.schedule[0], { number: round.number, name: round.track.name, weather: round.weather });
  const past = await game.board(token, { event: 'quali', round: round.previous });
  assert.notEqual(past.circuit.name, round.track.name);
  assert.equal(past.circuit.number, round.previous);
  assert.ok(past.rows.every(r => r.input));
});
