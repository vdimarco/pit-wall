import { trackMap, replay, replaying, telemetry, lapChart, carArt, helmet } from './graphics.js';
import { CHOICES, chosen, choose, volumeOf, setVolume } from './sound.js';
import { longRun } from './longrun.js';
import { watchVersion, sameRelease } from './reload.js';
import { mountStage, lookAt, playStage, skipStage, stageLive } from './stage.js';

const $app = document.querySelector('#app');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

let token = localStorage.getItem('pw-token');
let state;
const ui = { tab: 'track', event: 'quali', board: 'quali', scope: '', when: 'today', boardData: null, last: {}, busy: false };
// after an automatic reload, come back to the same screen
try { Object.assign(ui, JSON.parse(sessionStorage.getItem('pw-ui') || '{}')); } catch { /* start on the race tab */ }
ui.race = Number(localStorage.getItem('pw-race')) || 0;
let draft = JSON.parse(localStorage.getItem('pw-draft') || 'null');

async function api(path, body) {
  let res;
  let data;
  try {
    res = await fetch(`/api/${path}`, {
      method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(15_000),
      headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
    data = await res.json();
  } catch { throw Object.assign(new Error('No answer from the pit wall. Check your connection.'), { offline: true }); }
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}

let toastTimer;
function toast(message) {
  const el = document.querySelector('#toast');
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
  return `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(event === 'trap' ? 2 : 3)}`;
};

// ---- draft car ----
function defaultDraft() {
  const rain = state.round.weather.rain;
  const tyre = rain === 2 ? 'wet' : rain === 1 ? 'inter' : 'soft';
  const laps = state.round.laps;
  const half = Math.ceil(laps / 2);
  return {
    round: state.round.number,
    car: { engine: 'kestrel', aero: 'blade', suspension: 'steel', brakes: 'stock', driver: 'lindqvist', crew: 'solid' },
    setup: Object.fromEntries(state.catalog.setup.map((s) => [s.id, s.def])),
    compound: tyre,
    stints: rain ? [{ compound: tyre, laps }] : [{ compound: 'soft', laps: half }, { compound: 'medium', laps: laps - half }],
    attack: 3,
  };
}
const save = () => localStorage.setItem('pw-draft', JSON.stringify(draft));
const cost = () => Object.entries(state.catalog.parts).reduce((sum, [slot, g]) => sum + (g.items.find((i) => i.id === draft.car[slot])?.cost ?? 0), 0);

async function refresh() {
  const wanted = ui.race;
  let fresh = await api(`state?race=${wanted}`);
  // a new day starts again at the first race
  if (wanted && draft?.day && draft.day !== fresh.round.day) { ui.race = 0; fresh = await api('state?race=0'); }
  if (ui.race !== fresh.round.race) return; // moved on to another race while this one was loading
  state = fresh;
  localStorage.setItem('pw-race', ui.race);
  if (!draft) draft = defaultDraft();
  // drafts saved before a setting existed get its default
  for (const part of state.catalog.setup) draft.setup[part.id] ??= part.def;
  if (draft.day !== state.round.day) draft.plans = {};
  if (draft.round !== state.round.number) {
    // each race keeps its own tyres and stints for the day
    draft.plans[draft.round] = { compound: draft.compound, stints: draft.stints };
    const { compound, stints } = draft.plans[state.round.number] ?? defaultDraft();
    Object.assign(draft, { round: state.round.number, compound, stints });
    ui.last = {};
  }
  draft.day = state.round.day;
  draft.longLaps ??= 10;
  draft.mode ??= 'normal';
  draft.onRain ??= 'switch';
  draft.onSafety ??= 'pit';
  // practice is not on any board, so this browser keeps the latest one
  const kept = JSON.parse(localStorage.getItem('pw-long') || 'null');
  if (kept?.round === state.round.number && kept.team === state.player.team) ui.last.long ??= { result: kept.result };
  save();
}

// ---- views ----
const WEATHER = ['Dry', 'Damp', 'Heavy rain'];

const best = () => ui.last[ui.event]?.result ?? state.events[ui.event].best?.result;

// what the driver is asking for, in a few words
const WANTS = {
  fwing: ['More front wing', 'Less front wing'], rwing: ['More rear wing', 'Less rear wing'], gear: ['Longer gears', 'Shorter gears'], ride: ['Raise the car', 'Lower the car'],
  stiff: ['Stiffer suspension', 'Softer suspension'], bias: ['Brake bias forward', 'Brake bias rearward'], cooling: ['Open the cooling', 'Close the cooling'],
};
const wants = (l) => (l.way && WANTS[l.part]?.[l.way === 'down' ? 1 : 0]) ?? (WANTS[l.part] ? state.catalog.setup.find((s) => s.id === l.part).label : l.part === 'parts' ? 'Change parts' : l.part === 'tyres' ? 'Look at the tyres' : null);
const SIZE = { big: 'Costing a lot', medium: 'Worth fixing', small: 'Fine tuning' };
const pointer = (l) => (l.way ? `<svg class="way ${l.size ?? ''}" aria-hidden="true" viewBox="0 0 12 12"><path d="${l.way === 'up' ? 'M6 1.5L11 10H1Z' : 'M6 10.5L1 2h10Z'}"/></svg>` : `<i class="way mark ${l.size ?? ''}"></i>`);

// each line leads to the screen where it can be fixed
function radioCard(radio) {
  if (!radio) return '';
  return `<section class="radio"><div class="head-row"><h2>On the radio</h2><span class="small muted">${esc(radio.driver)}</span></div>
    ${radio.lines.map((l) => { const title = wants(l); const inner = `${pointer(l)}<span class="say">${title ? `<b>${title}</b>` : ''}<span class="small muted">“${esc(l.text)}”</span></span>${l.size ? `<span class="size small ${l.size}">${SIZE[l.size]}</span>` : ''}`;
    return title && l.part ? `<button class="line" data-act="fix" data-id="${l.part}">${inner}</button>` : `<div class="line">${inner}</div>`; }).join('')}</section>`;
}

function resultCard() {
  const event = ui.event;
  if (ui.live) return '<div class="card muted">Your car is on track. The result comes in at the line.</div>';
  const last = ui.last[event];
  const info = state.events[event];
  const result = best();
  if (!result) return `<div class="card muted">No ${esc(info.name)} run yet in this race. Set up your car, then send it out and your driver will report back.</div>`;
  if (event === 'long') return radioCard(result.radio) + longRun(result, state.catalog.tyres, fmt);
  const score = result.score;
  const prev = last?.previous;
  const better = prev && (info.lowerWins ? score < prev.score : score > prev.score);
  return `${radioCard(result.radio)}<section class="lap">
    <div class="row"><div><div class="small muted">${last ? 'Last run' : 'Your best'}</div><div class="time num">${fmt(event, score)}</div></div>${result.trace ? '<button class="plain" data-act="replay">Watch the lap</button>' : ''}</div>
    ${prev && !out(event, score) && !out(event, prev.score) ? `<div class="num ${better ? 'good' : 'slow'}">${gap(event, score, prev.score)} ${better ? 'new personal best' : 'off your best'}</div>` : ''}
    ${result.dnf ? `<div class="muted small">Did not finish: ${result.laps.length} of ${state.round.laps} laps</div>` : ''}
    ${result.grid ? `<div class="chips"><span class="chip">Started P${result.grid}</span><span class="chip">Engine failure risk ${result.risk}%</span></div>` : ''}
    ${result.sectors ? `<div class="sectors num">${result.sectors.map((s, i) => { const was = prev?.result.sectors?.[i]; return `<div class="${was === undefined ? '' : s <= was ? 'up' : 'down'}"><span class="small muted">S${i + 1}</span> <b>${s.toFixed(3)}</b>${was === undefined ? '' : `<br><span class="small ${s <= was ? 'good' : 'slow'}">${gap(event, s, was)}</span>`}</div>`; }).join('')}</div>` : ''}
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
function raceDayCard() {
  const { gp, gpSoon } = state.round;
  if (!gp) return gpSoon ? '<p class="card small muted">New race rules start with the next races: grid slots from your hot lap, safety cars, changing weather, engine modes and breakdowns.</p>' : '';
  const { forecast: f, safety } = gp;
  const wetter = f.rain > state.round.weather.rain;
  return `<div class="card"><h2 style="margin-top:0">Race day</h2>
    <div class="row"><span>Grid slot</span><b class="num">P${gp.grid} of ${gp.of}</b></div>
    <p class="small muted">${gp.hotLap ? 'From your best hot lap. A faster one moves you up.' : 'Set a hot lap first, or you start last.'}</p>
    <div class="row"><span>${wetter ? 'Rain' : f.rain ? 'Rain easing' : 'Track drying'}</span><b class="num">${Math.round(f.chance * 100)}%</b></div>
    <p class="small muted">Around laps ${f.from} to ${f.until}, turning ${SKY[f.rain]}.</p>
    <div class="row"><span>Safety car</span><b class="num">${Math.round(safety * 100)}%</b></div></div>`;
}
const choice = (act, options) => `<div class="seg">${options.map(([id, label]) => `<button data-act="plan" data-key="${act}" data-id="${id}" aria-pressed="${draft[act] === id}">${label}</button>`).join('')}</div>`;
const gpPlan = () => `<div class="card"><b>Engine mode</b><div style="margin-top:8px">${choice('mode', [['save', 'Save'], ['normal', 'Normal'], ['push', 'Push']])}</div>
    <p class="small muted" style="margin-top:6px">Push is faster, runs hotter and breaks more often.</p></div>
  <div class="card"><b>If the weather turns</b><div style="margin-top:8px">${choice('onRain', [['switch', 'Box for the right tyre'], ['stay', 'Keep to the plan']])}</div></div>
  <div class="card"><b>If the safety car comes out</b><div style="margin-top:8px">${choice('onSafety', [['pit', 'Take the next stop early'], ['stay', 'Keep to the plan']])}</div>
    <p class="small muted" style="margin-top:6px">A stop costs about 10 s less behind the safety car.</p></div>`;

const racePicker = (day = 'today') => {
  const { race, races } = state.round;
  return `<div class="races"><button data-act="race" data-id="${race - 1}" aria-label="Previous race" ${race && !ui.loading ? '' : 'disabled'}>‹</button>
    <span><b>Race ${race + 1}</b> <span class="muted">of ${races} ${day}</span></span>
    <button data-act="race" data-id="${race + 1}" aria-label="Next race" ${race < races - 1 && !ui.loading ? '' : 'disabled'}>›</button></div>`;
};

const soundName = (kind) => CHOICES[kind][chosen(kind)]?.name ?? 'off';
const soundPanel = () => `<button data-act="sound" aria-expanded="${!!ui.sound}">♪ ${soundName('music')} · Engine ${soundName('engine')}</button>
  ${ui.sound ? `<div class="card">${['music', 'engine'].map((kind) => `<h2>${kind === 'music' ? 'Music' : 'Engine'}</h2><div class="picks">
    ${[['off', { name: 'Off', about: 'Silence' }], ...Object.entries(CHOICES[kind])].map(([id, c]) => `<button data-act="sound" data-kind="${kind}" data-id="${id}" aria-pressed="${chosen(kind) === id}"><b>${c.name}</b><span class="small muted">${c.about}</span></button>`).join('')}</div>
    <label class="row small muted">Volume<input type="range" data-volume="${kind}" min="0" max="100" value="${volumeOf(kind)}"></label>`).join('')}</div>` : ''}`;

function trackView() {
  const { track, laps } = state.round;
  const { race, races } = state.round;
  const bumps = track.bump > 0.7 ? 'very bumpy' : track.bump > 0.4 ? 'bumpy' : 'smooth';
  const turn = (to, label, d) => `<button data-act="race" data-id="${to}" aria-label="${label}" ${to >= 0 && to < races && !ui.loading ? '' : 'disabled'}><svg aria-hidden="true" viewBox="0 0 18 18"><path d="${d}"/></svg></button>`;
  return `<div class="hero"><div id="stage">${trackMap(state.round, state.player.color, ui.live ? null : best()?.trace)}</div>
      ${ui.live ? '' : `<div class="over"><div class="turn">${turn(race - 1, 'Previous race', 'M11 3L5 9l6 6')}${turn(race + 1, 'Next race', 'M7 3l6 6-6 6')}</div><div class="title"><h1>${esc(track.name)}</h1><div>${esc(track.kind)}, ${(track.length / 1000).toFixed(1)} km, ${bumps}${ui.event === 'race' ? `, ${laps} laps` : ''}</div></div></div>`}</div>
    <div id="result">${ui.event === 'long' ? longPlan() : ui.event === 'race' ? raceDayCard() : ''}${resultCard()}<div class="sound" id="sound">${soundPanel()}</div></div>`;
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
const meters = (rows) => rows.map(([, v]) => `<span class="meter"><i style="width:${Math.max(6, Math.min(100, v * 10))}%"></i></span>`).join('');
const art = () => carArt(draft.car, draft.setup, state.player.color, state.catalog.tyres[ui.event === 'race' ? draft.stints[0].compound : draft.compound].color);

function carView() {
  const { parts, budget } = state.catalog;
  const spent = cost();
  return `<div class="side"><div class="garage"><div id="garage">${art()}</div></div></div>
    <div class="main">${Object.entries(parts).map(([slot, g]) => {
    const now = g.items.find((i) => i.id === draft.car[slot])?.cost ?? 0;
    const names = STATS[slot](g.items[0]).map(([label]) => label);
    return `<section class="part n${names.length}"><div class="head-row"><h2>${g.label}</h2><span class="cols">${names.map((n) => `<span>${n}</span>`).join('')}<span>Cost</span></span></div>${g.items.map((i) => {
      const on = draft.car[slot] === i.id; const d = i.cost - now; const stats = STATS[slot](i);
      return `<button class="option" data-act="part" data-slot="${slot}" data-id="${i.id}" aria-pressed="${on}" aria-label="${esc(i.name)}, costs ${i.cost}. ${esc(i.note)}. ${stats.map(([n, v]) => `${n} ${Math.round(Math.max(0, Math.min(10, v)))} of 10`).join(', ')}">
        <span class="say"><b>${i.name}</b><span class="small muted">${i.note}</span></span>${meters(stats)}<span class="cost num ${on ? '' : d < 0 ? 'good' : d && spent + d > budget ? 'bad' : ''}">${on ? i.cost : d ? `${d > 0 ? '+' : '−'}${Math.abs(d)}` : '0'}</span></button>`; }).join('')}</section>`; }).join('')}</div>`;
}

function tyreButtons(current, act, extra = '') {
  return `<div class="seg tyres">${Object.entries(state.catalog.tyres).map(([id, t]) =>
    `<button data-act="${act}" data-id="${id}" ${extra} aria-pressed="${current === id}"><span class="tyre" style="border-color:${t.color}"></span>${t.name}</button>`).join('')}</div>`;
}

// Beside each slider: what the driver asked for, or how far you have moved it since that run.
function hint(s) {
  const run = ui.last[ui.event]?.input ?? state.events[ui.event].best?.input;
  const was = run?.setup?.[s.id];
  if (was !== undefined && was !== draft.setup[s.id]) return `was ${was} last run`;
  const line = best()?.radio?.lines.find((l) => l.part === s.id && l.way);
  return line ? `<span class="ask ${line.size ?? ''}">${pointer(line)}${WANTS[s.id][line.way === 'up' ? 0 : 1]}</span>` : `${s.lo} to ${s.hi.toLowerCase()}`;
}

function setupView() {
  const sliders = `<div class="sliders">${state.catalog.setup.map((s) => `<div class="slide" id="row-${s.id}"><div class="row"><label for="s-${s.id}">${s.label}</label><span class="small hint" id="h-${s.id}">${hint(s)}</span></div>
    <input type="range" id="s-${s.id}" data-setup="${s.id}" min="${s.min}" max="${s.max}" value="${draft.setup[s.id]}"><b class="num" id="v-${s.id}">${draft.setup[s.id]}</b></div>`).join('')}</div>`;
  const header = `<div class="side"><div class="garage"><div id="garage">${art()}</div></div>${ui.event === 'race' ? '' : tyreButtons(draft.compound, 'compound')}</div>`;
  if (ui.event !== 'race') return `${header}<div class="main">${sliders}</div>`;
  const total = draft.stints.reduce((a, s) => a + s.laps, 0);
  return `${header}<div class="main"><h2>Race plan</h2><div class="card">
    ${draft.stints.map((s, i) => `<div class="stint">
      <select data-stint="${i}" aria-label="Stint ${i + 1} tyre">${Object.entries(state.catalog.tyres).map(([id, t]) => `<option value="${id}" ${s.compound === id ? 'selected' : ''}>${t.name}</option>`).join('')}</select>
      <button data-act="laps" data-i="${i}" data-d="-1" aria-label="One lap less">−</button><b class="num">${s.laps}</b>
      <button data-act="laps" data-i="${i}" data-d="1" aria-label="One lap more">+</button>
      <button data-act="drop" data-i="${i}" aria-label="Remove stint" ${draft.stints.length === 1 ? 'disabled' : ''}>×</button></div>`).join('')}
    <div class="row" style="margin-top:10px"><span class="num ${total === state.round.laps ? 'good' : 'bad'}">${total} / ${state.round.laps} laps</span>
      <button data-act="stint" ${draft.stints.length >= 4 ? 'disabled' : ''}>Add pit stop</button></div>
    ${state.round.weather.rain ? '' : '<p class="small muted">Dry race: use at least two different tyres.</p>'}</div>
    <div class="card">${attackSlider()}</div>
    ${state.round.gp ? gpPlan() : ''}
    <h2>Setup</h2>${sliders}</div>`;
}

function standingsView() {
  const data = ui.boardData;
  const season = ui.when === 'season';
  const scopes = [['', 'Everyone'], ...state.leagues.map((l) => [l.code, l.name])];
  let list = '<p class="muted center">Loading…</p>';
  if (data) {
    if (season) {
      list = data.rows.length ? `<ol class="board">${data.rows.map((r, i) => `<li class="${r.you ? 'you' : ''}"><span class="pos num">${i + 1}</span><span class="dot" style="background:${esc(r.color)}"></span><span class="name">${esc(r.team)}</span><span class="num">${r.points} pts · ${r.wins} W</span></li>`).join('')}</ol>`
        : '<p class="muted card">Points are awarded when the day ends. Your best result of the day in each competition counts.</p>';
    } else {
      list = data.rows.length ? `<ol class="board">${data.rows.map((r, i) => `<li class="${r.you ? 'you' : ''}"><span class="pos num">${i + 1}</span><span class="dot" style="background:${esc(r.color)}"></span>
        <span class="name">${esc(r.team)}${r.bot ? '<span class="tag">AI</span>' : ''}${r.input ? `<br><span class="small muted">${esc(Object.values(r.input.car).join(' · '))}</span>` : ''}</span>
        <span class="num">${i ? gap(ui.board, r.score, data.rows[0].score) : fmt(ui.board, r.score)}</span></li>`).join('')}</ol>`
        : '<p class="muted card">Nobody has set a result here.</p>';
    }
  }
  return `${season || (ui.when === 'yesterday' && state.round.previousRaces === 1) ? '' : racePicker(ui.when)}<div class="seg">${[['today', 'Today'], ['yesterday', 'Yesterday'], ['season', 'Season']].map(([id, label]) =>
      `<button data-act="when" data-id="${id}" aria-pressed="${ui.when === id}">${label}</button>`).join('')}</div>
    ${scopes.length < 2 ? '' : `<select id="scope" aria-label="Who to compare with" style="margin-top:8px">${scopes.map(([v, n]) => `<option value="${esc(v)}" ${ui.scope === v ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`}
    ${ui.when === 'yesterday' ? '<p class="small muted" style="margin-top:8px">These races are closed, so every team’s parts are shown.</p>' : ''}
    ${list}`;
}

function leagueView() {
  return `<h1>${esc(state.player.team)}</h1>
    <h2>Your leagues</h2>
    ${state.leagues.map((l) => `<div class="card row"><span><b>${esc(l.name)}</b><br><span class="small muted">${l.size} team${l.size === 1 ? '' : 's'} · code <b>${l.code}</b></span></span>
      <button data-act="share" data-id="${l.code}">Invite</button></div>`).join('') || '<p class="muted">Start a league and send the code to your rivals.</p>'}
    <h2>Join with a code</h2><form data-form="join-league"><input type="text" name="code" placeholder="6-letter code" maxlength="6" autocapitalize="characters" required><button class="plain" style="margin-top:8px;width:100%">Join league</button></form>
    <h2>Start a league</h2><form data-form="new-league"><input type="text" name="name" placeholder="League name" maxlength="20" required><button class="plain" style="margin-top:8px;width:100%">Create league</button></form>`;
}

// Always on screen, on every tab: the race, the weather, your place, the gap, your best, the budget and your runs.
function strip() {
  const { track, weather, race, races, endsAt } = state.round;
  const standings = ui.tab === 'standings' || ui.tab === 'league';
  const event = standings ? ui.board : ui.event;
  // while a new lap is on track its result stays secret
  const info = (ui.live || ui.busy) && ui.before?.event === event ? { ...state.events[event], ...ui.before } : state.events[event];
  const { place, best: mine } = info;
  const spent = cost(); const { budget } = state.catalog; const unit = event === 'trap' ? ', km/h' : '';
  const hours = Math.max(0, Math.floor((endsAt - Date.now()) / 3_600_000));
  const cell = (label, value, extra = '', name = '') => `<div class="${name}"><span>${label}</span><b class="num">${value}${extra && `<small>${extra}</small>`}</b></div>`;
  // a Grand Prix time is long, so it is cut to a tenth here
  const short = (v) => (event === 'race' ? fmt(event, v).replace(/(\.\d)\d+$/, '$1') : fmt(event, v).replace(' km/h', ''));
  const away = (a, b) => Math.abs(a - b).toFixed(event === 'trap' ? 1 : 3);
  const chase = !place ? '' : !mine ? cell('To beat', short(place.leader.score), '', 'to') : out(event, mine.score) ? cell('To beat', short(place.leader.score), '', 'to')
    : place.position === 1 ? cell(place.behind ? `Ahead of ${esc(place.behind.team)}` : 'Gap', place.behind ? (out(event, place.behind.score) ? 'DNF' : away(mine.score, place.behind.score)) : '–', '', 'to lead')
      : cell(place.ahead ? `To ${esc(place.ahead.team)}` : 'Gap', place.ahead ? away(mine.score, place.ahead.score) : 'Level', '', 'to chase');
  return `<header class="strip"><div class="where"><span><b>${esc(track.name)}</b> · Race ${race + 1} of ${races}<span class="left"> · ${hours ? `${hours} h left` : 'under 1 h left'}</span></span><span class="sky">${WEATHER[weather.rain]}, ${weather.temp} °C</span></div>
    <div class="stats">${place ? cell('Position', mine ? `P${place.position}` : '–', `/${place.field}`, 'pos') + chase + cell(`Your best${unit}`, mine ? short(mine.score) : '–', '', 'mine') : cell('Practice', 'No points', '', 'practice')}${cell('Budget', spent, `/${budget}`, spent > budget ? 'money bust' : 'money')}${cell('Runs', info.left, '', 'runs')}</div></header>
    ${ui.tab === 'league' ? '' : `<div class="events">${Object.entries(state.events).filter(([, e]) => !standings || !e.practice).map(([id, e]) => `<button data-act="${standings ? 'board' : 'event'}" data-id="${id}" aria-pressed="${event === id && !(standings && ui.when === 'season')}" ${ui.live || ui.busy ? 'disabled' : ''}>${e.name}</button>`).join('')}</div>`}`;
}

function footer() {
  const info = state.events[ui.event];
  const over = cost() > state.catalog.budget;
  const next = !over && !info.left && state.round.race < state.round.races - 1;
  return `<footer><button class="primary" data-act="${next ? 'race' : 'run'}" data-id="${state.round.race + 1}" ${over || (!info.left && !next) || ui.busy || ui.live || ui.loading ? 'disabled' : ''}>${ui.loading ? 'Loading…' : ui.busy || ui.live ? 'On track…' : over ? `Over budget by ${cost() - state.catalog.budget}` : next ? 'No runs left. Next race' : !info.left ? 'No runs left' : ui.event === 'long' ? `Run ${draft.longLaps} laps` : 'Send it out'}</button>
    <nav>${[['track', 'Race'], ['car', 'Car'], ['setup', 'Setup'], ['standings', 'Standings']].map(([id, label]) =>
      `<button data-act="tab" data-id="${id}" aria-current="${ui.tab === id || (id === 'standings' && ui.tab === 'league') ? 'page' : 'false'}">${label}</button>`).join('')}</nav></footer>`;
}

function render() {
  const views = { track: trackView, car: carView, setup: setupView, standings: standingsView, league: leagueView };
  const extra = ui.tab === 'standings' ? '<button class="plain wide" data-act="tab" data-id="league">Leagues and invites</button>' : '';
  $app.dataset.view = ui.tab;
  $app.classList.toggle('racing', !!ui.live);
  $app.innerHTML = strip() + `<div class="view">${views[ui.tab]()}${extra}</div>` + footer();
  if (ui.tab === 'car' || ui.tab === 'setup') mountStage(document.querySelector('#garage'), { round: state.round, car: carSpec(), view: ui.look ?? 'car' });
  if (ui.tab === 'track') mountStage(document.querySelector('#stage'), { round: state.round, car: carSpec() });
}

const carSpec = () => ({ car: draft.car, setup: draft.setup, color: state.player.color, ring: state.catalog.tyres[ui.event === 'race' ? draft.stints[0].compound : draft.compound].color });
// The televised lap when this device can draw it, the car on the map when it cannot.
// Every team on this board, out on track with you, nearest first each way. A Hot Lap ends at the real gaps between lap times; a Grand Prix shows them all through the last lap. A Speed Trap has no gaps, so cars run in board order.
async function field(event, r) {
  try {
    const { rows } = await api(`board?event=${event}&round=${state.round.number}`);
    const out = (score) => event === 'race' && score >= 90000; // did not finish
    const mine = r.score; if (mine === undefined || out(mine)) return null;
    const me = rows.findIndex((q) => q.you); const level = rows[me]?.score === mine; // equal scores keep the order of the board
    const up = (q) => (level ? rows.indexOf(q) < me : state.events[event].lowerWins ? q.score < mine : q.score > mine);
    const list = rows.filter((q) => !q.you && !out(q.score)).map((q) => ({ team: q.team, color: q.color, behind: !up(q), off: Math.abs(q.score - mine), ...(event === 'trap' ? { note: q.score.toFixed(1) } : { over: q.score - mine }), ...(event === 'race' && { fixed: true }) }));
    const near = list.sort((x, y) => x.off - y.off).slice(0, 23); const ups = (l) => l.filter((q) => !q.behind).length; near.first = ups(list) - ups(near); return near;
  } catch { return null; }
}
async function watch(event, r) {
  if (!r?.trace) return;
  ui.live = true;
  render();
  scrollTo(0, 0);
  const rivals = await field(event, r);
  const shown = await playStage({ rivals, map: state.round.track.path, trace: r.trace, gears: r.gears, seconds: event === 'quali' ? r.score : r.laps?.at(-1) ?? null, sectors: r.sectors, team: (event === 'race' ? 'Final lap · ' : '') + state.player.team, color: state.player.color });
  ui.live = false;
  ui.before = null;
  render();
  if (!shown) replay(r.trace, r.gears, event === 'quali' ? r.score : null);
}

function joinView() {
  $app.dataset.view = 'join';
  $app.innerHTML = `<div class="garage"><div id="garage"></div></div><div class="welcome"><h1>Pit Wall</h1><p class="muted">You don't drive. You build the car, set it up, call the strategy, and beat everyone else's.</p>
    <form data-form="join" class="card"><label for="team">Team name</label><input type="text" id="team" name="team" maxlength="20" required autocomplete="off">
    <div class="row" style="margin:10px 0"><label for="color">Team colour</label><input type="color" id="color" name="color" value="#ff5a36"></div>
    <button class="primary">Start your team</button></form></div>`;
  const show = () => mountStage(document.querySelector('#garage'), { view: 'car', car: { car: { engine: 'kestrel', aero: 'blade' }, setup: { fwing: 6, rwing: 6 }, color: document.querySelector('#color').value, ring: '#ff4d4d' } });
  // a drawing of the car stands in until the 3D one is ready
  const sketch = () => { const box = document.querySelector('#garage'); if (!box.classList.contains('on')) box.innerHTML = `<div class="sketch">${carArt({ engine: 'kestrel', aero: 'blade' }, { fwing: 6, rwing: 6 }, document.querySelector('#color').value, '#ff4d4d')}</div>`; };
  sketch(); show();
  document.querySelector('#color').addEventListener('input', sketch);
  document.querySelector('#color').addEventListener('change', show);
}

async function loadBoard() {
  ui.boardData = null;
  render();
  if (Date.now() >= state.round.endsAt) { await refresh(); render(); } // the day ended while the page was open
  const league = ui.scope ? `&league=${ui.scope}` : '';
  const round = `&round=${ui.when === 'yesterday' ? state.round.previous : state.round.number}`;
  const wanted = () => `${ui.when}:${ui.board}:${ui.scope}:${state.round.number}`;
  const key = wanted();
  const data = await api(ui.when === 'season' ? `season?${league.slice(1)}` : `board?event=${ui.board}${round}${league}`);
  if (key !== wanted()) return;
  ui.boardData = data;
  if (ui.tab === 'standings') render();
}

async function send() {
  const event = ui.event;
  ui.before = { event, place: state.events[event].place, best: state.events[event].best };
  ui.busy = true;
  ui.tab = 'track';
  render();
  scrollTo(0, 0);
  try {
    const previous = state.events[event].best;
    const body = { event, round: state.round.number, car: draft.car, setup: draft.setup,
      ...(event === 'race' ? { stints: draft.stints, attack: draft.attack, mode: draft.mode, onRain: draft.onRain, onSafety: draft.onSafety } : { compound: draft.compound }),
      ...(event === 'long' && { laps: draft.longLaps, attack: draft.attack }) };
    const out = await api('run', body);
    ui.last[event] = { ...out, previous, input: body };
    if (event === 'long') localStorage.setItem('pw-long', JSON.stringify({ round: state.round.number, team: state.player.team, result: out.result }));
    // the run has counted: show that at once, whatever happens to the next request
    const info = state.events[event];
    info.left = Math.max(0, info.left - 1);
    if (!info.practice && (!previous || (info.lowerWins ? out.result.score < previous.score : out.result.score > previous.score))) info.best = { score: out.result.score, result: out.result };
    await refresh().catch(() => {});
    ui.busy = false;
    if (out.result.trace) await watch(event, out.result); else { ui.before = null; render(); }
  } catch (error) {
    ui.busy = false;
    ui.before = null;
    let message = error.message;
    if (error.status === 409 || error.offline) {
      const before = state.events[event].left;
      try { await refresh(); if (error.offline) message = state.events[event].left < before ? 'The connection dropped, but your run counted. Your best is shown here.' : 'The connection dropped before the run started. No run was used.'; }
      catch { if (error.offline) message = 'The connection dropped. Your run may have counted, so reload before you send another.'; }
    }
    render();
    toast(message);
  }
}

const actions = {
  tab: (d) => { ui.tab = d.id; ui.look = 'car'; scrollTo(0, 0); if (d.id === 'standings') { if (!state.events[ui.event].practice) ui.board = ui.event; return loadBoard(); } },
  // from a line on the radio to the slider, tyre or part it is about
  fix: (d) => {
    ui.tab = d.id === 'parts' ? 'car' : 'setup'; ui.look = 'car'; scrollTo(0, 0);
    if (WANTS[d.id]) requestAnimationFrame(() => { const row = document.querySelector(`#row-${d.id}`); row?.scrollIntoView({ block: 'center' }); row?.classList.add('lit'); });
  },
  event: (d) => { ui.event = d.id; if (!state.events[d.id].practice) ui.board = d.id; },
  race: async (d) => {
    if (ui.busy || ui.loading) return;
    ui.loading = true;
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
  laps: (d) => { const s = draft.stints[d.i]; s.laps = Math.max(1, Math.min(state.round.laps, s.laps + Number(d.d))); },
  stint: () => {
    const longest = draft.stints.reduce((a, b) => (b.laps > a.laps ? b : a));
    const half = Math.max(1, Math.floor(longest.laps / 2));
    longest.laps = Math.max(1, longest.laps - half);
    draft.stints.push({ compound: longest.compound, laps: half });
  },
  drop: (d) => { const [gone] = draft.stints.splice(Number(d.i), 1); draft.stints.at(-1).laps += gone.laps; },
  when: (d) => { ui.when = d.id; return loadBoard(); },
  board: (d) => { ui.board = d.id; ui.event = d.id; if (ui.when === 'season') ui.when = 'today'; return loadBoard(); },
  share: async (d) => {
    const text = `Join my Pit Wall league with code ${d.id}: ${location.origin}`;
    try { await (navigator.share ? navigator.share({ text }) : navigator.clipboard.writeText(text).then(() => toast('Invite copied'))); }
    catch { toast(`League code: ${d.id}`); }
  },
  run: send,
  // redraws only the sound box, so a replay in progress keeps going
  sound: (d) => {
    if (d.kind) choose(d.kind, d.id); else ui.sound = !ui.sound;
    document.querySelector('#sound').innerHTML = soundPanel();
  },
  replay: () => watch(ui.event, best()),
  skip: () => skipStage(),
};

$app.addEventListener('click', async (e) => {
  const button = e.target.closest('[data-act]');
  if (!button || button.disabled) return;
  const act = button.dataset.act;
  try {
    const pending = actions[act](button.dataset);
    save();
    if (act !== 'run' && act !== 'replay' && act !== 'skip' && act !== 'sound' && act !== 'race') render();
    await pending;
  } catch (error) { toast(error.message); }
});

$app.addEventListener('input', (e) => {
  const { setup, volume } = e.target.dataset;
  if (volume) return setVolume(volume, e.target.value);
  if (setup) {
    draft.setup[setup] = Number(e.target.value);
    document.querySelector(`#v-${setup}`).textContent = e.target.value;
    document.querySelector(`#h-${setup}`).innerHTML = hint(state.catalog.setup.find((s) => s.id === setup));
    ui.look = setup === 'rwing' ? 'rear' : setup === 'fwing' ? 'aero' : 'car';
    const host = document.querySelector('#garage');
    if (host.classList.contains('on')) mountStage(host, { round: state.round, car: carSpec(), view: ui.look }); else host.innerHTML = art();
  } else if (e.target.id === 'attack') {
    draft.attack = Number(e.target.value);
    document.querySelector('#v-attack').textContent = e.target.value;
  } else return;
  save();
});

$app.addEventListener('change', (e) => {
  if (e.target.id === 'scope') { ui.scope = e.target.value; loadBoard().catch((x) => toast(x.message)); }
  if (e.target.dataset.stint !== undefined) { draft.stints[e.target.dataset.stint].compound = e.target.value; save(); }
});

$app.addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target.dataset.form;
  const values = Object.fromEntries(new FormData(e.target));
  try {
    if (form === 'join') {
      ({ token } = await api('join', values));
      localStorage.setItem('pw-token', token);
      await refresh();
    } else {
      await api(form === 'new-league' ? 'league' : 'league/join', values);
      await refresh();
      toast(form === 'new-league' ? 'League created' : 'You joined the league');
    }
    render();
  } catch (error) { toast(error.message); }
});

async function boot() {
  if (!token) return joinView();
  try { await refresh(); render(); if (ui.tab === 'standings') await loadBoard(); }
  catch (error) {
    if (error.status !== 401) return ($app.innerHTML = `<p class="card">${esc(error.message)}. Reload to try again.</p>`);
    localStorage.removeItem('pw-token');
    token = null;
    joinView();
  }
}
// this number and --screens in style.css change together
if (sameRelease('2')) boot();

watchVersion({
  safe: () => !ui.busy && !replaying() && !stageLive() && !document.activeElement?.matches('input[type=text], select'),
  before: () => sessionStorage.setItem('pw-ui', JSON.stringify({ tab: ui.tab, event: ui.event, board: ui.board, scope: ui.scope, when: ui.when })),
});

// New races start at midnight UTC: move to them once nothing is in progress.
let nextTry = 0;
setInterval(async () => {
  if (!state || document.hidden || Date.now() < Math.max(state.round.endsAt, nextTry)) return;
  if (ui.busy || ui.loading || ui.live || replaying() || document.activeElement?.matches('input, select')) return;
  nextTry = Date.now() + 5_000 + Math.random() * 20_000;
  try { await refresh(); render(); if (ui.tab === 'standings') await loadBoard(); } catch { /* try again shortly */ }
}, 2_000);
