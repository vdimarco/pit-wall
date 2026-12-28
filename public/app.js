import { podium, trackMap, telemetry, lapChart, carArt, helmet } from './graphics.js';
import { CHOICES, chosen, choose, volumeOf, setVolume, engineOff, engineOnlyOnTrack, setEngineOnly } from './sound.js';
import { longRun } from './longrun.js';
import { watchVersion, sameRelease } from './reload.js';
import { timeline, lineup } from './progress.js';
import { mountStage, playStage, skipStage, stageLive } from './stage.js';
import { engineRisk, stintPreview } from './risk.js';
import { recordResult, careerEntry, careerView, careerAction, profileCar } from './career.js';
import { skin, dress } from './skin.js';
import { mergeGarage, mergeHistory, openGarage, runInput, loadInput, sameRun, shiftLap, addStop, removeStop } from './garage.js';

const $app = document.querySelector('#app');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// A blocked storage API or a bad draft must never strand a player on Loading.
function read(key, json = false) {
  try {
    const value = localStorage.getItem(key);
    return json ? JSON.parse(value) : value;
  } catch { return null; }
}
let warned = false;
function write(key, value) {
  try { localStorage.setItem(key, value); }
  catch {
    if (!warned || key === 'pw-token') toast('Browser storage unavailable. Changes may be lost on reload.', true);
    warned = true;
  }
}
let token = read('pw-token');
let state;
let log = read('pw-history', true);
let draft = read('pw-draft', true);
const ui = { tab: 'track', event: 'quali', board: 'quali', scope: '', when: 'today', boardData: null, last: {}, busy: false };
try {
  const saved = JSON.parse(sessionStorage.getItem('pw-ui'));
  if (saved) Object.assign(ui, saved);
  sessionStorage.removeItem('pw-ui');
} catch { /* start on the race tab */ }
let slot = Number(read('pw-race'));
try { slot = Number(sessionStorage.getItem('pw-race') ?? slot); } catch { /* shared preference only */ }
ui.race = Number.isInteger(slot) && slot >= 0 && slot < 10 ? slot : 0;
ui.auto = read('pw-auto') !== 'off';

async function api(path, body, timeout = 15_000) {
  let res;
  let data;
  try {
    res = await fetch(`/api/${path}`, {
      method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(timeout),
      headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
    data = await res.json();
  } catch { throw Object.assign(new Error('No answer from the pit wall. Check your connection.'), { offline: true }); }
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}

let toastTimer;
function toast(message, problem = false) {
  const el = document.querySelector('#toast');
  el.classList.toggle('problem', problem);
  el.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.textContent = ''), 4000);
}

const DNF = 90_000; // race scores from here up did not finish
const out = (event, v) => event === 'race' && v >= DNF;
const fmt = (event, v) => {
  if (out(event, v)) return 'DNF';
  if (event === 'trap') return `${v.toFixed(2)} km/h`;
  const m = Math.floor(v / 60);
  const s = (v - m * 60).toFixed(3).padStart(6, '0');
  return m ? `${m}:${s}` : s;
};
const gap = (event, v, ref) => {
  if (out(event, v)) return 'DNF';
  const d = v - ref;
  if (d === 0) return '±0';
  return `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(event === 'trap' ? 2 : 3)}`;
};

// ---- draft car ----
function save() {
  draft = mergeGarage(draft, read('pw-draft', true));
  write('pw-draft', JSON.stringify(draft));
}
const cost = () => Object.entries(state.catalog.parts).reduce((sum, [slot, g]) => sum + (g.items.find((i) => i.id === draft.car[slot])?.cost ?? 0), 0);

async function refresh() {
  const wanted = ui.race;
  let fresh = await api(`state?race=${wanted}`);
  // a new day starts again at the first race
  if (wanted && draft?.day && draft.day !== fresh.round.day) { ui.race = 0; fresh = await api('state?race=0'); }
  if (ui.race !== fresh.round.race) return; // moved on to another race while this one was loading
  state = fresh;
  const moved = draft?.round !== state.round.number || draft?.team !== state.player.team;
  if (moved) { ui.last = {}; ui.undo = null; }
  try { sessionStorage.setItem('pw-race', ui.race); } catch { /* browser storage blocked */ }
  draft = openGarage(state, mergeGarage(draft, read('pw-draft', true)));
  if (log?.day !== draft.day || log.team !== draft.team || !Array.isArray(log.runs)) {
    log = { day: draft.day, team: draft.team, runs: [] };
  }
  log = mergeHistory(log, read('pw-history', true));
  const kept = read('pw-long', true); // migrate the single practice saved by earlier versions
  if (kept?.round === draft.round && kept.team === draft.team && kept.result?.tyres?.length) {
    log.practice ??= {};
    log.practice[draft.round] ??= { result: kept.result, input: kept.input };
  }
  const practice = log.practice?.[draft.round];
  if (practice && (!ui.last.long || practice.number > (ui.last.long.number ?? 0))) ui.last.long = practice;
  // A background refresh for standings must not overwrite edits in another tab.
  if (moved) { write('pw-race', ui.race); save(); }
}

// ---- views ----
const WEATHER = ['Dry', 'Damp', 'Heavy rain'];

const latest = () => ui.last[ui.event] ?? state.events[ui.event].best;
const latestResult = () => latest()?.result;
const entries = () => log.runs.filter(r => r?.input?.round === draft.round && r.input.event === ui.event);
const currentTyre = () => ui.event === 'race' ? draft.stints[0].compound : draft.compound;
const badPlan = () => ui.event === 'race' && !state.round.weather.rain && new Set(draft.stints.map(s => s.compound)).size < 2;
const grid = () => ui.event === 'race' ? state.round.gp?.grid : undefined;
const noMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const locked = () => ui.command || ui.busy || ui.loading || ui.live || ui.submitting;

const arrow = '<svg class="arrow" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5"/></svg>';

const symbols = {
  track: 'M5 21V4m0 1c5-4 8 3 15-1v10c-7 4-10-3-15 1',
  car: 'M3 12l3-6h12l3 6M3 12h18v6H3zM6 15h2m8 0h2M5 18v2m14-2v2',
  setup: 'M4 7h6m4 0h6M4 17h10m4 0h2M10 5h4v4h-4zM14 15h4v4h-4z',
  team: 'M3 20v-2a6 6 0 0 1 12 0v2M5.5 7a3.5 3.5 0 1 1 7 0 3.5 3.5 0 0 1-7 0M16 4a3.5 3.5 0 0 1 0 7m1 2a6 6 0 0 1 4 6v1',
  standings: 'M3 11h6v9H3zM9 4h6v16H9zM15 14h6v6h-6z',
  compare: 'M2 12h4l4-9 4 18 4-9h4',
  sound: 'M3 10h4l5-5v14l-5-5H3zM16 9q3 3 0 6m3-9q6 6 0 12',
  command: 'M3 14v-3a9 9 0 0 1 18 0v3m-18-3h4v6H5q-2 0-2-2zm18 0h-4v6h2q2 0 2-2zm-2 6q0 4-6 4h-2',
};
const icon = id => `<svg class="ui-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="${symbols[id]}"/></svg>`;

const big = (text, tag = 'h1', name = '') => { const words = String(text).split(' '); return `<${tag} class="big ${name}" style="--n:${Math.max(...words.map((w) => w.length))}">${words.map(esc).join('<br> ')}</${tag}>`; };
const weatherNow = () => `${WEATHER[state.round.weather.rain]}, ${state.round.weather.temp} °C`;

function briefing() {
  const { gp } = state.round;
  const { place } = state.events[ui.event];
  const race = ui.event === 'race';
  const trap = ui.event === 'trap';
  const leader = place.leader;
  const tyre = state.catalog.tyres[currentTyre()];
  const tip = race ? (gp?.hotLap ? 'Your daily race follows the strategy saved in Setup.' : 'Qualify first or start at the back of the grid.')
    : trap ? 'Aim for the fastest speed. Try longer gears and less wing.'
    : 'Your fastest lap sets the grid for Race Command and the daily GP.';
  const qualify = race && !gp?.hotLap;
  return `<section class="brief">
    <div class="eyebrow">${race ? 'Daily competition' : esc(state.player.team)}</div>
    <h2>${race ? 'Daily Grand Prix' : trap ? 'Chase top speed' : 'Qualifying'}</h2>
    <p>${tip}</p>
    <div class="target"><div><span class="small muted">Leader</span><b>${esc(leader.team)}</b></div><strong class="num">${fmt(ui.event, leader.score)}</strong></div>
    <div class="decisions">
      <button data-act="${qualify ? 'qualify' : 'tab'}" data-id="car">${icon(qualify ? 'track' : 'car')}${qualify ? '<b>Hot Lap</b><span>Set grid slot</span>' : `<b>Car parts</b><span>${budgetLabel()}</span>`}${arrow}</button>
      <button data-act="tab" data-id="setup">${icon('setup')}<b>${race ? 'Daily GP plan' : 'Setup'}</b><span><i class="dot" style="background:${tyre.color}"></i>${tyre.name}${race ? ' start' : ' tyres'}</span>${arrow}</button>
    </div>
  </section>`;
}
function budgetLabel() {
  const left = state.catalog.budget - cost();
  return left < 0 ? `${-left} over budget` : `${left} credits left`;
}

