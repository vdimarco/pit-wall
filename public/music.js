// Original music, written for this game and played live by the browser. No audio files.
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

// Patterns are one bar of sixteenths: x plays, X is louder. bass: [step, semitones above the root, length].
// chords: [bass note, notes], one per bar. lead: [step, note, length] for each bar of the second half.
export const TRACKS = {
  neon: { name: 'Neon Grid', about: 'Driving synths', bpm: 122,
    chords: [[33, [57, 60, 64, 71]], [29, [57, 60, 65, 67]], [36, [55, 60, 64, 71]], [31, [55, 59, 62, 69]], [33, [57, 60, 64, 71]], [29, [57, 60, 65, 67]], [26, [57, 62, 65, 69]], [28, [56, 59, 64, 71]]],
    kick: 'X...X...X...X...', snare: '....x.......x...', hat: '..X.x.X...X.x.X.', bass: [[0, 0, 2], [2, 0, 2], [4, 0, 2], [6, 12, 2], [8, 0, 2], [10, 0, 2], [12, 0, 2], [14, 12, 2]],
    pad: ['sawtooth', 0.03, 1000], arp: ['square', 0.03, 12, [0, 2, 1, 3, 2, 1, 3, 2]], keys: ['sawtooth', 0.05],
    lead: [[[0, 76, 6], [6, 74, 2], [8, 72, 8]], [[0, 69, 6], [6, 72, 2], [8, 77, 8]], [[0, 76, 6], [6, 79, 2], [8, 74, 8]], [[0, 71, 4], [4, 74, 4], [8, 79, 8]], [[0, 81, 6], [6, 79, 2], [8, 76, 8]], [[0, 77, 6], [6, 76, 2], [8, 72, 8]], [[0, 74, 4], [4, 77, 4], [8, 81, 8]], [[0, 80, 8], [8, 83, 8]]] },
  garage: { name: 'Late Garage', about: 'Slow and mellow', bpm: 82, swing: 0.3,
    chords: [[38, [60, 65, 69, 76]], [31, [59, 65, 69, 76]], [36, [59, 64, 67, 74]], [33, [60, 64, 67, 71]]],
    kick: 'X......x..x.....', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.xx', bass: [[0, 0, 5], [7, 0, 2], [10, 7, 4]],
    stab: ['triangle', 0.09, [0, 10], 7], keys: ['triangle', 0.09],
    lead: [[[2, 81, 3], [6, 79, 2], [8, 76, 6]], [[4, 74, 3], [8, 77, 6]], [[2, 79, 3], [6, 76, 2], [8, 74, 6]], [[0, 72, 4], [6, 71, 2], [8, 69, 8]]] },
  funk: { name: 'Pit Lane Strut', about: 'Funky bass', bpm: 106, swing: 0.12,
    chords: [[28, [62, 67, 71, 74]], [28, [62, 67, 71, 74]], [33, [61, 64, 67, 73]], [33, [61, 64, 67, 73]]],
    kick: 'X..x..x.X.....x.', snare: '....X..x....X...', hat: 'x.xxx.xxx.xxx.xx', bass: [[0, 0, 2], [3, 0, 1], [4, 12, 1], [6, 10, 1], [7, 12, 1], [10, 0, 1], [11, 3, 1], [12, 5, 1], [14, 7, 1]],
    stab: ['square', 0.035, [2, 5, 10, 13], 1], keys: ['square', 0.04],
    lead: [[[0, 76, 2], [3, 79, 2], [6, 81, 4]], [[2, 83, 2], [6, 81, 2], [8, 79, 4]], [[0, 76, 2], [3, 79, 1], [4, 81, 2], [8, 85, 4]], [[2, 81, 2], [6, 79, 2], [8, 76, 6]]] },
  throttle: { name: 'Full Throttle', about: 'Fast drum and bass', bpm: 172,
    chords: [[29, [60, 65, 68, 75]], [29, [60, 65, 68, 75]], [25, [60, 65, 68, 72]], [25, [60, 65, 68, 72]], [32, [60, 63, 68, 70]], [32, [60, 63, 68, 70]], [27, [58, 63, 67, 74]], [27, [58, 63, 67, 74]]],
    kick: 'X.........X.....', snare: '....X.......X..x', hat: 'x.x.x.x.x.x.x.x.', bass: [[0, 0, 6], [6, 0, 3], [10, 12, 2], [12, 0, 4]],
    pad: ['sawtooth', 0.03, 900], keys: ['sawtooth', 0.045],
    lead: [[[0, 80, 12]], [[0, 79, 6], [8, 75, 8]], [[0, 77, 12]], [[0, 75, 6], [8, 72, 8]], [[0, 75, 12]], [[0, 77, 6], [8, 80, 8]], [[0, 79, 12]], [[0, 82, 8], [8, 79, 8]]] },
  podium: { name: 'Podium', about: 'Bright and happy', bpm: 126,
    chords: [[36, [60, 64, 67, 72]], [31, [59, 62, 67, 74]], [33, [60, 64, 69, 72]], [29, [60, 65, 69, 72]]],
    kick: 'X...X...X...X...', snare: '....x.......x...', hat: '..X...X...X...X.', bass: [[2, 0, 2], [6, 0, 2], [10, 0, 2], [14, 12, 2]],
    stab: ['sawtooth', 0.035, [0, 3, 6, 10, 12], 2], keys: ['triangle', 0.1],
    lead: [[[0, 79, 3], [3, 76, 3], [6, 79, 4], [12, 84, 4]], [[0, 83, 3], [3, 79, 3], [6, 74, 8]], [[0, 76, 3], [3, 79, 3], [6, 84, 4], [12, 83, 4]], [[0, 81, 6], [8, 79, 8]]] },
  dawn: { name: 'Before Dawn', about: 'Calm, no drums', bpm: 70,
    chords: [[33, [57, 64, 71, 72]], [29, [57, 64, 67, 72]], [24, [55, 64, 67, 74]], [31, [55, 62, 69, 71]]],
    kick: '', snare: '', hat: '', bass: [[0, 0, 15]], pad: ['triangle', 0.07, 1400], arp: ['sine', 0.05, 12, [0, 1, 2, 3, 2, 1, 2, 3]], keys: ['sine', 0.07],
    lead: [[[4, 83, 10]], [[4, 79, 10]], [[4, 76, 10]], [[4, 78, 5], [10, 74, 6]]] },
};

