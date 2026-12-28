// A private race against the AI. The server evaluates the ordered lap calls.
// The next call stays editable while we animate the lap already under way.
import { clock } from './scene/replay.js';
import { podium } from './graphics.js';
import { engineRisk } from './risk.js';

const esc = (v) => String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const sky = ['Dry', 'Light rain', 'Heavy rain'];
const modes = { save: 'Save', normal: 'Normal', push: 'Push' };
const signed = n => (n > 0 ? '+' : '') + n;
const pct = n => Math.round(n * 100) + '%';
const time = t => clock(t, true);
const split = t => `+${t.toFixed(2)}`;
const tyre = t => `<i class="rc-ring" style="border-color:${esc(t.color)}" title="${esc(t.name)}"></i>`;

function order(data, tyres, final = false, fitted) {
  const grid = !data.history.length;
  return `<ol class="rc-order num" aria-label="${grid ? 'Starting grid' : 'Running order'}">${data.order.map((r, i) => `
    <li ${r.you ? 'aria-current="true"' : ''} style="--team:${esc(r.color)}">
      <span>${i + 1}</span><b>${esc(r.team)}</b>
      ${final ? `<span>${r.stops} stop${r.stops === 1 ? '' : 's'}</span>` : ''}
      ${tyre(tyres[r.you && fitted ? fitted : r.compound])}
      <strong>${grid ? (r.you ? 'You' : '') : i ? split(r.gap) : final ? time(r.total) : 'Leader'}</strong>
    </li>`).join('')}</ol>`;
}

function circuit(track, data) {
  const path = track.path;
  const d = `M${path.join('L')}Z`;
  const line = (stroke, width, attrs = '') => `<path d="${d}" stroke="${stroke}" stroke-width="${width}" ${attrs}/>`;
  const [x, y] = path[0];
  const angle = Math.atan2(path[1][1] - y, path[1][0] - x) * 180 / Math.PI;
  const dots = [...data.order].sort((a, b) => Number(a.you) - Number(b.you))
    .map(r => `<circle data-car="${r.grid}" r="${r.you ? 3.1 : 1.9}" fill="${esc(r.color)}"
      stroke="${r.you ? '#fff' : '#080b10'}" stroke-width="${r.you ? 1.1 : .55}"/>`).join('');
  return `<svg class="rc-map" viewBox="-4 -4 108 108" role="img" aria-label="${esc(track.name)}. Your car has a white ring.">
    <g fill="none" stroke-linejoin="round" stroke-linecap="round">
      ${line('#070a10', 9)}${line('#718193', 6.5)}${line('#28303b', 5.5)}
      ${line('#8f9db3', .45, 'stroke-dasharray="1.3 1.8"')}
      ${line('var(--accent)', 1.55, 'pathLength="1" stroke-dasharray="1" stroke-dashoffset="1" data-path')}
    </g>
    <g transform="translate(${x} ${y}) rotate(${angle})">
      <rect x="-1" y="-4" width="2" height="8" fill="#070a10"/>
      <path d="M-.5 -4V4M.5 -3V4" stroke="#fff" stroke-dasharray="1 1"/>
    </g>${dots}</svg>`;
}

// Lap crossings and gaps are exact. Map positions interpolate between them.
function animateMap(root, path, start, end = start) {
  const trail = root.querySelector('[data-path]');
  const lead = (data, grid) => {
    const i = data.order.findIndex(r => r.grid === grid);
    const delta = data.position - i - 1;
    if (!data.history.length) return delta * .014;
    const last = data.history.at(-1);
    return (last.gap - data.order[i].gap) / last.time;
  };
  const cars = [...root.querySelectorAll('[data-car]')].map(dot => {
    const grid = Number(dot.dataset.car);
    return { dot, a: lead(start, grid), b: lead(end, grid) };
  });
  return f => {
    trail.setAttribute('stroke-dashoffset', 1 - f);
    for (const { dot, a, b } of cars) {
      const t = ((f + a + (b - a) * f) % 1 + 1) % 1 * path.length;
      const i = Math.floor(t), v = t - i;
      const p = path[i % path.length], q = path[(i + 1) % path.length];
      dot.setAttribute('cx', p[0] + (q[0] - p[0]) * v);
      dot.setAttribute('cy', p[1] + (q[1] - p[1]) * v);
    }
  };
}

