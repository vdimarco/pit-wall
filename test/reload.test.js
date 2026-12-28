import test from 'node:test';
import assert from 'node:assert/strict';
import { watchVersion } from '../public/reload.js';

// One page: `at` steps the clock, `s` says what the player is doing.
async function page(t, s) {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const seen = { reloads: 0, notices: 0, version: 'a' };
  Object.assign(globalThis, {
    document: { hidden: false, addEventListener() {} },
    location: { reload: () => seen.reloads++ },
    fetch: async () => ({ ok: true, json: async () => ({ version: seen.version }) }),
  });
  t.after(() => { delete globalThis.document; delete globalThis.location; });
  const settle = () => new Promise((r) => setImmediate(r));
  watchVersion({ safe: () => s.safe, must: () => s.must, notice: () => seen.notices++, before: () => { if (s.blocked) throw new Error('blocked'); } });
  await settle();
  return { seen, at: async (seconds) => { for (let i = 0; i < seconds; i += 20) { t.mock.timers.tick(20_000); await settle(); } } };
}

test('an idle page reloads at the first check after a release, and never without one', async (t) => {
  const { seen, at } = await page(t, { safe: true, must: false, blocked: true });
  await at(200);
  assert.equal(seen.reloads, 0);
  seen.version = 'b';
  await at(20);
  assert.equal(seen.reloads, 1);
});

test('an open menu or replay is told once, then reloaded after a minute', async (t) => {
  const { seen, at } = await page(t, { safe: false, must: false });
  seen.version = 'b';
  await at(60);
  assert.deepEqual([seen.reloads, seen.notices], [0, 1]);
  await at(20);
  assert.deepEqual([seen.reloads, seen.notices], [1, 1]);
});

test('a run being sent or a live Race Command is never cut off', async (t) => {
  const s = { safe: false, must: true };
  const { seen, at } = await page(t, s);
  seen.version = 'b';
  await at(600);
  assert.equal(seen.reloads, 0);
  s.must = false;
  await at(20);
  assert.equal(seen.reloads, 1);
});
