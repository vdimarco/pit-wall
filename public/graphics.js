// All drawing: the circuit, the car, telemetry and charts. Plain SVG, no libraries.
import { revsOf, engineAt, engineOff, racing } from './sound.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const f1 = (n) => Math.round(n * 10) / 10;

// slow = red, mid = yellow, fast = green
const heat = (t) => `hsl(${Math.round(t * 135)} 90% 56%)`;

export function trackMap(round, color, trace) {
  const { path, corners, drs } = round.track;
  const n = path.length;
  const xs = path.map((p) => p[0]);
  const ys = path.map((p) => p[1]);
  const [x, y] = [Math.min(...xs) - 9, Math.min(...ys) - 9];
  const [w, h] = [Math.max(...xs) - x + 9, Math.max(...ys) - y + 9];
  const d = `M${path.join('L')}Z`;
  const at = (frac) => path[Math.floor(((frac % 1) + 1) % 1 * n)];
  const mid = [xs.reduce((a, b) => a + b) / n, ys.reduce((a, b) => a + b) / n];
  // unit normal at a lap fraction, pointing away from the middle of the circuit
  const normal = (frac) => {
    const [a, b] = [at(frac - 2 / n), at(frac + 2 / n)];
    let [nx, ny] = [-(b[1] - a[1]), b[0] - a[0]];
    const len = Math.hypot(nx, ny) || 1;
    const p = at(frac);
    const sign = nx * (p[0] - mid[0]) + ny * (p[1] - mid[1]) < 0 ? -1 : 1;
    return [(sign * nx) / len, (sign * ny) / len];
  };
  const piece = (from, length) => {
    const pts = [];
    for (let i = 0; i <= Math.ceil(length * n); i++) pts.push(at(from + i / n));
    return `M${pts.join('L')}`;
  };

  let line = `<path d="${d}" fill="none" stroke="#c9d1e3" stroke-width=".5" opacity=".7"/>`;
  if (trace) {
    const lo = Math.min(...trace);
    const span = Math.max(...trace) - lo || 1;
    line = path.map((p, i) => {
      const q = path[(i + 1) % n];
      const v = trace[Math.floor((i / n) * trace.length)];
      return `<line x1="${p[0]}" y1="${p[1]}" x2="${q[0]}" y2="${q[1]}" stroke="${heat((v - lo) / span)}" stroke-width="1.5" stroke-linecap="round"/>`;
    }).join('');
  }

  const labels = corners.map((c, i) => {
    const [nx, ny] = normal(c);
    const p = at(c);
    return `<text x="${f1(p[0] + nx * 6)}" y="${f1(p[1] + ny * 6 + 1)}" text-anchor="middle" font-size="3" fill="#7d879c">${i + 1}</text>`;
  }).join('');
  const [sx, sy] = path[0];
  const [snx, sny] = normal(0);
  const sectors = [1 / 3, 2 / 3].map((s, i) => {
    const p = at(s);
    const [nx, ny] = normal(s);
    return `<line x1="${f1(p[0] - nx * 3.5)}" y1="${f1(p[1] - ny * 3.5)}" x2="${f1(p[0] + nx * 3.5)}" y2="${f1(p[1] + ny * 3.5)}" stroke="#c9d1e3" stroke-width=".5"/>
      <text x="${f1(p[0] - nx * 6)}" y="${f1(p[1] - ny * 6 + 1)}" text-anchor="middle" font-size="2.6" fill="#c9d1e3">S${i + 2}</text>`;
  }).join('');
  const rain = round.weather.rain
    ? `<g class="rain" stroke="#7fb8ff" stroke-width=".25" opacity="${round.weather.rain === 2 ? 0.55 : 0.3}">${Array.from({ length: 70 }, (_, i) => {
      const [rx, ry] = [x + ((i * 37) % 101) / 101 * w, y + ((i * 61) % 97) / 97 * h];
      return `<line x1="${f1(rx)}" y1="${f1(ry)}" x2="${f1(rx - 1)}" y2="${f1(ry + 3.5)}"/>`;
    }).join('')}</g>` : '';

  return `<svg class="map" viewBox="${f1(x)} ${f1(y)} ${f1(w)} ${f1(h)}" role="img" aria-label="Circuit map${trace ? ', coloured by your speed' : ''}">
    <defs><radialGradient id="ground"><stop offset="0" stop-color="${round.weather.rain ? '#16232b' : '#18271f'}"/><stop offset="1" stop-color="#11151c"/></radialGradient></defs>
    <rect x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}" fill="url(#ground)"/>
    <path d="${d}" fill="none" stroke="#4a4436" stroke-width="9" stroke-linejoin="round" opacity=".55"/>
    ${corners.map((c) => `<path d="${piece(c - 0.018, 0.036)}" fill="none" stroke="#e8e8e8" stroke-width="6.2"/><path d="${piece(c - 0.018, 0.036)}" fill="none" stroke="#d6362b" stroke-width="6.2" stroke-dasharray="1.6 1.6"/>`).join('')}
    <path d="${d}" fill="none" stroke="#2b303b" stroke-width="5" stroke-linejoin="round"/>
    ${drs.map((z) => `<path d="${piece(z.from, z.length)}" fill="none" stroke="#3ddc84" stroke-width="5" opacity=".28"/>`).join('')}
    ${line}${sectors}${labels}
    <line x1="${f1(sx - snx * 3.5)}" y1="${f1(sy - sny * 3.5)}" x2="${f1(sx + snx * 3.5)}" y2="${f1(sy + sny * 3.5)}" stroke="#fff" stroke-width="1.6" stroke-dasharray="1 1"/>
    <path id="line" d="${d}" fill="none"/>
    <g id="car" transform="translate(-99 -99)"><path d="M4 0L1.6 -1L-1 -1.2L-2 -2.2H-3.4V2.2H-2L-1 1.2L1.6 1Z" fill="${esc(color)}" stroke="#fff" stroke-width=".4"/></g>
    ${rain}</svg>`;
}

