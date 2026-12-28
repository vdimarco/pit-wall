// A device-local team career. No upgrade, contract or reward changes a submitted car or score.
import { helmet } from './graphics.js';
import { clock } from './scene/replay.js';

const EVENTS = { quali: 'Hot Lap', race: 'Grand Prix', trap: 'Speed Trap' };
const PROJECTS = {
  wing: { name: 'Front wing', event: 'quali' },
  turbo: { name: 'Turbocharger', event: 'trap' },
  crew: { name: 'Pit garage', event: 'race' },
  factory: { name: 'Factory' },
};
const COST = [20, 80, 180];
const UNLOCK = [1, 2, 4];
const SIGNING = 50;
const DRIVERS = {
  lindqvist: {
    name: 'E. Lindqvist', color: '#ffd23f', line: 'Give me one stop at most in the Grand Prix. I’ll make the tyres last.',
    meets: ({ event, result }) => event === 'race' && result.stints?.length <= 2,
  },
  moreau: {
    name: 'C. Moreau', color: '#48abff', line: 'Pick me for a damp or wet start. Any scored event will do.',
    meets: ({ round }) => round.weather.rain > 0,
  },
  vasquez: {
    name: 'I. Vasquez', color: '#ff5a36', line: 'Give me a Hot Lap time to beat. I want a new personal best.',
    meets: ({ event, improved }) => event === 'quali' && improved,
  },
};
const faster = (event, a, b) => event === 'trap' ? a > b : a < b;
const level = team => 1 + Math.floor(team.xp / 100);
const esc = value => String(value).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const isMap = value => value && typeof value === 'object' && !Array.isArray(value);
const temporary = new Map();

function read(state) {
  const key = 'pw-career-v1:' + state.player.team;
  const team = { xp: 0, credits: 0, finishes: 0, wins: 0, rivals: 0, days: 0,
    projects: {}, contracts: [], records: {}, races: {} };
  let saved;
  let local = true;
  try { saved = JSON.parse(localStorage.getItem(key)); }
  catch { local = false; }
  if (temporary.has(key)) { saved = temporary.get(key); local = false; }
  if (saved) {
    for (const k of Object.keys(team)) {
      if (typeof team[k] === 'number' && Number.isSafeInteger(saved[k]) && saved[k] >= 0) team[k] = saved[k];
    }
    for (const id of Object.keys(PROJECTS)) {
      const n = saved.projects?.[id];
      if (Number.isInteger(n) && n > 0 && n <= COST.length) team.projects[id] = n;
    }
    team.contracts = Object.keys(DRIVERS).filter(id => Array.isArray(saved.contracts) && saved.contracts.includes(id));
    if (isMap(saved.records)) team.records = saved.records;
    if (Number.isInteger(saved.day)) team.day = saved.day;
    if (saved.day === state.round.day && isMap(saved.races)) team.races = saved.races;
  }
  function save() {
    try { localStorage.setItem(key, JSON.stringify(team)); temporary.delete(key); }
    catch { temporary.set(key, team); }
  }
  return { team, local, save };
}

