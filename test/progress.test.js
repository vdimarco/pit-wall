import { createGame } from '../server/game.js';
import { sqliteStore } from '../server/store-sqlite.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { timeline, lineup, read, raceStats } from '../public/progress.js';
import { rivals } from '../server/rivals.js';
import { roundInfo, runEvent, raceLaps, geometry } from '../server/sim.js';
import { raceId } from '../server/calendar.js';
import { cleanInput } from '../server/input.js';
import { mapReplay } from '../public/scene/replay.js';

const round = raceId(362, 0);
const info = roundInfo(round);
const laps = raceLaps(geometry(info.trackId));
const field = (event) => rivals(round, event).map((r) => ({ team: r.team, score: r.score, result: r.result, line: timeline(event, r.result), behind: true }));

test('every line ends at the real result and passes through the real sectors and laps', () => {
  for (const q of field('quali')) {
    assert.equal(read(q.line, 1), q.score);
    assert.ok(Math.abs(read(q.line, 1 / 3) - q.result.sectors[0]) < 0.002);
    assert.ok(Math.abs(read(q.line, 2 / 3) - q.result.sectors[0] - q.result.sectors[1]) < 0.003);
  }
  for (const q of field('trap')) assert.equal(read(q.line, 1), q.score);
  for (const q of field('race').filter((r) => !r.result.dnf)) {
    assert.equal(read(q.line, laps), q.score);
    assert.ok(Math.abs(read(q.line, 1) - q.result.laps[0]) < 0.002);
    assert.ok(q.line.t.every((t, i) => !i || t > q.line.t[i - 1]));
  }
});

test('the order starts on the grid, changes during the race and ends as the board does', () => {
  const [me, ...others] = field('race');
  const live = lineup('race', me.line, others, laps);
  const names = (p) => live.order(p).map((q) => (q.me ? me.team : q.team.team));
  const by = (key) => [me, ...others].sort((a, b) => key(a) - key(b)).map((q) => q.team);
  assert.deepEqual(names(0), by((q) => q.line.grid));
  assert.deepEqual(names(laps), by((q) => q.score));
  const seen = new Set(Array.from({ length: laps * 10 }, (_, i) => names(i / 10).join()));
  assert.ok(seen.size > 3, `${seen.size} different orders`);
});

test('a retired car keeps its place until it stops, then drops to the bottom', () => {
  const line = (t, more) => ({ at: [0, 1, 2, 3], t: [0, t, t * 2, t * 3], ...more });
  const out = { team: 'Out', behind: false, line: { at: [0, 1], t: [0, 60], out: 1 } };
  const live = lineup('race', line(62), [out, { team: 'Slow', behind: true, line: line(64) }], 3);
  assert.equal(live.order(0.9)[0].team, out);
  assert.equal(live.order(1.5).at(-1).team, out);
  assert.equal(live.gone(out, 1.5), true);
});

test('cars on the map stand in the live order', () => {
  const [me, ...others] = field('race').filter((q) => !q.result.dnf);
  const live = lineup('race', me.line, others, laps);
  const replay = mapReplay({ trace: me.result.trace, seconds: 60, rivals: others, live }, 5000);
  const end = replay.frame(replay.length);
  assert.equal(end.progress, laps);
  assert.equal(end.done, true);
  const half = replay.frame(replay.length / 2);
  assert.ok(Math.abs(half.progress - laps / 2) < 1e-9);
  assert.ok(Math.abs(replay.atShare(half.whole) - replay.length / 2) < 1e-9);
});

test('race stats follow the tyres and only tell what has happened', () => {
  const { result } = rivals(round, 'race')[0];
  const [first] = result.stints;
  const early = raceStats(result, 0.5), later = raceStats(result, first.laps + 0.5);
  assert.deepEqual([early.lap, early.compound, early.age, early.last], [1, first.compound, 1, undefined]);
  assert.deepEqual([later.compound, later.age, later.last], [result.stints[1].compound, 1, result.laps[first.laps - 1]]);
  assert.ok(raceStats(result, first.laps - 0.01).wear > early.wear);
  assert.ok(!/Pit stop/.test(raceStats(result, first.laps - 0.5).call ?? ''));
});

test('a call in the race changes what follows and nothing before it', () => {
  const [bot] = rivals(round, 'race');
  const run = (calls) => runEvent('race', cleanInput('race', { ...bot.input, calls }), info, `gp-${round}`, { grid: 3 });
  const plain = run([]);
  assert.deepEqual(run(undefined), plain);
  const stop = run([{ lap: 3, pit: 'hard' }]);
  assert.deepEqual(stop.laps.slice(0, 3), plain.laps.slice(0, 3));
  assert.notDeepEqual(stop.laps.slice(3), plain.laps.slice(3));
  assert.ok(stop.events.some((e) => e.lap === 3 && /^Pit stop .* on your call, on to Hard/.test(e.text)));
  assert.notEqual(run([{ lap: 3, mode: 'push', attack: 5 }]).laps[3], plain.laps[3]);
  for (const bad of [[{ lap: laps, pit: 'hard' }], [{ lap: 0 }], [{ lap: 3 }, { lap: 2 }], [{ lap: 3, attack: 9 }], [{ lap: 3, pit: 'nonsense' }]]) assert.throws(() => run(bad));
});

test('trials need a race you ran and are free; a plan with calls counts from day 362', async () => {
  const play = async (day) => {
    const now = () => Date.UTC(2026, 0, 1) + day * 864e5 + 1000;
    const game = createGame({ store: sqliteStore(':memory:', now), now });
    const { token } = await game.join({ team: 'Comet', color: '#ff0000' });
    const id = raceId(day, 0);
    const plan = { event: 'race', round: id, ...structuredClone(rivals(id, 'race')[0].input) };
    return { game, token, plan, id };
  };
  const { game, token, plan, id } = await play(362);
  const trial = (extra) => game.replan(token, { ...plan, ...extra });
  const calls = [{ lap: 3, pit: 'hard' }];
  await assert.rejects(trial({ grid: 10, calls, ran: { score: 1 } }), /Run this Grand Prix first/);
  const { result, left } = await game.run(token, plan);
  const ran = { score: result.score };
  const trialled = await trial({ grid: result.grid, calls, ran });
  assert.equal(trialled.scored, true);
  await assert.rejects(trial({ grid: result.grid, calls, ran, attack: plan.attack === 5 ? 1 : plan.attack + 1 }), /a race you have run/);
  assert.equal((await game.state(token)).events.race.left, left);
  assert.equal((await game.run(token, { ...plan, calls })).result.score, trialled.result.score);
  const board = await game.board(token, { event: 'race', round: id, live: 1 });
  assert.ok(board.rows.every((r) => r.line && !('stints' in r.line)));
  assert.equal(board.rows.filter((r) => !r.you && r.input).length, 0);
  const early = await play(361);
  await assert.rejects(early.game.run(early.token, { ...early.plan, calls }), /next race day/);
});
