// Two tabs share one browser profile and a disposable game. Both load the empty garage first.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';

const server = spawn(process.execPath, ['server/server.js'], {
  env: { ...process.env, PORT: '0', PITWALL_DB: ':memory:' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let browser;
try {
  const [line] = await once(server.stdout, 'data', { signal: AbortSignal.timeout(10000) });
  const base = line.toString().match(/http:\/\/localhost:\d+/)[0];
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--disable-webgl'] });
  const context = await browser.newContext({ reducedMotion: 'reduce', hasTouch: true, viewport: { width: 320, height: 640 } });
  context.setDefaultTimeout(10000);
  const errors = [], submissions = [];
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  context.on('request', req => { if (req.url() === base + '/api/run') submissions.push(req.postDataJSON()); });
  const nav = (page, id) => page.locator(`nav [data-id="${id}"]`).tap();
  const credits = async page => parseInt(await page.locator('.career-heading strong').innerText(), 10);
  const finish = async page => {
    await page.locator('footer .primary').tap();
    const reward = page.locator('.reward');
    await reward.waitFor();
    assert.equal(await page.locator('[data-pause]').count(), 0);
    const [, xp, purse] = (await reward.innerText()).match(/\+(\d+) XP · \+(\d+) cr/);
    await reward.tap();
    return { xp: Number(xp), purse: Number(purse) };
  };

  const first = await context.newPage();
  await first.goto(base);
  await first.getByLabel('Team name').fill('Team Horizon');
  await first.getByRole('button', { name: 'Start your team' }).tap();
  await first.locator('.brief').waitFor();
  const second = await context.newPage();
  await second.goto(base);
  await second.locator('.brief').waitFor();
  await nav(second, 'setup');
  await second.locator('#s-gear').press('ArrowRight');

  const a = await finish(first);
  assert.equal(await credits(first), a.purse);
  await first.getByRole('button', { name: 'Develop Front wing for 20 credits' }).tap();
  assert.equal(await credits(first), a.purse - 20);

  // The second tab still has the earlier draft. Its next finish should use the new upgrade.
  const b = await finish(second);
  assert.ok(b.xp >= 15);
  const balance = a.purse - 20 + b.purse;
  assert.equal(await credits(second), balance);
  assert.notEqual(submissions[0].setup.gear, submissions[1].setup.gear);

  await first.reload();
  await first.locator('.lap').waitFor();
  assert.equal(await first.locator('.runs b').innerText(), '10');
  await first.locator('[data-act="history"]').tap();
  const rows = await first.locator('dialog .record').allInnerTexts();
  assert.equal(rows.length, 2);
  for (const n of [1, 2]) assert.ok(rows.some(text => text.includes('Run ' + n)));
  await first.getByRole('button', { name: 'Close' }).tap();
  await nav(first, 'team');
  assert.equal(await credits(first), balance);
  assert.equal(await first.locator('.career dd').first().innerText(), '2');
  assert.match(await first.locator('.career-item').filter({ hasText: 'Front wing' }).innerText(), /Stage 1/);
  assert.match(await first.locator('.career-overview').innerText(), new RegExp((a.xp + b.xp) + ' XP'));
  assert.equal(await first.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(submissions.length, 2);
  assert.deepEqual(errors, []);
  console.log('Career passed · two tabs, two recorded runs, shared upgrade, XP and credits after reload');
} finally {
  server.kill();
  await browser?.close();
}
