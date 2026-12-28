import { lapClock } from './scene/circuit.js';
import { telemetry, trackMap } from './graphics.js';

// The simulation samples speed at regular distances. Derive mean longitudinal
// acceleration for each interval and mark the onset of sustained braking.
export function analyse({ trace, score }, length) {
  const ds = length / trace.length;
  const accel = trace.map((v, i) => {
    const next = trace[(i + 1) % trace.length];
    return (next ** 2 - v ** 2) / (2 * ds * 3.6 ** 2);
  });
  const brakes = [];
  accel.forEach((a, i) => {
    if (a < -3 && accel[(i + 1) % accel.length] < -3 && accel.at(i - 1) >= -3) brakes.push(i);
  });
  const clock = lapClock(trace, length, score);
  return { ds, accel, brakes, clock };
}

const signed = (v, digits = 3) => (v > 0 ? '+' : '') + v.toFixed(digits);
const delta = v => `<b class="${v > 0 ? 'slow' : 'good'}">${signed(v)}</b>`;

export function showComparison(target, round, mine, rivals) {
  const { path, length } = round.track;
  const a = analyse(mine, length);
  const panel = document.createElement('section');
  panel.className = 'comparison';
  panel.innerHTML = `<label>AI rival<select></select></label>
    <div class="splits num"></div>
    <div class="trace-panel">
      ${trackMap(round, '#ff5a36', null, true)}
      <div class="speed-plot"></div>
    </div>
    <label class="small"><span class="row"><b>Lap distance</b><output></output></span>
      <input type="range" min="0" max="${mine.trace.length - 1}" value="${a.brakes[0] ?? 0}" aria-label="Lap distance">
    </label>
    <div class="readout num"></div>
    <button type="button">Next braking zone</button>
    <p class="small muted">Scrub to compare speed and acceleration at the same distance. The map shows both cars at the same instant on the shared racing line. Braking points are estimated every ${Math.round(a.ds)} m.</p>`;
  target.replaceWith(panel);
  const q = selector => panel.querySelector(selector);
  const picker = q('select');
  for (const [i, rival] of rivals.entries()) picker.add(new Option(`P${i + 1} · ${rival.team} · ${rival.score.toFixed(3)} s`, i));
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
    const metres = i * a.ds;
    const time = a.clock.time(metres);
    const rival = rivals[picker.value];
    position(you, metres);
    position(them, b.clock.distance(time));
    q('.cursor').setAttribute('transform', `translate(${320 * i / Number(range.max)} 0)`);
    const point = profile => {
      if (!profile.brakes.length) return '—';
      const nearest = profile.brakes.reduce((best, n) => Math.abs(n - i) < Math.abs(best - i) ? n : best);
      return `${Math.round(profile.ds * nearest)} m`;
    };
    const at = `${Math.round(metres)} m · ${time.toFixed(2)} s`;
    q('output').textContent = at;
    range.setAttribute('aria-valuetext', at);
    q('.readout').innerHTML = `<span></span><b>You</b><b>Rival</b>
      <span>Speed · km/h</span><b>${mine.trace[i]}</b><b>${rival.trace[i]}</b>
      <span>Accel · m/s²</span><b>${signed(a.accel[i], 1)}</b><b>${signed(b.accel[i], 1)}</b>
      <span>Nearest brake</span><b>${point(a)}</b><b>${point(b)}</b>`;
  }
  function update() {
    const rival = rivals[picker.value];
    b = analyse(rival, length);
    q('.splits').innerHTML = [...mine.sectors, mine.score].map((t, i) =>
      `<div>${i < 3 ? 'S' + (i + 1) : 'Lap'}${delta(t - (rival.sectors[i] ?? rival.score))}</div>`).join('');
    q('.speed-plot').innerHTML = telemetry({ trace: mine.trace }, rival.trace, true);
    scrub();
  }
  picker.onchange = update;
  range.oninput = scrub;
  q('button').hidden = !a.brakes.length;
  q('button').onclick = () => {
    range.value = a.brakes.find(n => n > Number(range.value)) ?? a.brakes[0];
    scrub();
  };
  update();
}
