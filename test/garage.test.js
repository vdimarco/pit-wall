import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PARTS, SETUP, TYRES } from '../server/data.js';
import { checkStrategy } from '../server/sim.js';
import { mergeGarage, mergeHistory, openGarage, runInput, loadInput, sameRun, shiftLap, addStop, removeStop } from '../public/garage.js';

const race = (number, rain = 0, day = 361) => ({
  round: { day, number, laps: 13, weather: { rain } },
  player: { team: 'Pine' },
  catalog: { parts: PARTS, setup: SETUP, tyres: TYRES },
});

test('the garage keeps independent setups, parts and stop plans on each circuit and resets plans overnight', () => {
  const first = openGarage(race(361));
  first.setup.gear = 10;
  first.car.driver = 'okafor';
  first.mode = 'push';
  first.stints[1].compound = 'hard';
  const second = openGarage(race(3611, 2), first);
  assert.equal(second.compound, 'wet');
  assert.equal(second.setup.gear, 10);
  second.setup.gear = 3;
  second.car.driver = 'moreau';
  second.mode = 'save';
  assert.deepEqual(runInput('race', openGarage(race(361), second)), runInput('race', first));
  const tomorrow = openGarage(race(362, 1, 362), second);
  assert.deepEqual(tomorrow.plans, {});
  assert.equal(tomorrow.compound, 'inter');
});

test('old and damaged drafts recover defaults without losing valid choices', () => {
  const draft = openGarage(race(361), { day: 361, round: 361, car: { driver: 'tanaka', brakes: 'retired' },
    setup: { gear: 10, ride: -1 }, stints: [{ compound: 'unknown', laps: 13 }] });
  assert.equal(draft.car.driver, 'tanaka');
  assert.equal(draft.car.brakes, 'stock');
  assert.equal(draft.setup.gear, 10);
  assert.equal(draft.setup.ride, 6);
  assert.equal(draft.setup.cooling, 6);
  checkStrategy(draft.stints, 13, 0);
});

test('every stint edit preserves laps and prevents empty stints', () => {
  const { stints } = openGarage(race(361));
  shiftLap(stints, 0, -1);
  assert.deepEqual(stints.map(s => s.laps), [6, 7]);
  addStop(stints);
  addStop(stints);
  addStop(stints);
  assert.equal(stints.length, 4);
  for (const delta of [1, -1]) for (let i = 0; i < stints.length; i++) {
    for (let j = 0; j < 14; j++) {
      shiftLap(stints, i, delta);
      checkStrategy(stints, 13, 0);
    }
  }
  while (stints.length > 1) {
    removeStop(stints, 0);
    checkStrategy(stints, 13, 2);
  }
  shiftLap(stints, 0, -1);
  assert.equal(stints[0].laps, 13);
});

test('a restored run is independent of later edits and a better grid is not a duplicate', () => {
  const draft = openGarage(race(361));
  for (const event of ['race', 'long', 'quali', 'trap']) {
    const input = runInput(event, draft);
    const record = { input, result: { grid: 8 } };
    draft.setup.gear++;
    draft.stints[0].compound = 'hard';
    assert.equal(sameRun(runInput(event, draft), record, 8), false);
    loadInput(draft, input);
    assert.equal(sameRun(runInput(event, draft), record, 8), true);
    if (event === 'race') {
      assert.equal(sameRun(input, record, 4), false);
      draft.stints[0].laps--;
      assert.notEqual(draft.stints[0].laps, input.stints[0].laps);
    }
  }
});

test('run history merges tabs without duplicates and retains the latest practice for each track', () => {
  const run = (round, number) => ({ input: { round, event: 'long' }, number });
  const a = { day: 361, team: 'Pine', runs: [run(361, 1)], practice: { 361: { number: 1 } } };
  const b = { ...a, runs: [run(361, 2), run(361, 1), run(3611, 1)], practice: { 361: { number: 2 }, 3611: { number: 1 } } };
  const merged = mergeHistory(a, b);
  assert.equal(merged.runs.length, 3);
  assert.deepEqual(merged.practice, b.practice);
  assert.deepEqual(mergeHistory(a, { ...b, day: 360 }), a);
  assert.deepEqual(mergeHistory(a, { ...b, team: 'Other' }), a);
});

test('stale tabs keep their own draft without rolling back other circuits', () => {
  const one = openGarage(race(361));
  const two = openGarage(race(3611), one);
  two.setup.gear = 11;
  one.setup.gear = 3;
  const merged = mergeGarage(one, two);
  assert.equal(openGarage(race(3611), merged).setup.gear, 11);
  assert.equal(openGarage(race(361), merged).setup.gear, 3);
  assert.equal(mergeGarage(one, { ...two, day: 360 }), one);
  assert.equal(mergeGarage(one, { ...two, team: 'Elsewhere' }), one);
});
