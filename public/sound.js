// The player: which music and engine are on, how loud, and when they run.
import { TRACKS, createBand } from './music.js';
import { ENGINES, createEngine, revsOf } from './engine.js';

export { revsOf };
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
const out = {};
const loud = (kind) => (volume[kind] / 60) ** 1.6; // 60 is the level each sound was mixed at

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
  await sync();
  if (kind === 'engine' && id !== 'off' && !onTrack) sample();
}

// a few seconds of revving, so an engine can be judged without a run
function sample() {
  const start = performance.now();
  preview = setInterval(() => {
    const t = (performance.now() - start) / 1000;
    if (t > 3.4) return engineOff();
    rev(t < 2.4 ? 0.62 + 0.38 * ((t % 0.8) / 0.8) : 1 - 0.5 * (t - 2.4), t < 2.4);
  }, 30);
}
function rev(revs, power) {
  if (choice.engine === 'off' || ctx?.state !== 'running') return;
  engine ??= createEngine(ctx, out.engine, choice.engine);
  engine.set(revs, power);
}

// called by the replay on every frame
export function engineAt(revs, power) {
  if (preview) engineOff();
  rev(revs, power);
}
export function engineOff() {
  clearInterval(preview);
  preview = null;
  engine?.stop();
  engine = null;
}
export function racing(seconds) {
  if (ctx) racingUntil = ctx.currentTime + seconds;
}

// for checks: is the audio clock running, and what is playing
export const soundState = () => ({ state: ctx?.state ?? 'none', music: timer ? band.id : null, engine: !!engine, step });

// browsers only allow sound after a tap
const unlock = () => { if (ctx?.state !== 'running') sync(); };
for (const type of ['pointerup', 'keydown']) addEventListener(type, unlock);
document.addEventListener('visibilitychange', () => { if (ctx) sync(); });