function logButton() {
  if (!state.events[ui.event].best && !entries().length) return '';
  return `<div class="log-tools"><button data-act="history">Run log & setups ${arrow}</button>${ui.undo ? '<button data-act="undo">Undo load</button>' : ''}</div>`;
}

function describe(input) {
  const { tyres, parts } = state.catalog;
  const engine = parts.engine.items.find(i => i.id === input.car.engine)?.name;
  const aero = parts.aero.items.find(i => i.id === input.car.aero)?.name;
  const tyre = input.stints ? input.stints.map(s => `${tyres[s.compound].name} ${s.laps}`).join(' / ') : tyres[input.compound].name;
  return [engine, aero, tyre, input.laps && `${input.laps} laps`, input.mode, input.attack && `Attack ${input.attack}`].filter(Boolean).join(' · ');
}

const saidOf = (calls = []) => calls.map((c) => `Lap ${c.lap}: ${[c.pit === 'stay' ? 'stay out' : c.pit && `stop for ${state.catalog.tyres[c.pit].name}`, c.mode && `engine ${c.mode}`, c.attack && `attack ${c.attack}`].filter(Boolean).join(', ')}`);
function detailsOf(input) {
  const { parts, setup } = state.catalog;
  const car = Object.entries(parts).map(([slot, g]) => g.items.find(i => i.id === input.car[slot])?.name).filter(Boolean);
  const tuning = setup.map(s => `${s.label} ${input.setup[s.id]}`);
  const orders = input.stints ? [input.onRain === 'stay' ? 'Stick to plan in rain' : 'Switch for weather', input.onSafety === 'stay' ? 'Stay out under safety car' : 'Pit early under safety car'] : [];
  return `<p>${esc(car.slice(2).join(' · '))}</p><p>${esc(tuning.join(' · '))}</p>${orders.length ? `<p>${orders.join(' · ')}</p>` : ''}${input.calls ? `<p>${esc(saidOf(input.calls).join(' · '))}</p>` : ''}`;
}

const dialog = document.createElement('dialog');
dialog.setAttribute('aria-labelledby', 'sheet-title');
document.body.append(dialog);
function openSheet(title, content) {
  dialog.innerHTML = `<div class="row"><h2 id="sheet-title">${title}</h2><button data-act="close" aria-label="Close">×</button></div>${content}`;
  dialog.showModal();
  dialog.scrollTop = 0;
}
function schedule() {
  const { round } = state;
  const races = round.schedule.map(({ name, number, weather }, i) => {
    const attempts = log.runs.filter(r => r?.input?.round === number && r.input.event === ui.event);
    let mark = '';
    if (attempts.length) {
      const bestScore = state.events[ui.event].lowerWins ? Math.min : Math.max;
      mark = ui.event === 'long' ? `${attempts.length} run${attempts.length === 1 ? '' : 's'}`
        : fmt(ui.event, bestScore(...attempts.map(r => r.score)));
    }
    return `<button data-act="race" data-id="${i}" aria-current="${round.race === i}">
      <span class="num">${i + 1}</span><span><b>${esc(name)}</b><small>${WEATHER[weather.rain]} · ${weather.temp} °C</small></span>
      <b class="num">${mark}</b>${arrow}</button>`;
  }).join('');
  openSheet('Today’s races', `<p class="small muted">${state.events[ui.event].name} ${ui.event === 'long' ? 'runs' : 'bests'} on this device. All races close at midnight UTC.</p>
    <div class="calendar">${races}</div>`);
  dialog.querySelector('[aria-current=true]').scrollIntoView({ block: 'nearest' });
}
function showHistory() {
  const { best: pb, name } = state.events[ui.event];
  const runs = entries();
  const personal = runs.findIndex(r => r.score === pb?.score && sameRun(r.input, pb, r.result?.grid));
  const others = runs.map((run, i) => ({ run, i })).filter(({ i }) => i !== personal).reverse();
  const row = ({ input, score }, label, id) => `<section class="record">
    <div class="row"><span class="muted small">${label}</span><b class="num">${fmt(ui.event, score)}</b></div>
    <details class="small"><summary>${esc(describe(input))}</summary>${detailsOf(input)}</details>
    <button data-act="load" data-id="${id}">Load setup</button></section>`;
  openSheet(`${name} run log`, `<p class="small muted">Load the car, setup and tyres from a run. This uses no runs and you can undo it.</p>
    ${pb?.input ? row(pb, personal >= 0 ? `Personal best · Run ${runs[personal].number}` : 'Personal best', 'best') : ''}
    ${others.length ? `<h3>On this device</h3>${others.map(({ run: r, i }) => {
      const delta = pb && !out(ui.event, r.score) && !out(ui.event, pb.score) ? ` · ${gap(ui.event, r.score, pb.score)} ${ui.event === 'trap' ? 'km/h' : 's'}` : '';
      return row(r, `Run ${r.number}${delta}`, i);
    }).join('')}` : ''}`);
}


// what the driver is asking for, in a few words
const WANTS = {
  fwing: ['More front wing', 'Less front wing'], rwing: ['More rear wing', 'Less rear wing'], gear: ['Longer gears', 'Shorter gears'], ride: ['Raise the car', 'Lower the car'],
  stiff: ['Stiffer suspension', 'Softer suspension'], bias: ['Brake bias forward', 'Brake bias rearward'], cooling: ['Open the cooling', 'Close the cooling'],
};
function wants(line) {
  if (WANTS[line.part]) return line.way ? WANTS[line.part][line.way === 'down' ? 1 : 0]
    : state.catalog.setup.find(s => s.id === line.part).label;
  return { parts: 'Change parts', tyres: 'Check tyres', grid: 'Improve your grid slot', mode: 'Review engine mode' }[line.part];
}
const SIZE = { big: 'High impact', medium: 'Worth fixing', small: 'Fine tuning' };
const pointer = (l) => (l.way ? `<svg class="way ${l.size ?? ''}" aria-hidden="true" viewBox="0 0 12 12"><path d="${l.way === 'up' ? 'M6 1.5L11 10H1Z' : 'M6 10.5L1 2h10Z'}"/></svg>` : `<i class="way mark ${l.size ?? ''}"></i>`);

// each line leads to the screen where it can be fixed
function radioCard(radio) {
  if (!radio) return '';
  return `<section class="radio"><div class="head-row"><h2>Radio</h2><span class="driver small muted">${helmet(state.player.color)}${esc(radio.driver)}</span></div>
    ${radio.lines.map((l) => { const title = wants(l); const inner = `${pointer(l)}<span class="say">${title ? `<b>${title}</b>` : ''}<span class="small muted">“${esc(l.text)}”</span></span>${l.size ? `<span class="sr-only">${SIZE[l.size]}</span>` : ''}`;
    return title && l.part ? `<button class="line" data-act="fix" data-id="${l.part}"${l.suggest ? ` data-slot="${esc(l.suggest.slot)}" data-item="${esc(l.suggest.id)}"` : ''}>${inner}${arrow}</button>` : `<div class="line">${inner}</div>`; }).join('')}</section>`;
}

function resultCard() {
  const event = ui.event;
  if (ui.live || ui.busy) return '<div class="card muted">Your car is on track. The result comes in at the line.</div>';
  const last = ui.last[event];
  const info = state.events[event];
  const result = latestResult();
  if (!result) return event === 'long' ? '' : briefing();
  if (event === 'long') return radioCard(result.radio) + logButton() + longRun(result, state.catalog.tyres, fmt);
  const score = result.score;
  const prev = last?.previous;
  const better = prev && (info.lowerWins ? score < prev.score : score > prev.score);
  const shown = fmt(event, score).split(' ');
  const pair = [result.trace && `<button data-act="replay">Watch the ${event === 'race' ? 'race' : 'lap'}</button>`, event === 'quali' && '<button data-act="compare">Compare rivals</button>'].filter(Boolean).join('');
  return `${replanCard(result)}<section class="lap">
    <div class="note">${last ? better ? 'New personal best' : 'Last run' : 'Your best'}${prev && !out(event, score) && !out(event, prev.score) ? `<b class="num ${better ? 'good' : 'slow'}">${gap(event, score, prev.score)} ${event === 'trap' ? 'km/h' : 's'} ${better ? 'vs previous best' : score === prev.score ? 'equal to your best' : 'off your best'}</b>` : ''}</div>
    <div class="time num" style="--n:${shown[0].length}">${shown[0]}${shown[1] ? ` <small>${shown[1]}</small>` : ''}</div>
    ${result.sectors ? `<div class="sectors num">${result.sectors.map((s, i) => { const was = prev?.result.sectors?.[i]; return `<div class="${was === undefined ? '' : s <= was ? 'up' : 'down'}" style="flex-grow:${s.toFixed(1)}"><span>S${i + 1}</span> <b>${s.toFixed(3)}</b>${was === undefined ? '' : `<span class="small ${s <= was ? 'good' : 'slow'}">${gap(event, s, was)}</span>`}</div>`; }).join('')}</div>` : ''}
    ${result.dnf ? `<div class="muted small">Did not finish: ${result.laps.length} of ${state.round.laps} laps</div>` : ''}
    ${result.grid ? `<div class="chips"><span class="chip">Started P${result.grid}</span><span class="chip">Engine failure risk ${result.risk}%</span></div>` : ''}
    ${pair ? `<div class="pair">${pair}</div>` : ''}
    </section>
    ${radioCard(result.radio)}
    ${last?.reward ? `<button class="grid-link reward" data-act="tab" data-id="team">Team earnings <b>${esc(last.reward)}</b>${arrow}</button>` : ''}
    ${event === 'quali' ? commandLink() : ''}${logButton()}
    <section class="analysis">
    ${result.trace ? telemetry(result, prev?.result.trace) : ''}
    ${result.stints ? lapChart(result, state.catalog.tyres) : ''}
    ${result.laps ? `<details><summary class="small muted">Every lap</summary><div class="chips num">${result.laps.map((t, i) => `<span class="chip">L${i + 1} ${fmt(event, t)}</span>`).join('')}</div></details>` : ''}
    ${result.events?.length ? `<ul class="small muted">${result.events.map((e) => `<li>Lap ${e.lap}: ${esc(e.text)}</li>`).join('')}</ul>` : ''}
  </section>`;
}

