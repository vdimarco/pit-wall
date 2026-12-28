import { lapClock, WIDTH } from './scene/circuit.js';

// The simulation samples speed at regular distances. Derive mean longitudinal
// acceleration for each interval and mark the onset of sustained braking.
export function analyse({ trace, score, sectors }, length) {
  const ds = length / trace.length;
  const accel = trace.map((v, i) => {
    const next = trace[(i + 1) % trace.length];
    return (next ** 2 - v ** 2) / (2 * ds * 3.6 ** 2);
  });
  const brakes = [];
  accel.forEach((a, i) => {
    if (a < -3 && accel[(i + 1) % accel.length] < -3 && accel.at(i - 1) >= -3) brakes.push(i);
  });
  const raw = lapClock(trace, length, score);
  // Sampling and rounding the speed trace shifts split times by up to a tenth.
  // Anchor both directions to the measured splits, including the official finish.
  if (!sectors) return { ds, trace, accel, brakes, clock: raw };
  const measured = [0, sectors[0], sectors[0] + sectors[1], score];
  const sampled = measured.map((_, i) => raw.time(length * i / 3));
  const convert = (t, from, to) => {
    const i = t < from[1] ? 0 : t < from[2] ? 1 : 2;
    const fraction = (t - from[i]) / (from[i + 1] - from[i]);
    return to[i] + fraction * (to[i + 1] - to[i]);
  };
  return { ds, trace, accel, brakes, clock: {
    time: m => convert(raw.time(m), sampled, measured),
    distance: t => raw.distance(convert(t, measured, sampled)),
  } };
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const wrap = (x, n) => (x % n + n) % n;
const signed = (v, digits = 3) => {
  const fixed = v.toFixed(digits);
  return Number(fixed) ? (v > 0 ? '+' : '') + fixed : (0).toFixed(digits);
};
const result = d => Math.abs(d) < .0005 ? '' : d > 0 ? 'slow' : 'good';
const delta = d => `<b class="${result(d)}">${signed(d)}</b>`;
const lapTime = t => {
  const ms = Math.round(t * 1000);
  return `${Math.floor(ms / 60000)}:${(ms % 60000 / 1000).toFixed(3).padStart(6, '0')}`;
};

// A reachable time gives the driver a concrete goal. A leader can defend against P2.
export function benchmark(mine, rivals) {
  return Math.max(0, rivals.findLastIndex(r => r.score < mine.score));
}

// Signed time difference at every station and time spent in each of 24
// equal-distance sections. A positive gap means the player took longer.
export function compareLaps(a, b) {
  const n = a.trace.length;
  const gaps = Array.from({ length: n + 1 }, (_, i) => a.clock.time(i * a.ds) - b.clock.time(i * a.ds));
  const sections = Array.from({ length: 24 }, (_, i) => {
    const start = Math.round(n * i / 24), end = Math.round(n * (i + 1) / 24);
    let focus = start;
    for (let j = start + 1; j < end; j++) {
      if (a.trace[j] - b.trace[j] < a.trace[focus] - b.trace[focus]) focus = j;
    }
    return { start, end, focus, loss: gaps[end] - gaps[start] };
  });
  return { gaps, sections };
}

// Model an outside-inside-outside path through each bend. The sim records
// speeds along a common circuit, with no steering or lateral coordinates.
// Each lap gets its own turn-in from the brake point, apex from its local
// speed minimum, and exit from the speed it carries out of the corner.
export function racingLine(track, { ds, trace, brakes }) {
  const { length, path } = track;
  const n = trace.length;
  const at = i => trace[wrap(i, n)];
  const turns = track.corners.map(share => {
    const j = Math.round(share * path.length);
    const [p, q, r] = [-2, 0, 2].map(k => path[wrap(j + k, path.length)]);
    const side = Math.sign((q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]));
    const i = Math.round(share * n);
    const v = at(i), change = at(i - 1) + at(i + 1) - 2 * v;
    // Quadratic fit to three adjacent speed samples, bounded near the bend.
    const shift = change > 0 ? clamp((at(i - 1) - at(i + 1)) / (2 * change), -.75, .75) : 0;
    const apex = (i + shift) * ds;
    const before = Math.min(...brakes.map(k => wrap(apex - k * ds, length)));
    const entry = before < 260 ? before : at(i - 3) / 2;
    return { side, apex, entry: clamp(entry, 50, 180), exit: clamp(at(i + 3) / 2, 55, 155) };
  });
  return distance => {
    let offset = 0, weight = 0;
    for (const t of turns) {
      const d = wrap(distance - t.apex + length / 2, length) - length / 2;
      const u = Math.abs(d) / (d < 0 ? t.entry : t.exit);
      if (u >= 2) continue;
      const influence = u < 1 ? 1 : (1 + Math.cos(Math.PI * (u - 1))) / 2;
      offset += t.side * influence * (u < 1 ? Math.cos(Math.PI * u) : -1);
      weight += influence;
    }
    // Blend adjacent turns in a compound bend without clipping at the edge.
    return (WIDTH / 2 - 1.35) * offset / Math.max(1, weight);
  };
}

