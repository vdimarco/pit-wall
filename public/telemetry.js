import { lapClock } from './scene/circuit.js';
import { telemetry, trackMap } from './graphics.js';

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
  if (!sectors) return { ds, accel, brakes, clock: raw };
  const measured = [0, sectors[0], sectors[0] + sectors[1], score];
  const sampled = measured.map((_, i) => raw.time(length * i / 3));
  const convert = (t, from, to) => {
    const i = t < from[1] ? 0 : t < from[2] ? 1 : 2;
    const fraction = (t - from[i]) / (from[i + 1] - from[i]);
    return to[i] + fraction * (to[i + 1] - to[i]);
  };
  return { ds, accel, brakes, clock: {
    time: m => convert(raw.time(m), sampled, measured),
    distance: t => raw.distance(convert(t, measured, sampled)),
  } };
}

const signed = (v, digits = 3) => (v > 0 ? '+' : '') + v.toFixed(digits);
const delta = v => `<b class="${v > 0 ? 'slow' : 'good'}">${signed(v)}</b>`;

// A reachable time gives the driver a concrete goal. A leader can defend against P2.
export function benchmark(mine, rivals) {
  return Math.max(0, rivals.findLastIndex(r => r.score < mine.score));
}

export function showComparison(target, round, mine, rivals, previous) {
  const { path, length } = round.track;
  const a = analyse(mine, length);
  const panel = document.createElement('section');
  panel.className = 'comparison';
  panel.innerHTML = `<label><span class="row"><b>Compare with</b><span class="num">Your lap · ${mine.score.toFixed(3)} s</span></span><select></select></label>
    <div class="splits num" role="group" aria-label="Time lost or gained in seconds"></div>
    <p class="coach small"></p>
    <div class="trace-panel">
      ${trackMap(round, '#ff5a36', null, true)}
      <div class="speed-plot"></div>
    </div>
    <label class="small"><span class="row"><b>Lap distance</b><output></output></span>
      <input type="range" min="0" max="${mine.trace.length}" value="${a.brakes[0] ?? 0}" aria-label="Lap distance">
    </label>
    <div class="readout num"></div>
    <button class="braking" type="button">Next braking zone</button>
    <p class="small muted">Scrub to compare speed and acceleration at the same distance. The map shows both cars at the same instant on the shared racing line. Braking points are estimated every ${Math.round(a.ds)} m.</p>`;
  target.replaceWith(panel);
  const q = selector => panel.querySelector(selector);
  const picker = q('select');
  for (const [i, rival] of rivals.entries()) picker.add(new Option(`AI · ${rival.team} · ${rival.score.toFixed(3)} s`, i));
  picker.selectedIndex = benchmark(mine, rivals);
  if (previous?.trace && previous?.sectors) {
    picker.add(new Option(`Previous best · ${previous.score.toFixed(3)} s`, rivals.length));
    rivals = [...rivals, previous];
  }
  const range = q('input');
  const them = q('.map .rival'), you = q('.map .you');
  const position = (marker, metres) => {
    const j = metres / length * path.length;
    const i = Math.floor(j);
    const xy = path[i % path.length].map((p, k) => p + (path[(i + 1) % path.length][k] - p) * (j - i));
    marker.setAttribute('transform', `translate(${xy.join(' ')})`);
  };
  let b;
  function scrub() {
    const i = Number(range.value);
    const sample = i % mine.trace.length;
    const metres = i * a.ds;
    const time = a.clock.time(metres);
    const rival = rivals[picker.value];
    position(you, metres);
    position(them, b.clock.distance(time));
    q('.cursor').setAttribute('transform', `translate(${320 * i / Number(range.max)} 0)`);
    const rivalTime = b.clock.time(metres);
    for (const [index, cell] of q('.splits').querySelectorAll('button').entries()) {
      cell.setAttribute('aria-pressed', index === Math.min(2, Math.floor(3 * i / mine.trace.length)));
    }
    // Match the same approach, not a braking zone on the other side of a straight.
    const brakeAt = profile => {
      const closest = profile.brakes.reduce((n, j) => Math.abs(j - i) < Math.abs(n - i) ? j : n, Infinity);
      return Math.abs(closest - i) * profile.ds <= 120 ? Math.round(closest * profile.ds) + ' m' : '—';
    };
    const at = `${Math.round(metres)} m · ${time.toFixed(2)} s`;
    q('output').textContent = at;
    range.setAttribute('aria-valuetext', at);
    q('.readout').innerHTML = `<span>Gap ${delta(time - rivalTime)} s</span><b>You</b><b>${rival === previous ? 'Best' : 'Rival'}</b>
      <span>Speed · km/h</span><b>${mine.trace[sample]}</b><b>${rival.trace[sample]}</b>
      <span>Accel · m/s²</span><b>${signed(a.accel[sample], 1)}</b><b>${signed(b.accel[sample], 1)}</b>
      <span>Time · s</span><b>${time.toFixed(3)}</b><b>${rivalTime.toFixed(3)}</b>
      <span>Brake point</span><b>${brakeAt(a)}</b><b>${brakeAt(b)}</b>`;
  }
  function update() {
    const rival = rivals[picker.value];
    b = analyse(rival, length);
    const diffs = mine.sectors.map((t, i) => t - rival.sectors[i]);
    const loss = Math.max(...diffs);
    const sector = diffs.indexOf(loss);
    q('.splits').innerHTML = diffs.map((d, i) =>
      `<button type="button" value="${i}">S${i + 1}${delta(d)}</button>`).join('') +
      `<div>Lap${delta(mine.score - rival.score)}</div>`;
    q('.coach').textContent = loss > .0005 ? `Biggest loss in S${sector + 1} · ${loss.toFixed(3)} s. Tap a sector to inspect.`
      : 'On pace in every sector. Tap a sector to inspect.';
    q('.speed-plot').innerHTML = telemetry({ trace: [...mine.trace, mine.trace[0]] }, [...rival.trace, rival.trace[0]], true);
    if (!browsing) jump(sector);
    else scrub();
  }
  // Keep the cursor steady when comparing different opponents at one corner.
  let browsing = false;
  function jump(sector) {
    const start = sector * mine.trace.length / 3;
    range.value = a.brakes.find(n => n >= start && n < start + mine.trace.length / 3) ?? start;
    scrub();
  }
  q('.splits').onclick = e => {
    const button = e.target.closest('button');
    if (button) { browsing = true; jump(Number(button.value)); }
  };
  picker.onchange = update;
  range.oninput = () => { browsing = true; scrub(); };
  q('.braking').hidden = !a.brakes.length;
  q('.braking').onclick = () => {
    browsing = true;
    range.value = a.brakes.find(n => n > Number(range.value)) ?? a.brakes[0];
    scrub();
  };
  update();
}
