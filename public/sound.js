// The player: which music and engine are on, how loud, and when they run.
import { TRACKS, createBand } from './music.js';
import { ENGINES, prepareEngine } from './engine.js';

const score = {
  slip: { name: 'Slipstream', about: 'Breakbeat & strings' },
  night: { name: 'Night Shift', about: 'Late-night groove' },
};
export const CHOICES = { music: { ...score, ...TRACKS }, engine: ENGINES };
const FIRST = { music: 'slip', engine: 'v8' };

const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode: lasts until reload */ } };
const picked = (kind) => {
  const saved = read(`pw-${kind}`);
  return saved === 'off' || Object.hasOwn(CHOICES[kind], saved ?? '') ? saved : FIRST[kind];
};
const choice = { music: picked('music'), engine: picked('engine') };
const volume = Object.fromEntries(['music', 'engine'].map((kind) => [kind, Math.min(100, Math.max(0, Number(read(`pw-${kind}-volume`) ?? 60) || 0))]));

let ctx;
let band;
let timer;
let engine;
let step = 0;
let next = 0;
let racingUntil = 0;
let engineOnly = read('pw-engine-only') === 'on';
let preview;
let previewId = 0;
let kit;
const out = {};
// Both are mixed at 60. Above that point, keep headroom for exhaust peaks.
function loud(kind) {
  const relative = volume[kind] / 60;
  return relative > 1 ? relative : relative ** 1.6;
}

const fill = () => {
  // after a stall, carry on from now rather than playing the missed notes at once
  if (next < ctx.currentTime) next = ctx.currentTime + 0.05;
  while (next < ctx.currentTime + 0.25) {
    band.play(step++, next, next < racingUntil);
    next += band.step;
  }
};

// Keep the rhythm running under the car. A fast dip makes space for
// the launch, then the music returns gently at the end of the replay.
function mixMusic(manual = false) {
  if (!ctx) return;
  const now = ctx.currentTime;
  const quiet = preview || racingUntil > now;
  const backing = engineOnly ? 0 : 0.2;
  const level = out.music.gain;
  level.cancelScheduledValues(now);
  level.setTargetAtTime(loud('music') * (quiet ? backing : 1), now, quiet || manual ? 0.035 : 0.19);
  if (racingUntil > now) level.setTargetAtTime(loud('music'), racingUntil, 0.19);
}

function synth(group, id) {
  Object.assign(group, createBand(ctx, group.fader, id));
  step = next = 0;
  if (!document.hidden) timer = setInterval(fill, 60);
}

async function playScore(group) {
  const { id, fader, controller } = group;
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`/audio/${id}.mp3`, { signal: controller.signal });
    if (!res.ok) throw new Error('Soundtrack unavailable');
    const audio = await ctx.decodeAudioData(await res.arrayBuffer());
    if (group !== band) return;
    const source = group.source = ctx.createBufferSource();
    source.buffer = audio;
    source.loop = true;
    source.connect(fader);
    source.start();
  } catch {
    if (group !== band) return;
    synth(group, 'neon');
  } finally {
    clearTimeout(timeout);
  }
  fader.gain.setTargetAtTime(1, ctx.currentTime, 0.13);
}

function setBand() {
  clearInterval(timer);
  timer = null;
  const id = choice.music;
  if (band?.id === id) {
    if (band.play && !document.hidden) timer = setInterval(fill, 60);
    return;
  }
  const old = band;
  band = null;
  if (old) {
    old.controller?.abort();
    old.fader.gain.setTargetAtTime(0, ctx.currentTime, 0.08);
    old.source?.stop(ctx.currentTime + 0.5);
    setTimeout(() => old.fader.disconnect(), 700);
  }
  if (id === 'off') return;
  const fader = ctx.createGain();
  fader.gain.value = 0;
  fader.connect(out.music);
  band = { id, fader };
  if (score[id]) {
    band.controller = new AbortController();
    playScore(band);
  } else {
    synth(band, id);
    fader.gain.setTargetAtTime(1, ctx.currentTime, 0.1);
  }
}

