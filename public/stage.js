// Holds the one 3D view, moves it into whichever screen wants it, and draws the timing over it.
import { revsOf, engineAt, engineOff, racing } from './sound.js';

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const el = document.createElement('div'); el.className = 'stage'; el.innerHTML = '<canvas aria-label="Your car on the circuit"></canvas><div class="tv num"></div>';
const canvas = el.firstChild; const tv = el.lastChild;
let show = null; let failed = false; let job = null; let live = null; let loop = 0; let began = 0; let wanted = null; let have = ''; let haveCar = '';
export const stageLive = () => !!live;

const clock = (v) => { const m = Math.floor(v / 60); return `${m}:${(v - m * 60).toFixed(1).padStart(4, '0')}`; };
async function open() {
  if (show || failed) return show;
  try { const { createShow } = await import('./scene/show.js'); show = createShow(canvas); canvas.addEventListener('webglcontextlost', () => { failed = true; show = null; el.remove(); live?.end(false); }); }
  catch (error) { console.warn('3D view off:', error.message); failed = true; }
  return show;
}
const fit = () => { const w = el.clientWidth; const h = el.clientHeight; if (show && w && h && `${w}x${h}` !== el.dataset.size) { el.dataset.size = `${w}x${h}`; show.resize(w, h); } };
new ResizeObserver(fit).observe(el);

async function prepare() { // builds the world when the race changes and the car when its parts change
  if (!(await open()) || !wanted) return false;
  const { round, car } = wanted; const world = round && `${round.track.id}:${round.weather.rain}`; const spec = JSON.stringify(car);
  if (world !== have && wanted.view === undefined) { await new Promise((r) => setTimeout(r, 30)); show.setWorld({ track: round.track, id: round.track.id, rain: round.weather.rain }); have = world; began = performance.now(); }
  if (spec !== haveCar) { show.setCar(car); haveCar = spec; }
  return true;
}
export function lookAt(view) { if (wanted?.view !== undefined) wanted.view = view; }
export function mountStage(host, want) {
  if (failed || !host) return; wanted = want;
  if (have || (show && want.view !== undefined)) { host.classList.add('on'); host.append(el); fit(); }
  job = (job ?? Promise.resolve()).then(prepare).then((ok) => { if (!ok || !host.isConnected) return; if (el.parentNode !== host) host.append(el); host.classList.add('on'); fit(); if (!loop) loop = requestAnimationFrame(tick); }).catch((error) => { console.warn('3D view off:', error); failed = true; el.remove(); host.classList.remove('on'); });
}

let last = 0;
function tick(now) {
  loop = 0; if (!el.isConnected || !show || (!have && wanted.view === undefined)) { if (live) live.end(true); return; }
  loop = requestAnimationFrame(tick); if (document.hidden) { last = now; return; }
  if (live) { const dt = Math.min(0.1, (now - last) / 1000); last = now; live.step(dt); return; }
  if (wanted.view !== undefined) { if (now - last < 15) return; last = now; if (haveCar) show.garage(calm() ? 0 : now / 1000, wanted.view); el.dataset.still = ''; return; }
  if (now - last < 32 || !have) return; last = now; const t = (now - began) / 1000; if ((t > 45 || calm()) && el.dataset.still === el.dataset.size + have) return;
  show.idle(Math.min(t, 45)); if (t > 45 || calm()) el.dataset.still = el.dataset.size + have;
}