const attackSlider = () => `<div class="row"><label for="attack">Attack level</label><b class="num" id="v-attack">${draft.attack}</b></div>
      <input type="range" id="attack" min="1" max="5" value="${draft.attack}">
      <div class="row small muted"><span>Save tyres</span><span>Push hard</span></div>`;

const longPlan = () => `<div class="card"><div class="seg">${[10, 20].map((n) => `<button data-act="length" data-id="${n}" aria-pressed="${draft.longLaps === n}">${n} laps</button>`).join('')}</div>
    <h2>Tyre</h2>${tyreButtons(draft.compound, 'compound')}<div style="margin-top:12px">${attackSlider()}</div>
    <p class="small muted">Practice only. It never counts for the standings.</p></div>`;

const SKY = ['dry', 'damp', 'heavy rain'];
function riskText() {
  const { weather, day } = state.round;
  const engine = state.catalog.parts.engine.items.find(i => i.id === draft.car.engine);
  const { risk, need, hot } = engineRisk(engine, draft.setup.cooling, draft.attack, draft.mode, weather.temp, day);
  const max = state.catalog.setup.find(s => s.id === 'cooling').max;
  const advice = !hot ? 'Cooling sufficient' : need > max ? 'Ease off or change engine' : `Raise cooling to ${need}`;
  return `<b class="${hot ? 'slow' : risk ? '' : 'good'}">${risk}% engine failure risk</b> · ${advice}`;
}
const riskPreview = () => `<p class="small risk" data-risk>${riskText()}</p>`;

function raceDayCard() {
  const { gp, gpSoon } = state.round;
  if (!gp) return gpSoon ? '<p class="card small muted">New race rules start with the next races: grid slots from your hot lap, safety cars, changing weather, engine modes and breakdowns.</p>' : '';
  const { forecast: f, safety } = gp;
  const wetter = f.rain > state.round.weather.rain;
  return `<div class="card forecast"><h2>Daily race forecast</h2>
    <div class="row"><span>Grid</span><b class="num">P${gp.grid} of ${gp.of}</b></div>
    <div class="row"><span>${wetter ? 'Rain' : f.rain ? 'Rain easing' : 'Track drying'}</span><b class="num">${Math.round(f.chance * 100)}%</b></div>
    <p class="small muted">Around laps ${f.from} to ${f.until}, turning ${SKY[f.rain]}.</p>
    <div class="row"><span>Safety car</span><b class="num">${Math.round(safety * 100)}%</b></div></div>`;
}
const choice = (act, options) => `<div class="seg">${options.map(([id, label]) => `<button data-act="plan" data-key="${act}" data-id="${id}" aria-pressed="${draft[act] === id}">${label}</button>`).join('')}</div>`;
const gpPlan = () => `<div class="card" id="row-mode"><b>Engine mode</b><div style="margin-top:8px">${choice('mode', [['save', 'Save'], ['normal', 'Normal'], ['push', 'Push']])}</div>
    <div aria-live="polite">${riskPreview()}</div><p class="small muted" style="margin-top:6px">Push adds power, heat and risk.${state.round.day >= 361 ? ' For a safe finish, try Kestrel in Save with cooling at 10.' : ''}</p></div>
  <div class="card"><b>If the weather turns</b><div style="margin-top:8px">${choice('onRain', [['switch', 'Box for the right tyre'], ['stay', 'Keep to the plan']])}</div></div>
  <div class="card"><b>If the safety car comes out</b><div style="margin-top:8px">${choice('onSafety', [['pit', 'Take the next stop early'], ['stay', 'Keep to the plan']])}</div>
    <p class="small muted" style="margin-top:6px">A stop costs about 10 s less behind the safety car.</p></div>`;

const racePicker = (day = 'today') => {
  const { race, races } = state.round;
  return `<div class="races"><button data-act="race" data-id="${race - 1}" aria-label="Previous race" ${race && !ui.loading ? '' : 'disabled'}>‹</button>
    <span><b>Race ${race + 1}</b> <span class="muted">of ${races} ${day}</span></span>
    <button data-act="race" data-id="${race + 1}" aria-label="Next race" ${race < races - 1 && !ui.loading ? '' : 'disabled'}>›</button></div>`;
};

function soundPanel() {
  const toggle = `<button data-act="sound" aria-expanded="${!!ui.sound}">${icon('sound')}Sound & replay</button>`;
  if (!ui.sound) return toggle;
  const group = (kind, title) => {
    const options = [['off', { name: 'Off', about: 'Silence' }], ...Object.entries(CHOICES[kind])];
    return `<h2>${title}</h2>
      ${kind === 'engine' ? '<p class="small muted">Tap an engine to hear a launch, gear changes and braking.</p>' : ''}
      <div class="picks">${options.map(([id, c]) => `<button data-act="sound" data-kind="${kind}" data-id="${id}" aria-pressed="${chosen(kind) === id}"><b>${c.name}</b><span class="small muted">${c.about}</span></button>`).join('')}</div>
      <label class="row small muted">Volume<input aria-label="${title} volume" type="range" data-volume="${kind}" min="0" max="100" value="${volumeOf(kind)}"></label>`;
  };
  return `${toggle}<div class="card">
    <label class="row">Auto replay<input type="checkbox" id="auto" ${ui.auto && !noMotion() ? 'checked' : ''} ${noMotion() ? 'disabled' : ''}></label>
    ${noMotion() ? '<p class="small muted">Off while reduced motion is on. You can still watch a replay.</p>' : ''}
    ${group('engine', 'Engine')}
    <label class="row">Engine only on track<input type="checkbox" id="engine-only" ${engineOnlyOnTrack() ? 'checked' : ''}></label>
    <p class="small muted">Mute music during replays and engine previews.</p>
    ${group('music', 'Music')}</div>`;
}

function commandLink() {
  if (!state.round.gp || ui.live || ui.busy) return '';
  const over = cost() > state.catalog.budget;
  const entry = careerEntry(state, draft);
  const grid = state.round.gp.grid;
  const current = ui.event === 'race';
  return `<div class="race-entry">
    <button data-act="${over ? 'tab' : 'command'}" ${over ? 'data-id="car"' : ''}>
      ${icon('command')}
      <span><small>${entry.eligible ? `Season ${entry.season} · R${entry.round}/${entry.rounds}` : 'Practice'} · Grid P${grid}</small>
      <b>${over ? 'Adjust car' : 'Race command'}</b></span>${arrow}
    </button>
    ${current ? `<p>${over ? esc(budgetLabel()) : 'Live strategy · No daily runs used'}</p>` : ''}
  </div>`;
}

// Team can take the player straight to the next eligible grid. Switching
// circuits still loads that circuit's own car, tyres and qualifying result.
async function championship({ id }) {
  actions.grandprix();
  if (id != null && Number(id) !== state.round.race) await actions.race({ id });
  if (cost() > state.catalog.budget || !state.round.gp) {
    if (cost() > state.catalog.budget) {
      actions.tab({ id: 'car' });
      toast(budgetLabel(), true);
    }
    return render();
  }
  return command();
}

async function command() {
  ui.command = true;
  const input = runInput('race', draft);
  const exit = destination => {
    ui.command = false;
    if (destination === 'team') actions.tab({ id: 'team' });
    if (destination === 'qualify') actions.qualify();
    if (Number.isInteger(destination)) {
      actions.grandprix();
      actions.race({ id: destination }).catch(e => toast(e.message));
      return;
    }
    render();
    if (destination == null) $app.querySelector('[data-act=command]')?.focus({ preventScroll: true });
  };
  try {
    const { startCommand } = await import('./command.js');
    const simulate = (calls, development, compound) => api('command', { development, round: input.round, grid: state.round.gp.grid, car: input.car,
      setup: input.setup, compound, attack: input.attack, calls });
    $app.querySelector('#stage')?.replaceChildren();
    await startCommand({ state, input, simulate, exit });
  } catch (error) {
    exit();
    throw error;
  }
}

