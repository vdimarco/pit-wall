// Engine-only browser regression. AUDIO_CAPTURE=name keeps float WAVs under
// ignored previews/audio-name/.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const capture = process.env.AUDIO_CAPTURE;
if (capture) {
  assert.match(capture, /^[\w-]+$/);
  mkdirSync(`previews/audio-${capture}`, { recursive: true });
}

function save(name, rate, pcm) {
  const h = Buffer.alloc(44);
  h.write('RIFF'); h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(3, 20); h.writeUInt16LE(2, 22); // stereo float32
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 8, 28);
  h.writeUInt16LE(8, 32); h.writeUInt16LE(32, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  writeFileSync(`previews/audio-${capture}/${name}.wav`, Buffer.concat([h, pcm]));
}

// Tap the final mix in parallel. The worklet writes nothing to its own output,
// leaving the game's connections, timing, compressor and gain automation intact.
function monitor() {
  localStorage.setItem('pw-music', 'off');
  localStorage.setItem('pw-music-volume', '0');
  const connect = AudioNode.prototype.connect;
  const meter = window.meter = { blocks: [] };
  AudioNode.prototype.connect = function (target, ...args) {
    const result = connect.call(this, target, ...args);
    if (target !== this.context.destination) return result;
    const ctx = this.context;
    if (!meter.tap) {
      meter.ctx = ctx;
      meter.tap = ctx.createGain();
      const source = `registerProcessor('monitor', class extends AudioWorkletProcessor {
        process([[left, right]]) {
          if (!left) return true;
          const block = new Float32Array(left.length * 2);
          for (let i = 0; i < left.length; i++) {
            block[i * 2] = left[i];
            block[i * 2 + 1] = (right || left)[i];
          }
          this.port.postMessage(block, [block.buffer]);
          return true;
        }
      })`;
      const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
      meter.ready = ctx.audioWorklet.addModule(url).then(() => {
        URL.revokeObjectURL(url);
        const node = new AudioWorkletNode(ctx, 'monitor');
        node.port.onmessage = e => meter.blocks.push(e.data);
        connect.call(meter.tap, node);
        connect.call(node, target);
      });
    }
    connect.call(this, meter.tap);
    return result;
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
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'no-preference' });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const samples = new Set();
  page.on('response', response => {
    const path = new URL(response.url()).pathname;
    if (response.ok()) samples.add(path);
  });
  await page.addInitScript(monitor);
  await page.goto(base);
  await page.getByLabel('Team name').fill('Test Motors');
  await page.getByRole('button', { name: 'Start your team' }).tap();
  await page.getByRole('button', { name: 'Sound & replay' }).tap();
  await page.evaluate(async () => {
    window.meter.sound = await import('/sound.js');
    await window.meter.ready;
  });
  const pick = id => page.locator(`[data-kind="engine"][data-id="${id}"]`).tap();
  const volume = page.locator('[data-volume="engine"]');
  const active = on => page.waitForFunction(on => window.meter.sound.soundState().engine === on, on);
  const clear = () => page.evaluate(() => { window.meter.blocks.length = 0; });

  async function measure(name, audible = true) {
    const { data, rate, state } = await page.evaluate(async () => {
      const { ctx, blocks } = window.meter;
      const reader = new FileReader();
      await new Promise(resolve => {
        reader.onload = resolve;
        reader.readAsDataURL(new Blob(blocks.splice(0)));
      });
      return { data: reader.result.split(',')[1], rate: ctx.sampleRate, state: window.meter.sound.soundState() };
    });
    assert.equal(state.music, null, 'Music must stay off');
    const pcm = Buffer.from(data, 'base64');
    if (capture && audible) save(name, rate, pcm);
    const seconds = pcm.length / (rate * 8);
    let peak = 0, squares = 0, clips = 0;
    for (let i = 0; i < pcm.length; i += 4) {
      const sample = pcm.readFloatLE(i);
      peak = Math.max(peak, Math.abs(sample));
      squares += sample * sample;
      if (Math.abs(sample) >= 1) clips++;
    }
    const rms = Math.sqrt(squares / (pcm.length / 4 || 1));
    console.log(`${name} · ${seconds.toFixed(2)} s · ${state.state} · RMS ${rms.toFixed(6)} · peak ${peak.toFixed(6)} · clipped ${clips}`);
    assert.ok(Number.isFinite(rms), name + ' contains nonfinite samples');
    assert.equal(clips, 0, name + ' clipped');
    if (audible) assert.ok(seconds >= 0.25 && rms > 0.001, name + ' missing audio');
    else {
      assert.ok(seconds >= 0.15 || state.state === 'suspended', name + ' missing capture');
      assert.ok(peak < 0.0001, name + ' still audible');
    }
    return rms;
  }
  async function quiet(name, settle) {
    await page.waitForTimeout(settle);
    await clear();
    await page.waitForTimeout(260);
    await measure(name, false);
  }

  // Closing the panel while a preview is loading must cancel that preview.
  const delayed = Promise.withResolvers();
  await page.route('**/audio/v6.wav', route => delayed.resolve(route), { times: 1 });
  await pick('v6');
  const pending = await delayed.promise;
  await page.getByRole('button', { name: 'Sound & replay' }).tap();
  await pending.continue();
  await quiet('closed', 250);
  await page.getByRole('button', { name: 'Sound & replay' }).tap();

  const preview = {};
  for (const level of [60, 100]) {
    if (level === 100) await volume.press('End');
    for (const id of ['v6', 'v8', 'v10']) {
      await clear();
      await pick(id);
      await active(true);
      await active(false);
      await page.waitForTimeout(200);
      const rms = await measure(level === 60 ? id : id + '-max');
      if (level === 60) preview[id] = rms;
      else assert.ok(rms > preview[id], id + ' full volume should be louder than the default');
    }
  }
  assert.ok(samples.has('/lib/cockpit.js'), 'The Williams onboard player did not load');
  assert.ok(!samples.has('/audio/v8.wav'), 'Unexpected fallback to generated V8');
  for (const id of ['v6', 'v10', 'shift', 'exhaust']) {
    assert.ok(samples.has('/audio/' + id + '.wav'), 'Missing sample ' + id);
  }
  await clear();
  await pick('v10');
  await active(true);
  await page.waitForTimeout(1050);
  await measure('before-mute');
  await volume.press('Home');
  await quiet('volume-zero', 480);
  await volume.press('End');
  await clear();
  await page.waitForTimeout(420);
  await measure('unmuted');
  await pick('off');
  await active(false);
  await quiet('off', 300);

  await pick('v8');
  await active(true);
  await volume.press('Home');
  for (let i = 0; i < 6; i++) await volume.press('PageUp');
  assert.equal(await volume.inputValue(), '60');
  await active(false);
  await page.locator('footer .primary').tap();
  await page.locator('.stage.map-mode [data-pause]').waitFor();
  await active(true);
  await clear();
  await page.waitForTimeout(3100);
  await measure('map-replay');
  await page.getByRole('button', { name: 'Pause' }).tap();
  await active(false);
  await quiet('paused', 1350);
  await page.getByRole('button', { name: 'Resume' }).tap();
  await active(true);
  await clear();
  await page.waitForTimeout(1150);
  await measure('resumed');
  await page.getByRole('button', { name: 'Skip' }).tap();
  await active(false);
  await page.locator('.lap').waitFor();
  await quiet('skipped', 1350);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.kill();
}