const point = p => p.map(x => x.toFixed(2)).join(',');
function bounds(points, pad) {
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return [x - pad, y - pad, Math.max(...xs) - x + 2 * pad, Math.max(...ys) - y + 2 * pad].join(' ');
}

function circuit({ path, length }) {
  // Work in metres so a wider circuit map never means a wider racing line.
  const n = path.length;
  const size = path.reduce((sum, [x,y], i) => {
    const next = path[(i + 1) % n];
    return sum + Math.hypot(x - next[0], y - next[1]);
  }, 0);
  const points = path.map(p => p.map(x => x * length / size));
  // Smooth the relatively sparse map samples for the corner close-up.
  return metres => {
    const f = wrap(metres, length) * n / length, i = Math.floor(f), t = f - i;
    const [a,b,c,d] = [-1,0,1,2].map(k => points[wrap(i + k, n)]);
    return b.map((v,k) => v + .5 * t * ((c[k] - a[k]) + t * ((2*a[k] - 5*v + 4*c[k] - d[k]) + t * (3*v - a[k] - 3*c[k] + d[k]))));
  };
}

// Colour each part of the circuit by local speed, independent of any lead
// built up elsewhere. Both dots use the player's elapsed time.
function paceMap(at, a, b) {
  const points = a.trace.map((_, i) => at(i * a.ds));
  const strokes = { you: '', them: '', tie: '' };
  points.forEach((p, i) => {
    const diff = a.trace[i] - b.trace[i];
    const key = diff > 0 ? 'you' : diff < 0 ? 'them' : 'tie';
    strokes[key] += `M${point(p)}L${point(points[(i + 1) % points.length])}`;
  });
  return `<svg class="tc-map" viewBox="${bounds(points, 85)}" role="img" aria-label="Faster car around the circuit">
    <g fill="none" stroke-linecap="round" class="tc-road">${Object.entries(strokes).map(([key, d]) =>
      `<path class="tc-${key}" d="${d}"/>`).join('')}</g>
    <circle class="tc-target" r="63" fill="#060f1d" stroke="var(--them)" stroke-width="18"/>
    <circle class="tc-player" r="37" fill="var(--you)" stroke="white" stroke-width="13"/></svg>`;
}

// Look ahead to the corner exit, rotated to run left to right. Widen the road in
// this diagram to keep small differences visible, especially on phones.
const behind = 120, ahead = 200;
function closeUp(at, metres, a, b) {
  const from = metres - behind, to = metres + ahead;
  const start = at(from), finish = at(to);
  const angle = Math.atan2(finish[1] - start[1], finish[0] - start[0]);
  const xy = (m, offset = 0) => {
    const [x,y] = at(m), [u,v] = at(m - 1), [w,z] = at(m + 1);
    const dir = Math.atan2(z - v, w - u);
    const dx = x - start[0] - Math.sin(dir) * offset * 2;
    const dy = y - start[1] + Math.cos(dir) * offset * 2;
    return [dx * Math.cos(angle) + dy * Math.sin(angle), dy * Math.cos(angle) - dx * Math.sin(angle)];
  };
  const indices = Array.from({ length: 1 + (to - from) / 4 }, (_, i) => from + i * 4);
  const road = indices.map(m => xy(m));
  const line = (p, who) => {
    const path = m => point(xy(m, p.line(m)));
    const brakes = p.brakes.map(i => i * p.ds).filter(m => m >= from && m <= to);
    // Put braking markers on opposite verges so coincident points and
    // a car sitting on its own brake point are still distinguishable.
    const edge = who === 'you' ? -WIDTH / 2 : WIDTH / 2;
    const marker = m => `<path d="M${path(m)}L${point(xy(m, edge))}" stroke-width="1.8"/>
      <rect x="-4" y="-4" width="8" height="8" transform="translate(${point(xy(m, edge))})" fill="currentColor" stroke="#09101b"/>`;
    return `<g class="tc-${who}">
      <path class="tc-trajectory" d="M${indices.map(path).join('L')}"/>
      ${brakes.map(marker).join('')}
      <circle transform="translate(${path(metres)})" r="${who === 'you' ? 3.6 : 6.6}" stroke-width="1.8"/></g>`;
  };
  const d = `M${road.map(point).join('L')}`;
  return `<svg class="tc-zoom" viewBox="${bounds(road, 18)}" role="img" aria-label="Modelled racing lines, driving from left to right. Squares mark estimated braking.">
    <g fill="none" stroke-linejoin="round">
      <path d="${d}" stroke="#72829b" stroke-width="30"/>
      <path d="${d}" stroke="#273344" stroke-width="30" stroke-dasharray="6 7"/>
      <path class="tc-centre" d="${d}" stroke="#121a28" stroke-width="26"/>
      ${line(a,'you')}${line(b,'them')}</g></svg>`;
}