function trackView() {
  const { track, laps, race, races, endsAt } = state.round;
  const bumps = track.bump > 0.7 ? 'very bumpy' : track.bump > 0.4 ? 'bumpy' : 'smooth';
  const turn = (to, label, d) => `<button data-act="race" data-id="${to}" aria-label="${label}" ${to >= 0 && to < races && !ui.loading ? '' : 'disabled'}><svg aria-hidden="true" viewBox="0 0 18 18"><path d="${d}"/></svg></button>`;
  return `<div class="hero"><div id="stage" data-place="${track.id}">${trackMap(state.round, state.player.color, ui.live ? null : latestResult()?.trace)}</div>
      ${ui.live ? '<div class="loading-lap" role="status">Preparing replay…</div>' : `<div class="over"><div class="turn">${turn(race - 1, 'Previous race', 'M11 3L5 9l6 6')}${state.round.schedule ? `<button class="picker" data-act="schedule" aria-label="Choose race, ${race + 1} of ${races}">Race ${race + 1} of ${races}</button>` : ''}${turn(race + 1, 'Next race', 'M7 3l6 6-6 6')}<span class="sky">${weatherNow()}<small class="left">${timeLeft(endsAt)}</small></span></div>
        <p>${esc(track.kind)}, ${(track.length / 1000).toFixed(1)} km, ${bumps}${ui.event === 'race' ? `, ${laps} laps` : ''}</p>${big(track.name)}</div>`}</div>
    ${ui.live ? '' : `<div class="events">${eventButtons()}<button class="more" data-act="more" aria-expanded="${!!ui.debrief}" aria-label="${ui.debrief ? 'Back to the circuit' : 'Race details'}"><svg aria-hidden="true" viewBox="0 0 18 18"><path d="M3 7l6 6 6-6"/></svg></button></div>`}
    <div id="result">${ui.event === 'race' ? commandLink() : ''}${ui.event === 'long' ? longPlan() : ''}${resultCard()}${ui.event === 'race' ? `<div class="daily-risk">${riskPreview()}</div>${raceDayCard()}` : ''}${ui.event === 'quali' && !latestResult() ? commandLink() : ''}<div class="sound" id="sound">${soundPanel()}</div></div>`;
}
function eventButtons(standings) {
  const event = standings ? ui.board : ui.event;
  return Object.entries(state.events).filter(([, e]) => !standings || !e.practice).map(([id, e]) => `<button data-act="${standings ? 'board' : 'event'}" data-id="${id}" aria-pressed="${event === id && !(standings && ui.when === 'season')}" ${locked() ? 'disabled' : ''}>${e.name}</button>`).join('');
}

// what each part is good at, out of 10
const STATS = {
  engine: (i) => [['Power', (i.power - 660) / 11], ['Cooling', (1.6 - i.heat) * 12]],
  aero: (i) => [['Grip', (i.cl - 2) * 4.5], ['Speed', (1.8 - i.cd) * 11]],
  suspension: (i) => [['Grip', (i.grip - 0.985) * 190], ['Bumps', i.tol * 8]],
  brakes: (i) => [['Braking', (i.brake - 0.9) * 50]],
  driver: (i) => [['Pace', (i.pace - 0.965) * 185], ['Tyres', (i.care - 0.7) * 18], ['Wet', (i.wet - 0.95) * 105], ['Feel', i.feel * 3.3]],
  crew: (i) => [['Stops', (4.4 - i.stop) * 4.3]],
};
const meters = (rows) => rows.map(([n, v]) => `<span class="stat"><span>${n}</span><span class="meter"><i style="width:${Math.max(6, Math.min(100, v * 10))}%"></i></span></span>`).join('');
const art = () => carArt(draft.car, draft.setup, state.player.color, state.catalog.tyres[currentTyre()].color);

function carView() {
  const { parts, budget } = state.catalog;
  const spent = cost();
  const slot = parts[ui.slot] ? ui.slot : 'engine';
  const { label, items } = parts[slot];
  const now = items.find((i) => i.id === draft.car[slot]);
  const short = (i) => i.name.replace(/^[A-Z]\. /, '');
  return `<div class="side"><div class="garage"><div id="garage">${art()}</div></div></div>
    <div class="main"><div class="chosen"><span>${label}</span>${now ? `<h1 class="big" style="--n:${short(now).length}">${esc(short(now))}</h1><p>${now.note}</p>` : ''}</div>
    <div class="bench"><div class="slots">${Object.entries(parts).map(([id, g]) => `<button data-act="slot" data-id="${id}" aria-pressed="${id === slot}"><span>${{ aero: 'Aero', crew: 'Crew' }[id] ?? g.label}</span><b class="num">${g.items.find((i) => i.id === draft.car[id])?.cost ?? '–'}</b></button>`).join('')}</div>
    <div class="options">${items.map((i) => {
      const on = draft.car[slot] === i.id; const d = i.cost - (now?.cost ?? 0); const stats = STATS[slot](i);
      return `<button class="option" data-act="part" data-slot="${slot}" data-id="${i.id}" aria-pressed="${on}" aria-label="${esc(i.name)}, costs ${i.cost}. ${esc(i.note)}. ${stats.map(([n, v]) => `${n} ${Math.round(Math.max(0, Math.min(10, v)))} of 10`).join(', ')}">
        <span class="say"><b style="--n:${Math.max(7, short(i).length)}">${esc(short(i))}</b></span><span class="cost num ${on ? '' : d < 0 ? 'good' : d && spent + d > budget ? 'bad' : ''}">${on ? i.cost : d ? `${d > 0 ? '+' : '−'}${Math.abs(d)}` : '0'}</span><span class="meters">${meters(stats)}</span></button>`; }).join('')}</div></div></div>`;
}

function tyreButtons(current, act, extra = '') {
  return `<div class="seg tyres">${Object.entries(state.catalog.tyres).map(([id, t]) =>
    `<button data-act="${act}" data-id="${id}" ${extra} aria-pressed="${current === id}"><span class="tyre" style="border-color:${t.color}"></span>${t.name}</button>`).join('')}</div>`;
}

// Over each fader: which way the driver wants it, or where it stood on that run.
function hint(s) {
  const was = latest()?.input?.setup?.[s.id];
  if (was !== undefined && was !== draft.setup[s.id]) return `<span class="sr-only">${ui.last[ui.event] ? 'Last run' : 'Best'}</span> was ${was}`;
  const line = asks().find((l) => l.part === s.id);
  return line ? `${pointer(line)}<span class="sr-only">${WANTS[s.id][line.way === 'up' ? 0 : 1]}</span>` : '';
}
const asks = () => latestResult()?.radio?.lines.filter((l) => l.way && WANTS[l.part]) ?? [];
function tell(id) {
  const s = state.catalog.setup.find((x) => x.id === id);
  if (s) return `<b>${s.label}.</b> Down: ${s.lo.toLowerCase()}. Up: ${s.hi.toLowerCase()}.`;
  const [line] = asks();
  return line ? `${pointer(line)}<span><b>${WANTS[line.part][line.way === 'up' ? 0 : 1]}.</b> “${esc(line.text)}”</span>` : 'Slide a fader to tune the car. Your driver reports after each run.';
}

function tyreOutlook() {
  const { plan, pitLoss } = stintPreview(draft, state.catalog, state.round.weather);
  const stops = plan.slice(0, -1).map(s => `L${s.end}`);
  const first = plan.find(s => s.cliff);
  const slick = !['inter', 'wet'].includes(plan[0].compound);
  const rain = state.round.weather.rain;
  const wrong = rain ? slick : !slick;
  const warning = wrong ? `${WEATHER[rain]} start. Try ${['slicks', 'intermediates', 'wet tyres'][rain]}.`
    : first ? `${state.catalog.tyres[first.compound].name} loses grip on lap ${first.cliff}. Shorten the stint or ease off.` : '';
  return `<div class="row"><span>${stops.length ? 'Box after ' + stops.join(' · ') : 'No planned stops'}</span>
      <b class="num">${pitLoss ? `~${pitLoss.toFixed(1)} s in pits` : ''}</b></div>
    <div class="wear-line num">${plan.map(s => `<span class="${s.cliff ? 'slow' : ''}"><i class="dot" style="background:${state.catalog.tyres[s.compound].color}"></i>${state.catalog.tyres[s.compound].name} ${s.wear}%</span>`).join('')}</div>
    <p class="muted">Estimated wear at each stint end in starting conditions.</p>
    ${warning ? `<p class="slow">${warning}</p>` : ''}`;
}

