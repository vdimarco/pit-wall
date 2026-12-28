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
  const finish = async (page, keyboard = false) => {
    const activate = button => keyboard ? button.press('Enter') : button.tap();
    await activate(page.locator('footer .primary'));
    const reward = page.locator('.reward');
    await reward.waitFor();
    assert.equal(await page.locator('[data-pause]').count(), 0);
    const [, xp, purse] = (await reward.innerText()).match(/\+(\d+) XP · \+(\d+) cr/);
    await activate(reward);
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

  const a = await finish(first);
  assert.equal(await credits(first), a.purse);
  await first.getByRole('button', { name: 'Develop Front wing for 20 credits' }).tap();
  assert.equal(await credits(first), a.purse - 20);

  // Only the first tab submitted this setup. The older tab must warn before spending a run.
  await second.locator('footer .primary').tap();
  await second.getByRole('button', { name: 'Adjust setup' }).waitFor();
  assert.match(await second.locator('dialog').innerText(), /11 remaining runs/);
  assert.equal(submissions.length, 1);
  await second.getByRole('button', { name: 'Adjust setup' }).tap();
  await second.locator('#s-gear').press('ArrowRight');
  // The changed plan earns a fresh reward including the shared upgrade.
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
  await first.locator('.career-goal summary').tap();
  assert.equal(await first.locator('.career-goal li').count(), 7);

  // Running an unchanged setup still consumes the attempt. The same car cannot fund upgrades twice.
  await nav(first, 'track');
  await first.locator('footer .primary').tap();
  await first.getByRole('button', { name: 'Run anyway' }).tap();
  await first.locator('.runs b').filter({ hasText: /^9$/ }).waitFor();
  await first.locator('footer .primary:enabled').waitFor();
  await nav(first, 'team');
  assert.equal(await credits(first), balance);
  let expected = balance;
  for (const cooling of [1, 2, 3, 4, 5, 7, 8]) {
    await first.locator('nav [data-id="setup"]').press('Enter');
    const slider = first.locator('#s-cooling');
    if (cooling === 1) await slider.press('Home');
    else {
      await slider.press('ArrowRight');
      if (cooling === 7) await slider.press('ArrowRight'); // skip the starter value
    }
    assert.equal(Number(await slider.inputValue()), cooling);
    expected += (await finish(first, true)).purse;
  }
  assert.equal(submissions.length, 10);
  assert.equal(await first.locator('.career dd').first().innerText(), '9');
  await first.getByRole('button', { name: 'Develop Front wing for 80 credits' }).tap();
  await first.getByRole('button', { name: 'Sign E. Lindqvist for 50 credits' }).tap();
  assert.equal(await credits(first), expected - 130);
  await second.reload();
  await second.locator('.lap').waitFor();
  await nav(second, 'team');
  assert.equal(await credits(second), expected - 130);
  assert.match(await second.locator('.career-item').filter({ hasText: 'Front wing' }).innerText(), /Stage 2/);
  assert.match(await second.locator('.career-item').filter({ hasText: 'E. Lindqvist' }).innerText(), /Signed/);

  // Play the actual five circuits. Only a first finish counts, even after a
  // restart. Single steps let us use the real race order on any weather draw.
  const rc = action => second.locator('[data-rc="' + action + '"]');
  let total = 0;
  const command = async round => {
    const response = second.waitForResponse(r => r.url() === base + '/api/command' && !r.request().postDataJSON().calls.length);
    if (round === 1 || round === 2) await second.locator('.cup [data-act="championship"]').tap();
    else if (round) await second.locator('[data-act="command"]').filter({ hasText: 'Season 1 · R' + round + '/5' }).tap();
    else await rc('again').tap();
    const grid = await response;
    const { development } = grid.request().postDataJSON();
    assert.equal(development.wing, 2);
    assert.equal(development.signed, true);
    const { laps } = await grid.json();
    const step = second.locator('[data-rc="step"]:enabled');
    await step.waitFor();
    assert.match(await second.locator('.rc-bulletin').textContent(), /0.08 s per green lap.*5% tyre wear/);
    for (let n = 1; n <= laps; n++) {
      await step.press('Enter');
      if (n === laps) break;
      await second.locator('.rc-strip > div:first-child b').filter({ hasText: new RegExp('^' + (n + 1) + ' /') }).waitFor();
      if (n === 1 && round) assert.match(await second.locator('.rc-projection').textContent(), /As it stands/);
    }
    await rc('team').waitFor();
    if (!round) {
      await second.locator('.rc-practice').waitFor();
      assert.equal(await second.locator('.rc-prize').count(), 0);
      return;
    }
    const receipt = await second.locator('.rc-prize').innerText();
    const [, points, purse] = receipt.match(/\+(\d+) pts? · \+(\d+) cr/);
    assert.ok(Number(points) > 0);
    total += Number(points);
    assert.equal(await second.locator('.rc-standing span').textContent(), total + (total === 1 ? ' pt' : ' pts'));
    assert.equal(await rc('next').textContent(), round === 5 ? 'New season' : 'Next circuit');
    expected += Number(purse);
  };
  expected -= 130;
  assert.equal(await second.locator('.cup [data-act="championship"]').getAttribute('data-id'), null);
  await command(1);
  await command(0);
  await rc('team').tap();
  assert.equal(await credits(second), expected);
  await second.locator('.cup-results summary').tap();
  assert.equal(await second.locator('.cup-results table:first-of-type tbody tr').count(), 10);
  assert.equal(await second.locator('.cup-results .cup-you').count(), 1);
  assert.ok(await second.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal(await second.locator('.cup [data-act="championship"]').getAttribute('data-id'), '1');
  for (let round = 2; round <= 5; round++) {
    await command(round);
    await rc(round === 5 ? 'team' : 'next').tap();
  }
  assert.equal(await credits(second), expected);
  assert.equal(submissions.length, 10, 'A command race spent a daily run');
  await first.reload();
  await nav(first, 'team');
  assert.equal(await credits(first), expected);
  assert.match(await first.locator('.series-history').innerText(), /1 season complete/);
  assert.match(await first.locator('.cup-next').textContent(), /Season 2 · Round 1/);
  await first.locator('.cup-results summary').tap();
  assert.equal(await first.locator('.cup-results table:last-of-type tbody tr').count(), 5);
  for (const [width, height] of [[320, 568], [1024, 768]]) {
    await first.setViewportSize({ width, height });
    assert.ok(await first.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  assert.deepEqual(errors, []);
  console.log('Career passed · two tabs, ten daily runs, shared upgrades, five circuits, replay and saved championship');
} finally {
  server.kill();
  await browser?.close();
}
