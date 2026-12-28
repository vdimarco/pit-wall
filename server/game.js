// Accounts, rounds, leagues and standings. Storage is passed in.
import { randomBytes, createHash } from 'node:crypto';
import { PARTS, SETUP, TYRES, BUDGET, TRACKS } from './data.js';
import { raceId, dayOf, raceOf, isRaceId, dayBefore, racesOn, seasonRanges } from './calendar.js';
import { runCommand } from './command.js';
import { cleanInput } from './input.js';
import { LONG, runLong } from './longrun.js';
import { rivals, gridSlot } from './rivals.js';
import { timeline } from '../public/progress.js';
import { wayOf } from './feedback.js';
import { DNF, GP_FROM, GRID, raceDay, CALLS_FROM } from './grandprix.js';
import { EVENTS, roundInfo, geometry, raceLaps, runEvent, reviewRun } from './sim.js';

const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
const EPOCH = Date.UTC(2026, 0, 1);
export class GameError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const sha = (s) => createHash('sha256').update(s).digest('hex');
const clean = (value, label) => {
  const s = String(value ?? '').replace(/[\p{C}<>]/gu, '').trim().replace(/\s+/g, ' ');
  if (s.length < 2 || s.length > 20) throw new GameError(`${label} needs 2 to 20 characters`);
  return s;
};

// Starting conditions are public. Race-day outcomes stay hidden.
function raceSummary(number) {
  const { trackId, weather } = roundInfo(number);
  return { number, name: TRACKS.find(track => track.id === trackId).name, weather };
}

