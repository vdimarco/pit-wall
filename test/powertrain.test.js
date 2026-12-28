import test from 'node:test';
import assert from 'node:assert/strict';
import { powertrain } from '../public/scene/powertrain.js';
import { mapReplay } from '../public/scene/replay.js';
import { gearAt, telemetry } from '../server/sim.js';

test('the replay follows every recorded shift, including downshifts and the finish', () => {
  const speeds = Array.from({ length: 240 }, (_, i) => 104 - Math.abs(i - 120) * 0.7);
  const limit = 375 / 3.6;
  const lap = telemetry(speeds, limit);
  const drive = powertrain(lap, 4800, 6);
  assert.equal(new Set(lap.gears).size, 8);
  for (const [i, speed] of speeds.entries()) {
    const { gear, revs } = drive({ share: (i + 0.5) / speeds.length, speed: speed * 3.6 });
    assert.equal(gear, lap.gears[i]);
    assert.ok(revs > 0 && revs <= 1);
    const factor = 1 - 0.55 * (1 - revs) ** 2;
    assert.ok(Math.abs(factor - gearAt(speed, limit).factor) < 1e-6);
  }
  assert.equal(drive({ share: 1, speed: 75 }).gear, lap.gears.at(-1));
});

test('revs follow the interpolated HUD speed and gearing even below the limiter', () => {
  const lap = { trace: [120, 134, 142, 145], gears: [2, 2, 3, 3] };
  const replay = mapReplay(lap, 100);
  const drive = powertrain(lap, 100, 6);
  const at = share => replay.frame(replay.atShare(share));
  const mid = at(0.25);
  assert.ok(Math.abs(drive(mid).revs - 127 / (375 * 0.37)) < 1e-9);
  assert.ok(powertrain(lap, 100, 11)(mid).revs < drive(mid).revs);
  const before = drive(at(0.4999)), after = drive(at(0.5001));
  assert.equal(before.gear, 2);
  assert.equal(after.gear, 3);
  assert.ok(after.revs < before.revs);
  assert.equal(powertrain({ trace: lap.trace }, 100)(mid), null);
});

test('load blends continuously from cruising to acceleration and braking across a lap', () => {
  const trace = [200, 200, 200, 220, 240, 220, 200, 200];
  const drive = powertrain({ trace, gears: trace.map(() => 5) }, 200);
  const load = index => drive({ share: (index + 0.5) / trace.length, speed: 200 }).load;
  assert.equal(load(1), 0.5);
  assert.ok(load(3) > 0.95);
  assert.ok(load(5) < 0.05);
  assert.equal(load(3.5), (load(3) + load(4)) / 2);
  assert.equal(load(-0.5), load(7.5));
});