// Called after the server accepts the attempt, with the remaining run count from the response.
// A board position represents the best run so far, which may differ from the latest attempt.
export function recordResult({ state, input, result, place, previous }) {
  const { event } = input;
  const { round } = state;
  if (!Object.hasOwn(EVENTS, event) || input.round !== round.number || result.dnf ||
      !Number.isFinite(result.score) || result.score <= 0) return '';
  const { team, save } = read(state);
  if (team.day > round.day) return '';
  const { runs, left } = state.events[event];
  const attempt = runs - left;
  if (!Number.isInteger(attempt) || attempt < 1 || attempt > runs) return '';
  const first = !isMap(team.races[round.number]);
  if (first) team.races[round.number] = {};
  const race = team.races[round.number];
  if (!Array.isArray(race[event]?.attempts)) race[event] = { attempts: [] };
  const board = race[event];
  if (board.attempts.includes(attempt)) return '';
  board.attempts.push(attempt);
  if (team.day !== round.day) { team.day = round.day; team.days++; }
  team.finishes++;
  // A second tab can have an older best than the one already recorded on this device.
  if (previous && !previous.result?.dnf && (!board.best || faster(event, previous.score, board.best))) {
    board.best = previous.score;
  }
  const improved = board.best && faster(event, result.score, board.best);
  const best = !board.best || improved;
  if (best) board.best = result.score;
  const { id, name } = round.track;
  if (!isMap(team.records[id])) team.records[id] = { name };
  const record = team.records[id];
  if (!Number.isFinite(record[event]) || faster(event, result.score, record[event])) record[event] = result.score;

  let credits = 20 + (first ? 10 * (team.projects.factory ?? 0) : 0);
  let xp = 10 + (improved ? 5 : 0);
  for (const [id, project] of Object.entries(PROJECTS)) {
    if (project.event === event) xp += 5 * (team.projects[id] ?? 0);
  }
  const bonuses = [];
  if (board.target && faster(event, result.score, board.target.score)) {
    team.rivals++;
    xp += 20;
    bonuses.push('Rival beaten');
    delete board.target;
    board.caught = true;
  }
  if (best && place?.ahead && !board.target && !board.caught) {
    board.target = { team: place.ahead.team, score: place.ahead.score };
  }
  if (best && place?.position === 1 && !board.won) {
    board.won = true;
    team.wins++;
    credits += 30;
    bonuses.push('P1');
  }
  const driver = input.car?.driver;
  if (team.contracts.includes(driver) && !race[driver] && DRIVERS[driver].meets({ round, event, result, improved })) {
    race[driver] = true;
    xp += 30;
    bonuses.push('Contract met');
  }
  const oldLevel = level(team);
  team.xp += xp;
  team.credits += credits;
  if (level(team) > oldLevel) bonuses.push(`Level ${level(team)}`);
  save();
  return [`+${xp} XP`, `+${credits} cr`, ...bonuses].join(' · ');
}

export function careerAction(id, state) {
  const { team, save } = read(state);
  if (team.day > state.round.day) return 'A new race day has started. Reload before spending credits.';
  if (Object.hasOwn(PROJECTS, id)) {
    const stage = team.projects[id] ?? 0;
    if (stage >= COST.length || level(team) < UNLOCK[stage]) return;
    if (team.credits < COST[stage]) return 'Earn more credits with a scored run.';
    team.projects[id] = stage + 1;
    team.credits -= COST[stage];
    save();
    return `${PROJECTS[id].name} developed to stage ${stage + 1}.`;
  }
  if (Object.hasOwn(DRIVERS, id) && !team.contracts.includes(id)) {
    if (team.credits < SIGNING) return 'Earn more credits with a scored run.';
    team.contracts.push(id);
    team.credits -= SIGNING;
    save();
    return `${DRIVERS[id].name} signed. Select this driver in Car to take on the challenge.`;
  }
}

function score(event, value) {
  if (!Number.isFinite(value)) return '–';
  return event === 'trap' ? value.toFixed(2) : clock(value, true);
}
function offer(id, name, action, cost, team) {
  return `<button data-act="career" data-id="${id}" aria-label="${action} ${name} for ${cost} credits" ${team.credits < cost ? 'disabled' : ''}>
    ${action} <b class="num">${cost} cr</b></button>`;
}

function development(team) {
  return Object.entries(PROJECTS).map(([id, { name, event }]) => {
    const stage = team.projects[id] ?? 0;
    const done = stage === COST.length;
    const next = done ? stage : stage + 1;
    const benefit = event ? `+${5 * next} XP per ${EVENTS[event]}` : `+${10 * next} cr on the first finish of each race`;
    const control = done ? '<b class="good">Max</b>' : level(team) < UNLOCK[stage]
      ? `<span class="muted">Level ${UNLOCK[stage]}</span>` : offer(id, name, 'Develop', COST[stage], team);
    return `<div class="career-item"><div><b>${name}</b> <span class="muted">· Stage ${stage}</span>
      <p>${done ? '' : 'Next · '}${benefit}</p></div>${control}</div>`;
  }).join('');
}

