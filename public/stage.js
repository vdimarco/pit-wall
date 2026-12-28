// One 3D view across all screens. The map replay shares its timing, controls and HUD.
import { engineAt, engineOff, racing } from './sound.js';
import { powertrain } from './scene/powertrain.js';
import { clock, mapReplay } from './scene/replay.js';
import { raceStats, read } from './progress.js';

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

// The running order. Every team keeps one row, which moves when it gains or loses a place.
const SHOWN = 24;
function board(live, team, color) {
  if (!live) return { html: '', update() {} };
  const { event } = live;
  const rows = live.order(0);
  const list = document.createElement('ol');
  list.className = 'tv-board';
  const size = Math.min(SHOWN, rows.length) + (rows.length > SHOWN ? 2 : 0);
  list.style.setProperty('--n', size);
  const cells = new Map(rows.map((q) => {
    const li = document.createElement('li');
    const t = q.me ? { team, color } : q.team;
    li.className = q.me ? 'me' : '';
    li.innerHTML = `<span></span><i style="background:${esc(t.color)}"></i><b>${esc(t.team)}</b><em></em>`;
    list.append(li);
    return [q.team, { li, place: li.firstChild, note: li.lastChild, at: null, until: 0 }];
  }));
  const more = rows.length > SHOWN ? ['ahead', 'behind'].map((where) => { const li = document.createElement('li'); li.className = 'more'; li.innerHTML = '<b></b>'; li.dataset.where = where; list.append(li); return li; }) : null;
  const text = (node, value) => { if (node.textContent !== value) node.textContent = value; };
  const gap = (x) => Math.abs(x) < 0.005 ? 'level' : `${x > 0 ? '+' : '-'}${Math.abs(x).toFixed(Math.abs(x) < 10 ? 2 : 1)}`;
  return { list, update(p, now) {
    const order = live.order(p);
    const mine = order.findIndex((q) => q.me);
    const from = Math.max(0, Math.min(mine - SHOWN / 2, order.length - SHOWN));
    order.forEach((q, i) => {
      const c = cells.get(q.team);
      if (c.at !== i) {
        if (c.at !== null) { c.li.classList.remove('up', 'down'); c.li.classList.add(i < c.at ? 'up' : 'down'); c.until = now + 1400; }
        c.at = i;
        c.li.style.setProperty('--at', i - from + (more ? 1 : 0));
        c.li.hidden = i < from || i >= from + SHOWN;
        text(c.place, q.out ? '–' : String(i + 1));
      }
      if (c.until && now > c.until) { c.until = 0; c.li.classList.remove('up', 'down'); }
      c.li.classList.toggle('out', q.out);
      text(c.place, q.out ? '–' : String(i + 1));
      text(c.note, q.out ? 'out' : live.pitting(q, p) ? 'pit' : event === 'trap' ? (-q.value).toFixed(1) : q.me ? 'you' : order[mine].out ? '' : gap(q.value - order[mine].value));
    });
    more?.forEach((li) => { const n = li.dataset.where === 'ahead' ? from : Math.max(0, order.length - SHOWN - from); li.hidden = !n; li.style.setProperty('--at', li.dataset.where === 'ahead' ? 0 : SHOWN + 1); text(li.firstChild, `${n} more ${li.dataset.where}`); });
    return { order, mine };
  } };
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

// What the pit wall reads during a Grand Prix: your tyres, your pace and the cars around you.
const SKY = ['Dry', 'Light rain', 'Heavy rain'];
function stats(opts, p, { order, mine }) {
  const { result, tyres, base } = opts.race;
  const now = raceStats(result, p);
  const tyre = tyres[now.compound];
  const near = (q) => (q && !q.out && !order[mine].out ? Math.abs(q.value - order[mine].value).toFixed(2) : '–');
  const cell = (label, value, kind = '') => `<div class="${kind}"><span>${label}</span><b>${value}</b></div>`;
  const versus = base && read(opts.live.mine, p) - read(base, p);
  return { lap: now.lap, total: now.total, call: now.neutral ? 'Safety car' : now.call ?? SKY[now.rain],
    html: cell(`<i style="border-color:${esc(tyre.color)}"></i>${esc(tyre.name)}`, `${now.age} lap${now.age === 1 ? '' : 's'}`)
      + cell('Tyre wear', `${now.wear}%`, now.wear >= 65 ? 'hot' : '') + cell('Last lap', now.last ? clock(now.last, true).slice(0, -2) : '–')
      + cell('Car ahead', near(order[mine - 1])) + cell('Car behind', near(order[mine + 1]))
      + (base ? cell('Your first plan', Math.abs(versus) < 0.005 ? 'level' : `${Math.abs(versus).toFixed(1)} ${versus < 0 ? 'up' : 'down'}`, versus < 0 ? 'gain' : 'loss') : cell('Best lap', now.best ? clock(now.best, true).slice(0, -2) : '–')) };
}

// Calls from the pit wall. The race waits while this is open.
function strategy(opts, lap, close) {
  const { result, tyres, input, calls } = opts.race;
  const now = raceStats(result, lap - 0.5);
  const was = calls.reduce((v, c) => ({ mode: c.mode ?? v.mode, attack: c.attack ?? v.attack }), { mode: input.mode ?? 'normal', attack: input.attack });
  const pick = { pit: null, ...was };
  const form = document.createElement('section');
  form.className = 'tv-plan';
  form.setAttribute('role', 'dialog');
  form.setAttribute('aria-label', 'Change strategy');
  const later = result.events.find((e) => /^Pit stop/.test(e.text) && e.lap >= lap);
  const draw = () => {
    const group = (key, items) => `<div class="picks-${key}" role="group">${items.map(([id, label]) => `<button type="button" data-key="${key}" data-id="${id}" aria-pressed="${String(pick[key] ?? '') === String(id)}">${label}</button>`).join('')}</div>`;
    const same = pick.pit === null && pick.mode === was.mode && pick.attack === was.attack;
    form.innerHTML = `<h2>Lap ${lap} of ${now.total}</h2>
      <p>On ${esc(tyres[now.compound].name)}, ${now.wear}% worn. ${later ? `Next stop planned: lap ${later.lap}.` : 'No more stops planned.'}</p>
      <h3>Tyres, at the end of this lap</h3>${group('pit', [['', 'As planned'], ['stay', 'Stay out'], ...Object.entries(tyres).map(([id, t]) => [id, `<i style="border-color:${esc(t.color)}"></i>${esc(t.name)}`])])}
      <h3>Engine</h3>${group('mode', [['save', 'Save'], ['normal', 'Normal'], ['push', 'Push']])}
      <h3>Attack level</h3>${group('attack', [1, 2, 3, 4, 5].map((n) => [n, n]))}
      <p class="say" role="status"></p>
      <div class="send"><button type="button" data-back>Back to the race</button><button type="button" data-send ${same ? 'disabled' : ''}>Make the call</button></div>`;
  };
  form.onclick = async (e) => {
    const button = e.target.closest('button');
    if (!button || button.disabled) return;
    if (button.dataset.back !== undefined) return close();
    if (button.dataset.key) {
      const { key, id } = button.dataset;
      pick[key] = key === 'attack' ? Number(id) : key === 'pit' ? id || null : id;
      draw();
      form.querySelector(`[data-key="${key}"][data-id="${id}"]`).focus({ preventScroll: true });
      return;
    }
    const say = form.querySelector('.say');
    say.textContent = 'Asking the pit wall…';
    form.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      await opts.race.call({ lap, ...(pick.pit && { pit: pick.pit }), ...(pick.mode !== was.mode && { mode: pick.mode }), ...(pick.attack !== was.attack && { attack: pick.attack }) });
      if (form.isConnected) close(true);
    } catch (error) {
      if (!form.isConnected) return;
      draw();
      form.querySelector('.say').textContent = error.message;
    }
  };
  draw();
  return form;
}

