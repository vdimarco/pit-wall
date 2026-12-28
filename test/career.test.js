import { test } from 'node:test';
import assert from 'node:assert/strict';
import { careerAction, careerView, recordResult } from '../public/career.js';
import { PARTS, SETUP } from '../server/data.js';
import { createGame } from '../server/game.js';
import { sqliteStore } from '../server/store-sqlite.js';
import { openGarage, runInput } from '../public/garage.js';

function career(t) {
  const records = new Map();
  const storage = { getItem: k => records.get(k) ?? null, setItem: (k, v) => records.set(k, v) };
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
  const state = {
    catalog: { parts: PARTS, setup: SETUP },
    player: { team: t.name, color: '#f19b44' },
    round: { day: 361, number: 361, track: { id: 'harbour', name: 'Port Verane' }, weather: { rain: 0 } },
    events: { quali: { runs: 12, left: 12 }, race: { runs: 6, left: 6 }, trap: { runs: 6, left: 6 } },
  };
  const submit = (event, score, extra) => {
    if (state.events[event]) state.events[event].left--;
    return recordResult({ state, input: { round: state.round.number, event, car: { driver: 'lindqvist' }, setup: { gear: state.events[event]?.left } },
      result: { score }, ...extra });
  };
  return { state, storage, submit, view: () => careerView(state) };
}

test('only completed scored runs pay, and an accepted attempt pays once', t => {
  const { state, submit, view } = career(t);
  assert.equal(submit('long', 100), '');
  assert.equal(submit('race', 90100, { result: { dnf: true, score: 90100 } }), '');
  assert.equal(submit('quali', 78), '+10 XP · +20 cr');
  state.events.quali.left++;
  assert.equal(submit('quali', 78), '');
  assert.match(view(), /1:18\.000/);
  assert.match(view(), /20 cr<\/strong>/);
  state.player.team = 'Another team';
  assert.doesNotMatch(view(), /1:18\.000/);
});

