// Only a completed race updates the local championship. Every server request
// is a deterministic, read-only evaluation of the orders issued so far.
import { careerEntry, recordCommand, projectTitle, RIVAL_BONUS } from './career.js';
import { commandCamera } from './stage.js';
import { engineAt, engineOff, racing } from './sound.js';
import { raceClock } from './scene/raceclock.js';
import { clock } from './scene/replay.js';
import { podium } from './graphics.js';
import { engineRisk } from './risk.js';

const esc = (v) => String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const sky = ['Dry', 'Light rain', 'Heavy rain'];
const modes = { save: 'Save', normal: 'Normal', push: 'Push' };
const paces = { protect: 'Protect', balanced: 'Balanced', attack: 'Attack' };
const advice = { protect: 'Less wear · slower', balanced: 'Steady tyre wear', attack: 'Faster · lock-up risk' };
const codes = { player: 'YOU', bot0: 'IRO', bot1: 'SAB', bot2: 'BLU', bot3: 'MAR',
  bot4: 'NFR', bot5: 'RED', bot6: 'HAL', bot7: 'COR', bot8: 'TIN' };
const cameras = { chase: 'Chase', pod: 'Onboard', map: 'Map' };
const signed = n => (n > 0 ? '+' : '') + n;
const pct = n => Math.round(n * 100) + '%';
const time = t => clock(t, true);
const split = t => `+${t.toFixed(2)}`;
const tyre = t => `<i class="rc-ring" style="border-color:${esc(t.color)}" title="${esc(t.name)}"></i>`;

