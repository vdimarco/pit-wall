// Check lap boundaries with a slow connection and real game responses.
// Hold weather steady for the first two laps so the test works on any race day.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';

const server = spawn(process.execPath, ['server/server.js'], {
  env: { ...process.env, PORT: '0', PITWALL_DB: ':memory:' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const release = Promise.withResolvers();
let browser, page;
try {
  const [line] = await once(server.stdout, 'data', { signal: AbortSignal.timeout(10000) });
  const url = line.toString().match(/http:\/\/localhost:\d+/)[0];
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--disable-webgl'] });
  page = await browser.newPage({ viewport: { width: 320, height: 568 }, hasTouch: true });
  page.setDefaultTimeout(7000);
  const errors = [], requests = [];
  let scored = 0, initial, fail = false;
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', req => { if (req.url() === url + '/api/run') scored++; });
  await page.route('**/api/command', async route => {
    const { calls } = route.request().postDataJSON();
    requests.push(calls);
    if (calls.length === 1 && requests.length === 2) await release.promise;
    if (fail) {
      fail = false;
      return route.fulfill({ status: 503, json: { error: 'Team radio disconnected' } });
    }
    const response = await route.fetch();
    const data = await response.json();
    initial ??= data.next.weather;
    if (calls.length <= 2) {
      data.next.weather = initial;
      data.next.neutral = calls.length === 2; // hold between laps two and three
      for (const h of data.history) Object.assign(h, { neutral: false, weather: initial, wear: 12 });
    }
    await route.fulfill({ response, json: data });
  });
  const rc = key => page.locator(`[data-rc="${key}"]`);
  const choose = (key, value) => page.locator(`[data-rc="${key}"][value="${value}"]`).tap();
  const play = rc('play');
  const ready = label => play.filter({ hasText: label }).waitFor();
  const fits = async (width, height) => {
    await page.setViewportSize({ width, height });
    assert.ok(await page.locator('dialog.command').evaluate(el =>
      el.scrollWidth <= el.clientWidth && el.querySelector('.rc-transport').getBoundingClientRect().bottom <= innerHeight));
  };
  await page.goto(url);
  await page.getByLabel('Team name').fill('Command Motors');
  await page.getByRole('button', { name: 'Start your team' }).tap();
  await page.locator('[data-act=command]').tap();
  await ready('Start race');
  await rc('qualify').tap();
  await page.locator('.brief').waitFor();
  assert.equal(scored, 0);
  requests.length = 0;
  await page.locator('[data-act=event][data-id=race]').tap();
  const enter = page.locator('[data-act=command]');
  assert.ok(await enter.evaluate(el => el.getBoundingClientRect().bottom <= document.querySelector('footer').getBoundingClientRect().top),
    'The daily GP action obscures the championship on a small phone');
  await enter.tap();
  await ready('Start race');
  await fits(320, 568);
  await fits(568, 320);
  await fits(390, 844);

  // The championship forecast can differ from the daily GP forecast.
  await choose('pit', 'hard');
  assert.equal(await page.getByRole('button', { name: 'Start on Hard' }).getAttribute('aria-pressed'), 'true');
  assert.equal(requests.length, 1);

  // Pause during the POST, then keep the result paused at the start of lap one.
  const firstLap = page.waitForRequest(req => req.url() === url + '/api/command');
  await play.tap();
  assert.equal((await firstLap).postDataJSON().compound, 'hard');
  await ready('Pause');
  assert.equal(await play.isEnabled(), true, 'Cannot pause while waiting for the server');
  await play.tap();
  release.resolve();
  await page.locator('[data-rc=step]:enabled').waitFor();
  await ready('Resume');
  assert.equal(await page.locator('.rc-clock').textContent(), '0:00.0');

  // Change the order *after* the read-only preview. Only the final choice counts.
  assert.match(await rc('scope').textContent(), /Lap 2/);
  await rc('scope').tap();
  assert.match(await rc('scope').textContent(), /Now/);
  await rc('scope').tap();
  await choose('mode', 'push');
  await choose('pit', 'medium');
  await rc('speed').tap();
  await rc('speed').tap(); // Map starts at 8×, now 32×
  const preview = page.waitForRequest(req => req.url() === url + '/api/command');
  await play.tap();
  assert.equal((await preview).postDataJSON().calls.at(-1).pit, 'medium');
  // A background tab pauses the race and stays paused on return.
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await ready('Resume');
  assert.equal(requests.length, 3);
  const frozen = await page.locator('.rc-clock').textContent();
  assert.notEqual(frozen, '0:00.0');
  assert.notEqual(await page.locator('.rc-order [aria-current] strong').textContent(), 'You', 'Gap still frozen on the grid');
  const rivalPlace = await page.locator('.rc-rival span:first-child').textContent();
  assert.equal(await page.locator('.rc-rival-place').textContent(), 'P' + rivalPlace);
  await choose('mode', 'save');
  await choose('pit', 'hard');
  assert.equal(await page.locator('.rc-clock').textContent(), frozen);
  await play.tap();
  await page.locator('.rc-radio').filter({ hasText: 'Safety car deployed' }).waitFor();
  await ready('Resume');
  assert.deepEqual(requests.map(c => c.length), [0, 1, 2, 2]);
  assert.deepEqual(requests.at(-1)[1], { mode: 'save', pit: 'hard' });
  assert.match(await page.locator('.rc-tyres').textContent(), /Hard/);

  // A failed single step must retry just the requested lap and stay paused.
  fail = true;
  await rc('step').tap();
  await ready('Retry');
  await play.tap();
  await ready('Resume');
  assert.deepEqual(requests.at(-1), requests.at(-2));
  assert.equal(requests.at(-1).length, 3);
  assert.match(await page.locator('.rc-strip').textContent(), /Lap4/);
  await page.keyboard.press('Escape');
  await page.locator('dialog.command').waitFor({ state: 'detached' });
  assert.equal(scored, 0);
  assert.deepEqual(errors, []);
  console.log('Race command passed · delayed start, pause, late orders, safety car, retry and narrow screens');
} finally {
  release.resolve();
  await page?.unrouteAll({ behavior: 'wait' });
  await browser?.close();
  server.kill();
}