// Keep a reference to this choice while its files decode. Switching engines
// abandons the old choice, so late downloads can't replace the new sound.
function loadEngine() {
  const id = choice.engine;
  if (!ctx || id === 'off' || (kit?.id === id && !kit.incomplete)) return;
  const next = { id };
  next.ready = prepareEngine(ctx, id).then(player => { Object.assign(next, player); });
  kit = next;
}

async function sync() {
  const wanted = !document.hidden && (choice.music !== 'off' || choice.engine !== 'off');
  if (wanted && !ctx) {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    ctx = new Context();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.ratio.value = 12;
    limiter.connect(ctx.destination);
    for (const kind of ['music', 'engine']) {
      out[kind] = ctx.createGain();
      out[kind].gain.value = loud(kind);
      out[kind].connect(limiter);
    }
  }
  if (!ctx) return;
  setBand();
  if (!wanted) return void ctx.suspend();
  loadEngine();
  if (ctx.state !== 'running') await ctx.resume().catch(() => {});
}

export const engineOnlyOnTrack = () => engineOnly;
export function setEngineOnly(on) {
  engineOnly = on;
  write('pw-engine-only', on ? 'on' : 'off');
  mixMusic(true);
}
export const chosen = (kind) => choice[kind];
export const volumeOf = (kind) => volume[kind];
export function setVolume(kind, value) {
  volume[kind] = Number(value);
  write(`pw-${kind}-volume`, value);
  if (kind === 'music') mixMusic(true);
  else if (ctx) out.engine.gain.setTargetAtTime(loud(kind), ctx.currentTime, 0.03);
}
export async function choose(kind, id) {
  const onTrack = !!engine && !preview;
  choice[kind] = id;
  write(`pw-${kind}`, id);
  if (kind === 'engine') engineOff();
  const ticket = previewId;
  await sync();
  if (kind !== 'engine' || id === 'off' || onTrack || !ctx) return;
  if (ticket !== previewId || document.hidden) return;
  await kit.ready;
  if (ticket === previewId && ctx.state === 'running') sample();
}

// Preview the same engine used on track. Launch, two upshifts, lift,
// then a rev-matched downshift under braking. No run required.
function sample() {
  const start = ctx.currentTime;
  const tick = () => {
    const t = ctx.currentTime - start;
    if (t < 0.28) rev(0.29, 0.12, 1);
    else if (t < 1.44) rev(0.29 + 0.71 * (t - 0.28) / 1.16, 1, 1);
    else if (t < 2.22) rev(0.73 + 0.27 * (t - 1.44) / 0.78, 1, 2);
    else if (t < 3.16) rev(0.79 + 0.21 * (t - 2.22) / 0.94, 0.94, 3);
    else if (t < 3.57) rev(1 - 0.74 * (t - 3.16), 0, 3);
    else if (t < 4.2) rev(0.88 - 0.77 * (t - 3.57), t < 3.69 ? 0.82 : 0, 2);
    else engineOff();
  };
  preview = setInterval(tick, 16);
  mixMusic();
  tick();
}
function rev(revs, load, gear, jump) {
  if (!kit?.create || choice.engine === 'off' || ctx?.state !== 'running') return;
  engine ??= kit.create(out.engine);
  engine.set(revs, load, gear, jump);
}

// called by the replay on every frame
export function engineAt(revs, load, gear, jump) {
  if (preview) engineOff();
  rev(revs, load, gear, jump);
}
export function engineOff() {
  previewId++;
  if (preview) {
    clearInterval(preview);
    preview = null;
    mixMusic();
  }
  engine?.stop();
  engine = null;
}
export function racing(seconds) {
  if (seconds) { engineOff(); loadEngine(); }
  if (ctx) { racingUntil = ctx.currentTime + seconds; mixMusic(); }
}

// for checks: is the audio clock running, and what is playing
export const soundState = () => ({ state: ctx?.state ?? 'none', music: timer || band?.source ? band.id : null, engine: !!engine, step });

// browsers only allow sound after a tap
const unlock = () => { if (ctx?.state !== 'running') sync(); };
for (const type of ['pointerup', 'keydown']) addEventListener(type, unlock);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) engineOff();
  if (ctx) sync();
});
