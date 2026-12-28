import test from 'node:test';
import assert from 'node:assert/strict';
import { lapClock } from '../public/scene/circuit.js';
import { clock, fieldOf, mapReplay, spread } from '../public/scene/replay.js';

test('timing rolls up to the next minute and keeps milliseconds at the line', () => {
  assert.equal(clock(59.976), '1:00.0');
  assert.equal(clock(59.976, true), '0:59.976');
  assert.equal(clock(120.003, true), '2:00.003');
});

test('the map replay follows the speed trace, finishes on time and keeps gaps on the right team', () => {
  const rivals = [{ behind: true, over: 1.5 }, { behind: false, over: -2 }];
  const race = mapReplay({ trace: [180, 180, 90, 90], seconds: 90, rivals }, 3000);
  assert.equal(race.frame(0).share, 0);
  assert.ok(race.frame(race.length / 2).share > 0.5);
  const mid = race.frame(race.length / 2);
  assert.ok(Math.abs(race.atShare(mid.share) - race.length / 2) < 1e-10);
  const end = race.frame(race.length + 1);
  assert.equal(end.lap, 90);
  assert.equal(end.done, true);
  assert.equal(end.share, 1);
  assert.deepEqual(end.field.map((q) => [q.index, q.lead]), [[0, -1.5], [1, 2]]);
  assert.ok(end.field[0].share > .9);
  assert.ok(end.field[1].share < .1);
});

test('field keeps space for ties and wraps lapped cars in either direction', () => {
  const lap = lapClock([180, 180], 3000, 60);
  const field = fieldOf([{ behind: false, over: 0 }, { behind: true, over: 0 },
    { behind: false, over: -65, fixed: true }, { behind: true, over: 70, fixed: true }]);
  const end = spread(field, lap, 3000, 60);
  const start = spread(field, lap, 3000, 0);
  assert.deepEqual(field.map(q => q.slot), [1, -1, 2, -2]);
  assert.deepEqual(field.map(q => Math.round(end.get(q) * 10)), [85, -85, 32500, -35000]);
  assert.equal(Math.round(start.get(field[2])), 3250);
});
