// The exhaust and the higher, pitched engine note run independently. Their
// playback rates are relative to the RPM of each sound at full throttle.
export const ENGINES = {
  v8: { name: 'V8 onboard', about: 'Williams FW29', rate: 1.10, exhaust: 0.79, body: 0.53, bright: 5100 },
  v6: { name: 'V6 turbo', about: 'Deep growl', rate: 1.61, exhaust: 1.06, body: 0.43, bright: 6400 },
  v10: { name: 'V10', about: 'High howl', rate: 2.12, exhaust: 1.35, body: 0.32, bright: 8100 },
};

// Only load the selected engine. The common exhaust and gearbox stay decoded
// across previews and replays. A missing layer can be retried on the next run.
const buffers = new Map();
function buffer(ctx, name) {
  if (!buffers.has(name)) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    const request = fetch(`/audio/${name}.wav`, { signal: controller.signal })
      .then(async res => {
        if (res.ok) return ctx.decodeAudioData(await res.arrayBuffer());
        throw new Error(`Engine sample unavailable (${res.status})`);
      })
      .catch(() => { buffers.delete(name); return null; })
      .finally(() => clearTimeout(timeout));
    buffers.set(name, request);
  }
  return buffers.get(name);
}

export async function prepareEngine(ctx, id) {
  if (id === 'v8') {
    // The licensed onboard player ships with built games. Keep the original
    // V8 available for offline development and interrupted downloads.
    try { return (await import('./lib/cockpit.js')).prepare(ctx); }
    catch { console.warn('Cockpit unavailable. Using the generated V8.'); }
  }
  const sounds = await Promise.all([buffer(ctx, id), buffer(ctx, 'exhaust'), buffer(ctx, 'shift')]);
  return {
    incomplete: sounds.includes(null),
    create: sounds[0] || sounds[1] ? destination => createEngine(ctx, destination, id, sounds) : null,
  };
}

// A short rush of air as the turbo releases pressure on lift-off.
function relief(ctx, out) {
  const noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.4), ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return now => {
    const src = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), puff = ctx.createGain();
    src.buffer = noise;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(3300, now);
    filter.frequency.exponentialRampToValueAtTime(850, now + 0.32);
    puff.gain.setValueAtTime(0, now);
    puff.gain.linearRampToValueAtTime(0.08, now + 0.025);
    puff.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
    src.connect(filter).connect(puff).connect(out);
    src.start(now);
  };
}

function createEngine(ctx, destination, id, [note, body, shift]) {
  const voice = ENGINES[id];
  const out = ctx.createGain();
  out.gain.value = 0;
  out.connect(destination);
  // Two quiet early reflections give the exhaust some space on headphones.
  // Keep the direct sound centred for phones and other mono playback.
  for (const [delay, pan] of [[0.023, -0.85], [0.041, 0.85]]) {
    const wall = ctx.createDelay(0.05), level = ctx.createGain(), side = ctx.createStereoPanner();
    wall.delayTime.value = delay;
    level.gain.value = 0.14;
    side.pan.value = pan;
    out.connect(wall).connect(level).connect(side).connect(destination);
  }
  const torque = ctx.createGain();
  torque.connect(out);
  const intake = ctx.createBiquadFilter();
  intake.type = 'lowpass';
  intake.Q.value = -3;
  intake.connect(torque);
  const release = id === 'v6' && relief(ctx, out);
  let boosted = false, lastGear;
  let lastShift = -1, blipUntil = -1;

  function loop(buffer) {
    if (!buffer) return;
    const src = ctx.createBufferSource(), gain = ctx.createGain();
    src.buffer = buffer;
    src.loop = true;
    src.connect(gain).connect(intake);
    src.start();
    return { src, gain: gain.gain };
  }

  // A short interruption in torque on upshifts, a throttle blip on
  // downshifts. Keep some exhaust audible while the clutch is open.
  function changeGear(now, gear, up) {
    const cut = torque.gain;
    cut.cancelScheduledValues(now);
    const rapid = now - lastShift < 0.32;
    cut.setTargetAtTime(up ? (rapid ? 0.68 : 0.4) : 1.08, now, 0.009);
    if (!up) blipUntil = now + 0.065;
    cut.setTargetAtTime(1, now + (up ? 0.045 : 0.032), 0.021);
    if (shift) {
      const src = ctx.createBufferSource(), gain = ctx.createGain();
      src.buffer = shift;
      src.playbackRate.value = (up ? 1.12 : 1.34) + gear * 0.045;
      gain.gain.value = (up ? 0.26 : 0.06) * (rapid ? 0.48 : 1);
      src.connect(gain).connect(out);
      src.start(now);
    }
  }

  function tune(layer, rate, level, now, immediate) {
    if (!layer) return;
    const pitch = layer.src.playbackRate;
    if (immediate) {
      pitch.value = rate;
      layer.gain.value = level;
    } else {
      pitch.setTargetAtTime(rate, now, 0.022);
      layer.gain.setTargetAtTime(level, now, 0.035);
    }
  }

  const motor = loop(note), exhaust = loop(body);
  out.gain.setTargetAtTime(1, ctx.currentTime, 0.018);
  function drive(revs, load, gear, jump) {
    const initial = lastGear === undefined;
    const now = ctx.currentTime;
    // Accelerated replays can pass several gears within one clutch sound.
    if (!initial && !jump && gear !== lastGear && now - lastShift > 0.11) {
      changeGear(now, gear, gear > lastGear);
      lastShift = now;
    }
    if (release && boosted && load < 0.18 && !jump) release(now);
    if (jump || load < 0.18) boosted = false;
    if (revs > 0.78 && load > 0.65) boosted = true;
    lastGear = gear;
    const rpm = Math.max(0.22, revs);
    const open = now < blipUntil ? 0.69 : 0.25 + 0.75 * load;
    const treble = 1220 + voice.bright * rpm * open;
    intake.frequency.setTargetAtTime(treble, now, 0.04);
    tune(motor, rpm * voice.rate, (0.18 + 0.48 * open) * Math.sqrt(rpm), now, initial);
    tune(exhaust, (0.42 + 0.58 * rpm) * voice.exhaust, voice.body * (0.76 + 0.24 * load), now, initial);
  }

  return {
    set: drive,
    stop() {
      const now = ctx.currentTime;
      out.gain.setTargetAtTime(0, now, 0.014);
      motor?.src.stop(now + 0.09);
      exhaust?.src.stop(now + 0.09);
      setTimeout(() => out.disconnect(), 180);
    },
  };
}
