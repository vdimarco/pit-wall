import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyse } from '../public/telemetry.js';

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