// Drives the little car round the map, slower where the real car is slower, and feeds the readout.
const REPLAY = 12; // seconds
let replayId = 0;
let running = false;
export const replaying = () => running;
export function replay(trace, gears, seconds) {
  const path = document.querySelector('#line');
  const car = document.querySelector('#car');
  if (!path || !car || !trace || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const mine = ++replayId;
  const times = [0];
  for (const v of trace) times.push(times.at(-1) + 1 / v);
  const length = path.getTotalLength();
  const hud = { speed: document.querySelector('#hud-speed'), gear: document.querySelector('#hud-gear'), time: document.querySelector('#hud-time') };
  const revs = gears && revsOf(trace, gears);
  racing(REPLAY);
  running = true;
  const start = performance.now();
  const step = (now) => {
    if (mine !== replayId) return;
    if (!car.isConnected) { running = false; racing(0); return engineOff(); }
    const done = Math.min(1, (now - start) / (REPLAY * 1000));
    const t = done * times.at(-1);
    let i = 0;
    while (i < trace.length - 1 && times[i + 1] < t) i++;
    const f = Math.min(1, (i + (t - times[i]) / (times[i + 1] - times[i])) / trace.length);
    const p = path.getPointAtLength((f % 1) * length);
    const q = path.getPointAtLength(((f + 0.004) % 1) * length);
    car.setAttribute('transform', `translate(${p.x} ${p.y}) rotate(${(Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI})`);
    if (hud.speed) {
      hud.speed.textContent = trace[i];
      hud.gear.textContent = gears?.[i] ?? '';
      if (seconds) hud.time.textContent = (done * seconds).toFixed(1);
    }
    if (revs) engineAt(revs[i], trace[Math.min(i + 1, trace.length - 1)] >= trace[i]);
    if (done < 1) requestAnimationFrame(step);
    else { running = false; engineOff(); }
  };
  requestAnimationFrame(step);
}

export function telemetry(result, ghost) {
  const { trace, gears } = result;
  const all = ghost ? trace.concat(ghost) : trace;
  const lo = Math.min(...all) - 15;
  const hi = Math.max(...all) + 10;
  const px = (i, n) => f1((i / (n - 1)) * 320);
  const line = (t) => t.map((v, i) => `${px(i, t.length)},${f1(100 - ((v - lo) / (hi - lo)) * 100)}`).join(' ');
  const grid = [100, 200, 300, 400].filter((v) => v > lo && v < hi).map((v) => {
    const y = f1(100 - ((v - lo) / (hi - lo)) * 100);
    return `<line x1="0" x2="320" y1="${y}" y2="${y}" stroke="#2a2f3c"/><text x="2" y="${y - 2}" font-size="7" fill="#69728a">${v}</text>`;
  }).join('');
  const gearLine = gears ? `<polyline points="${gears.map((g, i) => `${px(i, gears.length)},${f1(140 - (g / 8) * 30)}`).join(' ')}" fill="none" stroke="#4da3ff" stroke-width="1.2"/><text x="2" y="114" font-size="7" fill="#4da3ff">gear</text>` : '';
  return `<svg viewBox="0 0 320 142" role="img" aria-label="Speed and gear around the lap">
    <defs><linearGradient id="fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff5a36" stop-opacity=".45"/><stop offset="1" stop-color="#ff5a36" stop-opacity="0"/></linearGradient></defs>
    ${grid}${[1, 2].map((s) => `<line x1="${(320 * s) / 3}" x2="${(320 * s) / 3}" y1="0" y2="142" stroke="#3a4152" stroke-dasharray="3 3"/>`).join('')}
    <polygon points="0,100 ${line(trace)} 320,100" fill="url(#fill)"/>
    ${ghost ? `<polyline points="${line(ghost)}" fill="none" stroke="#8a93a8" stroke-width="1" stroke-dasharray="2 2"/>` : ''}
    <polyline points="${line(trace)}" fill="none" stroke="#ff5a36" stroke-width="1.6"/>${gearLine}</svg>
    <div class="row small muted"><span>${Math.round(Math.min(...trace))} km/h slowest</span><span>${ghost ? 'dashed: your last best' : ''}</span><span>${Math.max(...trace)} fastest</span></div>`;
}

export function lapChart(result, tyres) {
  const { laps, stints } = result;
  // the standing start would squash every other bar
  const green = laps.slice(1).filter((_, i) => !result.neutral?.[i + 1]);
  const rest = green.length ? green : laps;
  const lo = Math.min(...rest) - 0.6;
  const hi = Math.max(...rest) + 0.3;
  const colors = stints.flatMap((s) => Array(s.laps).fill(tyres[s.compound].color));
  const w = 320 / laps.length;
  return `<svg viewBox="0 0 320 84" role="img" aria-label="Lap times by stint">${laps.map((t, i) => {
    const h = Math.max(4, Math.min(1, (t - lo) / (hi - lo)) * 70);
    return `<rect x="${f1(i * w + 1)}" y="${f1(72 - h)}" width="${f1(w - 2)}" height="${f1(h)}" rx="2" fill="${colors[i]}"${result.neutral?.[i] ? ' opacity=".35"' : ''}/>${result.rain?.[i] ? `<rect x="${f1(i * w + 1)}" y="73" width="${f1(w - 2)}" height="${result.rain[i] * 1.5}" fill="#4da3ff"/>` : ''}<text x="${f1(i * w + w / 2)}" y="82" text-anchor="middle" font-size="7" fill="#69728a">${i + 1}</text>`;
  }).join('')}</svg><p class="small muted">Lap times by tyre. Shorter bar, faster lap.${result.neutral?.some(Boolean) ? ' Faded: safety car.' : ''}${result.rain?.some(Boolean) ? ' Blue line: wet track.' : ''}</p>
  ${stints.map((s) => `<div class="stat"><span><span class="dot" style="background:${tyres[s.compound].color}"></span>${tyres[s.compound].name}, ${s.laps} laps</span>
    <span class="meter"><i style="width:${s.wear}%;background:${s.wear > 65 ? '#ff5d6c' : '#9aa3b5'}"></i></span><span class="num small">${s.wear}% worn</span></div>`).join('')}`;
}

// Top view of your car, nose up. Parts and wing angles change the drawing.
export function carArt(car, setup, color, tyreColor) {
  const c = esc(color);
  const aero = { needle: 0, blade: 1, anvil: 2 }[car.aero];
  const front = 7 + (setup.fwing - 1) * 0.9;
  const rear = 8 + (setup.rwing - 1) * 1.1;
  const fspan = 76 + aero * 8;
  const rspan = 50 + aero * 7;
  const pods = { kestrel: 15, aurora: 13, tornado: 19 }[car.engine];
  const wheel = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5" fill="#0b0c10" stroke="#343a48"/><rect x="${x + 3}" y="${y + h / 2 - 7}" width="${w - 6}" height="14" rx="3" fill="none" stroke="${tyreColor}" stroke-width="2"/>`;
  return `<svg class="car-art" viewBox="0 0 160 240" role="img" aria-label="Your car from above">
    <defs><linearGradient id="paint" x1="0" x2="1"><stop offset="0" stop-color="${c}" stop-opacity=".65"/><stop offset=".5" stop-color="${c}"/><stop offset="1" stop-color="${c}" stop-opacity=".65"/></linearGradient></defs>
    <ellipse cx="80" cy="124" rx="56" ry="110" fill="#000" opacity=".35"/>
    <rect x="${80 - fspan / 2}" y="16" width="${fspan}" height="${f1(front)}" rx="3" fill="url(#paint)"/>
    <rect x="${80 - fspan / 2}" y="11" width="4" height="${f1(front + 9)}" fill="#c9d1e3"/><rect x="${76 + fspan / 2}" y="11" width="4" height="${f1(front + 9)}" fill="#c9d1e3"/>
    <path d="M44 62L72 56M116 62L88 56M42 182L66 172M118 182L94 172" stroke="#8a93a8" stroke-width="3"/>
    ${wheel(22, 46, 24, 40)}${wheel(114, 46, 24, 40)}${wheel(18, 160, 28, 46)}${wheel(114, 160, 28, 46)}
    <path d="M76 18H84L90 92L${90 + pods} 104L${88 + pods} 150L91 188H69L${72 - pods} 150L${70 - pods} 104L70 92Z" fill="url(#paint)" stroke="#fff" stroke-opacity=".35"/>
    <path d="M73 96H87L90 128H70Z" fill="#0b0c10"/>
    <circle cx="80" cy="116" r="7.5" fill="#f2f4f8"/><path d="M73.5 113h13" stroke="${c}" stroke-width="3"/>
    <path d="M68 108Q80 92 92 108M80 100V92" fill="none" stroke="#c9d1e3" stroke-width="2.5"/>
    <path d="M76 132H84L82 186H78Z" fill="#0b0c10" opacity=".35"/>
    <rect x="${80 - rspan / 2}" y="${f1(212 - rear / 2)}" width="${rspan}" height="${f1(rear)}" rx="3" fill="url(#paint)"/>
    <rect x="${78 - rspan / 2}" y="196" width="4" height="32" fill="#c9d1e3"/><rect x="${78 + rspan / 2}" y="196" width="4" height="32" fill="#c9d1e3"/>
    <rect x="76" y="188" width="8" height="18" fill="#343a48"/></svg>`;
}

export function helmet(color) {
  return `<svg class="helmet" viewBox="0 0 40 40" aria-hidden="true"><path d="M5 24C5 11 14 5 23 6s13 9 13 18v7H12c-4 0-7-3-7-7Z" fill="${esc(color)}"/><path d="M17 17h19v8H21c-3 0-4-3-4-8Z" fill="#0b0c10"/><path d="M6 20c6-2 8-9 17-12" stroke="#fff" stroke-width="2" fill="none" opacity=".7"/></svg>`;
}
