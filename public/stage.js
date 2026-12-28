// One 3D view across all screens. The map replay shares its timing, controls and HUD.
import { engineAt, engineOff, racing } from './sound.js';
import { powertrain } from './scene/powertrain.js';
import { clock, mapReplay } from './scene/replay.js';

const motion = matchMedia('(prefers-reduced-motion: reduce)');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const el = document.createElement('div');
el.className = 'stage';
el.innerHTML = '<canvas aria-label="Your car on the circuit"></canvas><div class="tv num"></div>';
const canvas = el.firstChild;
const tv = el.lastChild;
let show, wanted, job, live, have, haveCar;
let failed = false, loop = 0, began = 0, last = 0, settle = 0;
export const stageLive = () => !!live;
export const skipStage = () => live?.end();
const wake = () => { if (!loop && el.isConnected && !document.hidden) loop = requestAnimationFrame(tick); };

// A just-mounted WebGL canvas may miss its first presentation. Let the
// stationary image settle for a few frames before sleeping in reduced motion.
function refresh() { settle = 3; wake(); }

function no3D(error) {
  if (failed) return;
  failed = true;
  if (error) console.warn('3D view off:', error.message);
  try { show?.dispose(); } catch { /* context already lost */ }
  show = null;
  canvas.remove();
  el.style.visibility = '';
  el.parentNode?.classList.remove('on');
  if (live) live.useMap();
  else el.remove();
}
canvas.addEventListener('webglcontextlost', () => no3D());

function fit() {
  const w = el.clientWidth, h = el.clientHeight;
  if (!show || !w || !h || el.dataset.size === `${w}x${h}`) return;
  el.dataset.size = `${w}x${h}`;
  try { show.resize(w, h); } catch (error) { no3D(error); }
  refresh();
}
new ResizeObserver(fit).observe(el);
motion.addEventListener('change', refresh);
document.addEventListener('visibilitychange', () => {
  last = performance.now();
  live?.syncSound();
  refresh();
});

function setModel(car) {
  // Rebuild only for changes visible on the model. Moving brake bias, ride
  // height or cooling shouldn't recreate its geometry and every texture.
  const spec = [car.car.engine, car.car.aero, car.setup.fwing, car.setup.rwing, car.color, car.ring].join(':');
  if (spec !== haveCar) { show.setCar(car); haveCar = spec; }
}

async function prepare(host, want) {
  const stale = () => failed || want !== wanted || !host.isConnected;
  if (stale()) return;
  if (!show) {
    // Software WebGL can block input for seconds per frame. Give these players
    // a responsive track map before building any of the 3D scenery.
    const gl = canvas.getContext('webgl2', { powerPreference: 'high-performance', alpha: true });
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    if (!gl || (info && /swiftshader|llvmpipe|software rasterizer/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)))) return no3D();
    const { createShow } = await import('./scene/show.js');
    if (stale()) return;
    show = createShow(canvas);
  }
  const { round, car } = want;
  if (want.view === undefined) {
    const world = `${round.track.id}:${round.weather.rain}`;
    if (world !== have) {
      await new Promise((r) => setTimeout(r, 30));
      if (stale()) return;
      show.setWorld({ track: round.track, id: round.track.id, rain: round.weather.rain });
      have = world;
      began = performance.now();
    }
  }
  setModel(car);
  if (el.parentNode !== host) {
    el.style.visibility = want.view === undefined ? '' : 'hidden';
    host.append(el);
  }
  if (want.view === undefined) host.classList.add('on');
  fit();
  refresh();
}

export function lookAt(view) {
  if (wanted?.view !== undefined) { wanted.view = view; refresh(); }
}
export function mountStage(host, want) {
  if (!host) return;
  wanted = want;
  if (failed) return;
  job = (job ?? Promise.resolve()).then(() => prepare(host, want)).catch(no3D);
}

function tick(now) {
  loop = 0;
  if (!el.isConnected) return live?.end();
  if (document.hidden || el.parentElement?.classList.contains('rc-camera')) return;
  try {
    if (live) {
      const dt = Math.max(0, Math.min(0.25, (now - last) / 1000));
      last = now;
      live.step(dt);
      if (live && !live.paused) wake();
      return;
    }
    if (!show || !haveCar) return;
    const still = motion.matches;
    const garage = wanted.view !== undefined;
    if (!el.clientWidth) return; // hidden on this screen: a change of size wakes it
    if (!still && now - last < (garage ? 15 : 32)) return wake();
    const step = Math.min(0.1, (now - last) / 1000);
    last = now;
    const t = Math.min(45, Math.max(0, (now - began) / 1000));
    if (garage) {
      show.garage(still ? 0 : now / 1000, wanted.view, still);
      if (el.style.visibility) {
        el.style.visibility = '';
        el.parentNode.classList.add('on');
      }
    } else if (have) show.poster(still ? 0 : t, step);
    if (--settle > 0 || (!still && (garage || t < 45))) wake();
  } catch (error) {
    if (show) no3D(error);
    else live?.end();
  }
}