function graph(key, title, units, series) {
  const gap = key === 'gap';
  const all = series.flat();
  const decimals = gap ? 2 : 0;
  const step = gap ? .01 : key === 'speed' ? 10 : 5;
  const top = Math.max(step, Math.ceil(Math.max(...all) / step) * step);
  const base = Math.min(key === 'speed' ? top - step : -step, Math.floor(Math.min(...all) / step) * step);
  const y = v => 4 + 92 * (top - v) / (top - base);
  const grid = [4,50,96].map(h => `M0 ${h}H400`).join('');
  const line = values => values.map((v,i) => point([400 * i / (values.length - 1), y(v)])).join('L');
  const zero = y(0);
  const curves = gap ? `<defs><linearGradient id="tc-loss" x1="0" y1="0" x2="0" y2="100" gradientUnits="userSpaceOnUse">
      <stop offset="${zero}%" stop-color="var(--bad)"/><stop offset="${zero}%" stop-color="var(--good)"/></linearGradient></defs>
      <path d="M0 ${zero}L${line(series[0])}L400 ${zero}Z" fill="url(#tc-loss)" opacity=".27"/>
      <path class="tc-curve" d="M${line(series[0])}" stroke="white"/>
    ` : series.map((values,i) => `<path class="tc-curve tc-${i ? 'them' : 'you'}" d="M${line(values)}"/>`).join('');
  return `<div class="tc-chart" data-key="${key}">
    <div class="tc-heading"><span>${title} <small>${units}</small></span><strong class="num"></strong></div>
    <div class="tc-axis num"><span>${top.toFixed(decimals)}</span><span>${base.toFixed(decimals)}</span></div>
    <svg viewBox="0 0 400 100" preserveAspectRatio="none" role="img" aria-label="${title} in ${units} over the lap">
      <rect class="tc-zone" width="133.333" height="100" fill="#8ba8dc" opacity=".065"/>
      <path d="${grid}" fill="none" stroke="#283241"/>
      <path d="M133.33 0V100M266.67 0V100" stroke-dasharray="3 4" stroke="#596578"/>
      ${base < 0 ? `<path d="M0 ${zero}H400" stroke="#8591a5" stroke-dasharray="2 2"/>` : ''}
      ${curves}
      <path class="tc-marker ${gap ? 'cursor' : ''}" d="M0 0V100" stroke="#fff"/>
    </svg>
    <div class="tc-ticks"><span>S1</span><span>S2</span><span>S3</span></div>
  </div>`;
}

function nearbyBrake(profile, i) {
  const closest = profile.brakes.reduce((pick, j) => Math.abs(j - i) < Math.abs(pick - i) ? j : pick, Infinity);
  return Math.abs(closest - i) * profile.ds <= 120 ? closest : null;
}

