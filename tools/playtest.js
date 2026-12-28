// A real browser, real game routes and a throwaway in-memory competition.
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
  const gpu = process.argv.includes('--gpu');
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: gpu ? ['--enable-gpu', '--use-angle=gl'] : ['--disable-webgl'],
  });
  const page = await browser.newPage({ viewport: { width: 375, height: 667 }, hasTouch: true });
  page.setDefaultTimeout(10000);
  const errors = [];
  let submissions = 0;
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', req => { if (req.url() === base + '/api/run') submissions++; });
  const select = (act, id) => page.locator(`[data-act="${act}"]${id == null ? '' : `[data-id="${id}"]`}`);
  const nav = id => page.locator(`nav [data-id="${id}"]`).tap();
  const action = () => page.locator('footer .primary').tap();
  const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const visible = async selector => page.locator(selector).first().waitFor({ state: 'visible' });

  await page.goto(base);
  await page.getByLabel('Team name').fill('Test Motors');
  await page.getByRole('button', { name: 'Mint' }).tap();
  await page.getByRole('button', { name: 'Start your team' }).tap();
  await visible('.brief');
  assert.equal(await page.evaluate(() => scrollY), 0);
  await fits();
  await action();
  await visible('[data-pause]');
  assert.equal(await page.locator('.loading-lap').isVisible(), false);
  assert.equal(await page.locator('.stage.map-mode').count(), gpu ? 0 : 1);
  await page.getByRole('button', { name: 'Pause' }).tap();
  await page.getByRole('button', { name: 'Resume' }).tap();
  await page.keyboard.press('Escape');
  await visible('.lap');
  assert.equal(await page.locator('.runs b').textContent(), '11');

  await select('compare').tap();
  await visible('.comparison .readout b');
  assert.equal(await page.locator('.comparison option').count(), 9);
  await page.locator('.comparison .splits button').last().tap();
  assert.equal(await page.locator('.comparison .splits button').last().getAttribute('aria-pressed'), 'true');
  await page.getByRole('slider', { name: 'Lap distance' }).press('End');
  const finishGap = await page.locator('.comparison .readout span b').first().textContent();
  assert.equal(finishGap, await page.locator('.comparison .splits div b').textContent());
  await page.locator('.comparison .braking').tap();
  assert.match(await page.locator('.comparison .readout').textContent(), /Brake point\d+ m/);
  await page.getByRole('button', { name: 'Racing lines' }).tap();
  assert.match(await page.locator('.tc-caption').textContent(), /modelled from speed/);
  await page.getByRole('button', { name: 'Pace map' }).tap();
  const cursor = page.locator('.comparison .cursor');
  const position = await cursor.getAttribute('transform');
  await page.locator('.comparison select').selectOption('2');
  await page.getByRole('slider', { name: 'Lap distance' }).press('ArrowRight');
  assert.notEqual(await cursor.getAttribute('transform'), position);
  assert.doesNotMatch(await page.locator('.readout').textContent(), /NaN|undefined/);
  await page.keyboard.press('Escape');
  await fits();

  // The championship grid retains the completed Hot Lap without spending another run.
  await nav('team');
  await page.locator('.cup [data-act=championship]').tap();
  await page.locator('[data-rc=play]').filter({ hasText: 'Start race' }).waitFor();
  assert.equal(await page.locator('[data-rc=qualify]').count(), 0);
  await page.keyboard.press('Escape');
  await select('event', 'quali').tap();
  await visible('.lap');
  assert.equal(submissions, 1);

  // A part suggestion should locate the exact choice and leave the final decision to the player.
  const advice = page.locator('.radio button[data-item]').first();
  if (await advice.count()) {
    const part = await advice.getAttribute('data-item');
    await advice.tap();
    await visible('.option.lit');
    assert.equal(await page.locator('.option.lit').getAttribute('data-id'), part);
    assert.equal(await page.locator('.option.lit').getAttribute('aria-pressed'), 'false');
    await nav('track');
  }

  // Repeating a plan costs a run only after explicit confirmation.
  await action();
  await visible('dialog[open]');
  assert.equal(submissions, 1);
  await page.getByRole('button', { name: 'Adjust setup' }).tap();
  const slider = page.locator('#s-gear');
  const initial = Number(await slider.inputValue());
  await slider.press('ArrowRight');
  assert.equal(Number(await slider.inputValue()), initial + 1);
  await select('history').tap();
  await select('load', 'best').tap();
  assert.equal(Number(await slider.inputValue()), initial);
  await select('undo').tap();
  assert.equal(Number(await slider.inputValue()), initial + 1);
  await nav('track');
  await select('schedule').tap();
  assert.equal(await page.locator('.calendar button').count(), 10);
  await page.locator('dialog [data-id="9"]').tap();
  await visible('.picker:not([disabled])');
  await page.waitForFunction(() => document.querySelector('.picker')?.textContent.includes('10 of 10'));
  await page.locator('.picker').tap();
  await page.locator('dialog [data-id="0"]').tap();
  await page.waitForFunction(() => document.querySelector('.picker')?.textContent.includes('Race 1 of'));
  await nav('setup');
  assert.equal(Number(await slider.inputValue()), initial + 1);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await nav('track');
  await select('event', 'race').tap();
  await nav('setup');
  const wear = page.locator('.wear-line');
  await page.locator('#attack').press('Home');
  const gentle = await wear.textContent();
  await page.locator('#attack').press('End');
  assert.notEqual(await wear.textContent(), gentle);
  await page.locator('#attack').press('ArrowLeft');
  await page.locator('#attack').press('ArrowLeft');
  await select('plan', 'save').tap();
  await page.locator('#s-cooling').press('End');
  const risk = page.locator('#row-mode [data-risk]');
  assert.match(await risk.textContent(), /^0%/);
  await select('plan', 'push').tap();
  assert.doesNotMatch(await risk.textContent(), /^0%/);
  await select('plan', 'normal').tap();
  await page.locator('#s-cooling').press('Home');
  assert.match(await risk.textContent(), /Raise cooling|Ease off/);
  await page.locator('#s-cooling').press('End');
  const laps = () => page.locator('.stint b').evaluateAll(cells => cells.reduce((n, x) => n + Number(x.textContent), 0));
  const total = await laps();
  await select('stint').tap();
  await page.getByRole('button', { name: 'Extend stint 1' }).tap();
  assert.equal(await laps(), total);
  await action();
  await visible('.lap');
  assert.equal(await page.locator('.runs b').textContent(), '5');

  // Race command can run from the grid to the flag without spending a daily run.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await select('command').tap();
  const rc = key => page.locator(`[data-rc=${key}]`);
  await visible('[data-rc=step]');
  await rc('play').filter({ hasText: 'Start race' }).waitFor();
  assert.equal(await rc('camera').isVisible(), gpu);
  if (gpu) {
    await visible('.rc-filming canvas');
    await rc('camera').tap();
    assert.match(await rc('camera').textContent(), /Onboard/);
  }
  await rc('play').tap();
  await page.locator('.rc-kph').filter({ hasText: 'km/h' }).waitFor();
  await page.locator('[data-rc=mode][value=push]:enabled').tap();
  await page.locator('.rc-radio').filter({ hasText: 'Push · Balanced confirmed' }).waitFor();
  await page.locator('[data-rc=pace][value=attack]:enabled').tap();
  await page.locator('.rc-radio').filter({ hasText: 'Push · Attack confirmed' }).waitFor();
  if (gpu) {
    await rc('camera').tap();
    assert.equal(await page.locator('.rc-filming').count(), 0);
    await rc('camera').tap();
    await visible('.rc-filming canvas');
  }
  await rc('step').tap();
  await page.locator('[data-rc=pit][value=medium]:enabled').tap();
  await page.locator('[data-rc=mode][value=save]').tap();
  for (let i = 1; i < total; i++) await rc('step').tap();
  await visible('.rc-finish');
  assert.equal(await page.locator('.rc-finish .podium li').count(), 3);
  await page.locator('.rc-history summary').tap();
  assert.match(await page.locator('.rc-history').textContent(), /Push \/ Attack.*Medium.*Save/s);
  assert.equal(await page.locator('.rc-prize').count(), 1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await rc('again').tap();
  await rc('play').filter({ hasText: 'Start race' }).waitFor();
  assert.equal(await rc('camera').isVisible(), false);
  await page.keyboard.press('Escape');
  await visible('.lap');
  assert.equal(await page.locator('.runs b').textContent(), '5');
  assert.equal(submissions, 2);

  await page.setViewportSize({ width: 800, height: 360 });
  await select('event', 'trap').tap();
  await action();
  await visible('.lap');
  assert.match(await page.locator('.time').textContent(), /km\/h/);
  await fits();
  await select('event', 'long').tap();
  await select('length', 20).tap();
  await action();
  await visible('table');
  await page.setViewportSize({ width: 1280, height: 800 });
  // One failed request should leave an actionable retry, with no extra run.
  await page.route('**/api/board?*', route => route.abort(), { times: 1 });
  await nav('standings');
  await select('retry').tap();
  await visible('.board');
  assert.equal(await select('inspect').count(), 0);
  await select('when', 'yesterday').tap();
  await select('inspect', 0).tap();
  await visible('dialog[open]');
  assert.match(await page.locator('dialog').textContent(), /Front wing/);
  await page.keyboard.press('Escape');
  await page.reload();
  await visible('.lap');
  await select('event', 'long').tap();
  await visible('table');
  assert.equal(submissions, 4);
  await page.evaluate(() => localStorage.setItem('pw-draft', 'incomplete draft'));
  await page.reload();
  await visible('.lap');
  await page.setViewportSize({ width: 320, height: 568 });
  await nav('setup');
  await fits();
  await select('history').tap();
  await select('load', 'best').tap();
  await action();
  await visible('dialog[open]');
  assert.equal(submissions, 4);
  assert.deepEqual(errors, []);
  console.log('Playtest passed ·', gpu ? 'WebGL' : 'map', '· 4 modes, command race, telemetry, risk preview, replay controls, setups, race changes, standings and reload');
} finally {
  server.kill();
  await browser?.close();
}
