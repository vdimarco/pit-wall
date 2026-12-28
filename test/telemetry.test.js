import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyse, benchmark } from '../public/telemetry.js';

test('telemetry converts speeds to acceleration, locates sustained braking and aligns the finish', () => {
  const lap = analyse({ trace: [108, 108, 72, 36, 36, 72], score: 7.123 }, 120);
  assert.equal(lap.ds, 20);
  assert.deepEqual(lap.brakes, [1]);
  assert.equal(lap.accel[0], 0);
  assert.ok(Math.abs(lap.accel[1] + 12.5) < 1e-6);
  assert.ok(Math.abs(lap.accel[4] - 7.5) < 1e-6);
  assert.equal(lap.clock.time(120), 7.123);
  assert.ok(Math.abs(lap.clock.distance(7.123) - 120) < 1e-6);
  assert.deepEqual(analyse({ trace: [72, 108, 108, 72], score: 5 }, 120).brakes, []);
});

test('distance and time meet both sector splits and the line, even for unevenly sampled laps', () => {
  const { clock } = analyse({ trace: [230, 160, 220, 250, 278, 129], score: 71, sectors: [23, 21, 27] }, 4800);
  for (const [i, expected] of [0, 23, 44, 71].entries()) {
    assert.ok(Math.abs(clock.time(1600 * i) - expected) < 1e-8);
    assert.ok(Math.abs(clock.distance(expected) - 1600 * i) < 1e-8);
  }
  assert.equal(clock.distance(85), 4800);
});

test('the default AI benchmark is the next faster lap or the quickest opponent when leading', () => {
  const rivals = [67, 68, 72].map(score => ({ score }));
  assert.equal(benchmark({ score: 70 }, rivals), 1);
  assert.equal(benchmark({ score: 66 }, rivals), 0);
  assert.equal(benchmark({ score: 72 }, rivals), 1);
});
