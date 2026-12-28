// Bundled at build time for Pit Wall. Cockpit audio by Pole Position
// Production from GameAudioGDC 2016. For use in the finished game only.
function decode(ctx, encoded) {
  const samples = atob(encoded);
  const buffer = ctx.createBuffer(2, samples.length / 4, 32000);
  for (let side = 0; side < 2; side++) {
    const data = buffer.getChannelData(side);
    for (let i = 0; i < data.length; i++) {
      const j = 4 * i + side * 2;
      const word = samples.charCodeAt(j) | (samples.charCodeAt(j + 1) << 8);
      data[i] = (word << 16 >> 16) / 32768;
    }
  }
  return buffer;
}

let recordings;
export function prepare(ctx) {
  recordings ??= ['__LOW__', '__DRIVE__', '__LIFT__', '__SHIFT__'].map(x => decode(ctx, x));
  return { create: destination => cockpit(ctx, destination, recordings) };
}

function cockpit(ctx, destination, [steady, drive, coast, shift]) {
  const output = ctx.createGain();
  output.gain.value = 0;
  output.connect(destination);
  const torque = ctx.createGain();
  torque.connect(output);

  function layer(buffer) {
    const source = ctx.createBufferSource(), gain = ctx.createGain();
    source.buffer = buffer;
    source.loop = true;
    gain.gain.value = 0;
    source.connect(gain).connect(torque);
    source.start();
    return { source, level: gain.gain };
  }
  const cruise = layer(steady), pull = layer(drive), lift = layer(coast);
  let lastGear, lastShift = -1, blip = -1;
  output.gain.setTargetAtTime(0.83, ctx.currentTime, 0.018);

  function change(now, up, rpm) {
    const rapid = now - lastShift < 0.30;
    lastShift = now;
    if (!up) { blip = now + 0.068; return; }
    torque.gain.setTargetAtTime(rapid ? 0.58 : 0.28, now, 0.008);
    torque.gain.setTargetAtTime(1, now + 0.05, 0.016);
    const cut = ctx.createBufferSource(), level = ctx.createGain();
    cut.buffer = shift;
    cut.playbackRate.value = 1.24 * rpm;
    level.gain.value = rapid ? 0.28 : 0.52;
    cut.connect(level).connect(output);
    cut.start(now);
  }

  return {
    set(revs, load, gear, jump) {
      const now = ctx.currentTime, rpm = Math.max(0.3, revs);
      const initial = lastGear == null;
      if (!initial && !jump && gear !== lastGear && now - lastShift > 0.105) {
        change(now, gear > lastGear, rpm);
      }
      if (jump) blip = -1;
      lastGear = gear;
      const open = now < blip ? 0.83 : load;
      const running = Math.min(1, Math.max(0, (rpm - 0.39) / 0.36));
      const rate = rpm * 1.24;
      // Long straights settle onto the sustained take. Only bring up the
      // hard acceleration layer as the driver puts their foot down.
      const hard = Math.min(1, Math.max(0, (open - 0.56) / 0.38));
      const pullWeight = hard * running * (gear === 8 ? 0.09 : 1);
      const liftWeight = running * Math.max(0, 1 - 2.0 * open);
      // Crossfade by power, retaining compression braking during a lift.
      // Keep the three mic pairs together in pitch, including on downshifts.
      function mix(layer, weight) {
        const pitch = layer.source.playbackRate;
        if (initial) pitch.value = rate;
        else pitch.setTargetAtTime(rate, now, jump ? 0.009 : 0.018);
        layer.level.setTargetAtTime(Math.sqrt(weight), now, initial ? 0.008 : 0.03);
      }
      mix(cruise, Math.max(0, 1 - pullWeight - liftWeight) * (0.49 + 0.4 * open));
      mix(pull, pullWeight);
      mix(lift, liftWeight * 0.57);
    },
    stop() {
      const now = ctx.currentTime;
      output.gain.setTargetAtTime(0, now, 0.012);
      for (const { source } of [cruise, pull, lift]) source.stop(now + 0.09);
      setTimeout(() => output.disconnect(), 180);
    },
  };
}