export function createBand(ctx, destination, id) {
  const song = TRACKS[id];
  const STEP = 60 / song.bpm / 4;
  const squash = ctx.createDynamicsCompressor();
  squash.threshold.value = -16;
  squash.ratio.value = 4;
  const master = ctx.createGain();
  master.gain.value = 0.55;
  squash.connect(master).connect(destination);
  const echo = ctx.createDelay(1.5);
  echo.delayTime.value = STEP * 3;
  const feedback = ctx.createGain();
  feedback.gain.value = 0.34;
  const wet = ctx.createGain();
  wet.gain.value = 0.3;
  echo.connect(feedback).connect(echo);
  echo.connect(wet).connect(squash);
  const noise = ctx.createBuffer(1, ctx.sampleRate / 2, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

  function tone(type, midi, t, length, volume, { cutoff = 2000, open = cutoff, attack = 0.005, detune = 0, send = 0 } = {}) {
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.value = hz(midi);
    osc.detune.value = detune;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(open, t);
    filter.frequency.exponentialRampToValueAtTime(cutoff, t + length * 0.8);
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.linearRampToValueAtTime(volume, t + attack);
    amp.gain.setValueAtTime(volume, t + Math.max(attack, length * 0.6));
    amp.gain.linearRampToValueAtTime(0.0001, t + length);
    osc.connect(filter).connect(amp).connect(squash);
    if (send) {
      const tap = ctx.createGain();
      tap.gain.value = send;
      amp.connect(tap).connect(echo);
    }
    osc.start(t);
    osc.stop(t + length + 0.02);
  }
  function hit(t, length, volume, type, frequency) {
    const src = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const amp = ctx.createGain();
    src.buffer = noise;
    filter.type = type;
    filter.frequency.value = frequency;
    amp.gain.setValueAtTime(volume, t);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + length);
    src.connect(filter).connect(amp).connect(squash);
    src.start(t);
    src.stop(t + length + 0.02);
  }
  function kick(t, volume) {
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(46, t + 0.11);
    amp.gain.setValueAtTime(volume, t);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
    osc.connect(amp).connect(squash);
    osc.start(t);
    osc.stop(t + 0.28);
  }

  // step counts sixteenths from the start. In the garage the drums sit back; on track the full band plays.
  function play(step, start, racing) {
    const s = step % 16;
    const bars = song.chords.length;
    const bar = Math.floor(step / 16) % (bars * 2);
    const [root, chord] = song.chords[bar % bars];
    const t = start + (s % 2 ? STEP * (song.swing ?? 0) : 0);
    const level = racing ? 1 : 0.6;
    const drum = (pattern) => ({ x: 0.6, X: 1 }[pattern[s]] ?? 0) * level;
    if (drum(song.kick)) kick(t, 0.75 * drum(song.kick));
    if (drum(song.snare) && (racing || bar >= 2)) hit(t, 0.16, 0.4 * drum(song.snare), 'bandpass', 1900);
    if (drum(song.hat) && (racing || bar >= 1)) hit(t, 0.045, 0.12 * drum(song.hat), 'highpass', 8000);
    for (const [at, up, length] of song.bass) if (at === s) tone('sawtooth', root + up, t, STEP * length * 0.9, 0.2, { cutoff: 240, open: racing ? 1200 : 650 });
    if (song.pad && s === 0) {
      const [type, volume, cutoff] = song.pad;
      chord.forEach((n, i) => tone(type, n, t, STEP * 16.5, volume, { cutoff: racing ? cutoff * 1.5 : cutoff, attack: 0.25, detune: i % 2 ? 7 : -7 }));
    }
    if (song.stab?.[2].includes(s)) {
      const [type, volume, , length] = song.stab;
      for (const n of chord) tone(type, n, t, STEP * length, volume, { cutoff: 900, open: 2600, send: 0.25 });
    }
    if (song.arp && s % 2 === 0) {
      const [type, volume, up, order] = song.arp;
      tone(type, chord[order[s / 2]] + up, t, STEP * 1.3, volume, { cutoff: 1800, open: 3000, send: 0.6 });
    }
    if (bar >= bars) for (const [at, note, length] of song.lead[bar - bars]) if (at === s) {
      const [type, volume] = song.keys;
      for (const detune of [-5, 6]) tone(type, note, t, STEP * length, volume, { cutoff: 1500, open: 3200, attack: 0.02, detune, send: detune < 0 ? 0.5 : 0 });
    }
  }
  return { play, step: STEP };
}