function order(data, tyres, final = false, fitted, rival) {
  const grid = !data.history.length;
  return `<ol class="rc-order num" aria-label="${grid ? 'Starting grid' : 'Running order'}">${data.order.map((r, i) => `
    <li class="${r.id === rival ? 'rc-rival' : ''}" title="${esc([r.team, r.driver, r.style].filter(Boolean).join(' · '))}" ${r.you ? 'aria-current="true"' : ''} style="--team:${esc(r.color)}">
      <span>${i + 1}</span><b data-code="${codes[r.id]}">${esc(r.team)}</b>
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

function timing(root, track, start, entry, tyres, end) {
  const path = track.path;
  const trail = root.querySelector('[data-path]');
  const tower = root.querySelector('.rc-order');
  const position = root.querySelector('.rc-position');
  const gap = root.querySelector('.rc-gap');
  const title = root.querySelector('.rc-projection');
  const rival = root.querySelector('.rc-rival-place');
  const cars = new Map(start.order.map((r, i) => [r.grid, {
    team: r, row: tower.children[i], dot: root.querySelector(`[data-car="${r.grid}"]`),
    target: end?.order.find(o => o.grid === r.grid),
  }]));
  let updated = -1, orderKey;
  return ({ field, share }, seconds) => {
    trail.setAttribute('stroke-dashoffset', 1 - share);
    for (const c of field) {
      const { dot } = cars.get(c.grid);
      const t = c.share * path.length;
      const i = Math.floor(t), v = t - i;
      const p = path[i % path.length], q = path[(i + 1) % path.length];
      dot.setAttribute('cx', p[0] + (q[0] - p[0]) * v);
      dot.setAttribute('cy', p[1] + (q[1] - p[1]) * v);
    }
    if (!seconds || seconds - updated < .1) return;
    updated = seconds;
    const key = field.map(c => c.grid).join(',');
    if (key !== orderKey) {
      const order = field.map(c => cars.get(c.grid).team);
      title.textContent = projectTitle(entry, order) || entry.stakes;
      rival.textContent = 'P' + (order.findIndex(r => r.id === entry.rivalId) + 1);
      orderKey = key;
    }
    const leader = field[0].interval;
    field.forEach(({ grid, you, interval, pitting }, i) => {
      const { row, target } = cars.get(grid);
      if (tower.children[i] !== row) tower.insertBefore(row, tower.children[i]);
      const delta = i ? split(interval - leader) : 'Leader';
      const label = pitting ? 'PIT' : delta;
      if (row.firstElementChild.textContent !== String(i + 1)) row.firstElementChild.textContent = i + 1;
      if (row.lastElementChild.textContent !== label) row.lastElementChild.textContent = label;
      if (pitting && target && !row.dataset.box) {
        row.querySelector('.rc-ring').outerHTML = tyre(tyres[target.compound]);
        row.dataset.box = '1';
      }
      if (you) {
        if (position.textContent !== 'P' + (i + 1)) position.textContent = 'P' + (i + 1);
        if (gap.textContent !== delta) gap.textContent = delta;
      }
    });
  };
}

function stopLaps(history) {
  return history.filter(r => r.pit).map(r => 'L' + r.lap).join(', ') || 'None';
}

function radio(race, current, tyres) {
  const last = race.history.at(-1);
  const f = race.forecast;
  if (!last && !current) return `Choose your starting tyres. ${pct(f.chance)} chance of ${sky[f.rain].toLowerCase()} on laps ${f.from}–${f.until}.`;
  if (current?.pit) return `Box confirmed. ${tyres[current.compound].name} tyres fitted. Stop cost ${current.pit.toFixed(1)}s.`;
  if (race.next.opportunity) return race.next.opportunity;
  if (!last) return 'Change pace or engine mode now. Pit calls apply at the line.';
  if (last.heat > 80) return 'Heat is limiting power. Use Save to cool the engine.';
  if (last.heat >= 60 && current?.mode === 'push') return 'Heat above 80% costs power. Normal cools slowly, Save cools quickly.';
  if (last.events.length) return last.events.join('. ');
  if (current?.lap === race.laps) return 'Final lap. Bring it home.';
  if (race.next.neutral) return 'Safety car. Save engine power while the field runs at a common pace.';
  if (last.hot) return 'Running hot. Save mode reduces engine heat and the risk of losing power.';
  const gain = (race.history.at(-2)?.position ?? race.grid) - race.position;
  const gap = race.position > 1 ? last.gap - race.order[race.position - 2].gap : race.order[1].gap;
  const change = gain ? `${Math.abs(gain)} place${Math.abs(gain) === 1 ? '' : 's'} ${gain > 0 ? 'gained' : 'lost'}. ` : '';
  return change + (race.position > 1 ? `P${race.position - 1} is ${gap.toFixed(2)}s ahead.` : `You're leading by ${gap.toFixed(2)}s.`);
}

function trophy(champion, position) {
  const foil = champion || position === 1 ? '#ffc65a' : position === 2 ? '#bdcee8' : '#f79c73';
  return `<div class="rc-celebrate" style="--foil:${foil}" aria-hidden="true">
    ${Array.from({ length: 38 }, (_, i) => `<i style="left:${(i * 43) % 100}%;animation-delay:${(i % 12) * .12}s"></i>`).join('')}
    <svg viewBox="0 0 120 128" fill="none">
      <defs><linearGradient id="rc-gold"><stop stop-color="${foil}"/><stop offset=".34" stop-color="#fff"/>
        <stop offset=".57" stop-color="${foil}"/><stop offset=".79" stop-color="${foil}" stop-opacity=".64"/><stop offset="1" stop-color="${foil}"/></linearGradient></defs>
      <g stroke="${foil}" stroke-width="5"><path d="M36 24H11Q12 59 46 61 M84 24H109Q108 59 74 61"/></g>
      <path fill="url(#rc-gold)" d="M27 14H93L87 46Q82 64 66 71L64 88L80 97H40L56 88L54 71Q38 64 33 46Z"/>
      <path d="M27 12H93 M33 116H87" stroke="${foil}" stroke-width="6"/>
      <path d="M39 101H81V111H39Z" fill="url(#rc-gold)"/>
      <path d="M45 48L54 30H60L51 48ZM55 48L64 30H70L61 48ZM65 48L74 30H80L71 48Z" fill="#462618"/>
    </svg></div>`;
}

function resultView(data, tyres, best, entry, receipt, nextRace) {
  const { history, position, grid } = data;
  const me = data.order.find(r => r.you);
  const fastest = history.reduce((best, r) => r.time < best.time ? r : best);
  const delta = grid - position;
  const stops = stopLaps(history);
  const difference = best && me.total - best.total;
  const comparison = !best ? '' : difference === 0 ? 'Matched your session best' :
    `${Math.abs(difference).toFixed(3)}s ${difference < 0 ? 'faster than' : 'off'} your best`;
  return `<section class="rc-result">
    <div class="rc-finish">
      <div class="rc-banner">
      ${position <= 3 || receipt?.champion ? trophy(receipt?.champion, position) : '<div class="rc-flag"></div>'}
      <p class="rc-caption">${position === 1 ? 'Victory' : position <= 3 ? 'On the podium' : 'Chequered flag'}</p>
      <h2 tabindex="-1">P${position} <small>Race finish</small></h2>
      <p>${position === 1 ? 'Race winner' : split(me.gap) + 's to the winner'} · Started P${grid}</p>
      </div>
      ${receipt ? `<div class="rc-prize${receipt.champion ? ' rc-champion' : ''}">
        <div class="rc-standing"><b>${receipt.champion ? 'Season champion' : `Championship · P${receipt.position}`}</b><span>${receipt.total} ${receipt.total === 1 ? 'pt' : 'pts'}</span></div>
        <strong>${esc(receipt.headline)}</strong>
        <p class="num">+${receipt.points} ${receipt.points === 1 ? 'pt' : 'pts'} · +${receipt.credits} cr · +${receipt.xp} XP</p>
        <small>${esc(receipt.detail)}</small>
      </div>` : '<p class="rc-practice">Practice result · No championship points or credits</p>'}
      ${podium(data.order, r => r.gap ? split(r.gap) + " s" : time(r.total))}
      <div class="rc-summary num"><div>Race time<b>${time(me.total)}</b></div>
        <div>Best lap<b>${time(fastest.time)}</b></div>
        <div>Places<b class="${delta > 0 ? 'good' : delta < 0 ? 'slow' : ''}">${signed(delta)}</b></div></div>
      <p class="rc-comparison num">Pit stops · ${stops}
        ${best ? `<b class="${difference < 0 ? 'good' : ''}">${comparison}</b><span>Previous best · P${best.position} · ${time(best.total)} · Stops ${best.stops}</span>` : ''}</p>
      <div class="rc-actions">
        ${nextRace !== null ? `<button type="button" data-rc="next" class="primary">${receipt?.final ? 'New season' : 'Next circuit'}</button>` : ''}
        <button type="button" data-rc="team" class="${nextRace === null ? 'primary' : ''}">Team HQ</button>
        <button type="button" data-rc="again">Practice</button>
      </div>
    </div>
    <div><h3>Final classification</h3>${order(data, tyres, true, null, entry.rivalId)}
      <details class="rc-history"><summary>Lap history · ${history.length} laps</summary>
      ${history.map(r => `<div class="num"><span>L${r.lap}</span><b>P${r.position}</b><span>${tyre(tyres[r.compound])} ${tyres[r.compound].name}</span><span>${modes[r.mode]}</span><b>${time(r.time)}</b></div>
        <p>${[paces[r.pace], ...(r.changes ?? []).map(c => `${pct(c.at)} → ${modes[c.mode]} / ${paces[c.pace]}`),
          ...r.events, ...r.incidents.map(e => e.text)].filter(Boolean).map(esc).join(' · ')}</p>`).join('')}</details>
    </div>
  </section>`;
}

export function startCommand({ state, input, simulate, exit }) {
  const { track } = state.round;
  const { tyres, parts } = state.catalog;
  const engine = parts.engine.items.find(c => c.id === input.car.engine);
  let startTyre = input.stints[0].compound;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.createElement('dialog');
  root.className = 'command';
  root.style.setProperty('--livery', state.player.color);
  root.setAttribute('aria-label', 'Race command');
  root.innerHTML = `<div class="rc-shell">
    <div class="rc-head"><h1><span class="emblem"><i></i><i></i><i></i></span><span>Race command</span></h1>
      <span>${esc(track.name)}</span><b class="rc-season"></b><button type="button" data-rc="exit" aria-label="Exit race command">Exit</button></div>
    <div class="rc-body"></div>
  </div>`;
  const q = selector => root.querySelector(selector);
  const body = q('.rc-body');
  let race, active, calls, mode, pace, pit, running, busy, error, notice;
  let elapsed, lastTick, raf, draw, preview, best, retryStep, timeline;
  let entry, nextRace, camera, audible = false, warned = false;
  let orderHeld = 0, planAhead = false;
  const speeds = [1, 2, 4, 8, 16, 32, 64];
  let speed = 8, view = 'map';
  const evaluate = orders => simulate(orders, entry.development, startTyre);
  function syncSound() {
    const enabled = !!(running && active && !document.hidden && speed <= 4);
    if (enabled === audible) return;
    audible = enabled;
    if (!enabled) engineOff();
    racing(enabled ? 3600 : 0);
  }
  function close(destination) {
    if (!root.isConnected) return;
    running = false;
    syncSound();
    cancelAnimationFrame(raf);
    document.removeEventListener('visibilitychange', onVisibility);
    calm.removeEventListener('change', onMotion);
    resize.disconnect();
    root.close();
    root.remove();
    exit(destination);
  }
  function onVisibility() {
    if (document.hidden && running) pause();
  }
  function onMotion() {
    if (race && !race.finished) render();
  }
  const resize = new ResizeObserver(() => {
    if (!running && race && !race.finished) draw?.();
  });
  function panel() {
    body.innerHTML = `<div class="rc-live">
      <div class="rc-strip num"></div>
      <div class="rc-track">
        <div class="rc-camera"></div>
        <div class="rc-tower"></div>
        <div class="rc-visual">
          ${circuit(track, race)}
          <div class="rc-flag-status"></div>
          <div class="rc-dash num"><span class="rc-kph"></span><span class="rc-clock"></span></div>
        </div>
        <button type="button" data-rc="camera" hidden></button>
        <div class="rc-progress"><i></i></div>
      </div>
      <div class="rc-console">
        <div class="rc-radio" role="status"></div>
        <div class="rc-tyres"></div>
        <div class="rc-orders">
          <div class="rc-title rc-engine"><b></b><button type="button" data-rc="scope" hidden></button><span></span></div>
          <div class="rc-modes" role="group" aria-label="Engine mode">${Object.entries(modes).map(([id, label]) =>
            `<button type="button" data-rc="mode" value="${id}">${label}</button>`).join('')}</div>
          <div class="rc-title rc-pace"><b>Driver pace</b><span></span></div>
          <div class="rc-modes" role="group" aria-label="Driver pace">${Object.entries(paces).map(([id, label]) =>
            `<button type="button" data-rc="pace" value="${id}" title="${advice[id]}">${label}</button>`).join('')}</div>
          <div class="rc-pit-title"></div>
          <div class="rc-pit" role="group" aria-label="Call a pit stop">
            ${Object.entries(tyres).map(([id, t]) => `<button type="button" data-rc="pit" value="${id}" style="--rubber:${esc(t.color)}" aria-label="Box for ${esc(t.name)}">${tyre(t)}${esc(t.name)}</button>`).join('')}
          </div>
        </div>
        <div class="rc-transport">
          <button type="button" data-rc="play" class="primary"></button>
          <button type="button" data-rc="step" title="Complete this lap and pause">Next lap</button>
          <button type="button" data-rc="speed"></button>
        </div>
      </div>
      <div class="rc-brief">
        <div><b class="rc-projection"></b><span class="rc-forecast"></span></div>
        <p class="rc-bulletin"></p>
      </div>
    </div>`;
  }

  // While running, engine and driver orders affect the remaining distance.
  // Pause to plan the following lap. Stops are always called for the line.
  const changeable = () => active && (calls.at(-1).changes?.length ?? 0) < 12 && elapsed < timeline.duration;
  const liveOrders = () => changeable() && (!planAhead || active.finished);
  function selected() {
    const lap = (active ?? race).next?.lap;
    const live = liveOrders();
    const choice = live && busy !== 'change' ? active.history.at(-1) : { mode, pace };
    const scope = q('[data-rc=scope]');
    scope.hidden = !lap || !changeable();
    scope.disabled = !!busy;
    scope.textContent = live ? 'Now ⇄' : `Lap ${lap} ⇄`;
    scope.title = live ? 'Plan engine and pace for the next lap' : 'Change engine and pace on this lap';
    scope.setAttribute('aria-label', scope.title);
    const effort = Math.max(1, Math.min(5, input.attack + (choice.pace === 'attack' ? 1 : choice.pace === 'protect' ? -1 : 0)));
    const hot = engineRisk(engine, input.setup.cooling, effort, choice.mode, race.next.weather.temp).hot;
    if (!active && !race.history.at(-1)?.sick) q('.rc-mode').textContent = modes[mode];
    q('.rc-engine b').textContent = !scope.hidden ? 'Engine' : live ? 'Engine · live' : lap ? `Engine · Lap ${lap}` : 'Final lap';
    q('.rc-engine span').textContent = hot ? 'Cooling at risk' : choice.mode === 'push' ? 'Fast · builds heat' : choice.mode === 'save' ? 'Cools quickly' : 'Cools slowly';
    q('.rc-engine span').classList.toggle('rc-hot', hot);
    q('.rc-pace span').textContent = advice[choice.pace];
    for (const b of root.querySelectorAll('[data-rc=mode], [data-rc=pace]')) {
      b.setAttribute('aria-pressed', b.value === choice[b.dataset.rc]);
      b.disabled = !!busy || (!lap && !live);
    }
    const grid = lap === 1;
    const canPit = lap > 1;
    q('.rc-pit').setAttribute('aria-label', grid ? 'Starting tyres' : 'Call a pit stop');
    const cost = warned && active?.next ? active.next.pitLoss : race.next.pitLoss;
    q('.rc-pit-title').innerHTML = canPit
      ? `<b>${pit ? 'Box for ' + tyres[pit].name : 'Stay out'}</b><span>${pit ? `L${lap} · Tap again to cancel` : `Pit L${lap} · ~${cost.toFixed(1)}s${warned ? '' : ' now'}`}</span>`
      : grid ? '<b>Starting tyres</b><span>Race command only</span>' : '<b>Final lap</b><span>Pit lane closed</span>';
    for (const b of root.querySelectorAll('[data-rc=pit]')) {
      b.setAttribute('aria-label', (grid ? 'Start on ' : 'Box for ') + tyres[b.value].name);
      b.setAttribute('aria-pressed', b.value === (grid ? startTyre : pit));
      b.disabled = !lap || !!busy;
    }
  }

  function brief(last) {
    const rival = race.order.findIndex(r => r.id === entry.rivalId);
    const projected = last && projectTitle(entry, race.order);
    q('.rc-projection').textContent = projected || entry.stakes;
    q('.rc-forecast').innerHTML = `Rival · ${esc(entry.rival)} <b class="rc-rival-place">P${rival + 1}</b>`;
    const incident = last?.incidents.find(e => e.kind !== 'pit') ?? last?.incidents[0];
    const rivalInfo = `Rival strategy · ${race.order[rival]?.style}${entry.eligible ? ` · +${RIVAL_BONUS} cr to beat ${entry.rival}` : ''}`;
    q('.rc-bulletin').textContent = !last ? [rivalInfo, entry.bonuses].filter(Boolean).join(' · ') :
      [last.events[0], incident?.text.replace(' Safety car next lap.', '')].filter(Boolean).join(' · ') || rivalInfo;
  }

  function render() {
    if (!root.isConnected) return;
    syncSound();
    const last = race.history.at(-1);
    const current = active?.history.at(-1);
    const { lap, neutral, weather } = race.next;
    const compound = current?.compound ?? last?.compound ?? startTyre;
    const rubber = tyres[compound];
    const wear = current?.pit ? 0 : last?.wear ?? 0;
    const grid = !last && !current;
    const condition = neutral ? 'Safety car' : grid ? 'Grid' : 'Green flag';
    body.classList.toggle('rc-grid', grid);
    const gap = last ? race.position === 1 ? 'Leader' : split(last.gap) : '–';
    const quali = state.events.quali.best;
    const gridSlot = quali ? `Hot lap<b>${time(quali.score)}</b>`
      : `<button data-rc="qualify" aria-label="Go to Hot Lap qualifying" ${busy ? 'disabled' : ''}>Hot lap<b>Qualify ›</b></button>`;
    q('.rc-strip').innerHTML = `<div>Lap<b>${lap}<small> / ${race.laps}</small></b></div>
      <div>Position<b><span class="rc-position">P${race.position}</span><small> / ${race.order.length}</small></b></div>
      <div>${grid ? 'Pit loss' : current && !calm.matches ? 'Est. gap' : 'To leader'}<b class="rc-gap">${grid ? race.next.pitLoss.toFixed(1) + 's' : gap}</b></div>
      <div>${last ? `Last lap<b>${time(last.time)}</b>` : grid ? gridSlot : `Pit loss<b>${race.next.pitLoss.toFixed(1)}s</b>`}</div>
      <div>${weather.temp} °C<b>${sky[weather.rain]}</b></div>`;
    q('.rc-flag-status').innerHTML = `<b class="${neutral ? 'slow' : 'good'}">${condition}</b><span>${busy ? 'Updating' : running ? 'Racing' : current || last ? 'Paused' : entry.eligible ? 'First finish counts' : 'Practice'}</span>`;
    q('.rc-tower').innerHTML = order(race, tyres, false, compound, entry.rivalId);
    brief(last);
    const update = radio(race, current, tyres);
    const driver = error ? 'Race paused' : esc(entry.driver + ' · ' + entry.personality);
    q('.rc-radio').innerHTML = `<b class="${error ? 'bad' : ''}">${driver}</b> ${esc(error || notice || update)}`;
    q('.rc-tyres').innerHTML = `<div>${tyre(rubber)}<b>${rubber.name}</b><span>${Math.round(wear)}% worn</span>
      <strong class="rc-mode">${last?.sick ? 'Power loss' : modes[current?.mode ?? mode]}</strong><b class="rc-heat num"></b></div>
      <div class="rc-wear"><i style="width:${wear}%;background:${rubber.color}"></i></div>`;
    warned = false;
    timeline = raceClock(race, active, track.length, input.setup.gear);
    selected();
    const play = q('[data-rc=play]');
    play.textContent = busy === 'step' ? 'Updating…' : error ? 'Retry' : running ? 'Pause' : busy || current || last ? 'Resume' : 'Start race';
    play.disabled = busy === 'step';
    q('[data-rc=step]').disabled = !!busy;
    const speedButton = q('[data-rc=speed]');
    speedButton.textContent = `${speed}×`;
    speedButton.setAttribute('aria-label', `Race speed ${speed}×. Tap to change`);
    speedButton.title = '1× to 4× with engine audio · 8× to 64× on the timing map';
    const map = timing(root, track, race, entry, tyres, active);
    const stopwatch = q('.rc-clock'), gauge = q('.rc-wear i'), worn = q('.rc-tyres span'), progress = q('.rc-progress i');
    const heat = q('.rc-heat'), kph = q('.rc-kph'), scene = q('.rc-track'), switcher = q('[data-rc=camera]');
    const radioBox = q('.rc-radio');
    radioBox.classList.toggle('rc-alert', !!(notice && !current && !error));
    const debris = current?.incidents.find(e => e.kind === 'damage');
    const next = active?.next;
    const weatherChange = next && next.weather.rain !== weather.rain;
    const warning = debris ? debris.text + ' Consider a cheaper stop.' :
      weatherChange ? `${sky[next.weather.rain]} next lap. Box for ${['slicks', 'intermediates', 'wets'][next.weather.rain]}?` : '';
    switcher.hidden = !camera || calm.matches;
    const kind = speed > 4 ? 'map' : view;
    switcher.textContent = `${cameras[kind]} ›`;
    switcher.setAttribute('aria-label', `${cameras[kind]} view. Switch to ${kind === 'map' ? 'Chase at 1×' : kind === 'chase' ? 'Onboard' : 'Map'}`);
    if (calm.matches) map(timeline.at(0), 0);
    draw = () => {
      const frame = timeline.at(elapsed);
      const { service, motor, share } = frame;
      // Call the crew before the line, even in fast forward. The following
      // lap still waits for explicit confirmation at a change of conditions.
      if (!warned && share >= .72 && warning && !error) {
        warned = true;
        radioBox.innerHTML = `<b>Race control</b> ${esc(warning)}`;
        radioBox.classList.add('rc-alert');
        selected();
      }
      if (!calm.matches) map(frame, elapsed);
      let filming = false;
      if (camera && !calm.matches && kind !== 'map' && !service) {
        filming = camera(frame, kind, weather.rain, rubber.color);
        if (!filming) { camera = null; switcher.hidden = true; }
      }
      scene.classList.toggle('rc-filming', filming);
      if (audible && motor) engineAt(service ? .28 : motor.revs, service ? 0 : motor.load, service ? 1 : motor.gear, false);
      const readout = service ? `PIT · ${service.toFixed(1)}s` :
        current ? `${Math.round(frame.speed)} km/h · G${motor.gear}` : '';
      if (kph.textContent !== readout) kph.textContent = readout;
      const timeText = clock(elapsed);
      if (stopwatch.textContent !== timeText) stopwatch.textContent = timeText;
      const value = frame.wear;
      if (worn.textContent !== value + '% worn') {
        worn.textContent = value + '% worn';
        gauge.style.width = value + '%';
      }
      const temp = frame.heat;
      if (heat.textContent !== temp + '% heat') {
        heat.textContent = temp + '% heat';
        heat.classList.toggle('slow', temp >= 60 && temp <= 80);
        heat.classList.toggle('bad', temp > 80);
      }
      progress.style.width = pct(share);
    };
    draw();
  }

  function holdReason(result) {
    if (result.finished) return '';
    const { weather, neutral } = result.next;
    const last = result.history.at(-1);
    const prior = result.history.at(-2);
    const messages = [];
    if (neutral && !last.neutral) messages.push('Safety car deployed. A stop costs about 10s less.');
    if (weather.rain !== last.weather.rain) {
      const recommended = ['slicks', 'intermediates', 'wet tyres'][weather.rain];
      messages.push(`${sky[weather.rain]} now. Consider ${recommended}.`);
    }
    if (last.flatSpot && (!prior?.flatSpot || last.pit)) messages.push('Flat spot. Box or lose 1.2s per green lap.');
    else if (last.wear >= 80 && !pit && (prior?.wear ?? 0) < 80) messages.push('Tyres nearly gone. Box or stay out?');
    if (last.heat > 80 && !(prior?.heat > 80)) messages.push('Power limited. Switch to Save to cool down.');
    return messages.join(' ');
  }

  const orderNow = () => ({ mode, ...(pace !== 'balanced' && { pace }), ...(pit && { pit }) });
  function tick(now) {
    if (!running || !active || busy) return;
    elapsed = Math.min(timeline.duration, elapsed + Math.max(0, Math.min(250, now - lastTick)) * speed / 1000);
    lastTick = now;
    if (elapsed === timeline.duration && now >= orderHeld) return crossLine();
    if (!preview && elapsed >= timeline.duration / 2 && !active.finished && !holdReason(active)) {
      const call = orderNow();
      const result = evaluate([...calls, call]).catch(() => null);
      preview = { call, result };
    }
    draw();
    raf = requestAnimationFrame(tick);
  }
  function pause() {
    running = false;
    planAhead = true;
    cancelAnimationFrame(raf);
    if (race && !race.finished) render();
  }
  function finish() {
    syncSound();
    resize.disconnect();
    const receipt = recordCommand({ state, input, race, entry });
    nextRace = careerEntry(state, input).nextRace;
    body.innerHTML = resultView(race, tyres, best, entry, receipt, nextRace);
    const total = race.history.at(-1).total;
    if (!best || total < best.total) best = { total, position: race.position, stops: stopLaps(race.history) };
    root.scrollTop = 0;
    q('.rc-finish h2').focus({ preventScroll: true });
  }
  function crossLine() {
    race = active;
    active = null;
    elapsed = 0;
    notice = holdReason(race);
    if (race.finished || notice) running = false;
    if (running) return beginLap();
    preview = null;
    if (race.finished) finish();
    else render();
  }
  function restartClock() {
    if (running && active) {
      lastTick = performance.now();
      raf = requestAnimationFrame(tick);
    }
  }
  async function beginLap(step = false) {
    if (busy || race.finished) return;
    const focused = document.activeElement;
    error = '';
    if (!active) {
      busy = step ? 'step' : 'play';
      const call = orderNow();
      const match = preview && preview.call.mode === call.mode && preview.call.pace === call.pace && preview.call.pit === call.pit;
      const wait = requestAnimationFrame(render);
      try {
        const ready = match && await preview.result;
        if (!root.isConnected) return;
        const next = ready || await evaluate([...calls, call]);
        if (!root.isConnected) return;
        calls.push(call);
        active = next;
        planAhead = !running;
        pit = null;
        notice = '';
      } catch (e) {
        error = e.message;
        retryStep = step;
        running = false;
      } finally {
        cancelAnimationFrame(wait);
        busy = false;
        preview = null;
      }
    }
    if (!root.isConnected) return;
    if (step && active) crossLine();
    else render();
    if (focused?.isConnected && document.activeElement === document.body) focused.focus({ preventScroll: true });
    restartClock();
  }

  // Do not cross the timing line while a replacement lap is in flight. On
  // failure keep the last acknowledged lap, including any queued stop.
  async function changeOrder(key, value) {
    if (!liveOrders()) {
      if (key === 'mode') mode = value;
      else pace = value;
      selected();
      return;
    }
    const call = calls.at(-1), changes = [...(call.changes ?? [])];
    const old = changes.at(-1) ?? call;
    const queued = { mode, pace };
    const next = { mode: old.mode, pace: old.pace ?? 'balanced', [key]: value };
    if (key === 'mode') mode = value;
    else pace = value;
    if (next.mode === old.mode && next.pace === (old.pace ?? 'balanced')) return selected();
    const at = Math.min(.99, Math.max(.01, +timeline.at(elapsed).share.toFixed(3)));
    if (changes.length && at <= old.at) changes.pop();
    changes.push({ at, ...next });
    const revised = [...calls.slice(0, -1), { ...call, changes }];
    cancelAnimationFrame(raf);
    preview = null;
    busy = 'change';
    render();
    try {
      const response = await evaluate(revised);
      if (!root.isConnected) return;
      calls = revised;
      active = response;
      notice = `${modes[next.mode]} · ${paces[next.pace]} confirmed at ${pct(at)} of lap ${race.next.lap}.`;
    } catch (e) {
      running = false;
      mode = queued.mode;
      pace = queued.pace;
      notice = `Order failed. ${modes[old.mode]} · ${paces[old.pace ?? 'balanced']} still active. ${e.message}`;
    } finally { busy = false; }
    if (!root.isConnected) return;
    render();
    restartClock();
  }

  async function reset() {
    running = false;
    busy = true;
    calls = [];
    preview = race = camera = null;
    retryStep = false;
    mode = input.mode ?? 'normal';
    pace = 'balanced';
    notice = error = '';
    pit = active = null;
    elapsed = 0;
    entry = careerEntry(state, input);
    q('.rc-season').textContent = entry.eligible ? `S${entry.season} · R${entry.round}/${entry.rounds}` : 'Practice';
    body.innerHTML = '<p class="rc-loading" role="status">Forming the grid…</p>';
    try {
      race = await evaluate([]);
      if (!root.isConnected) return;
      panel();
      const host = q('.rc-camera');
      camera = !calm.matches && await commandCamera(host, { ...state.round, weather: race.next.weather },
        { car: input.car, setup: input.setup, color: state.player.color, ring: tyres[startTyre].color }, race.order);
      if (!root.isConnected) return;
      if (!best && camera) { speed = 1; view = 'chase'; }
      busy = false;
      root.scrollTop = 0;
      render();
      resize.observe(host);
      q('[data-rc=play]').focus({ preventScroll: true });
    } catch (e) {
      race = null;
      busy = false;
      body.innerHTML = `<section class="rc-loading"><p role="alert">${esc(e.message)}</p><button type="button" data-rc="again">Try again</button></section>`;
    }
  }

  root.addEventListener('pointerdown', e => {
    if (e.target.closest('.rc-orders button:enabled')) orderHeld = performance.now() + 650;
  });
  root.addEventListener('pointercancel', () => { orderHeld = 0; });
  root.addEventListener('click', e => {
    orderHeld = 0;
    const button = e.target.closest('[data-rc]');
    if (!button || button.disabled) return;
    const { rc } = button.dataset;
    if (rc === 'exit') return close();
    if (rc === 'team') return close('team');
    if (rc === 'qualify') return close('qualify');
    if (rc === 'next') return close(nextRace);
    if (rc === 'again') return reset();
    if (!race || race.finished) return;
    if (rc === 'play') {
      if (running) return pause();
      if (error && retryStep) return beginLap(true);
      running = true;
      planAhead = false;
      // A second tap while the lap is loading must unambiguously mean Pause.
      button.textContent = 'Pause';
      if (busy) render();
      else beginLap();
    } else if (rc === 'speed') {
      speed = speeds[(speeds.indexOf(speed) + 1) % speeds.length];
      render();
    } else if (rc === 'camera') {
      if (speed > 4 || view === 'map') { speed = 1; view = 'chase'; }
      else view = view === 'chase' ? 'pod' : 'map';
      render();
    } else if (busy) return;
    else if (rc === 'scope') {
      planAhead = !planAhead;
      selected();
    } else if (rc === 'step') {
      running = false;
      cancelAnimationFrame(raf);
      beginLap(true);
    } else if (rc === 'mode' || rc === 'pace') {
      changeOrder(rc, button.value);
    } else if (rc === 'pit') {
      if (!active && !race.history.length) {
        startTyre = button.value;
        render();
      } else {
        pit = pit === button.value ? null : button.value;
        selected();
      }
    }
  });
  root.addEventListener('cancel', e => { e.preventDefault(); close(); });
  document.addEventListener('visibilitychange', onVisibility);
  calm.addEventListener('change', onMotion);
  document.body.append(root);
  root.showModal();
  reset();
}