function radio(race, current, tyres) {
  const last = race.history.at(-1);
  const f = race.forecast;
  if (!last && !current) return `Call your own stops. ${pct(f.chance)} chance of ${sky[f.rain].toLowerCase()} on laps ${f.from}–${f.until}.`;
  if (current?.pit) return `Box confirmed. ${tyres[current.compound].name} tyres fitted. Stop cost ${current.pit.toFixed(1)}s.`;
  if (!last) return 'Set the next lap’s orders before the line.';
  if (last.events.length) return last.events.join('. ');
  if (current?.lap === race.laps) return 'Final lap. Bring it home.';
  if (race.next.neutral) return 'Safety car. Save engine power while the field runs at a common pace.';
  if (last.hot) return 'Running hot. Save mode reduces engine heat and the risk of losing power.';
  const gain = (race.history.at(-2)?.position ?? race.grid) - race.position;
  const gap = race.position > 1 ? last.gap - race.order[race.position - 2].gap : race.order[1].gap;
  const change = gain ? `${Math.abs(gain)} place${Math.abs(gain) === 1 ? '' : 's'} ${gain > 0 ? 'gained' : 'lost'}. ` : '';
  return change + (race.position > 1 ? `P${race.position - 1} is ${gap.toFixed(2)}s ahead.` : `You're leading by ${gap.toFixed(2)}s.`);
}

function resultView(data, tyres) {
  const { history, position, grid } = data;
  const me = data.order.find(r => r.you);
  const fastest = history.reduce((best, r) => r.time < best.time ? r : best);
  const delta = grid - position;
  return `<section class="rc-result">
    <div class="rc-finish">
      <div class="rc-flag"></div><p class="rc-caption">Chequered flag</p>
      <h2 tabindex="-1">P${position}<small> / ${data.order.length}</small></h2>
      <p>${position === 1 ? 'Race winner' : split(me.gap) + 's to the winner'} · Started P${grid}</p>
      ${podium(data.order, r => r.gap ? split(r.gap) + " s" : time(r.total))}
      <div class="rc-summary num"><div>Race time<b>${time(me.total)}</b></div>
        <div>Best lap<b>${time(fastest.time)}</b></div>
        <div>Places<b class="${delta > 0 ? 'good' : delta < 0 ? 'slow' : ''}">${signed(delta)}</b></div></div>
      <div class="rc-actions"><button type="button" data-rc="again" class="primary">Try again</button><button type="button" data-rc="exit">Back to race</button></div>
    </div>
    <div><h3>Final classification</h3>${order(data, tyres, true)}
      <details class="rc-history"><summary>Lap history · ${history.length} laps</summary>
      ${history.map(r => `<div class="num"><span>L${r.lap}</span><b>P${r.position}</b><span>${tyre(tyres[r.you && fitted ? fitted : r.compound])} ${tyres[r.compound].name}</span><span>${modes[r.mode]}</span><b>${time(r.time)}</b></div>
        ${r.events.length ? `<p>${r.events.map(esc).join(' · ')}</p>` : ''}`).join('')}</details>
    </div>
  </section>`;
}