test('targets use the right score direction, P1 pays once and the rival name is escaped', t => {
  const { submit, view } = career(t);
  const place = { position: 2, ahead: { team: 'Blue & Green', score: 315 } };
  submit('trap', 310, { place });
  assert.match(view(), /Blue &#38; Green/);
  const lead = { position: 1 };
  assert.equal(submit('trap', 315, { previous: { score: 310 }, place }), '+15 XP · +20 cr');
  assert.equal(submit('trap', 316, { previous: { score: 315 }, place: lead }), '+35 XP · +50 cr · Target beaten · P1');
  assert.equal(submit('trap', 312, { previous: { score: 316 }, place: lead }), '+10 XP · +20 cr');
  assert.match(view(), /316\.00/);
  assert.doesNotMatch(view(), /Blue &#38; Green/);
});

test('development honors costs, level gates and event-specific rewards without altering the car', t => {
  const { state, submit, view } = career(t);
  const action = id => careerAction(id, state);
  assert.match(action('wing'), /Earn more/);
  submit('quali', 71);
  const before = structuredClone(state);
  assert.match(action('wing'), /stage 1/);
  assert.deepEqual(state, before);
  assert.equal(submit('quali', 70), '+20 XP · +20 cr');
  assert.equal(submit('trap', 350), '+10 XP · +20 cr');
  for (let n = 0; n < 2; n++) submit('quali', 76);
  assert.equal(action('wing'), undefined);
  for (let n = 0; n < 3; n++) submit('quali', 75);
  assert.match(action('wing'), /stage 2/);
  assert.match(view(), /60 cr<\/strong>/);
  assert.match(view(), /1:10\.000/);
});

test('signed driver contracts and the factory pay once per race across UTC rollover', t => {
  const { state, submit, view } = career(t);
  for (let n = 0; n < 4; n++) submit('quali', 72);
  careerAction('factory', state);
  careerAction('lindqvist', state);
  assert.equal(careerAction('lindqvist', state), undefined);
  const plan = { result: { score: 845, stints: [{}, {}] } };
  assert.equal(submit('race', 845, plan), '+40 XP · +20 cr · Contract met');
  assert.equal(submit('race', 845, plan), '+10 XP · +20 cr');
  state.round.day++;
  state.round.number++;
  state.events.race.left = 6;
  assert.match(submit('race', 845, plan), /^\+40 XP · \+30 cr · Contract met/);
  assert.match(view(), /1:12\.000/);
  assert.match(view(), /14:05\.000/);
  assert.match(view(), /Days<\/dt><dd class="num">2/);
});

test('denied storage keeps progress for this page and warns the player', t => {
  const { storage, submit, view } = career(t);
  storage.setItem = () => { throw new Error('storage unavailable'); };
  submit('quali', 83);
  assert.match(view(), /Storage unavailable/);
  assert.match(view(), /1:23\.000/);
});

test('damaged career records do not interrupt a saved race response', t => {
  const { storage, submit } = career(t);
  storage.getItem = () => JSON.stringify({ day: 361, records: { harbour: true }, races: { 361: { quali: {} } } });
  assert.equal(submit('quali', 68), '+10 XP · +20 cr');
});

test('a stale tab can still beat a personal best set by another tab', t => {
  const { submit } = career(t);
  submit('quali', 74);
  assert.equal(submit('quali', 73), '+15 XP · +20 cr');
  assert.equal(submit('quali', 73.5, { previous: { score: 74 } }), '+10 XP · +20 cr');
});

test('unchanged setups do not farm rewards, but a changed grid or setup can earn on a tied score', t => {
  const { state, submit, view } = career(t);
  const input = { round: state.round.number, event: 'race', car: { driver: 'lindqvist', engine: 'kestrel' },
    setup: { gear: 5, ride: 6 }, mode: 'normal', stints: [{ compound: 'wet', laps: 10 }] };
  const plan = { input, result: { score: 845, grid: 6 } };
  assert.equal(submit('race', 845, plan), '+10 XP · +20 cr');
  const reordered = { ...input, setup: { ride: 6, gear: 5, extra: 4 }, eventNote: 'ignored' };
  assert.equal(submit('race', 845, { ...plan, input: reordered }), '');
  assert.equal(submit('race', 845, { ...plan, result: { score: 845, grid: 4 } }), '+10 XP · +20 cr');
  assert.equal(submit('race', 845, { ...plan, input: { ...input, mode: 'push' } }), '+10 XP · +20 cr');
  assert.equal(submit('race', 845, { repeat: true }), '');
  assert.match(view(), /60 cr<\/strong>/);
});

test('ten attempts at the same real hot lap consume ten server runs but earn one prize', async t => {
  const { storage } = career(t);
  const store = sqliteStore();
  t.after(() => store.close());
  const game = createGame({ store, now: () => Date.UTC(2026, 11, 28, 12) });
  const { token } = await game.join({ team: 'Orange', color: '#ff6600' });
  const state = await game.state(token);
  const input = runInput('quali', openGarage(state));
  for (let i = 0; i < 10; i++) {
    const { result, left, place } = await game.run(token, input);
    state.events.quali.left = left;
    // A stale second tab might not know this run has already been made.
    const reward = recordResult({ state, input, result, place });
    assert.equal(reward, i === 0 ? '+10 XP · +20 cr' : '');
  }
  const latest = await game.state(token);
  assert.equal(latest.events.quali.left, 2);
  assert.equal(JSON.parse(storage.getItem('pw-career-v1:Orange')).finishes, 1);
});

test('a rival target expires when the final attempt is used', t => {
  const { state, submit, view } = career(t);
  state.events.quali.left = 2;
  const place = { position: 2, ahead: { team: 'Rocket', score: 71 } };
  submit('quali', 73, { place });
  assert.match(view(), /Rocket/);
  submit('quali', 72, { place });
  assert.doesNotMatch(view(), /Rocket/);
});

test('development caps at stage three, and a stale purchase can never spend a higher price', t => {
  const { state, submit, view } = career(t);
  submit('quali', 70);
  careerAction('wing/0', state);
  for (let i = 0; i < 7; i++) submit('quali', 73);
  assert.match(careerAction('wing/0', state), /another tab/);
  assert.match(view(), /140 cr<\/strong>/);
  assert.match(careerAction('wing/1', state), /stage 2/);
  for (let i = 0; i < 4; i++) submit('quali', 75);
  state.round.day++;
  state.round.number++;
  state.events.quali.left = 12;
  for (let i = 0; i < 6; i++) submit('quali', 75);
  assert.match(careerAction('wing/2', state), /stage 3/);
  assert.equal(submit('quali', 75), '+25 XP · +20 cr');
  assert.match(view(), /Stage 3/);
  const max = view();
  careerAction('wing/3', state);
  assert.equal(view(), max);
});

test('challenge bonuses require the signed driver, correct weather or a real improvement', t => {
  const { state, submit } = career(t);
  for (let i = 0; i < 6; i++) submit('quali', 75);
  careerAction('moreau', state);
  careerAction('vasquez', state);
  const pick = (driver, gear) => ({ input: { round: state.round.number, event: 'quali', car: { driver }, setup: { gear } } });
  assert.doesNotMatch(submit('quali', 76, pick('moreau', 5)), /Contract/);
  assert.doesNotMatch(submit('quali', 75, pick('vasquez', 6)), /Contract/);
  assert.match(submit('quali', 74, pick('vasquez', 7)), /Contract met/);
  assert.doesNotMatch(submit('quali', 73, pick('vasquez', 8)), /Contract/);
  state.round.number = 3612;
  state.round.weather.rain = 2;
  state.events.quali.left = 12;
  assert.doesNotMatch(submit('quali', 93, pick('vasquez', 6)), /Contract/);
  assert.match(submit('quali', 92, pick('moreau', 6)), /Contract met/);
});