export function createGame({ store, now = () => Date.now(), roundMs = 86_400_000 }) {
  const today = () => Math.floor((now() - EPOCH) / roundMs);

  async function auth(token) {
    const player = token && await store.findPlayer(sha(token));
    if (!player) throw new GameError('Sign in again', 401);
    return player;
  }

  async function join({ team, color }, ip) {
    const name = clean(team, 'Team name');
    if (!/^#[0-9a-f]{6}$/i.test(color ?? '')) throw new GameError('Pick a team colour');
    const token = randomBytes(18).toString('base64url');
    const outcome = await store.addPlayer({ hash: sha(token), team: name, color, ip: ip ?? null });
    if (outcome === 'limit') throw new GameError('Too many new teams from here. Try later.', 429);
    if (outcome === 'taken') throw new GameError('That team name is taken', 409);
    return { token };
  }

  // ---- boards ----
  async function membersOf(player, code) {
    const ids = await store.leagueMembers(player.id, code);
    if (!ids) throw new GameError('You are not in that league', 403);
    return new Set(ids);
  }

  const rank = (rows, event) => rows.sort((a, b) =>
    (EVENTS[event].lowerWins ? a.score - b.score : b.score - a.score) || (a.run ?? Infinity) - (b.run ?? Infinity));

  async function board(token, { event, round, league, live }) {
    const player = await auth(token);
    if (typeof event !== 'string' || !Object.hasOwn(EVENTS, event)) throw new GameError('Unknown competition');
    const day = today();
    const n = round === undefined ? raceId(day, 0) : Number(round);
    if (!isRaceId(n) || dayOf(n) > day || dayOf(n) < day - 30) throw new GameError('No such round');
    const only = league ? await membersOf(player, league) : null;
    const humans = (await store.bestRuns(n, n, { event })).filter((r) => r.event === event && (!only || only.has(r.id)));
    const rows = rank([...humans, ...(only ? [] : rivals(n, event))], event);
    const closed = dayOf(n) < day;
    return {
      round: n,
      closed,
      ...(closed && { circuit: raceSummary(n) }),
      rows: rows.map((r) => {
        const out = { team: r.team, color: r.color, bot: !!r.bot, you: r.id === player.id, score: r.score, sectors: r.result.sectors };
        // times through the run, for the replay; not the tyres or the setup behind them
        if (live) out.line = timeline(event, r.result);
        // Rival setups stay secret until the round closes.
        if (closed) out.input = cleanInput(event, r.input);
        return out;
      }),
    };
  }

  async function season(token, { league }) {
    const player = await auth(token);
    const only = league ? await membersOf(player, league) : null;
    const day = today();
    const groups = new Map();
    const rows30 = await Promise.all(seasonRanges(day).map(([from, to]) => store.bestRuns(from, to, { scores: true })));
    for (const row of rows30.flat()) {
      if (!Object.hasOwn(EVENTS, row.event) || (only && !only.has(row.id))) continue; // practice pays no points
      const key = `${row.round}:${row.event}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    // Each day a team's best result in each competition counts, so racing all day is not worth ten times more.
    const bestOfDay = new Map();
    for (const rows of groups.values()) {
      // an extra race that nobody else entered is not a win
      if (raceOf(rows[0].round) && rows.length < 2) continue;
      rank(rows, rows[0].event).forEach((r, i) => {
        if (r.event === 'race' && r.score >= DNF) return; // counts as an entrant, scores nothing
        const key = `${r.id}:${dayOf(r.round)}:${r.event}`;
        if (!bestOfDay.has(key) || i < bestOfDay.get(key).place) bestOfDay.set(key, { r, place: i });
      });
    }
    const totals = new Map();
    for (const { r, place } of bestOfDay.values()) {
      const row = totals.get(r.id) ?? { team: r.team, color: r.color, you: r.id === player.id, points: 0, wins: 0, yesterday: 0 };
      const points = POINTS[place] ?? 0;
      row.points += points;
      if (dayOf(r.round) === day - 1) row.yesterday += points;
      if (place === 0) row.wins++;
      totals.set(r.id, row);
    }
    return { rows: [...totals.values()].sort((a, b) => b.points - a.points || b.wins - a.wins) };
  }

  // Where a player stands on one board: the place, the size of the field and the team to catch.
  function standing(rows, id) {
    const at = rows.findIndex((r) => r.id === id);
    const team = (r) => r && { team: r.team, score: r.score };
    return { position: at + 1, field: rows.length, leader: team(rows[0]),
      ahead: at > 0 ? team(rows.slice(0, at).findLast((r) => r.score !== rows[at].score)) : undefined, behind: at < 0 ? undefined : team(rows[at + 1]) };
  }

  // Older reports said all was well when only the sliders were checked. Look at those again.
  const fresh = (event, run, info) => {
    const result = checked(event, run, info);
    return result.radio ? { ...result, radio: { ...result.radio, lines: result.radio.lines.map((l) => ({ ...l, way: wayOf(l) })) } } : result;
  };
  const checked = (event, { input, result }, info) => {
    if (!result.radio?.lines.some((l) => l.text.startsWith('That feels hooked up'))) return result;
    try {
      const { lines, driver } = reviewRun(event, input, info, result);
      const extra = result.radio.lines.filter((l) => l.part === undefined);
      return { ...result, radio: { driver, lines: [...extra, ...lines] } };
    } catch { return result; }
  };

  // ---- state and runs ----
  async function state(token, { race = 0 } = {}) {
    const player = await auth(token);
    const day = today();
    const slot = Number(race);
    if (!Number.isInteger(slot) || slot < 0 || slot >= racesOn(day)) throw new GameError('No such race');
    const round = raceId(day, slot);
    const info = roundInfo(round);
    const geo = geometry(info.trackId);
    const [counts, best, leagues] = await Promise.all([
      store.runCounts(player.id, round), store.bestRuns(round, round, { scores: true, player: player.id }), store.leaguesOf(player.id),
    ]);
    const events = Object.fromEntries(Object.entries(EVENTS).map(([id, e]) => {
      const mine = best.find((r) => r.id === player.id && r.event === id);
      return [id, {
        ...e,
        left: e.runs - (counts[id] ?? 0),
        best: mine ? { score: mine.score, input: mine.input, result: fresh(id, mine, info) } : null,
        place: standing(rank([...best.filter((r) => r.event === id), ...rivals(round, id)], id), player.id),
      }];
    }));
    events.long = { ...LONG, left: LONG.runs - (counts.long ?? 0), best: null };
    const gp = info.gp && raceDay(info, raceLaps(geo));
    return {
      player: { team: player.team, color: player.color },
      round: {
        number: round,
        day,
        race: slot,
        races: racesOn(day),
        schedule: Array.from({ length: racesOn(day) }, (_, i) => raceSummary(raceId(day, i))),
        previous: dayBefore(round),
        previousRaces: racesOn(day - 1),
        endsAt: EPOCH + (day + 1) * roundMs,
        weather: info.weather,
        // the forecast only: what really happens shows up in the race
        gp: gp ? { forecast: gp.forecast, safety: gp.safety, grid: gridSlot(round, events.quali.best?.score), of: GRID, hotLap: !!events.quali.best } : null,
        gpSoon: day === GP_FROM - 1,
        laps: raceLaps(geo),
        track: { id: info.trackId,
          name: geo.track.name, kind: geo.track.kind, length: geo.track.length, bump: geo.track.bump,
          path: geo.pts.filter((_, i) => i % 3 === 0).map((p) => [Math.round(p[0] * 1000) / 1000, Math.round(p[1] * 1000) / 1000]),
          // positions as fractions of the lap
          corners: geo.corners.map((i) => Math.round((i / geo.count) * 1000) / 1000),
          drs: info.weather.rain ? [] : geo.drs.map((z) => ({ from: z.from / geo.count, length: z.length / geo.count })),
        },
      },
      events,
      catalog: { budget: BUDGET, parts: PARTS, setup: SETUP, tyres: TYRES },
      leagues,
    };
  }

  // These read-only sessions have their own weather and incident draws. Keep
  // the starting slot fixed even if a new qualifying time comes in mid-race.
  async function command(token, body) {
    const { team, color } = await auth(token);
    const { round, calls, grid } = body;
    if (!isRaceId(round) || dayOf(round) !== today()) throw new GameError('A new round has started. Check the new track first.', 409);
    const slot = Number.isInteger(grid) && grid >= 1 && grid <= GRID ? grid : GRID;
    try {
      return runCommand({ ...cleanInput('long', body), calls, development: body.development }, roundInfo(round), { team, color, grid: slot });
    } catch (error) {
      throw new GameError(error.message);
    }
  }

  // The same race again with other calls from the pit wall. Nothing is stored and it scores nothing:
  // to count, the plan has to be raced.
  async function replan(token, body) {
    const player = await auth(token);
    const { round, grid, ran } = body;
    if (!isRaceId(round) || dayOf(round) !== today()) throw new GameError('A new round has started. Check the new track first.', 409);
    const info = roundInfo(round);
    if (!info.gp || !(await store.bestRuns(round, round, { scores: true, event: 'race' })).some((r) => r.id === player.id)) throw new GameError('Run this Grand Prix first');
    if (!Number.isInteger(grid) || grid < 1 || grid > GRID) throw new GameError('No such grid slot');
    const race = (calls) => runEvent('race', cleanInput('race', { ...body, calls }), info, `gp-${round}`, { grid });
    try {
      // The time of the run it starts from shows that this car really raced, so trials can't test new parts for free.
      if (race(ran?.calls).score !== ran?.score) throw new Error('Calls can only change a race you have run');
      return { result: race(body.calls), scored: dayOf(round) >= CALLS_FROM };
    } catch (error) { throw new GameError(error.message); }
  }

  async function telemetry(token, { round }) {
    await auth(token);
    const n = Number(round);
    if (!isRaceId(n) || dayOf(n) !== today()) throw new GameError('No such round');
    return rivals(n, 'quali').map(({ team, score, result }) =>
      ({ team, score, sectors: result.sectors, trace: result.trace })).sort((a, b) => a.score - b.score);
  }

  async function run(token, body) {
    const player = await auth(token);
    const { round } = body;
    const event = typeof body.event === 'string' && (body.event === 'long' || Object.hasOwn(EVENTS, body.event)) ? body.event : null;
    if (!event) throw new GameError('Unknown competition');
    if (!isRaceId(round) || dayOf(round) !== today()) throw new GameError('A new round has started. Check the new track first.', 409);
    const input = cleanInput(event, body);
    const info = roundInfo(round);
    if (input.calls && dayOf(round) < CALLS_FROM) throw new GameError('Calls during a scored race start with the next race day');
    // the grid slot comes from your best hot lap in this race
    const hot = event === 'race' && info.gp
      ? (await store.bestRuns(round, round, { scores: true, event: 'quali' })).find((r) => r.id === player.id && r.event === 'quali')
      : null;
    let result;
    try {
      // Race luck is fixed: rerunning the same plan gives the same race. Grand Prix luck is the same for every player.
      result = event === 'long' ? runLong(input, info)
        : runEvent(event, input, info, info.gp ? `gp-${round}` : `${round}-${player.id}`, { feedback: true, ...(info.gp && event === 'race' && { grid: gridSlot(round, hot?.score) }) });
    } catch (error) {
      throw new GameError(error.message);
    }
    const limit = (event === 'long' ? LONG : EVENTS[event]).runs;
    const used = await store.addRun({ player: player.id, round, event, score: result.score, input, result, limit });
    if (used === null) throw new GameError('No runs left in this race', 429);
    const saved = { result, left: limit - used };
    if (event === 'long') return saved;
    // The run has already counted. A temporary board outage must not prompt another submission.
    let best;
    try { best = await store.bestRuns(round, round, { scores: true, event }); }
    catch (error) {
      console.warn('Run saved but standings unavailable', error.message);
      return saved;
    }
    const rows = rank([...best.filter((r) => r.event === event), ...rivals(round, event)], event);
    const place = standing(rows, player.id);
    if (!place.position) return saved;
    return { ...saved, place, position: place.position, field: place.field, ahead: place.ahead, mine: rows[place.position - 1].score };
  }

  async function createLeague(token, { name }) {
    const player = await auth(token);
    const title = clean(name, 'League name');
    const code = randomBytes(3).toString('hex').toUpperCase();
    if (!await store.createLeague(player.id, code, title)) throw new GameError('You are in 10 leagues already');
    return { code };
  }

  async function joinLeague(token, { code }) {
    const player = await auth(token);
    const wanted = String(code ?? '').trim().toUpperCase();
    if (!await store.joinLeague(player.id, wanted)) throw new GameError('No league has that code', 404);
    return { code: wanted };
  }

  return { join, state, run, command, replan, telemetry, board, season, createLeague, joinLeague };
}