function hud(opts, rivals, full, controls) {
  const { map, seconds, team, color, sectors, race } = opts;
  el.classList.toggle('map-mode', full);
  tv.classList.toggle('race', !!race);
  tv.style.setProperty('--board', opts.live ? 'min(180px, 37%)' : '0px');
  tv.innerHTML = `<div class="tv-top">${race ? '<button type="button" data-plan>Strategy</button>' : ''}<button type="button" data-pause>Pause</button><button data-act="skip">Skip</button></div>
    <div class="tv-low"><i style="background:${esc(color)}"></i><div class="tv-team"><b></b> <span>${esc(team)}</span></div><div class="tv-time"></div>
      <div class="tv-speed"><b></b><span>km/h</span><em></em></div><div class="${race ? 'tv-stats' : 'tv-sectors'}"></div></div>${race ? '<div class="tv-call" role="status"></div>' : ''}`;
  let tower = board(opts.live, team, color);
  if (tower.list) tv.append(tower.list);
  circuit(map, rivals, color, full);
  const q = (selector) => tv.querySelector(selector);
  const time = q('.tv-time'), speed = q('.tv-speed b'), gear = q('.tv-speed em'), parts = q('.tv-sectors'), figures = q('.tv-stats'), call = q('.tv-call'), where = q('.tv-team b'), name = q('.tv-team span');
  const cells = rivals.map((r, i) => ({ dot: q(`[data-dot="${i}"]`) }));
  const me = q('[data-dot=me]'), trail = q('[data-trail]');
  const text = (node, value) => { if (node.textContent !== String(value)) node.textContent = value; };
  const pause = q('[data-pause]');
  pause.onclick = () => { pause.textContent = controls.toggle() ? 'Resume' : 'Pause'; };
  const plan = q('[data-plan]');
  let progress = 0, seen;
  if (plan) plan.onclick = () => {
    const lap = Math.floor(progress) + 1;
    if (tv.querySelector('.tv-plan') || lap >= opts.live.laps) return;
    const held = controls.hold();
    const panel = strategy(opts, lap, (changed) => {
      panel.remove();
      tv.classList.remove('planning');
      if (changed) { // the same rows, read against your new race
        tower.list?.remove();
        tower = board(opts.live, team, color);
        if (tower.list) tv.append(tower.list);
        controls.changed();
        seen = undefined;
      }
      if (held) controls.toggle();
      pause.textContent = controls.paused() ? 'Resume' : 'Pause';
      plan.focus({ preventScroll: true });
    });
    tv.classList.add('planning');
    tv.append(panel);
    panel.querySelector('button').focus({ preventScroll: true });
  };
  let shown = -1;
  return (f, currentGear) => {
    progress = f.progress;
    const over = f.done || controls.retired();
    const standing = tower.update(progress, performance.now());
    if (standing) {
      const place = standing.order[standing.mine].out ? 'Out' : `P${standing.mine + 1}`;
      text(where, place);
    }
    if (race) {
      const now = stats(opts, progress, standing);
      text(name, `Lap ${now.lap} of ${now.total}`);
      text(call, now.call);
      if (now.html !== seen) figures.innerHTML = seen = now.html;
      plan.disabled = over || now.lap >= opts.live.laps;
      const { score, dnf } = race.result;
      text(time, dnf && over ? 'Out' : clock(f.done ? score : read(opts.live.mine, progress), f.done));
    } else if (seconds) text(time, clock(f.done ? seconds : f.lap, f.done));
    if (f.done) { time.classList.add('final'); pause.disabled = true; }
    text(speed, Math.round(f.speed));
    text(gear, currentGear ?? '');
    if (trail) trail.setAttribute('stroke-dashoffset', 1 - f.share);
    place(me, map, f.share);
    for (const r of f.field) {
      const c = cells[r.index];
      place(c.dot, map, r.share);
      c.dot.style.display = opts.live?.gone(r.team, progress) ? 'none' : '';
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
    const controls = {
      toggle,
      paused: () => live.paused,
      hold: () => !live.paused && toggle(), // true when this stopped it
      retired: () => !!opts.live?.mine.out && source.progress > opts.live.mine.out + 0.05,
      changed() { if (source === show) show.setOrder(opts.live); else source = mapReplay(opts, length); },
    };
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
        draw = hud(opts, rivals, true, controls);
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
        share = frame.whole;
        source.progress = frame.progress;
        const motor = drive(frame);
        draw(frame, motor?.gear);
        if (frame.done || controls.retired()) { hold = 0.001; this.syncSound(); }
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
    source && (source.progress = 0);
    if (show && have) {
      draw = hud(opts, rivals, false, controls);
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
