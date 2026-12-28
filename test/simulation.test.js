import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gearAt, geometry, raceLaps, roundInfo, runEvent } from '../server/sim.js';

const car = { engine: 'kestrel', aero: 'blade', suspension: 'steel', brakes: 'stock', driver: 'lindqvist', crew: 'solid' };
const setup = { fwing: 6, rwing: 6, gear: 6, ride: 6, stiff: 6, bias: 56, cooling: 6 };

function race(number, changes = {}, feedback = false, seed = `gp-${number}`) {
  const info = roundInfo(number);
  const laps = raceLaps(geometry(info.trackId));
  const stints = [{ compound: 'soft', laps: Math.floor(laps / 2) }, { compound: 'medium', laps: Math.ceil(laps / 2) }];
  const plan = { car, setup, stints, attack: 1, mode: 'save', onRain: 'switch', onSafety: 'pit', ...changes };
  return runEvent('race', plan, info, seed, { feedback });
}

test('even the worst race days have a reliable plan from day 361', () => {
  // These races draw a shared fate below even a cool Kestrel's former minimum risk.
  for (const number of [368, 370, 3793]) {
    const saved = race(number, { setup: { ...setup, cooling: 10 }, attack: 5 });
    assert.equal(saved.risk, 0);
    assert.ok(saved.sick && !saved.dnf);
    assert.equal(saved.laps.length, raceLaps(geometry(roundInfo(number).trackId)));
    for (const changes of [{ mode: 'normal' }, { setup: { ...setup, cooling: 1 } }, { car: { ...car, engine: 'aurora' } }]) {
      const failed = race(number, changes, true);
      assert.ok(failed.risk > 0 && failed.dnf);
      assert.match(failed.radio.lines[0].text, /Kestrel/);
    }
  }
  const old = race(360, {}, false, 'gp-368');
  assert.ok(old.dnf && old.risk === 1);
  // The radio's conservative setting also covers maximum attack on the hottest day.
  assert.equal(roundInfo(374).weather.temp, 41);
  assert.equal(race(374, { attack: 5, setup: { ...setup, cooling: 10 } }).risk, 0);
  assert.ok(race(374, { attack: 5, setup: { ...setup, cooling: 9 } }).risk > 0);
});

test('Grand Prix setup advice saves time with the submitted mode, attack and race conditions', () => {
  for (const [number, changes] of [[3606, {}], [3608, { mode: 'push', attack: 5 }]]) {
    const result = race(number, changes, true);
    const calls = result.radio.lines.filter((line) => line.way);
    assert.ok(calls.length > 0);
    for (const { part, way } of calls) {
      const tune = { ...setup, [part]: setup[part] + (way === 'up' ? 2 : -2) };
      const next = race(number, { ...changes, setup: tune });
      assert.ok(next.score < result.score, `${number} ${part} ${way} went from ${result.score} to ${next.score}`);
    }
  }
});

test('upshifts keep the highest usable revs and preserve the limiter tolerance', () => {
  const ratios = [0.27, 0.37, 0.47, 0.57, 0.68, 0.79, 0.89, 1];
  for (const [index, ratio] of ratios.entries()) {
    const speed = 100 * ratio;
    assert.deepEqual(gearAt(speed, 100), { gear: index + 1, factor: 1 });
    assert.equal(gearAt(speed * 1.0005, 100).gear, index + 1);
    if (index < ratios.length - 1) assert.equal(gearAt(speed * 1.002, 100).gear, index + 2);
  }
  assert.deepEqual(gearAt(101, 100), { gear: 8, factor: 0 });
});
