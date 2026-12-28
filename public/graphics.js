// All drawing: the circuit, the car, telemetry and charts. Plain SVG, no libraries.

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const f1 = (n) => Math.round(n * 10) / 10;

// slow = red, mid = yellow, fast = green
const heat = (t) => `hsl(${Math.round(t * 135)} 90% 56%)`;

export function trackMap(round, color, trace, comparison = false) {
  const ground = comparison ? 'duel-ground' : 'ground';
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
    <defs><radialGradient id="${ground}"><stop offset="0" stop-color="${round.weather.rain ? '#16232b' : '#18271f'}"/><stop offset="1" stop-color="#11151c"/></radialGradient></defs>
    <rect x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}" fill="url(#${ground})"/>
    <path d="${d}" fill="none" stroke="#4a4436" stroke-width="9" stroke-linejoin="round" opacity=".55"/>
    ${corners.map((c) => `<path d="${piece(c - 0.018, 0.036)}" fill="none" stroke="#e8e8e8" stroke-width="6.2"/><path d="${piece(c - 0.018, 0.036)}" fill="none" stroke="#d6362b" stroke-width="6.2" stroke-dasharray="1.6 1.6"/>`).join('')}
    <path d="${d}" fill="none" stroke="#2b303b" stroke-width="5" stroke-linejoin="round"/>
    ${drs.map((z) => `<path d="${piece(z.from, z.length)}" fill="none" stroke="#3ddc84" stroke-width="5" opacity=".28"/>`).join('')}
    ${line}${sectors}${labels}
    <line x1="${f1(sx - snx * 3.5)}" y1="${f1(sy - sny * 3.5)}" x2="${f1(sx + snx * 3.5)}" y2="${f1(sy + sny * 3.5)}" stroke="#fff" stroke-width="1.6" stroke-dasharray="1 1"/>
    ${rain}${comparison ? '<circle class="rival" r="4.2" stroke="#79d2ff" stroke-width="1.5" fill="none"/><circle class="you" r="2.7" fill="#ff5a36" stroke="white" stroke-width=".6"/>' : ''}</svg>`;
}

// Older app.js versions still import these while an open tab updates. Both
// playback paths are now managed by stage.js.
export const replay = () => {};
export const replaying = () => false;

export function telemetry(result, ghost, comparison = false) {
  const fill = comparison ? 'duel' : 'fill';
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
  return `<svg viewBox="0 0 320 ${gears ? 142 : 100}" role="img" aria-label="${comparison ? 'Your speed and rival speed' : 'Speed and gear'} around the lap">
    <defs><linearGradient id="${fill}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff5a36" stop-opacity=".45"/><stop offset="1" stop-color="#ff5a36" stop-opacity="0"/></linearGradient></defs>
    ${grid}${[1, 2].map((s) => `<line x1="${(320 * s) / 3}" x2="${(320 * s) / 3}" y1="0" y2="142" stroke="#3a4152" stroke-dasharray="3 3"/>`).join('')}
    <polygon points="0,100 ${line(trace)} 320,100" fill="url(#${fill})"/>
    ${ghost ? `<polyline points="${line(ghost)}" fill="none" stroke="${comparison ? '#79d2ff' : '#8a93a8'}" stroke-width="1" stroke-dasharray="2 2"/>` : ''}
    <polyline points="${line(trace)}" fill="none" stroke="#ff5a36" stroke-width="1.6"/>${gearLine}
    ${comparison ? '<path class="cursor" d="M0 0V100" stroke="white" stroke-width="1"/>' : ''}</svg>
    <div class="row small muted"><span>${Math.round(Math.min(...trace))} km/h slowest</span><span>${comparison ? 'Rival dashed' : ghost ? 'dashed: your last best' : ''}</span><span>${Math.max(...trace)} fastest</span></div>`;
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
  const wheel = (x, y, w, h) => `<g transform="translate(${x} ${y})">
    <rect width="${w}" height="${h}" rx="5" fill="url(#slick)" stroke="#343a48"/>
    <path d="M3 3V${h - 3} M${w - 3} 3V${h - 3}" stroke="${esc(tyreColor)}" stroke-width="1.6"/>
    <path d="M6 4H${w - 6}M6 ${h - 5}H${w - 6}" stroke="#d0dbed" opacity=".25"/>
  </g>`;
  const wing = (span, depth, y) => `<g transform="translate(${80 - span / 2} ${y})">
    <rect y="-1" width="${span}" height="${depth + 3}" rx="2" fill="#080b11" stroke="#384250"/>
    <rect width="${span}" height="${depth * .55}" fill="url(#paint)"/>
    <path d="M0 ${depth * .74}h${span} M0 ${depth}h${span}" stroke="${c}" stroke-width="1.4"/>
    <path d="M0 -4V${depth + 5} M${span} -4V${depth + 5}" stroke="#e3e7ee" stroke-width="3"/>
  </g>`;
  const half = `<path d="M78 43L45 62L75 51M77 74L45 67L76 61M68 163L43 182L72 188" fill="none" stroke="#777e88" stroke-width="1.6"/>
    <path d="M50 93L72 104L76 193H47L43 156Z" fill="#0a0f15" stroke="#444e5a"/>
    <path d="M48 149L50 111L60 103L52 118L50 146L60 172Z" fill="${c}"/>
    <path d="M70 84L${66 - pods} 97L${69 - pods} 142L71 178H80V84Z" fill="url(#paint)"/>
    <path d="M68 100L${70 - pods} 106L${74 - pods} 122L68 114Z" fill="#0a0f17"/>
    <path d="M68 115L${70 - pods} 108L66 152L69 159L${76 - pods} 121Z" fill="white" opacity=".86"/>
    <path d="M68 91L49 93L48 89L68 89" fill="#111722" stroke="#586170"/>
    ${wheel(21, 43, 24, 40)}${wheel(16, 160, 28, 43)}`;
  return `<svg class="car-art" viewBox="0 0 160 240" role="img" aria-label="Your car from above">
    <defs>
      <linearGradient id="paint"><stop stop-color="${c}" stop-opacity=".55"/><stop offset=".45" stop-color="${c}"/><stop offset=".65" stop-color="${c}"/><stop offset="1" stop-color="${c}" stop-opacity=".6"/></linearGradient>
      <linearGradient id="slick" x2="0" y2="1"><stop stop-color="#0a0b10"/><stop offset=".27" stop-color="#303641"/><stop offset=".58" stop-color="#11151e"/><stop offset="1" stop-color="#06080a"/></linearGradient>
    </defs>
    ${half}<g transform="translate(160 0) scale(-1 1)">${half}</g>
    ${wing(fspan, front, 14)}
    <path d="M76 14Q80 10 84 14L92 100L90 164L86 191H74L70 164L68 100Z" fill="url(#paint)" stroke="#fff" stroke-opacity=".42"/>
    <path d="M75 35H85L86 43H74Z" fill="#f6f8fb"/>
    <path d="M74 42L72 80M86 42L88 80" stroke="#fff" opacity=".72"/>
    <text x="80" y="67" fill="#fff" stroke="#111721" stroke-width=".5" paint-order="stroke" font-size="9" font-weight="bold" text-anchor="middle">27</text>
    <path d="M73 93H87Q99 119 89 128H71Q61 119 73 93Z" fill="#090d15"/>
    <circle cx="80" cy="115" r="7.5" fill="#f2f4f8"/><path d="M73 113h14" stroke="${c}" stroke-width="4"/>
    <path d="M68 113Q80 92 92 113M80 103V94" fill="none" stroke="#b1bfd1" stroke-width="2.6"/>
    <path d="M72 132H88L82 184H78Z" fill="#0b0c10" opacity=".64"/>
    <path d="M80 137V182" stroke="white"/>
    <path d="M80 188V208" stroke="#485468" stroke-width="8"/>
    ${wing(rspan, rear, 214 - rear / 2)}</svg>`;
}

export function helmet(color) {
  return `<svg class="helmet" viewBox="0 0 40 40" aria-hidden="true"><path d="M5 24C5 11 14 5 23 6s13 9 13 18v7H12c-4 0-7-3-7-7Z" fill="${esc(color)}"/><path d="M17 17h19v8H21c-3 0-4-3-4-8Z" fill="#0b0c10"/><path d="M6 20c6-2 8-9 17-12" stroke="#fff" stroke-width="2" fill="none" opacity=".7"/></svg>`;
}

// Render in finishing order for assistive technology. CSS raises the winner in the middle.
export function podium(rows, unit) {
  if (rows.length < 3) return '';
  return `<ol class="podium" aria-label="Top three">${rows.slice(0, 3).map((r, i) => `
    <li style="--team:${esc(r.color)}" class="${r.you ? 'mine' : ''}">
      <strong>${esc(r.team)}</strong><span class="num">${unit(r)}</span><b>P${i + 1}</b>
    </li>`).join('')}</ol>`;
}
