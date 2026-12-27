// Plays the full flow with two throwaway teams, against the real database (--store) or a deployed URL.
import assert from 'node:assert/strict';
import { createGame } from '../server/game.js';
import { supabaseStore } from '../server/store-supabase.js';
import { route } from '../server/http.js';

const base = process.argv[2];
const game = base === '--store' && createGame({ store: supabaseStore({ url: process.env.SUPABASE_URL, key: process.env.SUPABASE_KEY, secret: process.env.PITWALL_SECRET }) });

async function api(method, path, body, token) {
  const url = new URL(path, 'http://x');
  if (game) return route(game, { method, path: url.pathname, query: Object.fromEntries(url.searchParams), body, token });
  const res = await fetch(base + path, {
    method, body: body && JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
  });
  return { status: res.status, out: await res.json() };
}

const stamp = Date.now() % 100000;
const car = { engine: 'kestrel', aero: 'blade', suspension: 'steel', brakes: 'stock', driver: 'lindqvist', crew: 'solid' };
const setup = { fwing: 6, rwing: 6, gear: 6, ride: 6, stiff: 6, bias: 56, cooling: 6 };
const ok = async (...args) => { const r = await api(...args); assert.equal(r.status, 200, JSON.stringify(r.out)); return r.out; };

const a = (await ok('POST', '/api/join', { team: `Smoke A ${stamp}`, color: '#ff0000' })).token;
const b = (await ok('POST', '/api/join', { team: `Smoke B ${stamp}`, color: '#00ff00' })).token;
assert.equal((await api('POST', '/api/join', { team: `smoke a ${stamp}`, color: '#ff0000' })).status, 409);
const { round } = await ok('GET', '/api/state', undefined, a);
const tyre = ['soft', 'inter', 'wet'][round.weather.rain];
const body = { event: 'quali', round: round.number, car, setup, compound: tyre };
const first = await ok('POST', '/api/run', body, a);
await ok('POST', '/api/run', { ...body, setup: { ...setup, rwing: 1 } }, b);
await ok('POST', '/api/run', { event: 'trap', round: round.number, car, setup, compound: tyre }, a);
const { code } = await ok('POST', '/api/league', { name: `Smoke ${stamp}` }, a);
assert.equal((await api('GET', `/api/board?event=quali&league=${code}`, undefined, b)).status, 403);
await ok('POST', '/api/league/join', { code }, b);
const board = await ok('GET', `/api/board?event=quali&league=${code}`, undefined, b);
assert.equal(board.rows.length, 2);
assert.ok(board.rows.every((r) => !r.input));
await ok('GET', `/api/season?league=${code}`, undefined, a);
const state = await ok('GET', '/api/state', undefined, a);
assert.equal(state.events.quali.left, 11);
assert.equal(state.events.quali.best.score, first.result.score);
assert.equal(state.leagues[0].size, 2);
for (let i = 0; i < 11; i++) await ok('POST', '/api/run', body, a);
assert.equal((await api('POST', '/api/run', body, a)).status, 429);
assert.equal((await api('GET', '/api/state', undefined, 'nope')).status, 401);
console.log('smoke ok:', round.track.name, 'lap', first.result.score);
