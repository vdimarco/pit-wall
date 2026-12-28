// Device-local team career. Only Race command receives performance upgrades.
import { helmet } from './graphics.js';
import { clock } from './scene/replay.js';

const EVENTS = { quali: 'Hot Lap', race: 'Grand Prix', trap: 'Speed Trap' };
const PROJECTS = {
  wing: { name: 'Front wing', event: 'quali', effect: n => `−${(n * 0.04).toFixed(2)} s per green lap` },
  turbo: { name: 'Turbocharger', event: 'trap', effect: n => `−${(n * 0.1).toFixed(1)} s per green Push lap` },
  crew: { name: 'Pit garage', event: 'race', effect: n => `−${(n * 0.3).toFixed(1)} s per stop` },
  factory: { name: 'Factory', effect: n => `−${n * 3}% tyre wear` },
};
const COST = [20, 80, 180];
const UNLOCK = [1, 2, 4];
const SIGNING = 50;
const DRIVERS = {
  lindqvist: {
    name: 'E. Lindqvist', color: '#ffd23f', personality: 'Tyre whisperer', bonus: '−5% tyre wear',
    line: 'Give me one stop at most in the Grand Prix. I’ll make the tyres last.',
    meets: ({ event, result }) => event === 'race' && result.stints?.length <= 2,
  },
  moreau: {
    name: 'C. Moreau', color: '#48abff', personality: 'Rain specialist', bonus: '−0.2 s per damp or wet green lap',
    line: 'Pick me for a damp or wet start. Any scored event will do.',
    meets: ({ round }) => round.weather.rain > 0,
  },
  vasquez: {
    name: 'I. Vasquez', color: '#ff5a36', personality: 'Flat out', bonus: '−0.2 s per green Push lap',
    line: 'Give me a Hot Lap time to beat. I want a new personal best.',
    meets: ({ event, improved }) => event === 'quali' && improved,
  },
  okafor: {
    name: 'N. Okafor', color: '#61d3ac', personality: 'Quick learner', bonus: '−25% time lost to mistakes',
    line: 'I can find more speed. Let me improve our best in the Speed Trap.',
    meets: ({ event, improved }) => event === 'trap' && improved,
  },
  tanaka: {
    name: 'R. Tanaka', color: '#c58bff', personality: 'Metronome', bonus: '−0.1 s per green lap',
    line: 'Get me a start in the top three. I’ll bring the Grand Prix home.',
    meets: ({ event, result }) => event === 'race' && result.grid <= 3,
  },
};
const ROUNDS = 5;
const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
export const RIVAL_BONUS = 10;
const titlePrize = position => position === 1 ? 75 : position <= 3 ? 50 : 25;
const faster = (event, a, b) => event === 'trap' ? a > b : a < b;
const level = team => 1 + Math.floor(team.xp / 100);
const esc = value => String(value).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const isMap = value => value && typeof value === 'object' && !Array.isArray(value);
const temporary = new Map();

function read(state) {
  const key = 'pw-career-v1:' + state.player.team;
  const team = { xp: 0, credits: 0, finishes: 0, wins: 0, rivals: 0, days: 0,
    projects: {}, contracts: [], records: {}, races: {}, series: readSeries() };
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
    team.series = readSeries(saved.series);
  }
  function save() {
    try { localStorage.setItem(key, JSON.stringify(team)); temporary.delete(key); }
    catch { temporary.set(key, team); }
  }
  return { team, local, save };
}

// Keep just the ordered scoring inputs. A JSON response can return keys in a
// different order, and an identical Grand Prix plan can start from a new grid slot.
function planKey(catalog, event, input, grid) {
  return JSON.stringify([
    Object.keys(catalog.parts).map(key => input.car?.[key]),
    catalog.setup.map(s => input.setup?.[s.id]),
    event === 'race'
      ? [grid, input.attack, input.mode, input.onRain, input.onSafety, input.stints?.map(s => [s.compound, s.laps])]
      : input.compound,
  ]);
}