function setupView() {
  const sliders = `<div class="sliders">${state.catalog.setup.map((s) => `<div class="slide" id="row-${s.id}"><span class="hint" id="h-${s.id}">${hint(s)}</span><b class="num" id="v-${s.id}">${draft.setup[s.id]}</b>
    <input type="range" id="s-${s.id}" data-setup="${s.id}" min="${s.min}" max="${s.max}" value="${draft.setup[s.id]}"><label for="s-${s.id}">${s.label}</label></div>`).join('')}</div><p class="tell" id="tell">${tell()}</p>`;
  const header = `<div class="side"><div class="garage"><div id="garage">${art()}</div></div></div>`;
  const title = `<div class="heading"><h1 class="big" style="--n:5">Setup</h1><span>${esc(state.round.track.name)}<br>${weatherNow()}</span></div>`;
  if (ui.event !== 'race') return `${header}<div class="main desk">${title}${tyreButtons(draft.compound, 'compound')}${sliders}${logButton()}</div>`;
  const total = draft.stints.reduce((a, s) => a + s.laps, 0);
  const gp = state.round.gp;
  const f = gp?.forecast;
  return `${header}<div class="main desk">${title}<h2>Daily GP plan</h2><div class="card">
    ${f ? `<p class="plan-forecast small"><b>P${gp.grid}</b> · ${Math.round(f.chance * 100)}% chance of ${['a drying track', 'damp conditions', 'heavy rain'][f.rain]} on laps ${f.from}–${f.until}</p>` : ''}
    <div class="timeline" aria-label="Planned tyre stints">${draft.stints.map(s => `<span style="flex:${s.laps};border-color:${state.catalog.tyres[s.compound].color}">${s.laps}</span>`).join('')}</div>
    ${draft.stints.map((s, i) => `<div class="stint">
      <select data-stint="${i}" aria-label="Stint ${i + 1} tyre">${Object.entries(state.catalog.tyres).map(([id, t]) => `<option value="${id}" ${s.compound === id ? 'selected' : ''}>${t.name}</option>`).join('')}</select>
      <button data-act="laps" data-i="${i}" data-d="-1" aria-label="Shorten stint ${i + 1}" ${s.laps === 1 || draft.stints.length < 2 ? 'disabled' : ''}>−</button><b class="num">${s.laps}</b>
      <button data-act="laps" data-i="${i}" data-d="1" aria-label="Extend stint ${i + 1}" ${s.laps + draft.stints.length > total ? 'disabled' : ''}>+</button>
      <button data-act="drop" data-i="${i}" aria-label="Remove stint ${i + 1}" ${draft.stints.length <= (state.round.weather.rain ? 1 : 2) ? 'disabled' : ''}>×</button></div>`).join('')}
    <div class="row" style="margin-top:10px"><span class="num ${total === state.round.laps ? 'good' : 'bad'}">${total} / ${state.round.laps} laps</span>
      <button data-act="stint" ${draft.stints.length >= 4 ? 'disabled' : ''}>Add pit stop</button></div>
    <p class="small ${badPlan() ? 'bad' : 'muted'}">${badPlan() ? 'Choose two different tyres for a dry race.' : draft.stints.length > 1 ? 'Use − and + to move laps between stints.' : 'One set to the finish.'}</p></div>
    <div class="card">${attackSlider()}
      <div class="tyre-outlook small" aria-live="polite">${tyreOutlook()}</div></div>
    ${state.round.gp ? gpPlan() : ''}
    ${sliders}${state.round.gp ? riskPreview() : ''}${logButton()}</div>`;
}

function pastRace() {
  const circuit = ui.boardData?.circuit;
  return circuit ? `Yesterday · ${esc(circuit.name)} · ${WEATHER[circuit.weather.rain]}, ${circuit.weather.temp} °C` : 'Yesterday';
}

function seasonSummary(rows) {
  const i = rows.findIndex(row => row.you);
  const team = rows[i];
  const rival = rows[i > 0 ? i - 1 : 1];
  let battle = '';
  if (team && rival) {
    const diff = Math.abs(team.points - rival.points);
    battle = !diff ? `Level on points with ${esc(rival.team)}` :
      `${diff} point${diff === 1 ? '' : 's'} ${i > 0 ? 'behind' : 'ahead of'} ${esc(rival.team)}`;
  }
  return `<section class="season-recap">
    ${podium(rows, r => `${r.points} pts`)}
    ${team ? `<div class="row"><strong>You · P${i + 1}</strong><b class="good num">+${team.yesterday ?? 0} pts yesterday</b></div>
      ${battle ? `<p class="small">${battle}</p>` : ''}` : '<p class="small">Set a time today to join the next standings.</p>'}
  </section>`;
}