export function startCommand({ state, input, simulate, exit }) {
  const { track } = state.round;
  const { tyres, parts } = state.catalog;
  const crew = parts.crew.items.find(c => c.id === input.car.crew);
  const engine = parts.engine.items.find(c => c.id === input.car.engine);
  const startTyre = input.stints[0].compound;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.createElement('dialog');
  root.className = 'command';
  root.setAttribute('aria-label', 'Race command');
  root.innerHTML = `<div class="rc-shell">
    <div class="rc-head"><h1><span class="emblem"><i></i><i></i><i></i></span> Race command</h1>
      <span>${esc(track.name)}</span><b>Unscored</b><button type="button" data-rc="exit" aria-label="Exit race command">Exit</button></div>
    <div class="rc-body"></div>
  </div>`;
  const q = selector => root.querySelector(selector);
  const body = q('.rc-body');
  let race, active, calls, mode, pit, running, busy, error, notice;
  let fraction, lastTick, raf, draw;
  const speeds = [1, 2, 4, 8];
  let speed = 1;
  function close() {
    if (!root.isConnected) return;
    cancelAnimationFrame(raf);
    document.removeEventListener('visibilitychange', onVisibility);
    root.close();
    root.remove();
    exit();
  }
  function onVisibility() {
    if (document.hidden && running) pause();
  }
  function panel() {
    body.innerHTML = `<div class="rc-live">
      <div class="rc-strip num"></div>
      <div class="rc-track">
        <div class="rc-tower"></div>
        <div class="rc-visual">${circuit(track, race)}<div class="rc-flag-status"></div><div class="rc-clock num"></div></div>
        <div class="rc-progress"><i></i></div>
      </div>
      <div class="rc-console">
        <div class="rc-radio" role="status"></div>
        <div class="rc-tyres"></div>
        <div class="rc-orders">
          <div class="rc-title"><b></b><span></span></div>
          <div class="rc-modes" role="group" aria-label="Engine mode">${Object.entries(modes).map(([id, label]) =>
            `<button type="button" data-rc="mode" value="${id}">${label}</button>`).join('')}</div>
          <div class="rc-pit-title"></div>
          <div class="rc-pit" role="group" aria-label="Call a pit stop">
            ${Object.entries(tyres).map(([id, t]) => `<button type="button" data-rc="pit" value="${id}" aria-label="Box for ${esc(t.name)}">${tyre(t)}${esc(t.name)}</button>`).join('')}
          </div>
        </div>
        <div class="rc-transport">
          <button type="button" data-rc="play" class="primary"></button>
          <button type="button" data-rc="step" title="Complete this lap and pause">Next lap</button>
          <button type="button" data-rc="speed"></button>
        </div>
      </div>
    </div>`;
  }
  function selected() {
    // Each choice applies at the next start line, including a queued pit stop.
    const next = (active ?? race).next;
    const lap = next?.lap;
    const disabled = !lap || busy;
    const hot = lap && engineRisk(engine, input.setup.cooling, input.attack, mode, next.weather.temp).hot;
    if (!active && !race.history.length) q('.rc-tyres strong').textContent = modes[mode];
    q('.rc-title b').textContent = lap ? `Engine for lap ${lap}` : 'Final lap';
    q('.rc-title span').textContent = !lap ? '' : hot ? 'High engine heat' : mode === 'push' ? 'Faster · more heat' : mode === 'save' ? 'Slower · less heat' : 'Balanced';
    q('.rc-title span').classList.toggle('rc-hot', !!hot);
    for (const b of root.querySelectorAll('[data-rc=mode]')) {
      b.setAttribute('aria-pressed', b.value === mode);
      b.disabled = disabled;
    }
    const canPit = lap > 1;
    const cost = (next?.neutral ? 9 : 19) + crew.stop;
    q('.rc-pit-title').innerHTML = canPit
      ? `<b>${pit ? 'Box for ' + tyres[pit].name : 'Stay out'}</b><span>${pit ? 'Tap again to cancel' : `Pit for lap ${lap} · ~${cost.toFixed(1)}s`}</span>`
      : lap ? '<b>Opening stint</b><span>Pit calls open after the start</span>' : '<b>Bring it home</b><span>Pit lane closed</span>';
    for (const b of root.querySelectorAll('[data-rc=pit]')) {
      b.setAttribute('aria-pressed', b.value === pit);
      b.disabled = !canPit || busy;
    }
  }

  function render() {
    if (race.finished) {
      body.innerHTML = resultView(race, tyres);
      root.scrollTop = 0;
      q('.rc-finish h2').focus({ preventScroll: true });
      return;
    }
    const last = race.history.at(-1);
    const current = active?.history.at(-1);
    const { lap, neutral, weather } = race.next;
    const compound = current?.compound ?? last?.compound ?? startTyre;
    const rubber = tyres[compound];
    const wear = current?.pit ? 0 : last?.wear ?? 0;
    const condition = neutral ? 'Safety car' : !last && !current ? 'On the grid' : 'Green flag';
    const gap = last ? race.position === 1 ? 'Leader' : split(last.gap) : '–';
    q('.rc-strip').innerHTML = `<div>Lap<b>${lap}<small> / ${race.laps}</small></b></div>
      <div>Position<b>P${race.position}<small> / ${race.order.length}</small></b></div>
      <div>To leader<b>${gap}</b></div><div>Last lap<b>${last ? time(last.time) : '–'}</b></div>
      <div>${weather.temp} °C<b>${sky[weather.rain]}</b></div>`;
    q('.rc-flag-status').innerHTML = `<b class="${neutral ? 'slow' : 'good'}">${condition}</b><span>${running ? 'Racing' : busy ? 'Updating' : current || last ? 'Paused' : 'Ready'}</span>`;
    q('.rc-tower').innerHTML = order(race, tyres, false, compound);
    const update = radio(race, current, tyres);
    q('.rc-radio').innerHTML = `<b class="${error ? 'bad' : ''}">${error ? 'Race paused' : 'Team radio'}</b> ${esc(error || notice || update)}`;
    q('.rc-tyres').innerHTML = `<div>${tyre(rubber)}<b>${rubber.name}</b><span>${Math.round(wear)}% worn</span>
      <strong class="${last?.sick || last?.hot ? 'slow' : ''}">${last?.sick ? 'Power loss' : last?.hot ? 'Running hot' : modes[current?.mode ?? mode]} </strong></div>
      <div class="rc-wear"><i style="width:${wear}%;background:${rubber.color}"></i></div>`;
    selected();
    const play = q('[data-rc=play]');
    play.textContent = busy ? 'Updating…' : error ? 'Retry' : running ? 'Pause' : current || last ? 'Resume' : 'Start race';
    play.disabled = busy;
    q('[data-rc=step]').disabled = busy;
    const pace = q('[data-rc=speed]');
    pace.textContent = `${speed}×`;
    pace.setAttribute('aria-label', `Race speed ${speed}×. Tap to change`);
    const map = animateMap(root, track.path, race, active ?? race);
    const stopwatch = q('.rc-clock'), gauge = q('.rc-wear i'), worn = q('.rc-tyres span'), progress = q('.rc-progress i');
    if (calm.matches) map(0);
    draw = () => {
      if (!calm.matches) map(fraction);
      const elapsed = clock((current?.time ?? 0) * fraction);
      if (stopwatch.textContent !== elapsed) stopwatch.textContent = elapsed;
      const value = Math.round(wear + ((current?.wear ?? wear) - wear) * fraction);
      if (worn.textContent !== value + '% worn') {
        worn.textContent = value + '% worn';
        gauge.style.width = value + '%';
      }
      progress.style.width = pct(fraction);
    };
    draw();
  }

  function tick(now) {
    if (!running || !active) return;
    fraction = Math.min(1, fraction + Math.min(250, now - lastTick) * speed / 8000);
    lastTick = now;
    if (fraction === 1) return crossLine();
    draw();
    raf = requestAnimationFrame(tick);
  }
  function pause() {
    running = false;
    cancelAnimationFrame(raf);
    if (race && !race.finished) render();
  }
  function crossLine() {
    race = active;
    active = null;
    fraction = 0;
    const last = race.history.at(-1);
    notice = '';
    if (race.finished) running = false;
    else {
      const { weather, neutral } = race.next;
      if (weather.rain !== last.weather.rain) {
        const recommended = ['slicks', 'intermediates', 'wet tyres'][weather.rain];
        notice = `${sky[weather.rain]} now. Consider ${recommended} before resuming.`;
      } else if (neutral && !last.neutral) {
        notice = 'Safety car deployed. A stop costs about 10s less. Review your orders.';
      } else if (last.wear >= 80 && !pit && (race.history.at(-2)?.wear ?? 0) < 80) {
        notice = 'Tyres are nearly gone. Choose a fresh set or resume to stay out.';
      }
      if (notice) running = false;
    }
    if (running) beginLap();
    else render();
  }
  async function beginLap(step = false) {
    if (busy || race.finished) return;
    const focused = document.activeElement;
    error = '';
    if (!active) {
      busy = true;
      render();
      const call = { mode, ...(pit && { pit }) };
      try {
        const next = await simulate([...calls, call]);
        if (!root.isConnected) return;
        calls.push(call);
        active = next;
        pit = null;
        notice = '';
      } catch (e) {
        error = e.message;
        running = false;
      } finally { busy = false; }
    }
    if (!root.isConnected) return;
    if (step && active) crossLine();
    else render();
    if (focused?.isConnected && document.activeElement === document.body) focused.focus({ preventScroll: true });
    if (running && active) {
      lastTick = performance.now();
      raf = requestAnimationFrame(tick);
    }
  }

  async function reset() {
    running = false;
    busy = true;
    calls = [];
    race = null;
    mode = input.mode ?? 'normal';
    notice = error = '';
    pit = active = null;
    fraction = 0;
    body.innerHTML = '<p class="rc-loading" role="status">Forming the grid…</p>';
    try {
      race = await simulate([]);
      busy = false;
      if (!root.isConnected) return;
      panel();
      root.scrollTop = 0;
      render();
      q('[data-rc=play]').focus({ preventScroll: true });
    } catch (e) {
      busy = false;
      body.innerHTML = `<section class="rc-loading"><p role="alert">${esc(e.message)}</p><button type="button" data-rc="again">Try again</button></section>`;
    }
  }

  root.addEventListener('click', e => {
    const button = e.target.closest('[data-rc]');
    if (!button || button.disabled) return;
    const { rc } = button.dataset;
    if (rc === 'exit') return close();
    if (rc === 'again') return reset();
    if (busy || race.finished) return;
    if (rc === 'play') {
      if (running) return pause();
      running = true;
      beginLap();
    } else if (rc === 'step') {
      running = false;
      cancelAnimationFrame(raf);
      beginLap(true);
    } else if (rc === 'speed') {
      speed = speeds[(speeds.indexOf(speed) + 1) % speeds.length];
      render();
    } else if (rc === 'mode') {
      mode = button.value;
      selected();
    } else if (rc === 'pit') {
      pit = pit === button.value ? null : button.value;
      selected();
    }
  });
  root.addEventListener('cancel', e => { e.preventDefault(); close(); });
  document.addEventListener('visibilitychange', onVisibility);
  document.body.append(root);
  root.showModal();
  reset();
}