// Called after the server accepts the attempt, with the remaining run count from the response.
// A board position represents the best run so far, which may differ from the latest attempt.
export function recordResult({ state, input, result, place, previous, repeat }) {
  const { event } = input;
  const { round } = state;
  if (repeat || !Object.hasOwn(EVENTS, event) || input.round !== round.number || result.dnf ||
      !Number.isFinite(result.score) || result.score <= 0) return '';
  const { team, save } = read(state);
  if (team.day > round.day || team.series.day > round.day) return '';
  const { runs, left } = state.events[event];
  const attempt = runs - left;
  if (!Number.isInteger(attempt) || attempt < 1 || attempt > runs) return '';
  const first = !isMap(team.races[round.number]);
  if (first) team.races[round.number] = {};
  const race = team.races[round.number];
  if (!Array.isArray(race[event]?.attempts)) race[event] = { attempts: [] };
  const board = race[event];
  const plan = planKey(state.catalog, event, input, result.grid);
  if (!Array.isArray(board.plans)) board.plans = [];
  if (board.attempts.includes(attempt) || board.plans.includes(plan)) return '';
  if (previous?.input && planKey(state.catalog, event, previous.input, previous.result?.grid) === plan) return '';
  board.plans.push(plan);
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
    bonuses.push('Target beaten');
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

export function careerAction(action, state) {
  const [id, shown] = action.split('/');
  const { team, save } = read(state);
  if (team.day > state.round.day || team.series.day > state.round.day) return 'A new race day has started. Reload before spending credits.';
  if (Object.hasOwn(PROJECTS, id)) {
    const stage = team.projects[id] ?? 0;
    if (shown != null && Number(shown) !== stage) return 'This project changed in another tab. Check the new price.';
    if (stage >= COST.length || level(team) < UNLOCK[stage]) return;
    if (team.credits < COST[stage]) return 'Earn more credits with a scored run or championship round.';
    team.projects[id] = stage + 1;
    team.credits -= COST[stage];
    save();
    return `${PROJECTS[id].name} developed to stage ${stage + 1}. Race command · ${PROJECTS[id].effect(stage + 1)}.`;
  }
  if (Object.hasOwn(DRIVERS, id) && !team.contracts.includes(id)) {
    if (team.credits < SIGNING) return 'Earn more credits with a scored run or championship round.';
    team.contracts.push(id);
    team.credits -= SIGNING;
    save();
    return `${DRIVERS[id].name} signed. Select this driver in Car to take on the challenge.`;
  }
}

// The current season is small enough to keep its actual finishing orders.
// Derive points, countback and rivalries from those same results everywhere.
function validOrder(order) {
  return Array.isArray(order) && order.length === POINTS.length &&
    order.every(r => r && typeof r.team === 'string' && typeof r.id === 'string' && /^(player|bot[0-8])$/.test(r.id)) &&
    new Set(order.map(r => r.id)).size === order.length;
}

function readSeries(saved) {
  const series = { seasons: 0, titles: 0, wins: 0, podiums: 0, best: 0, credits: 0, day: 0,
    used: [], rounds: [], archive: [], drivers: {}, records: {} };
  if (!isMap(saved)) return series;
  for (const key of Object.keys(series)) {
    if (typeof series[key] === 'number' && Number.isSafeInteger(saved[key]) && saved[key] >= 0) series[key] = saved[key];
  }
  if (Array.isArray(saved.used)) series.used = saved.used.filter(Number.isInteger);
  if (Array.isArray(saved.rounds) && saved.rounds.length <= ROUNDS &&
      saved.rounds.every(r => typeof r?.track === 'string' && validOrder(r.order))) series.rounds = saved.rounds;
  if (Array.isArray(saved.archive)) series.archive = saved.archive.filter(isMap).slice(0, 12);
  for (const key of ['drivers', 'records']) {
    if (isMap(saved[key])) series[key] = saved[key];
  }
  return series;
}

function compare(a, b) {
  if (a.points !== b.points) return b.points - a.points;
  const pa = [...a.places].sort((x, y) => x - y);
  const pb = [...b.places].sort((x, y) => x - y);
  for (let i = 0; i < pa.length; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return a.places.at(-1) - b.places.at(-1);
}

function standings(rounds) {
  if (!rounds.length) return [];
  return rounds.at(-1).order.map(row => {
    const places = rounds.map(r => r.order.findIndex(o => o.id === row.id) + 1);
    const points = places.reduce((sum, p) => sum + POINTS[p - 1], 0);
    return { ...row, points, places, wins: places.filter(p => p === 1).length };
  }).sort(compare);
}

function projected(row, position, count = 1) {
  return { points: row.points + POINTS[position - 1] * count,
    places: [...row.places, ...Array(count).fill(position)] };
}

function titleBattle(table) {
  if (!table.length) return 'Win the title on points over five circuits.';
  const [leader, second] = table;
  const me = table.find(r => r.id === 'player');
  const left = ROUNDS - me.places.length;
  const gap = leader.points - second.points;
  const leading = leader === me;
  const lead = gap ? `by ${gap} ${gap === 1 ? 'point' : 'points'}` : 'on countback';
  if (!left) return leading ? `You win the title ${lead}.` : `${leader.team} wins the title ${lead}.`;
  const worst = projected(leader, POINTS.length, left);
  const canCatch = r => compare(projected(r, 1, left), worst) < 0;
  if (!table.slice(1).some(canCatch)) return leading
    ? 'Title secured. Finish the season for the champion’s prize.'
    : `${leader.team} has clinched the title. Race for position and prize credits.`;
  if (!leading && !canCatch(me)) return `${leader.team} leads ${lead}. Chase the next place for prize credits.`;
  if (left === 1) {
    const others = table.filter(r => r !== me);
    // Worst case for each finishing position: the strongest possible result
    // for every other contender, including a change of leader on countback.
    for (let p = POINTS.length; p >= 1; p--) {
      if (others.every(r => compare(projected(me, p), projected(r, p === 1 ? 2 : 1)) < 0)) {
        return p === 1 ? 'Win the finale to guarantee the title.' : `P${p} or better guarantees the title.`;
      }
    }
    const needed = POINTS.findIndex((_, i) => i > 0 && compare(projected(me, 1), projected(leader, i + 1)) < 0) + 1;
    return `Even with a win, you need ${leader.team} P${needed} or lower.`;
  }
  if (leading) return `You lead ${second.team} ${lead}.`;
  const behind = leader.points - me.points;
  return behind ? `${behind} ${behind === 1 ? 'point' : 'points'} to ${leader.team} in P1.` : `Level with ${leader.team}. Countback decides it.`;
}

function entryFor(team, state, input) {
  const { series } = team;
  const { round } = state;
  // Hold the final table until another season actually gets under way.
  const rounds = series.rounds.length === ROUNDS ? [] : series.rounds.slice();
  const table = standings(rounds);
  const index = table.findIndex(r => r.id === 'player');
  const rival = table[index === 0 ? 1 : index - 1] ?? { id: 'bot4', team: 'Night Ferry' };
  const used = series.day === round.day ? series.used : [];
  const fresh = (number, name) => !used.includes(number) && !rounds.some(r => r.track === name);
  const current = !(team.day > round.day || series.day > round.day);
  const eligible = current && fresh(round.number, round.track.name);
  const schedule = round.schedule ?? [];
  let nextRace = null;
  for (let i = 1; current && i < schedule.length; i++) {
    const next = (round.race + i) % schedule.length;
    if (fresh(schedule[next].number, schedule[next].name)) { nextRace = next; break; }
  }
  const driverId = input?.car?.driver;
  const driver = Object.hasOwn(DRIVERS, driverId) ? DRIVERS[driverId] : null;
  const bonuses = [];
  const development = { signed: team.contracts.includes(driverId) };
  for (const [id, project] of Object.entries(PROJECTS)) {
    const stage = development[id] = team.projects[id] ?? 0;
    if (stage) bonuses.push(project.effect(stage));
  }
  if (development.signed) bonuses.push(driver.bonus);
  const stakes = !current ? 'A new day has started. Reload for the next round.'
    : eligible ? titleBattle(table)
    : used.includes(round.number) ? 'This race already counted. Replays are practice.'
    : 'This circuit already counted this season. Choose another for points.';
  return { season: series.seasons + 1, round: rounds.length + 1, rounds: ROUNDS, eligible, nextRace,
    number: round.number, series: rounds, rival: rival.team, rivalId: rival.id, stakes,
    driver: driver?.name ?? '', personality: driver?.personality ?? '',
    bonuses: bonuses.join(' · '), development };
}

// Snapshot the development package and the round on entry. A purchase, a race
// in another tab or the UTC rollover must never change a race already running.
export function careerEntry(state, input) {
  return entryFor(read(state).team, state, input);
}

export function projectTitle(entry, order) {
  if (!entry?.eligible || !validOrder(order)) return '';
  const table = standings([...entry.series, { order }]);
  const i = table.findIndex(r => r.id === 'player');
  const rival = table[i ? 0 : 1];
  const points = table[i].points;
  const gap = Math.abs(points - rival.points);
  const relation = i ? 'behind' : 'ahead of';
  const margin = gap ? `${gap} ${gap === 1 ? 'pt' : 'pts'} ${relation} ${rival.team}` :
    `${relation} ${rival.team} on countback`;
  return `As it stands · P${i + 1} · ${points} ${points === 1 ? 'pt' : 'pts'} · ${margin}`;
}

export function recordCommand({ state, input, race, entry }) {
  if (!entry?.eligible || !race?.finished || !Array.isArray(race.history) || !race.history.length ||
      race.history.length !== race.laps || input.round !== state.round.number || entry.number !== input.round) return null;
  const { team, save } = read(state);
  const live = entryFor(team, state, input);
  if (!live.eligible || live.season !== entry.season || live.round !== entry.round) return null;
  const { series } = team;
  const { track, number, day } = state.round;
  const { season, round } = entry;
  if (!validOrder(race.order)) return null;
  const order = race.order.map(({ id, team, color, style }) => ({ id, team, color, style }));
  const place = order.findIndex(r => r.id === 'player') + 1;
  if (place !== race.position) return null;
  const points = POINTS[place - 1];
  const beat = order.findIndex(r => r.id === live.rivalId) + 1 > place;
  const final = round === ROUNDS;
  if (round === 1) series.rounds = [];
  if (day > series.day) { series.day = day; series.used = []; }
  series.used.push(number);
  const driver = input.car.driver;
  const result = { track: track.name, order, driver, grid: race.grid, place };
  series.rounds.push(result);
  const table = standings(series.rounds);
  const position = table.findIndex(r => r.id === 'player') + 1;
  const { points: total } = table[position - 1];
  const champion = final && position === 1;
  const prize = final ? titlePrize(position) : 0;
  const credits = result.credits = 20 + points + (beat ? RIVAL_BONUS : 0) + prize;
  const xp = 20 + (place <= 3 ? 10 : 0) + (champion ? 25 : 0);
  team.xp += xp;
  team.credits += credits;
  series.credits += credits;
  if (place === 1) series.wins++;
  if (place <= 3) series.podiums++;
  const previous = series.records[track.id];
  const time = race.history.at(-1).total;
  if (Number.isFinite(time) && time > 0 && (!Number.isFinite(previous?.time) || time < previous.time)) {
    series.records[track.id] = { name: track.name, time, place, season };
  }
  if (Object.hasOwn(DRIVERS, driver)) {
    const record = series.drivers[driver];
    series.drivers[driver] = { starts: (Number(record?.starts) || 0) + 1, wins: (Number(record?.wins) || 0) + (place === 1 ? 1 : 0) };
  }
  if (final) {
    series.seasons++;
    if (champion) series.titles++;
    series.best = Math.max(series.best, total);
    series.archive.unshift({ season, position, points: total, champion: table[0].team,
      credits: series.rounds.reduce((sum, r) => sum + r.credits, 0) });
    series.archive.length = Math.min(12, series.archive.length);
  }
  const headline = titleBattle(table);
  const detail = [
    beat ? `Beat ${live.rival} +${RIVAL_BONUS} cr` : `${live.rival} finished ahead`,
    final ? `P${position} prize +${prize} cr` : null,
  ].filter(Boolean).join(' · ');
  save();
  return { season, round, rounds: ROUNDS, points, total, position, credits, xp, final, champion, headline, detail };
}

function score(event, value) {
  if (!Number.isFinite(value)) return '–';
  return event === 'trap' ? value.toFixed(2) : clock(value, true);
}
function offer(id, name, action, cost, team) {
  return `<button data-act="career" data-id="${id}" aria-label="${action} ${name} for ${cost} credits" ${team.credits < cost ? 'disabled' : ''}>
    ${action} <b class="num">${cost} cr</b></button>`;
}

// Small workshop drawings stay legible at 28 px.
const drawings = {
  wing: 'M2 10h4l3 3h14l3-3h4v12h-4l-3-2H9l-3 2H2zM6 10v12m20-12v12M10 16.5h12M13 13l1-7h4l1 7',
  turbo: 'M28 18h-4a9 9 0 1 1-9-10h13v6h-9M16 3a14 14 0 1 0 14 14M15 12v10m-5-5h10m-9-4 8 8m-8 0 8-8',
  crew: 'M3 28V10l13-6 13 6v18M1 28h30M8 28V13h16v15M9 17h14M9 21h14M14 25h4',
  factory: 'M3 28V15l9-5v6l8-5v5l9-5v17H3ZM5 13V5h4v6M8 22h2m5 0h2m5 0h2',
};
function development(team) {
  return Object.entries(PROJECTS).map(([id, { name, effect }]) => {
    const stage = team.projects[id] ?? 0;
    const done = stage === COST.length;
    const control = done ? '<b class="good">Max</b>' : level(team) < UNLOCK[stage]
      ? `<span class="career-lock">Level ${UNLOCK[stage]}<br>${COST[stage]} cr</span>` : offer(`${id}/${stage}`, name, 'Develop', COST[stage], team);
    return `<div class="career-item"><svg class="career-part" viewBox="0 0 32 32" aria-hidden="true"><path d="${drawings[id]}"/></svg>
      <div><b>${name}</b> <span class="career-stage">Stage ${stage}</span>
      ${stage ? `<p class="career-on">${effect(stage)}</p>` : ''}
      ${done ? '' : `<p>Next · ${effect(stage + 1)}</p>`}</div>${control}</div>`;
  }).join('');
}

function contracts(team, race, active) {
  const rows = Object.entries(DRIVERS).map(([id, { name, color, bonus, personality }]) => {
    const selected = active === id;
    const signed = team.contracts.includes(id);
    const control = !signed ? offer(id, name, 'Sign', SIGNING, team) : !selected ?
      `<button data-act="fix" data-id="parts" data-slot="driver" data-item="${id}" aria-label="Find ${name} in Car">Find in Car</button>` : '';
    return `<div class="career-item">${helmet(color)}
      <div><b>${name}</b> ${selected ? '<span class="career-stage">In car</span>' : ''}
        <p${signed && selected ? ' class="career-on"' : ''}>${bonus}</p>
        <small>${personality}${signed ? ` · <b class="good">Signed${race[id] ? ' · Goal met' : ''}</b>` : ''}</small>
      </div>${control}</div>`;
  });
  return rows.join('') + `<details><summary>Driver goals <span>+30 XP</span></summary>
    <p>Meet a signed driver’s goal once per daily race.</p>
    ${Object.entries(DRIVERS).map(([id, { name, line }]) => {
      const record = team.series.drivers[id];
      return `<p><b>${name}</b>${record?.starts ? ` · ${esc(record.starts)} ${record.starts === 1 ? 'start' : 'starts'} · ${esc(record.wins)} ${record.wins === 1 ? 'win' : 'wins'}` : ''}<br>“${line}”</p>`;
    }).join('')}</details>`;
}

function targets(race, { round, events }) {
  const targets = Object.entries(EVENTS).filter(([event]) => race[event]?.target && events[event].left);
  if (!targets.length) return '';
  return `<section class="career-target"><h2>Rivals at ${esc(round.track.name)}</h2>
    <p>Beat each target for 20 XP. The marks stay fixed until midnight UTC.</p>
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
  return `<details class="career-goal"><summary><strong>Milestones · ${goals.filter(([done]) => done).length}/${goals.length}</strong>
    ${next ? next[1] : 'Every milestone reached.'}</summary>
    <ul>${goals.map(([done, label]) => `<li class="${done ? 'good' : 'muted'}">${done ? '✓' : '○'} ${label}</li>`).join('')}</ul></details>`;
}

const teamColor = color => /^#[a-f0-9]{6}$/i.test(color) ? color : 'var(--accent)';

function classification(table, rounds, rivalId) {
  if (!rounds.length) return '';
  return `<details class="cup-results">
    <summary>Season standings <span>${rounds.length} of ${ROUNDS} races</span></summary>
    <table><thead><tr><th>Team</th><th>Last</th><th>Wins</th><th>Pts</th></tr></thead><tbody>
      ${table.map(({ id, color, team, style, places, wins, points }, i) => `
        <tr class="${id === 'player' ? 'cup-you' : id === rivalId ? 'cup-foe' : ''}">
          <td><span class="num">${i + 1}</span><span class="dot" style="background:${teamColor(color)}"></span>${esc(team)}
          ${id === 'player' ? ' · You' : style ? `<small>${esc(style)}</small>` : ''}</td>
          <td>P${places.at(-1)}</td><td>${wins}</td><td><b>${points}</b></td></tr>`).join('')}</tbody>
    </table>
    <h3>Round results</h3>
    <table><thead><tr><th>Circuit</th><th>Grid</th><th>Finish</th><th>Prize</th></tr></thead>
      <tbody>${rounds.map(r => `<tr><td>${esc(r.track)}<small>${esc(DRIVERS[r.driver]?.name ?? '')}</small></td>
        <td>P${esc(r.grid)}</td><td>P${esc(r.place)}</td><td>${esc(r.credits)} cr</td></tr>`).join('')}</tbody></table>
  </details>`;
}

// The livery here always follows the player's team colour.
export function profileCar(className = 'cup-car') {
  return `<svg class="${esc(className)}" viewBox="0 0 430 100" aria-hidden="true">
    <defs>
      <linearGradient id="hq-paint" x2="0" y2="1">
        <stop stop-color="#fff"/><stop offset=".08" stop-color="var(--livery)"/><stop offset=".55" stop-color="var(--livery)"/><stop offset="1" stop-color="#090e16"/>
      </linearGradient>
      <linearGradient id="hq-rim" x2=".25" y2="1"><stop stop-color="#6e7683"/><stop offset=".52" stop-color="#11131c"/><stop offset="1" stop-color="#363d49"/></linearGradient>
      <radialGradient id="hq-rubber"><stop offset=".7" stop-color="#181a22"/><stop offset=".91" stop-color="#060709"/><stop offset="1" stop-color="#282c36"/></radialGradient>
      <g id="hq-wheel">
        <circle r="31" fill="url(#hq-rubber)" stroke="#060708" stroke-width="2"/>
        <circle r="26" fill="none" stroke="#f5d64b" stroke-width="1.8" stroke-dasharray="40 7 5 8 20 2"/>
        <circle r="20" fill="url(#hq-rim)" stroke="#8e94a2"/><circle r="15.5" fill="#11151a" stroke="#343e4d" stroke-width="3" stroke-dasharray="2 5"/>
        <circle r="9" fill="url(#hq-rim)"/><circle r="4" fill="#050607" stroke="#bbc1cc"/>
        <path d="M-23-19Q-1-39 22-20" fill="none" stroke="#fff" opacity=".35"/>
      </g>
    </defs>
    <ellipse cx="215" cy="93" rx="209" ry="5" fill="#000" opacity=".6"/>
    <path d="M32 53L22 15H5L2 10H42L58 54M85 83L26 76L19 63H74M260 65L342 57L278 78M98 83H278L270 88H102Z" fill="#090b10" stroke="#444b58" stroke-width="1.5"/>
    <path d="M10 12H45L47 28L33 36H20ZM169 38Q177 3 208 3H227L218 18L202 25V36Z" fill="url(#hq-paint)"/>
    <path d="M55 52L88 44L190 7L209 12L200 36L171 48L113 56Z" fill="url(#hq-paint)"/>
    <path d="M105 40L174 14L132 42ZM32 19H17L20 25H35Z" fill="#f6f7fc"/>
    <path d="M221 38Q221 19 234 19Q248 19 249 37" fill="#f4f6ff"/>
    <path d="M232 25L249 24L250 31L232 32Z" fill="#071421"/>
    <path d="M206 41L219 18H252L259 41" fill="none" stroke="#090f17" stroke-width="6"/>
    <path d="M212 29L220 16H252L256 25" fill="none" stroke="#e7edff" stroke-width="1.4"/>
    <path d="M64 65Q127 36 155 33H275L388 71V79L314 67L286 80H100Z" fill="url(#hq-paint)" stroke="#dee9ff" stroke-width=".6"/>
    <path d="M81 74L193 49H248L270 75L294 81H88Z" fill="#0b101b"/>
    <path d="M103 70L171 43Q191 38 215 39H242L227 58L180 61L150 72H103Z" fill="url(#hq-paint)"/>
    <path d="M123 74L182 46H195L140 74ZM145 74L200 46H206L159 74Z" fill="#fff"/>
    <path d="M231 44L246 42L238 53H226ZM239 57L272 77H208Z" fill="#03040a"/>
    <path d="M266 41L330 58L294 54L280 69ZM351 77L412 82L422 89H364Z" fill="#d6e4f4"/>
    <path d="M91 80H292L281 85H100ZM366 90L373 73L387 69L393 80L424 83V91Z" fill="#101721" stroke="#52616e"/>
    <path d="M132 80H219L208 82H115ZM376 75L387 73L395 82L419 84L420 87H373Z" fill="var(--livery)"/>
    <use href="#hq-wheel" x="73" y="61"/><use href="#hq-wheel" x="337" y="61"/>
  </svg>`;
}

const PLACE = { 'Qasr Sands': 'dunes', 'Port Verane': 'harbour', 'Fenwick Park': 'marsh', Kaldberg: 'summit', 'Altamira Ring': 'velodrome' };
function championship(team, state, draft) {
  const { series } = team;
  const { rounds } = series;
  const { round } = state;
  const entry = entryFor(team, state, draft);
  const table = standings(rounds);
  const me = table.findIndex(r => r.id === 'player');
  const complete = rounds.length === ROUNDS;
  const number = complete ? series.seasons : entry.season;
  const next = round.schedule?.[entry.nextRace];
  const track = entry.eligible ? round.track.name : next?.name;
  const weather = entry.eligible ? round.weather : next?.weather;
  const rival = table.find(r => r.id === entry.rivalId);
  const race = track ? `<div class="cup-next" data-track="${PLACE[track] ?? ''}">
      <span class="career-label">Season ${entry.season} · Round ${entry.round} / ${ROUNDS}</span>
      <h2 style="--n:${Math.max(...track.split(' ').map((w) => w.length))}">${track.split(' ').map(esc).join('<br> ')}</h2>
      ${weather ? `<p>${['Dry', 'Damp', 'Wet'][weather.rain]} · ${esc(weather.temp)} °C${entry.eligible && round.gp.grid ? ` · Grid P${round.gp.grid}` : ''}</p>` : ''}
      <button data-act="championship"${entry.eligible ? '' : ` data-id="${entry.nextRace}"`}>Race command <small>Uses no runs</small>
        <svg viewBox="0 0 26 16" aria-hidden="true"><path d="M1 8H23M16 1L23 8L16 15"/></svg></button>
    </div>` : '<p class="cup-closed">More races at midnight UTC. Your season carries over.</p>';
  const rank = me < 0 ? '' : `<b class="cup-rank">P${me + 1} <span>${table[me].points} ${table[me].points === 1 ? 'pt' : 'pts'}</span></b>`;
  return `<section class="cup">
    ${race}
    <div class="cup-heading">
      <h3>${complete ? me === 0 ? 'Champions' : 'Final standings' : 'Championship'} <small>S${number}</small></h3>
      ${rank}
    </div>
    <ol class="cup-progress" aria-label="Season progress">${Array.from({ length: ROUNDS }, (_, i) => {
      const result = rounds[i];
      return `<li class="${result ? result.place <= 3 ? 'podium-place' : 'done' : rounds.length === i ? 'next' : ''}">
        R${i + 1} <b>${result ? 'P' + esc(result.place) : rounds.length === i ? 'Next' : '–'}</b></li>`;
    }).join('')}</ol>
    <strong class="cup-battle">${rounds.length ? esc(titleBattle(table)) : 'Five circuits. First finish counts.'}</strong>
    ${track ? `<p class="cup-chase">${complete ? 'Next race · ' : ''}Beat <b>${esc(entry.rival)}</b>${!complete && rival?.style ? ` (${esc(rival.style)})` : ''} for <b class="slow">+${RIVAL_BONUS} cr</b></p>` : ''}
    ${classification(table, rounds, complete ? null : entry.rivalId)}
    <details class="cup-rules"><summary>Points and prizes</summary>
      <p>Race command uses no daily runs. Race five different circuits in any order. Each daily race can count once.</p>
      <p>P1 to P10 · ${POINTS.join(' / ')}. Ties go to the most wins, then most second places and so on. If still level, the last race decides.</p>
      <p>Earn 20 cr plus a credit per point, and ${RIVAL_BONUS} more for beating your rival. Get 20 XP per round and 10 extra for a podium.</p>
      <p>Champion · ${titlePrize(1)} cr and 25 XP. P2 and P3 · ${titlePrize(2)} cr. All other teams · ${titlePrize(4)} cr.</p>
    </details></section>`;
}

function seasonRecords(series) {
  if (!series.rounds.length) return '';
  const tracks = Object.values(series.records).filter(r => typeof r?.name === 'string');
  return `<section class="series-history"><h2>Championship records</h2>
    <dl>${[['Titles', series.titles], ['Wins', series.wins], ['Podiums', series.podiums], ['Prize cr', series.credits]]
      .map(([label, value]) => `<div><dt>${label}</dt><dd class="num">${value}</dd></div>`).join('')}</dl>
    ${series.archive.length ? `<p>${series.seasons} ${series.seasons === 1 ? 'season' : 'seasons'} complete · Best total ${series.best} pts</p>
      <table><thead><tr><th>Season</th><th>Finish</th><th>Points</th><th>Prize</th></tr></thead>
      <tbody>${series.archive.map(r => `<tr><td>Season ${esc(r.season)}<small>Winner · ${esc(r.champion)}</small></td>
        <td class="${r.position === 1 ? 'slow' : ''}">P${esc(r.position)}</td>
        <td>${esc(r.points)}</td><td>${esc(r.credits)} cr</td></tr>`).join('')}</tbody></table>` : ''}
    ${tracks.length ? `<details><summary>Best race times</summary>
      <table><thead><tr><th>Circuit</th><th>Season</th><th>Finish</th><th>Time</th></tr></thead><tbody>
      ${tracks.map(r => `<tr><td>${esc(r.name)}</td><td>${esc(r.season)}</td>
        <td>P${esc(r.place)}</td><td class="num">${score('race', r.time)}</td></tr>`).join('')}</tbody></table>
      <p>Championship finishes across all conditions. Practice replays excluded.</p></details>` : ''}
  </section>`;
}

export function careerView(state, draft) {
  const { team, local } = read(state);
  const { player, round } = state;
  const race = team.races[round.number] ?? {};
  const color = teamColor(player.color);
  return `<div class="career" style="--livery:${color}">
    <section class="career-overview">
      <div class="career-heading"><div>
        <span class="career-label">Team HQ${team.series.titles ? ` · <b class="slow">${team.series.titles} ${team.series.titles === 1 ? 'title' : 'titles'}</b>` : ''}</span>
        <h1>${esc(player.team)}</h1></div>
        <div><span class="career-label">Credits</span><strong class="num">${team.credits} cr</strong></div></div>
      <div class="row"><b>Level ${level(team)}</b><span class="muted num">${team.xp} XP · ${100 - team.xp % 100} to next level</span></div>
      <progress max="100" value="${team.xp % 100}" aria-label="Team level progress"></progress>
      ${local ? '' : '<p class="career-warning">Storage unavailable. Progress lasts until reload.</p>'}
    </section>
    <div class="career-season">
      ${round.gp ? championship(team, state, draft) : ''}
      ${targets(race, state)}
    </div>
    <div class="career-team">
      <h2>Development</h2>
      <p>Performance gains apply only in Race command.</p>
      ${development(team)}
      <details><summary>Daily run rewards</summary>
        <p>Each scored finish pays 10 XP and 20 cr. Repeat plans only pay if your grid slot changes. Improve your best for 5 XP. Take P1 for 30 cr once per event per race.</p>
        <p>Each stage adds 5 XP for its event. Front wing · Hot Lap. Turbocharger · Speed Trap. Pit garage · Grand Prix.</p>
        <p>Each factory stage adds 10 cr to the first scored finish of each daily race.</p>
      </details>
      <h2>Driver contracts</h2>
      <p>Sign once. Select in Car to activate the bonus.</p>
      ${contracts(team, race, draft?.car?.driver)}
    </div>
    <div class="career-records">
      ${seasonRecords(team.series)}
      <h2>Daily records</h2>
      <dl>${[['Paid runs', team.finishes], ['P1s', team.wins], ['Targets beaten', team.rivals], ['Days', team.days]]
        .map(([label, value]) => `<div><dt>${label}</dt><dd class="num">${value}</dd></div>`).join('')}</dl>
      ${milestone(team)}
      ${records(team)}
      <p>P1s count when set, even if another team takes the lead later.</p>
      ${local ? '<p class="career-save">Career saved on this device</p>' : ''}
    </div>
  </div>`;
}
