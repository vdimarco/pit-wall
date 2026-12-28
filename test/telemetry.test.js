import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyse, benchmark, compareLaps, racingLine } from '../public/telemetry.js';
import { WIDTH } from '../public/scene/circuit.js';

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

test('the 24 short sections add up to each measured split and the official lap gap', () => {
  const trace = Array.from({ length: 240 }, (_, i) => i === 127 ? 120 : 230);
  const me = analyse({ trace, score: 71.621, sectors: [22, 23.5, 26.122] }, 4800);
  const rival = analyse({ trace: trace.map(() => 225), score: 70, sectors: [23, 23, 24] }, 4800);
  const { gaps, sections } = compareLaps(me, rival);
  assert.equal(gaps.length, 241);
  assert.equal(sections.length, 24);
  assert.equal(sections[12].focus, 127);
  for (const [i, d] of [0, -1, -.5, 1.621].entries()) {
    const sum = sections.slice(0, i * 8).reduce((total, section) => total + section.loss, 0);
    assert.ok(Math.abs(gaps[i * 80] - d) < 1e-9);
    assert.ok(Math.abs(sum - d) < 1e-9);
  }
  assert.ok(compareLaps(me, me).sections.every(s => s.loss === 0));
});

test('modelled lines follow the speed trace, stay on the road and meet at the start line', () => {
  const path = Array.from({ length: 48 }, (_, i) =>
    [Math.cos(i * Math.PI / 24), Math.sin(i * Math.PI / 24)]);
  const track = { length: 960, path, corners: [.25, .75, .98] };
  const trace = Array(48).fill(270);
  trace.splice(8, 8, 240, 210, 170, 130, 110, 135, 170, 205);
  const later = [...trace];
  later.splice(8, 4, 270, 270, 240, 160);
  const line = speeds => racingLine(track, analyse({ trace: speeds, score: 22 }, track.length));
  const a = line(trace), b = line(later), duplicate = line([...trace]);
  assert.ok(Math.abs(a(170) - b(170)) > 1);
  assert.ok(a(160) < 0 && a(240) > 0);
  assert.equal(a(0), a(track.length));
  for (let m = 0; m < track.length; m++) {
    assert.equal(a(m), duplicate(m));
    assert.ok(Math.abs(a(m)) < WIDTH / 2 && Math.abs(b(m)) < WIDTH / 2);
  }
});