function insight(a, b, section, sector) {
  const { start, end, focus, loss } = section;
  const difference = a.trace[focus] - b.trace[focus];
  const brake = nearbyBrake(a, focus), other = nearbyBrake(b, focus);
  const where = `S${sector + 1} · ${Math.round(start * a.ds)}–${Math.round(end * a.ds)} m`;
  const message = Math.abs(loss) < .0005 ? 'Level' : loss < 0 ? `${(-loss).toFixed(3)} s gained` : `${loss.toFixed(3)} s lost`;
  const lead = `<div><strong class="${result(loss)}">${message}</strong><span>${where}</span></div>`;
  if (Math.abs(loss) < .0005) return lead + 'Check the next braking zone for a difference.';
  if (loss < 0) return lead + 'Keep this advantage when testing setup changes.';
  if (brake !== null && other !== null && brake < other && (other - brake) * a.ds <= 120) {
    return lead + `You brake about ${Math.round((other - brake) * a.ds)} m earlier. Check brake bias.`;
  }
  if (difference >= 0) return lead + 'Compare your corner entry and exit speeds.';
  const check = a.trace[focus] > .9 * Math.max(...a.trace) ? 'Check drag and gearing.'
    : a.accel[focus] > 3 ? 'Check exit traction.' : 'Check grip and wing balance.';
  return lead + `${-difference} km/h slower at ${Math.round(focus * a.ds)} m. ${check}`;
}