// every car: the running order down the side, and a dot each on the map
function board(rivals, team, color, map) {
  const up = rivals.filter((r) => !r.behind); const down = rivals.filter((r) => r.behind); const all = [...up].reverse().concat({ me: true, team, color }, down); const at = up.length; const from = Math.max(0, Math.min(at - 5, all.length - 10));
  const rows = all.map((r, i) => (i < from || i >= from + 10 ? '' : `<li class="${r.me ? 'me' : ''}"><span>${(rivals.first ?? 0) + i + 1}</span><i style="background:${esc(r.color)}"></i><b>${esc(r.team)}</b><em ${r.me ? '' : `data-gap="${rivals.indexOf(r)}"`}>${r.me ? 'you' : esc(r.note ?? '')}</em></li>`)).join('');
  const dot = (c, name, r) => `<circle data-dot="${name}" r="${r}" fill="${esc(c)}" stroke="${name === 'me' ? '#fff' : '#0b0d12'}" stroke-width="1.6"/>`;
  return `<ol class="tv-board">${rows}</ol>${map ? `<svg class="tv-map" viewBox="-6 -6 112 112" aria-hidden="true"><path d="M${map.map((p) => p.join(' ')).join('L')}Z" fill="none" stroke="#0b0d12b0" stroke-width="7"/><path d="M${map.map((p) => p.join(' ')).join('L')}Z" fill="none" stroke="#ffffffc8" stroke-width="2.4"/>${rivals.map((r, i) => dot(r.color, i, 3.4)).join('')}${dot(color, 'me', 4.6)}</svg>` : ''}`;
}
function place(dot, map, share) { if (!dot || !map) return; const f = (((share % 1) + 1) % 1) * map.length; const i = Math.floor(f) % map.length; const a = map[i]; const b = map[(i + 1) % map.length]; const u = f - Math.floor(f); dot.setAttribute('cx', (a[0] + (b[0] - a[0]) * u).toFixed(2)); dot.setAttribute('cy', (a[1] + (b[1] - a[1]) * u).toFixed(2)); }

export async function playStage({ trace, gears, seconds, sectors, team, color, rivals, map }) {
  if (calm()) return false; await job; if (failed || !show || !have || !el.isConnected) return false;
  live?.end(true); show.setRivals(rivals ?? null); show.setLap({ trace, seconds }); const revs = gears && revsOf(trace, gears); el.classList.add('live'); fit();
  tv.innerHTML = `<div class="tv-top"><button data-act="skip">Skip</button></div><div class="tv-low"><i style="background:${esc(color)}"></i><div class="tv-team">${esc(team)}</div><div class="tv-time"></div><div class="tv-speed"><b></b><span>km/h</span><em></em></div><div class="tv-sectors"></div></div>${rivals?.length ? board(rivals, team.replace(/^Final lap · /, ''), color, map) : ''}`;
  const q = (c) => tv.querySelector(c); const time = q('.tv-time'); const speed = q('.tv-speed b'); const gear = q('.tv-speed em'); const parts = q('.tv-sectors'); const cells = new Map((rivals ?? []).map((r, i) => [r, { gap: q(`[data-gap="${i}"]`), dot: q(`[data-dot="${i}"]`) }])); const me = q('[data-dot=me]'); let shown = -1; racing(show.length);
  return new Promise((done) => {
    let sec = 0; let hold = 0;
    live = {
      step(dt) {
        sec += dt; const f = show.frame(sec, Math.max(dt, 1 / 120)); const i = Math.min(trace.length - 1, Math.floor(Math.min(0.99999, f.share) * trace.length));
        time.textContent = seconds ? clock(f.done ? seconds : f.lap) : ''; speed.textContent = Math.round(f.speed); place(me, map, f.share); for (const r of f.field) { const c = cells.get(r.team); if (!c) continue; place(c.dot, map, r.share); if (c.gap && r.team.over !== undefined) { const text = `${r.lead > 0 ? '-' : '+'}${Math.abs(r.lead).toFixed(Math.abs(r.lead) < 10 ? 2 : 1)}`; if (c.gap.textContent !== text) c.gap.textContent = text; } } gear.textContent = gears?.[i] ?? '';
        const n = f.done ? 3 : Math.floor(f.share * 3); if (sectors && n > 0 && n !== shown) { shown = n; parts.innerHTML = sectors.map((s, k) => `<span class="${k < n ? 'set' : ''}">S${k + 1}${k < n ? ` ${s.toFixed(3)}` : ''}</span>`).join(''); }
        if (revs && !f.done) engineAt(revs[i], trace[Math.min(i + 1, trace.length - 1)] >= trace[i]);
        if (f.done) { if (!hold) { engineOff(); if (seconds) { time.textContent = `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(3).padStart(6, '0')}`; time.classList.add('final'); } } hold += dt; if (hold > 1.6) live.end(true); }
      },
      end(ok) { live = null; engineOff(); racing(0); el.classList.remove('live'); tv.innerHTML = ''; began = performance.now(); done(ok); },
    };
    last = performance.now(); if (!loop) loop = requestAnimationFrame(tick);
  });
}
export const skipStage = () => live?.end(true);
