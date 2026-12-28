// Browser soundtrack regression. Compare the final mix with the playing track
// so a quiet passage cannot masquerade as a change in the game's music gain.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';

function monitor() {
  localStorage.setItem('pw-engine-volume', '0');
  const meter = window.meter = { starts: 0 };
  const connect = AudioNode.prototype.connect;
  function tap(node) {
    const analyser = node.context.createAnalyser();
    analyser.fftSize = 4096;
    connect.call(node, analyser);
    return analyser;
  }
  AudioNode.prototype.connect = function (target, ...args) {
    const result = connect.call(this, target, ...args);
    if (target === this.context.destination) meter.master = tap(this);
    return result;
  };
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    if (this.buffer?.duration > 5) { // Exclude short engine and percussion samples.
      meter.track = tap(this);
      meter.starts++;
    }
    return start.apply(this, args);
  };
  meter.rms = async () => {
    if (meter.sound.soundState().state === 'none') return [0, 0];
    const data = new Float32Array(meter.master.fftSize);
    const sums = [0, 0];
    for (let i = 0; i < 10; i++) {
      await new Promise(resolve => setTimeout(resolve, 75));
      if (meter.master.context.state !== 'running') continue;
      [meter.master, meter.track].forEach((node, channel) => {
        if (!node) return;
        node.getFloatTimeDomainData(data);
        for (const value of data) sums[channel] += value * value;
      });
    }
    return sums.map(sum => Math.sqrt(sum / (10 * data.length)));
  };
}

const server = spawn(process.execPath, ['server/server.js'], {
  env: { ...process.env, PORT: '0', PITWALL_DB: ':memory:' }, stdio: ['ignore', 'pipe', 'inherit'],
});
let browser;
try {
  const [line] = await once(server.stdout, 'data', { signal: AbortSignal.timeout(10000) });
  const base = line.toString().match(/http:\/\/localhost:\d+/)[0];
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--disable-webgl'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'reduce' });
  page.setDefaultTimeout(12000);
  const errors = [], files = new Set();
  page.on('pageerror', e => errors.push(e.message));
  page.on('response', r => { if (r.ok()) files.add(new URL(r.url()).pathname); });
  await page.addInitScript(monitor);
  await page.goto(base);
  await page.getByLabel('Team name').fill('Music Motors');
  await page.getByRole('button', { name: 'Start your team' }).tap();

  const pick = id => page.locator(`[data-kind="music"][data-id="${id}"]`);
  const volume = page.locator('[data-volume="music"]');
  async function open() {
    await page.getByRole('button', { name: 'Sound & replay' }).tap();
    await page.evaluate(async () => { window.meter.sound = await import('/sound.js'); });
    assert.equal(await page.locator('[data-volume="engine"]').inputValue(), '0');
  }
  async function selected(id, starts = 0) {
    assert.equal(await pick(id).getAttribute('aria-pressed'), 'true', id);
    await page.waitForFunction(({ id, starts }) => window.meter.starts >= starts &&
      window.meter.sound.soundState().music === (id === 'off' ? null : id), { id, starts });
    if (starts) assert.ok(files.has('/audio/' + id + '.mp3'), 'Missing recording ' + id);
  }
  async function measure(label, audible = true) {
    await page.waitForTimeout(1000); // Let crossfades and volume ramps settle.
    const [master, raw] = await page.evaluate(() => window.meter.rms());
    console.log(`${label} · mix RMS ${master.toFixed(6)} · source RMS ${raw.toFixed(6)}`);
    if (audible) assert.ok(master > 0.0001 && master < 1, label + ' missing or invalid output');
    else assert.ok(master < 0.00001, label + ' still audible');
    return raw ? master / raw : 0;
  }

  await open();
  await selected('slip', 1);
  const normal = await measure('Slipstream');
  assert.ok(normal > 0, 'No decoded track playing');
  await page.evaluate(() => window.meter.sound.racing(30));
  const race = await measure('on track') / normal;
  assert.ok(race > 0.06 && race < 0.45, 'Expected race ducking, got ' + race);
  await page.evaluate(() => { window.meter.sound.engineOff(); window.meter.sound.racing(0); });
  const restored = await measure('back in garage') / normal;
  assert.ok(restored > 0.7 && restored < 1.3, 'Music did not recover, got ' + restored);
  await page.locator('[data-kind="engine"][data-id="v6"]').tap();
  await page.waitForFunction(() => window.meter.sound.soundState().engine);
  const preview = await measure('engine preview') / normal;
  assert.ok(preview > 0.06 && preview < 0.45, 'Expected preview ducking, got ' + preview);
  await page.waitForFunction(() => !window.meter.sound.soundState().engine);

  await page.getByLabel('Engine only on track').check();
  await page.evaluate(() => window.meter.sound.racing(30));
  await measure('engine only', false);
  await page.evaluate(() => window.meter.sound.racing(0));
  await measure('music after engine-only replay');
  await pick('night').tap();
  await selected('night', 2);
  await measure('Night Shift');
  await page.reload();
  await open();
  assert.equal(await page.getByLabel('Engine only on track').isChecked(), true);
  await selected('night', 1);
  await measure('saved selection');
  await volume.press('Home');
  await measure('zero volume', false);
  await volume.press('End');
  await measure('unmuted');
  await pick('neon').tap();
  await selected('neon');
  await measure('procedural music');
  await pick('off').tap();
  await selected('off');
  await measure('off', false);
  await page.reload();
  await open();
  await selected('off');
  await measure('saved off', false);
  assert.deepEqual(errors, []);
} finally {
  server.kill();
  await browser?.close();
}