function board(rivals, team, color) {
  if (!rivals.length) return '';
  const up = rivals.filter((r) => !r.behind), down = rivals.filter((r) => r.behind);
  const all = up.reverse().concat({ me: true, team, color }, down);
  const rows = all.map((r, i) => `<li class="${r.me ? 'me' : ''}"><span>${(rivals.first ?? 0) + i + 1}</span><i style="background:${esc(r.color)}"></i><b>${esc(r.team)}</b><em ${r.me ? '' : `data-gap="${rivals.indexOf(r)}"`}>${r.me ? 'you' : esc(r.note ?? '')}</em></li>`).join('');
  const more = (n, where) => n > 0 ? `<li class="more"><b>${n} more ${where}</b></li>` : '';
  const out = (rivals.out ?? []).map((r) => `<li class="out"><span>–</span><i style="background:${esc(r.color)}"></i><b>${esc(r.team)}</b><em>out</em></li>`);
  const extra = out.length + (rivals.first > 0) + (rivals.last > 0);
  return `<ol class="tv-board" style="--n:${all.length + extra}">${more(rivals.first, 'ahead')}${rows}${more(rivals.last, 'behind')}${out.join('')}</ol>`;
}

function circuit(map, rivals, color, full) {
  const d = `M${map.join('L')}Z`;
  const dot = (c, id, r) => `<circle data-dot="${id}" r="${r}" fill="${esc(c)}" stroke="${id === 'me' ? '#fff' : '#0b0d12'}" stroke-width="${full ? .8 : 1.5}"/>`;
  const dots = rivals.map((r, i) => dot(r.color, i, full ? 2 : 3.4)).join('') + dot(color, 'me', full ? 3.3 : 4.6);
  // The large view can use the exact same kerbs, DRS zones, sectors and
  // start line as the circuit overview. Move it rather than duplicating its IDs.
  const overview = full && el.parentNode.querySelector('svg.map');
  if (overview) {
    overview.setAttribute('class', 'tv-map');
    overview.querySelector('defs + rect')?.remove();
    overview.insertAdjacentHTML('beforeend', `<path data-trail d="${d}" fill="none" stroke="${esc(color)}"
      stroke-width="2" stroke-linejoin="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1"/>${dots}`);
    tv.append(overview);
  } else {
    tv.insertAdjacentHTML('beforeend', `<svg class="tv-map" viewBox="-6 -6 112 112" aria-hidden="true">
      <path d="${d}" fill="none" stroke="#0b0d12b0" stroke-width="7"/>
      <path d="${d}" fill="none" stroke="#ffffffc8" stroke-width="2.4"/>${dots}</svg>`);
  }
}
function place(dot, map, share) {
  const f = (share % 1) * map.length;
  const i = Math.floor(f), u = f - i;
  const a = map[i], b = map[(i + 1) % map.length];
  dot.setAttribute('cx', (a[0] + (b[0] - a[0]) * u).toFixed(2));
  dot.setAttribute('cy', (a[1] + (b[1] - a[1]) * u).toFixed(2));
}

function hud({ map, seconds, team, color, sectors }, rivals, full, toggle) {
  el.classList.toggle('map-mode', full);
  tv.style.setProperty('--board', rivals.length ? 'min(180px, 37%)' : '0px');
  tv.innerHTML = `<div class="tv-top"><button type="button" data-pause>Pause</button><button data-act="skip">Skip</button></div>
    <div class="tv-low"><i style="background:${esc(color)}"></i><div class="tv-team">${esc(team)}</div><div class="tv-time"></div>
      <div class="tv-speed"><b></b><span>km/h</span><em></em></div><div class="tv-sectors"></div></div>
    ${board(rivals, team.replace(/^Final lap · /, ''), color)}`;
  circuit(map, rivals, color, full);
  const q = (selector) => tv.querySelector(selector);
  const time = q('.tv-time'), speed = q('.tv-speed b'), gear = q('.tv-speed em'), parts = q('.tv-sectors');
  const cells = rivals.map((r, i) => ({ gap: q(`[data-gap="${i}"]`), dot: q(`[data-dot="${i}"]`) }));
  const me = q('[data-dot=me]'), trail = q('[data-trail]');
  const text = (node, value) => { if (node.textContent !== String(value)) node.textContent = value; };
  const pause = q('[data-pause]');
  pause.onclick = () => { pause.textContent = toggle() ? 'Resume' : 'Pause'; };
  let shown = -1;
  return (f, currentGear) => {
    if (seconds) text(time, clock(f.done ? seconds : f.lap, f.done));
    if (f.done) { time.classList.add('final'); pause.disabled = true; }
    text(speed, Math.round(f.speed));
    text(gear, currentGear ?? '');
    if (trail) trail.setAttribute('stroke-dashoffset', 1 - f.share);
    place(me, map, f.share);
    for (const r of f.field) {
      const c = cells[r.index];
      place(c.dot, map, r.share);
      if (r.team.over !== undefined) text(c.gap, `${r.lead > 0 ? '-' : '+'}${Math.abs(r.lead).toFixed(Math.abs(r.lead) < 10 ? 2 : 1)}`);
    }
    const n = f.done ? 3 : Math.floor(f.share * 3);
    if (sectors && n !== shown) {
      shown = n;
      parts.innerHTML = sectors.map((s, k) => `<span class="${k < n ? 'set' : ''}">S${k + 1}${k < n ? ` ${s.toFixed(3)}` : ''}</span>`).join('');
    }
  };
}