const bar = (color, behind) => `--team:${skin(color).paint};--behind:${behind.toFixed(3)}`;
function standingsView() {
  const data = ui.boardData;
  const season = ui.when === 'season';
  const scopes = [['', 'Everyone'], ...state.leagues.map((l) => [l.code, l.name])];
  let list = ui.boardError ? '<div class="card row">Standings unavailable<button data-act="retry">Retry</button></div>' : '<p class="muted center">Loading…</p>';
  if (data) {
    if (season) {
      list = data.rows.length ? `${seasonSummary(data.rows)}<ol class="board">${data.rows.map((r, i) => `<li class="${r.you ? 'you' : ''}" style="${bar(r.color, 1 - r.points / (data.rows[0].points || 1))}"><span class="pos num">${i + 1}</span><span class="name">${esc(r.team)}</span><span class="num">${r.points} pts · ${r.wins} W</span></li>`).join('')}</ol>`
        : '<p class="muted card">Points are awarded when the day ends. Your best result of the day in each competition counts.</p>';
    } else {
      const worst = Math.max(1e-6, ...data.rows.filter((r) => !out(ui.board, r.score)).map((r) => Math.abs(r.score - data.rows[0].score)));
      list = data.rows.length ? `<ol class="board">${data.rows.map((r, i) => `<li class="${r.you ? 'you' : ''}" style="${bar(r.color, out(ui.board, r.score) ? 1 : Math.abs(r.score - data.rows[0].score) / worst)}"><span class="pos num">${i + 1}</span>
        <span class="name">${r.input ? `<button data-act="inspect" data-id="${i}">${esc(r.team)}${arrow}</button>` : esc(r.team)}${r.bot ? '<span class="tag">AI</span>' : r.you ? '<span class="tag">You</span>' : ''}</span>
        <span class="num">${i ? gap(ui.board, r.score, data.rows[0].score) : fmt(ui.board, r.score)}</span></li>`).join('')}</ol>`
        : '<p class="muted card">Nobody has set a result here.</p>';
    }
  }
  return `<div class="heading"><h1 class="big" style="--n:8">${season ? 'Season' : esc(state.events[ui.board].name)}</h1>${season ? '' : `<span>${ui.when === 'yesterday' ? 'Yesterday' : `${esc(state.round.track.name)}<br>${weatherNow()}`}</span>`}</div>
    <div class="events">${eventButtons(true)}</div>${season || (ui.when === 'yesterday' && state.round.previousRaces === 1) ? '' : racePicker(ui.when)}<div class="seg">${[['today', 'Today'], ['yesterday', 'Yesterday'], ['season', 'Season']].map(([id, label]) =>
      `<button data-act="when" data-id="${id}" aria-pressed="${ui.when === id}">${label}</button>`).join('')}</div>
    ${scopes.length < 2 ? '' : `<select id="scope" aria-label="Who to compare with" style="margin-top:8px">${scopes.map(([v, n]) => `<option value="${esc(v)}" ${ui.scope === v ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`}
    ${ui.when === 'yesterday' ? `<p class="small muted" style="margin-top:8px"><b>${pastRace()}</b><br>Select a team to inspect its car and setup.</p>` : ''}
    ${season ? '<p class="small muted">Last 30 closed days. Your best finish per event each day counts. The first 10 human teams score. Extra races need at least two entries.</p>' : ''}
    ${list}`;
}

function leagueView() {
  return `<div class="heading">${big('Leagues')}<span>${esc(state.player.team)}</span></div>
    <h2>Your leagues</h2>
    ${state.leagues.map((l) => `<div class="card row"><span><b>${esc(l.name)}</b><br><span class="small muted">${l.size} team${l.size === 1 ? '' : 's'} · code <b>${l.code}</b></span></span>
      <button data-act="share" data-id="${l.code}">Invite</button></div>`).join('') || '<p class="muted">Start a league and send the code to your rivals.</p>'}
    <h2>Join with a code</h2><form data-form="join-league"><input type="text" aria-label="League code" name="code" placeholder="6-letter code" maxlength="6" autocapitalize="characters" required><button class="plain" style="margin-top:8px;width:100%">Join league</button></form>
    <h2>Start a league</h2><form data-form="new-league"><input type="text" aria-label="League name" name="name" placeholder="League name" maxlength="20" required><button class="plain" style="margin-top:8px;width:100%">Create league</button></form>`;
}

// Always on screen, on every tab: your place, the gap, your best, the budget and your runs.
function stats() {
  const standings = ui.tab === 'standings' || ui.tab === 'league';
  const event = standings ? ui.board : ui.event;
  const otherBoard = standings && (ui.when !== 'today' || ui.scope);
  // while a new lap is on track its result stays secret
  const info = (ui.live || ui.busy) && ui.before?.event === event ? { ...state.events[event], ...ui.before } : state.events[event];
  const { place, best: mine } = info;
  const spent = cost(); const { budget } = state.catalog;
  const cell = (label, value, extra = '', name = '') => `<div class="${name}"><span>${label}</span><b class="num">${value}</b>${extra && `<small>${extra}</small>`}</div>`;
  // a Grand Prix time is long, so it is cut to a tenth here
  const short = (v) => (event === 'race' ? fmt(event, v).replace(/(\.\d)\d+$/, '$1') : fmt(event, v).replace(' km/h', ''));
  const away = (a, b) => Math.abs(a - b).toFixed(event === 'trap' ? 2 : 3);
  const chase = !place?.leader ? '' : !mine || out(event, mine.score) ? cell(`Beat ${esc(place.leader.team)}`, short(place.leader.score), '', 'to')
    : place.position === 1 ? cell(place.behind ? `Ahead of ${esc(place.behind.team)}` : 'Gap', place.behind ? (out(event, place.behind.score) ? 'DNF' : away(mine.score, place.behind.score)) : '–', '', 'to lead')
      : cell(place.ahead ? `To ${esc(place.ahead.team)}` : 'Gap', place.ahead ? away(mine.score, place.ahead.score) : 'Level', '', 'to chase');
  return `<div class="stats">${place ? cell(otherBoard ? 'Today' : 'Position', mine && place.position ? `P${place.position}` : '–', `of ${place.field}`, 'pos') + chase + cell(event === 'trap' ? 'Best km/h' : 'Your best', mine ? short(mine.score) : '–', '', 'mine') : cell('Practice', 'No points', '', 'practice')}${cell(spent > budget ? 'Over budget' : 'Budget', spent, '', spent > budget ? 'money bust' : 'money')}${cell('Runs', info.left, '', 'runs')}</div>`;
}

function timeLeft(end) {
  const mins = Math.max(0, Math.ceil((end - Date.now()) / 60_000));
  return mins > 60 ? `${Math.floor(mins / 60)} h left` : `${mins} min left`;
}

function footer() {
  const info = state.events[ui.event];
  const over = cost() > state.catalog.budget;
  const next = !info.left && state.round.race < state.round.races - 1;
  const board = ['standings', 'league', 'team'].includes(ui.tab);
  const running = !(ui.loading || ui.busy || ui.live || board || next || !info.left || over || badPlan());
  const label = ui.loading ? 'Loading…' : ui.busy || ui.live ? 'On track…' : board ? 'Back to race'
    : next ? 'Next race' : !info.left ? 'No runs left' : over ? budgetLabel() : badPlan() ? 'Fix dry tyres'
    : ui.event === 'long' ? `Run ${draft.longLaps} laps` : { quali: 'Run Hot Lap', race: 'Run Grand Prix', trap: 'Run Speed Trap' }[ui.event];
  const [action, id] = board ? ['tab', 'track'] : next ? ['race', state.round.race + 1] : over ? ['tab', 'car'] : badPlan() ? ['tab', 'setup'] : ['run', ''];
  const disabled = locked() || (!board && !info.left && !next);
  return `<footer><div class="wordmark">Pit Wall</div>${stats()}<button class="primary" data-act="${action}" data-id="${id}" ${disabled ? 'disabled' : ''}><span>${label}</span>${running ? `<small>${info.left} left</small>` : ''}</button>
    <nav aria-label="Main">${[['track', 'Race'], ['car', 'Car'], ['setup', 'Setup'], ['team', 'Team'], ['standings', 'Standings']].map(([key, title]) =>
      `<button data-act="tab" data-id="${key}" ${locked() ? 'disabled' : ''} aria-current="${ui.tab === key || (key === 'standings' && ui.tab === 'league') ? 'page' : 'false'}">${icon(key)}${title}</button>`).join('')}</nav></footer>`;
}

// Preserve keyboard focus across the view's replacement (including successive stint edits).
function keepFocus() {
  const active = document.activeElement;
  if (!active?.matches(':focus-visible') || !$app.contains(active)) return () => {};
  const selector = active.id ? `#${active.id}` : active.tagName + [...active.attributes]
    .filter(a => a.name.startsWith('data-')).map(a => `[${a.name}="${CSS.escape(a.value)}"]`).join('');
  const index = [...$app.querySelectorAll(selector)].indexOf(active);
  return () => $app.querySelectorAll(selector)[index]?.focus({ preventScroll: true });
}

function render() {
  const restoreFocus = keepFocus();
  const views = { track: trackView, car: carView, setup: setupView, standings: standingsView, league: leagueView, team: () => careerView(state, draft) };
  const extra = ui.tab === 'standings' ? '<button class="plain wide" data-act="tab" data-id="league">Leagues and invites</button>' : '';
  $app.dataset.view = ui.tab;
  dress(state.player.color);
  document.documentElement.dataset.place = state.round.track.id;
  document.documentElement.dataset.view = ui.tab;
  $app.classList.toggle('debrief', !!ui.debrief);
  $app.classList.toggle('racing', !!ui.live);
  $app.innerHTML = `<div class="view">${views[ui.tab]()}${extra}</div>` + footer();
  $app.querySelector('.option[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  if (ui.tab === 'car' || ui.tab === 'setup') mountStage(document.querySelector('#garage'), { round: state.round, car: carSpec(), view: ui.look ?? 'car' });
  if (ui.tab === 'track') {
    const lap = ui.live ? latestResult() : null;
    const { round } = state;
    const rain = lap?.rain?.at(-1) ?? round.weather.rain;
    const spec = lap ? latest().input ?? draft : draft;
    const tyre = lap?.stints?.at(-1)?.compound ?? (lap ? spec.compound : null) ?? currentTyre();
    mountStage(document.querySelector('#stage'), { round: { ...round, weather: { ...round.weather, rain } }, car: carSpec(spec, tyre) });
  }
  if (ui.loading || ui.busy) $app.querySelector('.view').inert = true;
  if (ui.live) document.querySelector('#result').inert = true;
  restoreFocus();
}

const carSpec = (input = draft, tyre = currentTyre()) => ({ car: input.car, setup: input.setup, color: state.player.color, ring: state.catalog.tyres[tyre].color });
// The televised lap when this device can draw it, the car on the map when it cannot.
// Every team on this board, with its times through the run, so the replay can rank them at every moment.
// The nearest at the flag get a car on track.
async function field(event, r) {
  const mine = timeline(event, r);
  if (!mine) return {};
  const laps = event === 'race' ? state.round.laps : 1;
  let rows = [];
  try { ({ rows } = await api(`board?event=${event}&round=${state.round.number}&live=1`, undefined, 4000)); }
  catch { toast('Rivals could not be loaded for this replay.', true); }
  const at = rows.findIndex((q) => q.you); const level = rows[at]?.score === r.score; // equal scores keep the order of the board
  const up = (q) => (level ? rows.indexOf(q) < at : state.events[event].lowerWins ? q.score < r.score : q.score > r.score);
  const list = rows.filter((q) => !q.you).map((q) => ({ team: q.team, color: q.color, behind: !up(q), off: Math.abs(q.score - r.score), fixed: event === 'race', over: event === 'trap' ? undefined : q.score - r.score,
    line: q.line ?? { at: [0, laps], t: [0, q.score] } }));
  const order = (line) => Object.assign(lineup(event, line, list, laps), { mine: line });
  return { rivals: [...list].sort((x, y) => x.off - y.off).slice(0, 23), live: order(mine), order };
}
async function watch(event, r) {
  if (!r?.trace) return;
  ui.live = true;
  ui.replan = null;
  render();
  scrollTo(0, 0);
  try {
    const { rivals = [], live, order } = await field(event, r);
    const green = r.laps?.findLast((t, i) => !r.neutral?.[i]) ?? r.laps?.at(-1);
    const opts = { rivals, live, map: state.round.track.path, trace: r.trace, gears: r.gears,
      seconds: event === 'quali' ? r.score : green ?? null, sectors: r.sectors, team: state.player.team, color: state.player.color };
    if (event === 'race' && live) {
      const input = latest().input;
      opts.race = { result: r, input, tyres: state.catalog.tyres, calls: [...input.calls ?? []], async call(call) {
        const calls = [...this.calls.filter((c) => c.lap < call.lap), { ...this.calls.find((c) => c.lap === call.lap), ...call }];
        const { result, scored } = await api('replan', { ...input, round: state.round.number, grid: r.grid, ran: { score: r.score, calls: input.calls }, calls });
        Object.assign(this, { calls, result, base: live.mine });
        opts.live = order(timeline('race', result));
        const places = opts.live.order(state.round.laps);
        ui.replan = { result, calls, input, scored, place: places.findIndex((q) => q.me) + 1, was: live.order(state.round.laps).findIndex((q) => q.me) + 1 };
      } };
    }
    await playStage(opts);
  } catch { toast('Replay unavailable. Your result is saved.', true); }
  finally {
    ui.live = false;
    ui.before = null;
    render();
  }
}

// What your calls during the replay would have done, and the way to make them count.
function replanCard(base) {
  const plan = ui.replan;
  if (!plan || ui.event !== 'race') return '';
  const { result, place, was, calls } = plan;
  const left = state.events.race.left;
  const said = saidOf(calls);
  const faster = !result.dnf && (base.dnf || result.score < base.score);
  return `<section class="lap replan"><div class="note">With your calls<b class="${faster ? 'good' : 'slow'}">${result.dnf ? 'You would not finish' : base.dnf ? 'You would finish' : `${gap('race', result.score, base.score)} s`}</b></div>
    <div class="time num" style="--n:${fmt('race', result.score).length}">${fmt('race', result.score)}</div>
    <p>${result.dnf ? '' : `P${place} instead of ${base.dnf ? 'retiring' : `P${was}`}. `}This was a trial and doesn't count.</p>
    <ul class="small muted">${said.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
    ${plan.scored ? `<button class="primary wide" data-act="racePlan" ${left ? '' : 'disabled'}>Race this plan <small>${left ? `uses 1 of ${left} runs` : 'no runs left'}</small></button>` : '<p class="small muted">From the next race day you can race a plan like this for points.</p>'}</section>`;
}

function joinView() {
  $app.dataset.view = document.documentElement.dataset.view = 'join';
  $app.innerHTML = `<div class="garage"><div id="garage"></div>
      <h1 class="big" style="--n:4">Pit<br>Wall</h1>
    </div>
    <div class="welcome">
      <p>Build the car. Call the race. Beat your friends.</p>
      <form data-form="join">
        <label for="team">Team name</label>
        <input type="text" id="team" name="team" placeholder="Enter your team name" minlength="2" maxlength="20" required autocomplete="off">
        <fieldset><legend>Team colour</legend><div class="palette">
          ${['#ff5a36', '#ffd23f', '#1fdba8', '#48abff', '#946bff', '#ff5793'].map((hex, i) =>
            `<button type="button" style="--swatch:${hex}" data-colour="${hex}" aria-label="${['Orange', 'Yellow', 'Mint', 'Blue', 'Purple', 'Pink'][i]}" aria-pressed="${i === 0}"></button>`).join('')}
          <label class="custom"><span>+</span><input type="color" id="color" name="color" aria-label="Custom colour" value="#ff5a36"></label>
        </div></fieldset>
        <button class="primary">Start your team</button>
        <p class="small muted">Your team is saved in this browser. Clearing site data removes access.</p>
      </form>
    </div>`;
  const show = () => mountStage(document.querySelector('#garage'), { view: 'front', car: { car: { engine: 'kestrel', aero: 'blade' }, setup: { fwing: 6, rwing: 6 }, color: document.querySelector('#color').value, ring: '#ff4d4d' } });
  // a drawing of the car stands in until the 3D one is ready
  const sketch = () => {
    const box = document.querySelector('#garage');
    if (box.classList.contains('on')) return;
    if (!box.querySelector('.sketch')) box.insertAdjacentHTML('afterbegin', `<div class="sketch">${profileCar('join-car')}</div>`);
  };
  const input = document.querySelector('#color');
  const swatches = [...document.querySelectorAll('[data-colour]')];
  function repaint() {
    const selected = input.value;
    dress(selected);
    for (const b of swatches) b.setAttribute('aria-pressed', b.dataset.colour === selected);
    input.parentNode.style.borderColor = swatches.some(b => b.dataset.colour === selected) ? '' : selected;
    sketch();
    show();
  }
  for (const b of swatches) b.onclick = () => { input.value = b.dataset.colour; repaint(); };
  input.addEventListener('input', () => dress(input.value));
  input.addEventListener('change', repaint);
  repaint();
}

async function loadBoard() {
  ui.boardData = null;
  ui.boardError = false;
  render();
  const league = ui.scope ? `&league=${ui.scope}` : '';
  const round = `&round=${ui.when === 'yesterday' ? state.round.previous : state.round.number}`;
  const wanted = () => `${ui.when}:${ui.board}:${ui.scope}:${state.round.number}`;
  const key = wanted();
  try {
    const data = await api(ui.when === 'season' ? `season?${league.slice(1)}` : `board?event=${ui.board}${round}${league}`);
    if (key !== wanted()) return;
    ui.boardData = data;
    if (!ui.scope && ui.when === 'today' && data.rows.length) {
      const at = data.rows.findIndex(r => r.you);
      const info = state.events[ui.board];
      if (info.best?.score === data.rows[at]?.score) info.place = {
        position: at + 1, field: data.rows.length, leader: data.rows[0],
        ahead: at > 0 ? data.rows.slice(0, at).findLast(r => r.score !== info.best.score) : null,
        behind: at >= 0 ? data.rows[at + 1] : null,
      };
    }
  } catch {
    if (key !== wanted()) return;
    ui.boardError = true;
  }
  if (ui.tab === 'standings') render();
}

// A second tab may have used a run or improved the grid since this one loaded.
async function ready() {
  const number = draft.round;
  log = mergeHistory(log, read('pw-history', true));
  const stale = log.runs.some(r => {
    const info = state.events[r?.input?.event];
    return r?.input?.round === number && info && r.number > info.runs - info.left;
  });
  if (stale) {
    ui.loading = true;
    render();
    try { await refresh(); }
    finally { ui.loading = false; render(); }
    if (number !== draft.round || !state.events[ui.event].left) {
      toast(number !== draft.round ? 'A new race day has started.' : 'The last run was used in another tab.');
      return;
    }
  }
  const input = runInput(ui.event, draft);
  const match = [latest(), state.events[ui.event].best, ...entries()].find(run => sameRun(input, run, grid()));
  if (!match) return send();
  const info = state.events[ui.event];
  const score = fmt(ui.event, match.score ?? match.result.score);
  openSheet('Same setup', `<p>This plan already gave you <b>${score}</b>. Repeating it uses ${info.left === 1 ? 'your last run' : `one of your ${info.left} remaining runs`}${info.practice ? '' : ' and earns no extra XP or credits'}.</p>
    <button class="primary" data-act="tab" data-id="setup">Adjust setup</button>
    <button data-act="repeat">Run anyway</button>`);
}

async function send(repeat = false, plan = null) {
  const event = ui.event;
  ui.replan = null;
  ui.before = { event, place: state.events[event].place, best: state.events[event].best };
  ui.busy = true;
  ui.debrief = true;
  ui.tab = 'track';
  render();
  scrollTo(0, 0);
  try {
    let previous = state.events[event].best;
    const body = plan ?? runInput(event, draft);
    const out = await api('run', body);
    const info = state.events[event];
    info.left = out.left;
    if (out.place) info.place = out.place;
    const otherBest = out.mine != null && out.mine !== out.result.score && out.mine !== previous?.score;
    if (otherBest) previous = { score: out.mine, result: {} };
    const number = info.runs - info.left;
    const reward = recordResult({ state, input: body, result: out.result, place: out.place, previous,
      repeat: repeat && (event !== 'race' || out.result.grid === grid()) });
    ui.last[event] = { ...out, number, previous, input: body, reward };
    log.runs.push({ input: body, score: out.result.score, result: { grid: out.result.grid }, number });
    if (event === 'long') {
      log.practice ??= {};
      log.practice[draft.round] = { result: out.result, input: body, number };
    }
    log = mergeHistory(log, read('pw-history', true));
    write('pw-history', JSON.stringify(log));
    if (!info.practice && (!previous || (info.lowerWins ? out.result.score < previous.score : out.result.score > previous.score))) {
      info.best = { score: out.result.score, result: out.result, input: body };
    }
    // Practice has no standings. Qualifying updates the grid, which only state can supply.
    if (event === 'quali' || otherBest || (!out.place && !info.practice)) {
      await refresh().catch(() => toast('Run saved. Standings may be out of date.', true));
    }
    ui.busy = false;
    if (body.round !== draft.round) {
      ui.before = null;
      render();
      toast('Run saved. A new race day has started.');
      return;
    }
    if (ui.auto && !noMotion() && out.result.trace) await watch(event, out.result);
    else { ui.before = null; render(); }
    const announcement = document.querySelector('#announcement');
    if (announcement) announcement.textContent = `${info.name}, ${fmt(event, out.result.score)}. ${out.left} runs left.`;
  } catch (error) {
    ui.before = null;
    let message = error.message;
    if (error.status === 409 || error.status === 429 || error.offline) {
      const before = state.events[event].left;
      try {
        await refresh();
        if (error.offline && state.events[event].left < before) {
          delete ui.last[event];
          message = 'The connection dropped, but your run counted.';
        } else if (error.offline) message = 'Connection dropped. Check your remaining runs before retrying.';
      }
      catch { if (error.offline) message = 'The connection dropped. Your run may have counted, so reload before you send another.'; }
    }
    ui.busy = false;
    render();
    toast(message, true);
  }
}

async function compare() {
  const result = latestResult();
  const { round } = state;
  openSheet('Hot Lap telemetry', '<p role="status">Loading rival laps…</p>');
  const target = dialog.querySelector('[role=status]');
  try {
    const [{ showComparison }, rivals] = await Promise.all([import('./telemetry.js'), api(`telemetry?round=${round.number}`)]);
    if (dialog.open && target.isConnected) showComparison(target, round, result, rivals, ui.last.quali?.previous?.result);
  } catch (error) { target.textContent = error.message; }
}

const actions = {
  championship, command,
  compare,
  career: d => toast(careerAction(d.id, state)),
  qualify: () => { actions.event({ id: 'quali' }); ui.tab = 'track'; },
  grandprix: () => { actions.event({ id: 'race' }); ui.tab = 'track'; },
  schedule,
  history: showHistory,
  inspect: d => {
    const { team, input } = ui.boardData.rows[d.id];
    openSheet(esc(team), `<p class="small">${pastRace()}</p><p>${esc(describe(input))}</p>${detailsOf(input)}`);
  },
  load: d => {
    const run = d.id === 'best' ? state.events[ui.event].best : entries()[d.id];
    ui.undo = runInput(ui.event, draft);
    loadInput(draft, run.input);
    ui.look = 'car';
    toast('Setup loaded. No run used.');
  },
  undo: () => { loadInput(draft, ui.undo); ui.undo = null; toast('Previous setup restored.'); },
  slot: (d) => { ui.slot = d.id; ui.look = d.id; },
  more: () => { ui.debrief = !ui.debrief; scrollTo(0, 0); },
  retry: loadBoard,
  reconnect: boot,
  repeat: () => send(true),
  tab: (d) => { ui.debrief = false; ui.tab = d.id; ui.look = 'car'; scrollTo(0, 0); if (d.id === 'standings') { if (!state.events[ui.event].practice) ui.board = ui.event; return loadBoard(); } },
  // from a line on the radio to the slider, tyre or part it is about
  fix: (d) => {
    if (d.id === 'grid') return actions.qualify();
    ui.tab = d.id === 'parts' ? 'car' : 'setup'; ui.look = 'car'; if (d.slot) ui.slot = d.slot; scrollTo(0, 0);
    if (WANTS[d.id] || d.id === 'mode' || d.item) requestAnimationFrame(() => {
      const row = d.item ? $app.querySelector(`[data-slot="${CSS.escape(d.slot)}"][data-id="${CSS.escape(d.item)}"]`)
        : document.querySelector(`#row-${d.id}`);
      if (d.item && row && row.getAttribute('aria-pressed') !== 'true') {
        const badge = document.createElement('small');
        badge.textContent = 'Driver pick';
        row.querySelector('.say').prepend(badge);
        row.setAttribute('aria-label', 'Driver pick. ' + row.getAttribute('aria-label'));
      }
      row?.scrollIntoView({ block: d.item ? 'nearest' : 'center', inline: 'center' });
      row?.classList.add('lit');
      (d.item ? row : row?.querySelector('input, button[aria-pressed=true]'))?.focus({ preventScroll: true });
    });
  },
  event: (d) => { scrollTo(0, 0); if (d.id !== ui.event) ui.debrief = false; ui.undo = null; ui.event = d.id; if (!state.events[d.id].practice) ui.board = d.id; },
  race: async (d) => {
    if (ui.busy || ui.loading) return;
    ui.loading = true;
    ui.debrief = false;
    scrollTo(0, 0);
    ui.race = Number(d.id);
    render();
    try { await refresh(); }
    catch (error) { ui.race = state.round.race; throw error; }
    finally { ui.loading = false; render(); }
    if (ui.tab === 'standings') await loadBoard();
  },
  length: (d) => { draft.longLaps = Number(d.id); },
  plan: (d) => { draft[d.key] = d.id; },
  part: (d) => { draft.car[d.slot] = d.id; ui.look = d.slot; },
  compound: (d) => { draft.compound = d.id; },
  laps: d => shiftLap(draft.stints, Number(d.i), Number(d.d)),
  stint: () => addStop(draft.stints),
  drop: d => removeStop(draft.stints, Number(d.i)),
  when: (d) => { ui.when = d.id; return loadBoard(); },
  board: (d) => { actions.event(d); if (ui.when === 'season') ui.when = 'today'; return loadBoard(); },
  share: async (d) => {
    const text = `Join my Pit Wall league with code ${d.id}: ${location.origin}`;
    try { await (navigator.share ? navigator.share({ text }) : navigator.clipboard.writeText(text).then(() => toast('Invite copied'))); }
    catch { toast(`League code: ${d.id}`); }
  },
  run: ready,
  // Only this panel changes. Leave the circuit and current scroll position alone.
  sound: (d) => {
    const restore = keepFocus();
    const playback = d.kind && choose(d.kind, d.id);
    if (!d.kind) {
      ui.sound = !ui.sound;
      if (!ui.sound) engineOff();
    }
    document.querySelector('#sound').innerHTML = soundPanel();
    restore();
    return playback;
  },
  replay: () => watch(ui.event, latestResult()),
  racePlan: () => ui.replan && send(false, { event: 'race', round: draft.round, ...structuredClone(ui.replan.input), calls: ui.replan.calls }),
};

document.addEventListener('click', async (e) => {
  const button = e.target.closest('[data-act]');
  if (!button || button.disabled) return;
  const act = button.dataset.act;
  if (act === 'skip') return skipStage();
  if (locked()) return;
  if (ui.sound && act !== 'sound') engineOff();
  if (dialog.open) dialog.close();
  if (act === 'close') return;
  try {
    const pending = actions[act](button.dataset);
    if (pending instanceof Promise) return await pending;
    if (dialog.open || act === 'sound') return;
    if (['length', 'plan', 'part', 'compound', 'laps', 'stint', 'drop', 'load', 'undo'].includes(act)) save();
    render();
  } catch (error) { toast(error.message, true); }
});

$app.addEventListener('input', (e) => {
  const { setup, volume } = e.target.dataset;
  if (volume) return setVolume(volume, e.target.value);
  if (setup) {
    draft.setup[setup] = Number(e.target.value);
    document.querySelector(`#v-${setup}`).textContent = e.target.value;
    document.querySelector('#tell').innerHTML = tell(setup);
    document.querySelector(`#h-${setup}`).innerHTML = hint(state.catalog.setup.find((s) => s.id === setup));
    ui.look = setup === 'rwing' ? 'rear' : setup === 'fwing' ? 'aero' : 'car';
    const host = document.querySelector('#garage');
    if (!host.classList.contains('on')) host.innerHTML = art();
    mountStage(host, { round: state.round, car: carSpec(), view: ui.look });
  } else if (e.target.id === 'attack') {
    draft.attack = Number(e.target.value);
    document.querySelector('#v-attack').textContent = e.target.value;
  } else return;
  if (setup === 'fwing' || setup === 'rwing' || e.target.id === 'attack') {
    const node = $app.querySelector('.tyre-outlook');
    if (node) node.innerHTML = tyreOutlook();
  }
  if (setup === 'cooling' || e.target.id === 'attack') {
    for (const node of $app.querySelectorAll('[data-risk]')) node.innerHTML = riskText();
  }
  save();
});

$app.addEventListener('change', (e) => {
  if (e.target.id === 'scope') { ui.scope = e.target.value; loadBoard().catch((x) => toast(x.message)); }
  if (e.target.id === 'engine-only') setEngineOnly(e.target.checked);
  if (e.target.id === 'auto') { ui.auto = e.target.checked; write('pw-auto', ui.auto ? 'on' : 'off'); }
  if (e.target.dataset.stint !== undefined) { draft.stints[e.target.dataset.stint].compound = e.target.value; save(); render(); }
});

$app.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (locked()) return;
  ui.submitting = true;
  const submit = e.target.querySelector('button:not([type=button])');
  submit.disabled = true;
  const form = e.target.dataset.form;
  const values = Object.fromEntries(new FormData(e.target));
  try {
    if (form === 'join') {
      ({ token } = await api('join', values));
      write('pw-token', token);
      scrollTo(0, 0);
      $app.innerHTML = '<p class="center muted">Preparing your car…</p>';
      return boot();
    } else {
      await api(form === 'new-league' ? 'league' : 'league/join', values);
      await refresh();
      toast(form === 'new-league' ? 'League created' : 'You joined the league');
    }
    ui.submitting = false;
    render();
  } catch (error) { toast(error.message, true); }
  finally { ui.submitting = false; submit.disabled = false; }
});

