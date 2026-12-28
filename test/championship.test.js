import { test } from 'node:test';
import assert from 'node:assert/strict';
import { careerAction, careerEntry, careerView, projectTitle, recordCommand, recordResult } from '../public/career.js';
import { openGarage, runInput } from '../public/garage.js';
import { raceId } from '../server/calendar.js';
import { TRACKS } from '../server/data.js';
import { sqliteStore } from '../server/store-sqlite.js';
import { createGame } from '../server/game.js';

function garage(t, saved) {
  const data = new Map();
  const player = { team: t.name, color: '#ef7323' };
  const key = 'pw-career-v1:' + player.team;
  if (saved) data.set(key, JSON.stringify(saved));
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = { getItem: k => data.get(k), setItem: (k, v) => data.set(k, v) };
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
  function start(race, day = 361, driver = 'lindqvist') {
    const schedule = Array.from({ length: 10 }, (_, i) => ({ number: raceId(day, i), name: TRACKS[i % 5].name }));
    const state = { player, round: { day, race, number: schedule[race].number, gp: {}, track: TRACKS[race % 5], schedule } };
    const input = { round: state.round.number, car: { driver } };
    const entry = careerEntry(state, input);
    function finish(position, rival = position === 1 ? 2 : 1, changes = {}) {
      const grid = 9;
      const order = Array.from({ length: 9 }, (_, i) => ({
        team: i === 4 ? 'Night Ferry' : 'Team ' + i, id: 'bot' + i, style: 'Late charge',
      }));
      const opponent = order.shift();
      const pair = [[position, { ...player, id: 'player', you: true }], [rival, opponent]];
      for (const [rank, row] of pair.sort(([a], [b]) => a - b)) order.splice(rank - 1, 0, row);
      const race = { order, position, grid, finished: true, laps: 1, history: [{ total: 820.1 + position }], ...changes };
      return recordCommand({ state, input, race, entry });
    }
    return { state, input, entry, finish, view: () => careerView(state, input) };
  }
  return { start, team: () => JSON.parse(storage.getItem(key) ?? '{}') };
}

test('championship keeps legacy purchases, new contracts and daily stats separate', t => {
  const { start, team } = garage(t, { day: 361, contracts: ['moreau'], projects: { turbo: 1 },
    credits: 150, xp: 40, finishes: 4, records: { harbour: { name: 'Port Verane', trap: 339 } } });
  const before = start(0);
  assert.deepEqual(before.entry.development, { wing: 0, turbo: 1, crew: 0, factory: 0, signed: false });
  assert.match(before.entry.bonuses, /0.1 s per green Push/);
  assert.equal(start(0, 361, 'moreau').entry.development.signed, true);
  careerAction('wing/0', before.state);
  careerAction('tanaka', before.state);
  const selected = start(0, 361, 'tanaka');
  assert.equal(selected.entry.development.signed, true);
  assert.equal(selected.entry.personality, 'Metronome');
  assert.equal(selected.entry.driver, 'R. Tanaka');
  assert.match(selected.entry.bonuses, /0.04 s per green lap.*0.1 s per green lap/);
  assert.equal(before.entry.development.wing, 0);
  assert.equal(team().credits, 80);
  const receipt = selected.finish(1);
  assert.equal(receipt.credits, 55);
  assert.equal(receipt.xp, 30);
  assert.equal(team().finishes, 4);
  assert.equal(team().wins, 0);
  assert.equal(team().series.wins, 1);
  assert.equal(team().series.drivers.tanaka.wins, 1);
  assert.match(selected.view(), /339.00/);
});