export async function playStage(opts) {
  await job;
  const host = document.querySelector('#stage');
  if (!host || !opts.trace?.length) return false;
  live?.end();
  const rivals = opts.rivals ?? [], length = wanted.round.track.length;
  const drive = powertrain(opts, length, wanted.car.setup.gear);
  if (show && have) {
    try { show.setRivals(rivals); show.setLap(opts); } catch (error) { no3D(error); }
  }
  if (el.parentNode !== host) host.append(el);
  el.classList.add('live');
  fit();
  return new Promise((done) => {
    let source = show, sec = 0, hold = 0, share = 0, lastLap;
    const escape = (e) => { if (e.key === 'Escape') skipStage(); };
    const toggle = () => {
      live.paused = !live.paused;
      live.syncSound();
      if (!live.paused) { last = performance.now(); wake(); }
      return live.paused;
    };
    let draw;
    live = {
      paused: false,
      syncSound() {
        if (this.paused || document.hidden || hold) { engineOff(); racing(0); }
        else racing(Math.max(0, source.length - sec));
      },
      useMap() {
        source = mapReplay(opts, length);
        sec = source.atShare(share);
        if (el.parentNode !== host) host.append(el);
        draw = hud(opts, rivals, true, toggle);
        if (this.paused) tv.querySelector('[data-pause]').textContent = 'Resume';
        this.syncSound();
        wake();
      },
      step(dt) {
        if (hold) {
          hold += dt;
          if (hold > 1.6) this.end();
          return;
        }
        if (!this.paused) sec += dt;
        const frame = source.frame(sec, Math.max(dt, 1 / 120));
        share = frame.share;
        const motor = drive(frame);
        draw(frame, motor?.gear);
        if (frame.done) { hold = 0.001; this.syncSound(); }
        else if (motor && !this.paused) {
          // Some TV cuts skip whole corners. A continuous change of camera,
          // however, should preserve a shift that happens across the cut.
          const jump = !!frame.cut && lastLap !== undefined && Math.abs(frame.lap - lastLap - dt) > 0.01;
          engineAt(motor.revs, motor.load, motor.gear, jump);
        }
        lastLap = frame.lap;
      },
      end() {
        live = null;
        engineOff();
        racing(0);
        document.removeEventListener('keydown', escape);
        el.classList.remove('live', 'map-mode');
        tv.innerHTML = '';
        if (failed) el.remove();
        began = performance.now();
        done(true);
      },
    };
    if (show && have) {
      draw = hud(opts, rivals, false, toggle);
      live.syncSound();
    } else live.useMap();
    document.addEventListener('keydown', escape);
    last = performance.now();
    wake();
  });
}

// Reuse the main canvas, renderer and track assets. Race Command owns its
// clock, including pausing and backgrounding, until the dialog is removed.
export async function commandCamera(host, round, spec, grid) {
  if (failed) return null;
  mountStage(host, { round, car: spec });
  await job;
  if (!show || !host.isConnected || el.parentElement !== host) return null;
  const player = grid.find(r => r.you);
  const rivals = grid.filter(r => !r.you).sort((a, b) => Math.abs(a.grid - player.grid) - Math.abs(b.grid - player.grid))
    .map(({ team, color, grid }) => ({ team, color, grid, behind: grid > player.grid, fixed: true }));
  let lastTime;
  return (frame, kind, rain, ring) => {
    if (!show || !host.isConnected) return false;
    try {
      const key = `${round.track.id}:${rain}`;
      if (have !== key) {
        show.setWorld({ track: round.track, id: round.track.id, rain });
        have = key;
        began = performance.now();
      }
      setModel({ ...spec, ring });
      show.setRivals(rivals);
      const dt = Math.max(1 / 120, Math.abs(frame.t - (lastTime ?? frame.t)));
      lastTime = frame.t;
      show.commandFrame(frame, kind, dt);
      return true;
    } catch (error) {
      no3D(error);
      return false;
    }
  };
}