async function boot() {
  if (!token) return joinView();
  try { await refresh(); render(); if (ui.tab === 'standings') await loadBoard(); }
  catch (error) {
    if (error.status !== 401) {
      $app.innerHTML = `<div class="card"><p>${esc(error.message)}</p><button class="wide" data-act="reconnect">Try again</button></div>`;
      return;
    }
    try { localStorage.removeItem('pw-token'); } catch { /* storage blocked */ }
    token = null;
    joinView();
  }
}
// this number and --screens in style.css change together
if (sameRelease('12')) boot();

watchVersion({
  safe: () => !locked() && !dialog.open && !stageLive() && !document.activeElement?.matches('input[type=text], select'),
  must: () => ui.command || ui.busy || ui.submitting,
  notice: () => toast('A new version is ready. The game will update itself within a minute.'),
  before: () => sessionStorage.setItem('pw-ui', JSON.stringify({ tab: ui.tab, event: ui.event, board: ui.board, scope: ui.scope, when: ui.when })),
});

// New races start at midnight UTC: move to them once nothing is in progress.
let nextTry = 0;
setInterval(async () => {
  if (!state || document.hidden) return;
  const remaining = $app.querySelector('.left');
  if (remaining) remaining.textContent = timeLeft(state.round.endsAt);
  if (Date.now() < Math.max(state.round.endsAt, nextTry)) return;
  if (locked() || dialog.open || document.activeElement?.matches('input, select')) return;
  nextTry = Date.now() + 5_000 + Math.random() * 20_000;
  try { await actions.race({ id: 0 }); } catch { /* try again shortly */ }
}, 2_000);