test('one finish per race and circuit, across concurrent tabs, reloads and UTC days', t => {
  const { start, team } = garage(t);
  const run = start(0);
  const stale = start(1);
  assert.equal(run.finish(1, 2, { finished: false }), null);
  assert.equal(run.finish(1, 2, { order: [] }), null);
  assert.equal(run.finish(1, 2, { history: [] }), null);
  assert.deepEqual(team(), {});
  assert.equal(run.finish(4).credits, 42);
  assert.equal(run.finish(1), null);
  assert.equal(stale.finish(1), null);
  assert.equal(start(0).entry.eligible, false);
  assert.equal(start(0).entry.nextRace, 1);
  assert.equal(start(5).entry.eligible, false);
  assert.equal(start(5).finish(1), null);
  assert.equal(start(0, 362).entry.eligible, false);
  const oldDay = start(2);
  const later = start(1, 362);
  assert.equal(later.entry.round, 2);
  assert.equal(later.finish(2).points, 18);
  assert.equal(oldDay.finish(1), null);
  assert.equal(start(0).entry.nextRace, null);
  assert.match(careerAction('wing', oldDay.state), /new race day/);
  assert.equal(team().series.rounds.length, 2);
  assert.equal(team().series.rounds[0].track, TRACKS[0].name);
});

test('live standings agree with countback and never alter the race or save', t => {
  const { start, team } = garage(t);
  start(0).finish(1);
  const next = start(1);
  const order = structuredClone(next.entry.series[0].order);
  [order[1], order[0]] = [order[0], order[1]];
  const before = structuredClone({ entry: next.entry, order, team: team() });
  assert.equal(projectTitle(next.entry, order), 'As it stands · P2 · 43 pts · behind Team 0 on countback');
  assert.deepEqual({ entry: next.entry, order, team: team() }, before);
  const receipt = next.finish(2);
  assert.equal(receipt.position, 2);
  assert.equal(receipt.total, 43);
  assert.match(receipt.headline, /Countback/);
  assert.equal(projectTitle(start(1).entry, order), '');
  assert.equal(projectTitle(next.entry, []), '');
  assert.equal(start(2).entry.rival, 'Team 0');
});

test('an interrupted save keeps the active season in memory without changing a race snapshot', t => {
  const { start } = garage(t);
  localStorage.setItem = () => { throw new Error('quota exceeded'); };
  start(0).finish(1);
  const next = start(1);
  assert.match(next.view(), /Storage unavailable/);
  assert.equal(next.entry.series.length, 1);
  assert.equal(next.finish(1).total, 50);
  assert.equal(next.entry.series.length, 1);
  assert.equal(start(2).entry.round, 3);
  assert.equal(next.finish(1), null);
});

test('Tanaka and Okafor each pay for their own goal once, using scored results only', t => {
  const { start } = garage(t, { contracts: ['tanaka', 'okafor'] });
  const { state } = start(0);
  state.catalog = { parts: { driver: {} }, setup: [{ id: 'gear' }] };
  state.events = { race: { runs: 6, left: 6 }, trap: { runs: 6, left: 6 } };
  const score = (driver, event, result) => {
    const gear = state.events[event].left--;
    return recordResult({ state, input: { event, round: state.round.number, car: { driver }, setup: { gear } }, result });
  };
  assert.doesNotMatch(score('tanaka', 'race', { score: 805, grid: 4 }), /Contract met/);
  assert.match(score('tanaka', 'race', { score: 800, grid: 3 }), /Contract met/);
  assert.doesNotMatch(score('tanaka', 'race', { score: 799, grid: 2 }), /Contract met/);
  assert.doesNotMatch(score('okafor', 'trap', { score: 330 }), /Contract met/);
  assert.match(score('okafor', 'trap', { score: 331 }), /Contract met/);
  assert.doesNotMatch(score('okafor', 'trap', { score: 332 }), /Contract met/);
});

test('finale target is the lowest place that guarantees a title against a rival win', t => {
  const { start } = garage(t);
  // Three wins vs one. A rival win in the finale leaves us 14 points clear
  // beforehand, so P4 loses 13 and a drop to P5 loses 15.
  for (let i = 0; i < 3; i++) start(i).finish(1);
  start(3).finish(2);
  const run = start(4);
  assert.match(run.entry.stakes, /P4 or better/);
  const receipt = run.finish(4);
  assert.equal(receipt.champion, true);
  assert.equal(receipt.position, 1);
});

