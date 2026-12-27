// Engine sound. One waveform holds a whole engine cycle, so every cylinder is in it: strong harmonics where
// the cylinders fire, weak ones between them. Fixed resonances stand in for the exhaust pipe.
// cycles: engine cycles per second at low and high revs.
export const ENGINES = {
  v6: { name: 'V6 turbo', about: 'Deep and modern', fires: 6, cycles: [34, 82], uneven: 0.3, pipe: [[180, 5], [520, 6], [1300, 3]], bright: 3200, whistle: 0.012 },
  v8: { name: 'V8', about: 'Low rumble', fires: 8, cycles: [20, 52], uneven: 0.55, pipe: [[120, 7], [340, 6], [900, 3]], bright: 2400, whistle: 0 },
  v10: { name: 'V10', about: 'High scream', fires: 10, cycles: [34, 98], uneven: 0.16, pipe: [[300, 4], [950, 5], [2100, 3]], bright: 4600, whistle: 0 },
};

const RATIOS = [0.27, 0.37, 0.47, 0.57, 0.68, 0.79, 0.89, 1]; // as in server/sim.js

// Engine speed (0 to 1) at every point of the lap. A replay is much faster than the lap, so this changes gear
// less often than the car does: it holds each gear until the revs run out or drop well down.
export function revsOf(trace, gears) {
  const limit = Math.max(...trace.map((v, i) => v / RATIOS[gears[i] - 1]));
  let g = gears[0] - 1;
  return trace.map((v) => {
    while (g < 7 && v > RATIOS[g] * limit) g++;
    while (g > 0 && v < RATIOS[g - 1] * limit * 0.78) g--;
    return Math.min(1, v / (RATIOS[g] * limit));
  });
}

export function createEngine(ctx, destination, id) {
  const voice = ENGINES[id];
  const size = voice.fires * 8;
  const real = new Float32Array(size + 1);
  const imag = new Float32Array(size + 1);
  for (let n = 1; n <= size; n++) {
    const k = n / voice.fires;
    const strength = n % voice.fires === 0 ? 1 : n % (voice.fires / 2) === 0 ? voice.uneven : voice.uneven * 0.22;
    const level = strength / Math.max(0.6, k) ** 1.25;
    const phase = (n * n * 2.4) % (Math.PI * 2); // spread out, so the peaks do not pile up into a buzz
    real[n] = level * Math.cos(phase);
    imag[n] = level * Math.sin(phase);
  }
  const wave = ctx.createPeriodicWave(real, imag);

  const out = ctx.createGain();
  out.gain.value = 0;
  const muffler = ctx.createBiquadFilter();
  muffler.type = 'lowpass';
  muffler.Q.value = 0.4;
  let last = muffler;
  for (const [frequency, gain] of voice.pipe) {
    const pipe = ctx.createBiquadFilter();
    pipe.type = 'peaking';
    pipe.frequency.value = frequency;
    pipe.Q.value = 1.1;
    pipe.gain.value = gain;
    last.connect(pipe);
    last = pipe;
  }
  last.connect(out);

  const sources = [];
  const start = (node) => { node.start(); sources.push(node); return node; };
  // two banks, a hair apart, with a slow wobble: no real engine holds a perfect note
  const wobble = ctx.createGain();
  wobble.gain.value = 6;
  for (const f of [6.3, 10.7]) {
    const lfo = start(ctx.createOscillator());
    lfo.frequency.value = f;
    lfo.connect(wobble);
  }
  const banks = [-5, 5].map((cents) => {
    const osc = ctx.createOscillator();
    osc.setPeriodicWave(wave);
    osc.detune.value = cents;
    osc.frequency.value = voice.cycles[0];
    wobble.connect(osc.detune);
    osc.connect(muffler);
    return start(osc);
  });

  // air: intake roar that follows the throttle
  const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const roar = start(new AudioBufferSourceNode(ctx, { buffer: noise, loop: true }));
  const roarBand = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 600, Q: 0.7 });
  const roarAmp = new GainNode(ctx, { gain: 0.12 });
  roar.connect(roarBand).connect(roarAmp).connect(out);
  let whistle;
  if (voice.whistle) {
    whistle = start(new OscillatorNode(ctx, { frequency: 1800 }));
    whistle.connect(new GainNode(ctx, { gain: voice.whistle })).connect(out);
  }

  // a short echo off the pit wall
  const room = ctx.createBuffer(1, ctx.sampleRate * 0.35, ctx.sampleRate);
  const tail = room.getChannelData(0);
  for (let i = 0; i < tail.length; i++) tail[i] = (Math.random() * 2 - 1) * (1 - i / tail.length) ** 3;
  const echo = new ConvolverNode(ctx, { buffer: room });
  out.connect(destination);
  out.connect(new GainNode(ctx, { gain: 0.25 })).connect(echo).connect(destination);

  let before = 0;
  let shiftEnds = 0;
  return {
    set(revs, power, t = ctx.currentTime) {
      const x = Math.max(0, (revs - 0.4) / 0.6);
      if (power && before - revs > 0.06) shiftEnds = t + 0.06; // the throttle lifts for an upshift
      before = revs;
      const pull = power && t >= shiftEnds;
      const [lo, hi] = voice.cycles;
      for (const osc of banks) osc.frequency.setTargetAtTime(lo + (hi - lo) * x, t, 0.045);
      muffler.frequency.setTargetAtTime((pull ? 0.45 + 0.55 * x : 0.25 + 0.2 * x) * voice.bright, t, 0.05);
      roarBand.frequency.setTargetAtTime(400 + 700 * x, t, 0.06);
      roarAmp.gain.setTargetAtTime(pull ? 0.16 : 0.07, t, 0.05);
      whistle?.frequency.setTargetAtTime(1500 + 1700 * x, t, 0.12);
      out.gain.setTargetAtTime(pull ? 0.085 : 0.042, t, 0.035);
    },
    stop(t = ctx.currentTime) {
      out.gain.cancelScheduledValues(t);
      out.gain.setTargetAtTime(0, t, 0.12);
      for (const node of sources) node.stop(t + 0.9);
    },
  };
}