export function showComparison(target, round, mine, rivals, previous) {
  const { track } = round;
  const { length } = track;
  const at = circuit(track);
  const n = mine.trace.length;
  const profile = lap => {
    const p = analyse(lap, length);
    p.line = racingLine(track, p);
    return p;
  };
  const a = profile(mine);
  const panel = document.createElement('section');
  panel.className = 'comparison';
  panel.dataset.view = 'map';
  panel.innerHTML = `<div class="tc-pick">
      <label for="tc-rival">Compare<span> with</span></label><select id="tc-rival" aria-label="Compare with"></select>
    </div>
    <div class="tc-timing">
      <div class="tc-totals num"></div>
      <div class="splits num" role="group" aria-label="Sector times and your time lost or gained in seconds"></div>
    </div>
    <div class="tc-track">
      <div class="tc-views" role="group" aria-label="Telemetry view">
        <button type="button" data-view="map" aria-pressed="true" aria-label="Pace map"><span>Pace </span>Map</button>
        <button type="button" data-view="lines" aria-pressed="false" aria-label="Racing lines"><span>Racing </span>Lines</button>
        <button type="button" data-view="gap" aria-pressed="false">Gap</button>
        <button type="button" data-view="speed" aria-pressed="false">Speed</button>
        <button type="button" data-view="accel" aria-pressed="false" aria-label="Acceleration">Accel</button>
      </div>
      <div class="tc-diagram"></div>
      <p class="tc-caption small"></p>
    </div>
    <div class="tc-navigate">
      <div class="tc-sections" aria-hidden="true"></div>
      <label for="tc-seek"><output for="tc-seek" class="num"></output></label>
      <input id="tc-seek" type="range" min="0" max="${n}" value="0" aria-label="Lap distance">
      <div class="tc-jumps">
        <button type="button" class="tc-back" aria-label="Previous braking zone">←</button>
        <button type="button" class="braking" aria-label="Next braking zone">Next brake →</button>
        <button type="button" class="tc-focus">Biggest loss</button>
      </div>
    </div>
    <div class="readout num"></div>
    <div class="tc-charts"><div class="tc-gap"></div><div class="tc-speed"></div><div class="tc-accel"></div></div>
    <div class="coach small"></div>
    <details class="tc-note small muted"><summary>Reading the telemetry</summary>
      <p>Tap the map or road, drag a graph or use the slider to compare at the same distance. Positive gaps mean you’re behind. The coloured strip shows who won each of 24 sections.</p>
      <p>Choose a sector to inspect its biggest loss. Speed samples every ${Math.round(a.ds)} m give estimates of acceleration and braking. Racing lines are modelled from those samples. Steering positions aren’t recorded.</p>
    </details>`;
  const q = selector => panel.querySelector(selector);
  const picker = q('select'), range = q('input');
  const views = q('.tc-views').querySelectorAll('button');
  const current = benchmark(mine, rivals);
  if (previous?.trace && previous?.sectors) rivals = [...rivals, previous];
  for (const [i, r] of rivals.entries()) {
    const name = r === previous ? 'Previous best' : `AI · ${r.team}`;
    picker.add(new Option(`${name} · ${lapTime(r.score)}`, i));
  }
  picker.selectedIndex = current;
  let b, gaps, sections, lossSector, pace;
  let browsing = false, zoomed = false;
  function renderMap() {
    const i = Number(range.value), metres = i * a.ds;
    const diagram = q('.tc-diagram');
    if (zoomed) {
      const you = nearbyBrake(a, i), them = nearbyBrake(b, i);
      let note = 'Squares mark brake points';
      if (you !== null && them !== null && Math.abs(you - them) * a.ds <= 120) {
        note = you === them ? 'Both brake at the same sample'
          : `You brake about ${Math.round(Math.abs(you - them) * a.ds)} m ${you < them ? 'earlier' : 'later'}`;
      }
      diagram.innerHTML = `<span class="tc-annotation">${note}</span>` + closeUp(at, metres, a, b);
    }
    else {
      if (!q('.tc-map')) diagram.innerHTML = pace;
      const other = b.clock.distance(a.clock.time(metres));
      q('.tc-player').setAttribute('transform', `translate(${point(at(metres))})`);
      q('.tc-target').setAttribute('transform', `translate(${point(at(other))})`);
    }
    const index = Math.min(23, Math.floor(i * 24 / n));
    for (const [j, cell] of q('.tc-sections').querySelectorAll('i').entries()) {
      cell.classList.toggle('active', j === index);
    }
    q('.tc-caption').textContent = zoomed
      ? 'Lines modelled from speed · Road width ×2'
      : 'Colour shows the faster car · Dots at equal time';
  }

  function scrub() {
    const i = Number(range.value), sample = i % n;
    const metres = i * a.ds;
    const time = a.clock.time(metres), other = b.clock.time(metres);
    const sector = Math.min(2, Math.floor(3 * i / n));
    for (const [index, cell] of q('.splits').querySelectorAll('button').entries()) {
      cell.setAttribute('aria-pressed', index === sector);
    }
    for (const mark of panel.querySelectorAll('.tc-marker')) mark.setAttribute('transform', `translate(${400*i/n} 0)`);
    for (const zone of panel.querySelectorAll('.tc-zone')) zone.setAttribute('x', 400 * sector / 3);
    const corner = track.corners.findIndex(c => c * length >= metres - 30 && c * length <= metres + 200);
    const distance = `S${sector + 1} · ${corner >= 0 ? 'T' + (corner + 1) + ' · ' : ''}${Math.round(metres)} / ${length} m`;
    q('output').textContent = distance;
    range.setAttribute('aria-valuetext', `${distance}, gap ${signed(gaps[i])} seconds`);
    const speed = [a.trace[sample], b.trace[sample]];
    const accel = [signed(a.accel[sample], 1), signed(b.accel[sample], 1)];
    const brake = p => {
      const index = nearbyBrake(p, i);
      return index === null ? '—' : `${Math.round(index * p.ds)} m`;
    };
    const metric = (title, values) => `<div><span>${title}</span><b class="tc-you">${values[0]}</b><b class="tc-them">${values[1]}</b></div>`;
    q('.readout').innerHTML = `<div><span>Gap · s${delta(gaps[i])}</span><small>${Math.abs(gaps[i]) < .0005 ? 'Level' : gaps[i] > 0 ? 'Behind' : 'Ahead'}</small></div>
      ${metric('km/h', speed)}${metric('m/s²', accel)}
      ${metric('Time · s', [time.toFixed(3), other.toFixed(3)])}
      ${metric('Brake point', [brake(a),brake(b)])}`;
    q('.tc-gap strong').innerHTML = delta(gaps[i]);
    const pair = v => `<span class="tc-you">${v[0]}</span> / <span class="tc-them">${v[1]}</span>`;
    q('.tc-speed strong').innerHTML = pair(speed);
    q('.tc-accel strong').innerHTML = pair(accel);
    q('.coach').innerHTML = insight(a, b, sections[Math.min(23, Math.floor(i * 24 / n))], sector);
    renderMap();
  }

  function jump(sector) {
    const area = sections.slice(sector * 8, sector * 8 + 8).reduce((x,y) => x.loss >= y.loss ? x : y);
    range.value = area.focus;
    scrub();
  }
  function update() {
    const rival = rivals[picker.value];
    const rivalLabel = rival === previous ? 'Best' : 'Rival';
    b = profile(rival);
    ({ gaps, sections } = compareLaps(a, b));
    const splits = mine.sectors.map((t, i) => t - rival.sectors[i]);
    lossSector = splits.indexOf(Math.max(...splits));
    q('.tc-focus').textContent = splits[lossSector] > .0005 ? 'Biggest loss' : 'Closest split';
    const total = (lap, who, label) => `<div class="tc-${who}">
      <div><b>${label}</b><strong>${lapTime(lap.score)}</strong></div>
      <span>Top ${Math.max(...lap.trace)} · Avg ${Math.round(3.6 * length / lap.score)} km/h</span></div>`;
    q('.tc-totals').innerHTML = total(mine, 'you', 'You') + total(rival,'them',rivalLabel);
    const split = (label, yours, theirs) => `<span>${label}</span>
      <span class="tc-you">${yours.toFixed(3)}</span><span class="tc-them">${theirs.toFixed(3)}</span>${delta(yours - theirs)}`;
    q('.splits').innerHTML = splits.map((_, i) =>
      `<button type="button" value="${i}">${split('S'+(i+1), mine.sectors[i], rival.sectors[i])}</button>`).join('') +
      `<div>${split('Lap · s', mine.score, rival.score)}</div>`;
    pace = paceMap(at,a,b);
    q('.tc-diagram').replaceChildren();
    q('.tc-sections').innerHTML = sections.map(s => `<i class="tc-${Math.abs(s.loss) < .0005 ? 'tie' : s.loss < 0 ? 'you' : 'them'}"></i>`).join('');
    const loop = data => [...data, data[0]];
    q('.tc-gap').innerHTML = graph('gap', 'Time gap', 's', [gaps]);
    q('.tc-speed').innerHTML = graph('speed', 'Speed', 'km/h', [loop(a.trace), loop(b.trace)]);
    q('.tc-accel').innerHTML = graph('accel', 'Acceleration', 'm/s²', [loop(a.accel), loop(b.accel)]);
    if (browsing) scrub();
    else jump(lossSector);
  }

  // On first opening the close-up, show a corner instead of a potentially
  // empty straight. Never move a distance the player has chosen.
  views.forEach((button, index) => button.onclick = () => {
    panel.dataset.view = button.dataset.view;
    zoomed = index === 1;
    views.forEach((node, j) => node.setAttribute('aria-pressed', index === j));
    if (zoomed && !browsing && a.brakes.length) {
      const i = Number(range.value);
      range.value = a.brakes.reduce((x, y) => Math.abs(x - i) < Math.abs(y - i) ? x : y);
      browsing = true;
      scrub();
    } else renderMap();
  });
  q('.tc-diagram').onclick = e => {
    const svg = q('.tc-diagram svg');
    if (!svg) return;
    const { x, y } = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
    const road = q('.tc-centre');
    const m = Number(range.value) * a.ds;
    const roadLength = road?.getTotalLength();
    let best = Infinity;
    for (let i = 0; i <= n; i++) {
      const s = i * a.ds;
      if (road && (s < m - behind || s > m + ahead)) continue;
      const p = road?.getPointAtLength((s - m + behind) / (behind + ahead) * roadLength);
      const [u, v] = p ? [p.x, p.y] : at(s);
      const d = Math.hypot(u - x, v - y);
      if (d < best) { best = d; range.value = i; }
    }
    browsing = true;
    scrub();
  };
  q('.tc-sections').onclick = e => {
    const i = Array.from(e.currentTarget.children).indexOf(e.target);
    if (i < 0) return;
    range.value = sections[i].focus;
    browsing = true;
    scrub();
  };
  q('.splits').onclick = e => {
    const button = e.target.closest('button');
    if (button) { browsing = true; jump(Number(button.value)); }
  };
  q('.tc-focus').onclick = () => { browsing = true; jump(lossSector); };
  picker.onchange = update;
  range.oninput = () => { browsing = true; scrub(); };
  const seek = (e, start) => {
    const svg = e.target.closest('.tc-chart svg');
    if (!svg || !e.isPrimary || (!start && !svg.hasPointerCapture(e.pointerId))) return;
    if (start) svg.setPointerCapture(e.pointerId);
    const box = svg.getBoundingClientRect();
    range.value = Math.round(n * clamp((e.clientX - box.left) / box.width, 0, 1));
    browsing = true;
    scrub();
  };
  panel.onpointerdown = e => seek(e, true);
  panel.onpointermove = e => seek(e, false);
  const move = forward => {
    browsing = true;
    const i = Number(range.value);
    range.value = forward ? a.brakes.find(j => j > i) ?? a.brakes[0] : a.brakes.findLast(j => j < i) ?? a.brakes.at(-1);
    scrub();
  };
  q('.braking').disabled = q('.tc-back').disabled = !a.brakes.length;
  q('.braking').onclick = () => move(true);
  q('.tc-back').onclick = () => move(false);
  update();
  target.replaceWith(panel);
}