test('a last-round win can require help, and final standings award a single title prize', t => {
  const { start, team } = garage(t);
  start(0).finish(1);
  start(1).finish(2);
  start(2).finish(2);
  start(3).finish(2);
  const finale = start(4);
  assert.match(finale.entry.stakes, /Team 0 P5 or lower/);
  const r = finale.finish(1, 5);
  assert.equal(r.final, true);
  assert.equal(r.champion, true);
  assert.equal(r.total, 104);
  assert.equal(r.credits, 130);
  assert.equal(r.xp, 55);
  assert.match(r.headline, /win the title by 1 point/);
  assert.equal(finale.finish(1, 5), null);
  assert.equal(team().series.archive.length, 1);
  assert.equal(team().series.titles, 1);
  assert.match(finale.view(), /Champions/);
  assert.equal(start(4).entry.nextRace, 5);
});

test('two full seasons in a day retain titles, stats and records, then all ten races are practice', t => {
  const { start, team } = garage(t);
  for (let i = 0; i < 5; i++) {
    const run = start(i);
    if (i === 4) assert.match(run.entry.stakes, /Title secured/);
    assert.equal(run.entry.round, i + 1);
    assert.equal(run.finish(1).points, 25);
  }
  assert.equal(team().credits, 350);
  assert.equal(team().series.best, 125);
  assert.equal(start(0).entry.eligible, false);
  for (let i = 5; i < 10; i++) {
    const run = start(i);
    assert.equal(run.entry.season, 2);
    assert.equal(run.entry.round, i - 4);
    assert.equal(run.finish(10).position, 10);
  }
  const { series } = team();
  assert.equal(series.credits, 480);
  assert.deepEqual(series.drivers.lindqvist, { starts: 10, wins: 5 });
  assert.equal(series.wins, 5);
  assert.equal(series.podiums, 5);
  assert.equal(series.best, 125);
  assert.equal(series.records.harbour.season, 1);
  assert.equal(series.records.harbour.place, 1);
  assert.deepEqual(series.archive.map(s => s.points), [5, 125]);
  assert.equal(start(9).entry.nextRace, null);
  assert.match(start(9).view(), /More races at midnight/);
  assert.equal(start(0, 362).entry.eligible, true);
  assert.equal(start(0, 362).entry.season, 3);
});

test('real command uses developed components without changing daily events, qualifying or server budget', async t => {
  const { team } = garage(t, { projects: { wing: 2, crew: 3, factory: 1 }, contracts: ['lindqvist'] });
  const store = sqliteStore();
  t.after(() => store.close());
  const game = createGame({ store, now: () => Date.UTC(2026, 11, 28, 12) });
  const { token } = await game.join({ team: 'Team Apex', color: '#68223a' });
  localStorage.setItem('pw-career-v1:Team Apex', JSON.stringify(team()));
  const state = await game.state(token);
  const input = runInput('race', openGarage(state));
  const entry = careerEntry(state, input);
  const plan = { ...input, grid: state.round.gp.grid, compound: input.stints[0].compound,
    calls: Array.from({ length: state.round.laps }, (_, i) => ({ mode: 'normal', pit: i === 1 ? 'medium' : null })) };
  const stock = await game.command(token, plan);
  const race = await game.command(token, { ...plan, development: entry.development });
  assert.equal(race.history[0].time, Number((stock.history[0].time - 0.08).toFixed(3)));
  assert.equal(race.history[1].pit, Number((stock.history[1].pit - 0.9).toFixed(3)));
  const receipt = recordCommand({ state, input, race, entry });
  assert.equal(receipt.position, race.position);
  assert.ok(projectTitle(entry, race.order).includes('P' + race.position + ' · ' + receipt.total + ' pt'));
  const after = await game.state(token);
  assert.deepEqual(after.events, state.events);
  assert.equal(after.catalog.budget, state.catalog.budget);
  assert.equal(after.round.gp.grid, state.round.gp.grid);
});