function contracts(team, race) {
  return Object.entries(DRIVERS).map(([id, { name, line, color }]) => {
    const control = team.contracts.includes(id) ? `<b class="good">${race[id] ? 'Met' : 'Signed'}</b>`
      : offer(id, name, 'Sign', SIGNING, team);
    return `<div class="career-item"><div><b>${helmet(color)}${name}</b><p>“${line}”</p></div>${control}</div>`;
  }).join('');
}

function targets(race, round) {
  const targets = Object.entries(EVENTS).filter(([event]) => race[event]?.target);
  if (!targets.length) return '';
  return `<section class="career-target"><h2>Rivals at ${esc(round.track.name)}</h2>
    <p>Beat each mark for 20 XP before the day ends.</p>
    ${targets.map(([event, name]) => {
      const target = race[event].target;
      return `<div class="career-item"><div><b>${esc(target.team)}</b><p>${name}</p></div>
        <strong class="num">${score(event, target.score)}${event === 'trap' ? ' km/h' : ''}</strong></div>`;
    }).join('')}</section>`;
}

function records(team) {
  const tracks = Object.values(team.records).filter(r => typeof r?.name === 'string');
  if (!tracks.length) return '<p>Finish a scored event to set your first circuit record.</p>';
  return `<table><thead><tr><th>Circuit</th><th>Hot Lap</th><th>GP</th><th>km/h</th></tr></thead>
    <tbody>${tracks.map(r => `<tr><th scope="row">${esc(r.name)}</th>
      ${Object.keys(EVENTS).map(event => `<td class="num">${score(event, r[event])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

function milestone(team) {
  const tracks = Object.values(team.records);
  const goals = [
    [team.finishes, 'Finish a Hot Lap, Grand Prix or Speed Trap.'],
    [Object.keys(team.projects).length, 'Develop your first part or facility.'],
    [team.rivals, 'Beat a rival’s target.'],
    [tracks.some(t => t?.race && t.quali && t.trap), 'Score in all three events at one circuit.'],
    [team.contracts.length, 'Sign a driver.'],
    [tracks.length >= 5, `Set a record at all five circuits (${tracks.length}/5).`],
    [team.wins, 'Take P1 on a daily board.'],
  ];
  const next = goals.find(([done]) => !done);
  return `<div class="career-goal"><strong>Milestones · ${goals.filter(([done]) => done).length}/${goals.length}</strong>
    ${next ? next[1] : 'Every milestone reached.'}</div>`;
}

export function careerView(state) {
  const { team, local } = read(state);
  const { player, round } = state;
  const race = team.races[round.number] ?? {};
  const color = /^#[a-f0-9]{6}$/i.test(player.color) ? player.color : 'var(--accent)';
  return `<div class="career">
    <section class="career-overview">
      <div class="career-heading"><div><p>Team career</p><h1 style="border-color:${color}">${esc(player.team)}</h1></div>
        <div><p>Prize credits</p><strong class="num">${team.credits} cr</strong></div></div>
      <div class="row"><b>Level ${level(team)}</b><span class="muted num">${team.xp} XP · ${100 - team.xp % 100} to next level</span></div>
      <progress max="100" value="${team.xp % 100}" aria-label="Team level progress"></progress>
      <dl>${[['Finishes', team.finishes], ['P1s', team.wins], ['Rivals beaten', team.rivals], ['Days', team.days]]
        .map(([label, value]) => `<div><dt>${label}</dt><dd class="num">${value}</dd></div>`).join('')}</dl>
      ${milestone(team)}
      <p>${local ? 'Saved on this device.' : 'Storage unavailable. Progress lasts until reload.'} Career rewards leave the daily budget and scores unchanged.</p>
    </section>
    <div>${targets(race, round)}
      <h2>Development</h2>
      <p>Finish a scored run for 10 XP and 20 credits. Improve your best for 5 extra XP. Take P1 for 30 extra credits once per event in each race.</p>
      ${development(team)}
    </div>
    <div><h2>Driver contracts</h2>
      <p>Sign a driver, then select them in Car. Meet their goal for 30 XP once per driver in each race.</p>
      ${contracts(team, race)}
      <h2>Personal records</h2>
      ${records(team)}
      <p>P1s count when set, even if another team takes the lead later.</p>
    </div>
  </div>`;
}
