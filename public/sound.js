// The player: which music and engine are on, how loud, and when they run.
import { TRACKS, createBand } from './music.js';
import { ENGINES, createEngine, prepareEngine } from './engine.js';

export const CHOICES = { music: TRACKS, engine: ENGINES };
const FIRST = { music: 'neon', engine: 'v6' };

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
let preview;
let previewId = 0;
let kit;
const out = {};
// Both are mixed at 60. Above that point, keep headroom for exhaust peaks.
function loud(kind) {
  const relative = volume[kind] / 60;
  return kind === 'engine' && relative > 1 ? relative : relative ** 1.6;
}

const fill = () => {
  // after a stall, carry on from now rather than playing the missed notes at once
  if (next < ctx.currentTime) next = ctx.currentTime + 0.05;
  while (next < ctx.currentTime + 0.25) {
    band.play(step++, next, next < racingUntil);
    next += band.step;
  }
};

function setBand() {
  if (band?.id === choice.music) return;
  band?.fader.gain.setTargetAtTime(0, ctx.currentTime, 0.08);
  const old = band?.fader;
  if (old) setTimeout(() => old.disconnect(), 800);
  band = null;
  if (choice.music === 'off') return;
  const fader = ctx.createGain();
  fader.connect(out.music);
  band = { id: choice.music, fader, ...createBand(ctx, fader, choice.music) };
  step = 0;
  next = 0;
}

// Keep a reference to this choice while its files decode. Switching engines
// abandons the old choice, so late downloads can't replace the new sound.
function loadEngine() {
  const id = choice.engine;
  if (!ctx || id === 'off' || (kit?.id === id && !kit.sounds?.includes(null))) return;
  const next = { id };
  next.ready = prepareEngine(ctx, id).then(sounds => { next.sounds = sounds; });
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
  clearInterval(timer);
  timer = null;
  setBand();
  if (!wanted) return void ctx.suspend();
  loadEngine();
  if (band) timer = setInterval(fill, 60);
  if (ctx.state !== 'running') await ctx.resume().catch(() => {});
}

export const chosen = (kind) => choice[kind];
export const volumeOf = (kind) => volume[kind];
export function setVolume(kind, value) {
  volume[kind] = Number(value);
  write(`pw-${kind}-volume`, value);
  if (ctx) out[kind].gain.setTargetAtTime(loud(kind), ctx.currentTime, 0.03);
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
  tick();
}
function rev(revs, load, gear, jump) {
  if (!kit?.sounds || (!kit.sounds[0] && !kit.sounds[1]) || choice.engine === 'off' || ctx?.state !== 'running') return;
  engine ??= createEngine(ctx, out.engine, choice.engine, kit.sounds);
  engine.set(revs, load, gear, jump);
}

// called by the replay on every frame
export function engineAt(revs, load, gear, jump) {
  if (preview) engineOff();
  rev(revs, load, gear, jump);
}
export function engineOff() {
  previewId++;
  clearInterval(preview);
  preview = null;
  engine?.stop();
  engine = null;
}
export function racing(seconds) {
  if (seconds) { engineOff(); loadEngine(); }
  if (ctx) racingUntil = ctx.currentTime + seconds;
}

// for checks: is the audio clock running, and what is playing
export const soundState = () => ({ state: ctx?.state ?? 'none', music: timer ? band.id : null, engine: !!engine, step });

// browsers only allow sound after a tap
const unlock = () => { if (ctx?.state !== 'running') sync(); };
for (const type of ['pointerup', 'keydown']) addEventListener(type, unlock);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) engineOff();
  if (ctx) sync();
});
