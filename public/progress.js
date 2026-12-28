// How a board takes shape while a run is being driven. The server draws one line per team from its real
// result; the replay reads all of them at the same point, so the order on screen is the order at that moment.
// A Hot Lap and a Speed Trap run from 0 to 1 around the lap. A Grand Prix runs from 0 to its number of laps.
const PARTS = 24;
const GRID = 0.27; // seconds between grid slots
const STOP = 0.12; // a stop is paid at the start of the next lap, as the car leaves the pits
const round = (x) => Math.round(x * 1000) / 1000;

export function timeline(event, result) {
  if (!result) return null;
  if (event === 'race') return raceLine(result);
  const { trace, sectors, score } = result;
  if (!trace?.length) return null;
  const at = [0], t = [0];
  const n = trace.length;
  if (event === 'trap') {
    let top = 0;
    const peak = Math.max(...trace);
    for (let k = 1; k <= PARTS; k++) {
      for (let i = Math.floor(((k - 1) * n) / PARTS); i < (k * n) / PARTS; i++) top = Math.max(top, trace[i]);
      at.push(k / PARTS);
      t.push(top === peak ? score : Math.min(top, score));
    }
    return { at, t };
  }
  // the speed trace gives the shape of each sector, the sector times its exact length
  const time = Array(PARTS).fill(0);
  for (let i = 0; i < n; i++) time[Math.floor((i * PARTS) / n)] += 1 / Math.max(1, trace[i]);
  const each = PARTS / 3;
  const whole = sectors?.length === 3 ? sectors : null;
  const all = time.reduce((a, b) => a + b, 0);
  let sum = 0;
  for (let k = 0; k < PARTS; k++) {
    const s = Math.floor(k / each);
    const part = whole ? time.slice(s * each, (s + 1) * each).reduce((a, b) => a + b, 0) : all;
    sum += (time[k] / part) * (whole ? whole[s] : score);
    at.push((k + 1) / PARTS);
    t.push(round(sum));
  }
  t[PARTS] = score;
  return { at, t };
}

function raceLine({ laps, events = [], neutral = [], score, grid, dnf }) {
  if (!laps?.length) return null;
  const pits = events.filter((e) => /^Pit stop/.test(e.text)).map((e) => e.lap);
  const cost = new Map(pits.map((lap) => {
    const stop = Number(events.find((e) => e.lap === lap && /^Pit stop/.test(e.text)).text.match(/[\d.]+/)[0]);
    return [lap, (neutral[lap - 1] ? 9 : 19) + stop];
  }));
  // the written stop time is rounded; the total is not
  if (!dnf && cost.size) {
    const left = score - laps.reduce((a, b) => a + b, 0), told = [...cost.values()].reduce((a, b) => a + b, 0);
    for (const [lap, c] of cost) cost.set(lap, (c * left) / told);
  }
  const at = [0], t = [0];
  let sum = 0;
  laps.forEach((time, i) => {
    const lap = i + 1;
    const stop = cost.get(i); // made at the end of the lap before
    if (stop) { at.push(i + STOP); t.push(round(sum + stop + time * STOP)); sum += stop; }
    sum += time;
    at.push(lap);
    t.push(round(sum));
  });
  if (!dnf) t[t.length - 1] = score;
  return { at, t, grid, pits, ...(dnf && { out: laps.length }) };
}

export function read(line, p) {
  const { at, t } = line;
  if (p <= at[0]) return t[0];
  const last = at.length - 1;
  if (p >= at[last]) return t[last] + (p - at[last]) * (last ? (t[last] - t[last - 1]) / (at[last] - at[last - 1]) : 0);
  let i = 1;
  while (at[i] < p) i++;
  return t[i - 1] + ((t[i] - t[i - 1]) * (p - at[i - 1])) / (at[i] - at[i - 1]);
}

// teams: every other team in board order, each with its `line`; `level` says which side of you a tie stands.
export function lineup(event, mine, teams, laps = 1) {
  const race = event === 'race', trap = event === 'trap';
  const me = { me: true, line: mine, tie: 0 };
  const all = [me, ...teams.map((team, i) => ({ team, line: team.line, tie: (team.behind ? 1 : -1) * (team.behind ? i + 1 : teams.length - i) }))];
  const grid = (q) => (q.line.grid ?? 0) * GRID;
  // in a race the grid is part of the gap until the first lap is done
  const value = (q, p) => (trap ? -read(q.line, p) : read(q.line, p) + (race ? grid(q) * Math.max(0, 1 - p) : 0));
  const gone = (q, p) => q.line.out !== undefined && p > q.line.out + 0.02;
  const order = (p) => all.map((q) => ({ ...q, value: value(q, p), out: gone(q, p) }))
    .sort((a, b) => a.out - b.out || (a.out ? b.line.out - a.line.out : a.value - b.value) || a.tie - b.tie);
  const first = new Map(order(mine.at[1]).map((q, i) => [q.team, i]));
  return {
    event, laps, order,
    gone: (team, p) => gone(all.find((q) => q.team === team), p),
    // Seconds up the road for the cars on track. They leave the line in single file, in the order of the first split.
    leads(p) {
      const now = order(p);
      const at = now.findIndex((q) => q.me);
      const file = race ? 0 : Math.max(0, 1 - p * 3) * GRID;
      return new Map(now.filter((q) => !q.me).map((q) => [q.team, trap ? (at - now.indexOf(q)) * GRID
        : now[at].value - q.value + file * (first.get(undefined) - first.get(q.team))]));
    },
    pitting: (q, p) => (q.line.pits ?? []).some((lap) => p > lap && p < lap + 0.45),
  };
}

// What the pit wall knows at one point of a Grand Prix.
export function raceStats(result, p) {
  const total = result.laps.length;
  const lap = Math.min(total, Math.floor(p) + 1);
  let start = 0, stint = result.stints[0];
  for (const s of result.stints) { stint = s; if (lap <= start + s.laps) break; start += s.laps; }
  const age = Math.min(stint.laps, Math.max(0, p - start));
  const before = lap > start + 1 ? result.wears?.[lap - 2] ?? null : 0;
  const after = result.wears?.[lap - 1];
  const wear = after === undefined || before === null ? (stint.wear * age) / stint.laps : before + (after - before) * Math.min(1, p - (lap - 1));
  const done = result.laps.slice(0, p >= total ? total : lap - 1);
  const call = result.events.findLast((e) => e.lap <= lap && e.lap >= lap - 1 && (!/^Pit stop/.test(e.text) || p >= e.lap));
  return { lap, total, compound: stint.compound, age: Math.max(1, Math.ceil(age)), wear: Math.round(wear), last: done.at(-1), best: done.length ? Math.min(...done) : undefined,
    rain: result.rain?.[lap - 1] ?? 0, neutral: !!result.neutral?.[lap - 1], call: call?.text };
}
