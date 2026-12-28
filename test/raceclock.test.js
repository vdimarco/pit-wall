import test from 'node:test';
import assert from 'node:assert/strict';
import { runCommand } from '../server/command.js';
import { roundInfo, geometry } from '../server/sim.js';
import { raceClock } from '../public/scene/raceclock.js';

const info = roundInfo(361);
const length = geometry(info.trackId).track.length;
const simulate = calls => runCommand({
  car: { engine: 'kestrel', aero: 'blade', suspension: 'steel', brakes: 'stock', driver: 'lindqvist', crew: 'solid' },
  setup: { fwing: 6, rwing: 6, gear: 6, ride: 6, stiff: 6, bias: 56, cooling: 6 },
  attack: 3, compound: 'soft', calls,
}, info);

test('the launch, map and motor use one clock and every split matches the official running order', () => {
  const calls = [];
  let start = simulate(calls);
  for (let i = 0; i < start.laps; i++) {
    calls.push({ mode: 'normal', ...(i === 3 ? { pit: 'medium' } : i === 7 ? { pit: 'wet' } : {}) });
    const finish = simulate(calls);
    const clock = raceClock(start, finish, length, 6);
    const lap = finish.history.at(-1);
    const initial = clock.at(0);
    if (!i || lap.pit) {
      assert.equal(initial.speed, 0);
      assert.equal(initial.motor.gear, 1);
      assert.ok(clock.at(lap.pit + 1).speed > 0 && clock.at(lap.pit + 1).speed < 90);
      assert.equal(initial.wear, 0);
    }
    if (lap.pit) {
      const box = clock.at(lap.pit / 2);
      assert.equal(box.share, 0);
      assert.equal(box.service, lap.pit / 2);
      assert.ok(box.field.some(r => r.share !== initial.field.find(c => c.grid === r.grid).share));
    }
    const end = clock.at(lap.time);
    assert.ok(Math.abs(end.share - 1) < 1e-6);
    assert.equal(end.wear, lap.wear);
    assert.equal(end.heat, lap.heat);
    for (const [index, r] of finish.order.entries()) {
      const car = end.field[index];
      assert.equal(car.grid, r.grid);
      assert.ok(Math.abs(car.interval - (r.gap - lap.gap)) < 1e-5);
      assert.ok(Number.isFinite(end.gaps.get(car.grid)));
    }
    start = finish;
  }
});

test('a mid-lap switch to Save cools the car from its actual temperature at the call', () => {
  const grid = simulate([]);
  const revised = simulate([{ mode: 'push', changes: [{ at: .5, mode: 'save', pace: 'protect' }] }]);
  const clock = raceClock(grid, revised, length, 6);
  const mid = clock.at(clock.lap.time(length / 2));
  assert.ok(mid.heat > 5);
  assert.equal(mid.heat, Math.round(revised.checkpoints[0].heat));
  assert.ok(clock.at(clock.duration).heat < mid.heat);
  assert.ok(mid.wear > 0 && mid.wear < revised.history[0].wear);
});
