// Timing shared by the track cameras and the lightweight map replay.
import { lapClock } from './circuit.js';

export function clock(seconds, final = false) {
  const scale = final ? 1000 : 10;
  const ticks = Math.round(seconds * scale);
  const whole = Math.floor(ticks / scale);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}.${String(ticks % scale).padStart(final ? 3 : 1, '0')}`;
}

// The board supplies nearest first on each side. Keep that index even if a
// second viewing reuses the same models with a freshly fetched set of teams.
export function fieldOf(rivals) {
  let up = 0, down = 0;
  return (rivals ?? []).map((team, index) => ({ team, index, slot: team.behind ? --down : ++up }));
}

function leadOf(q, fraction) {
  const grid = q.slot * 0.27;
  if (q.team.over === undefined) return grid; // Speed Trap has no time gaps
  if (q.team.fixed) return -q.team.over; // Grand Prix final lap
  return grid + (-q.team.over - grid) * Math.min(1, Math.max(0, fraction));
}

// Metres ahead, keeping a car length plus clearance for close finishes.
export function spread(field, lap, length, time) {
  const player = lap.distance(time);
  const out = new Map();
  let ahead = 0, behind = 0;
  for (const q of field) {
    const t = time + leadOf(q, time / lap.total);
    const laps = Math.floor(t / lap.total);
    const gap = lap.distance(t - laps * lap.total) + laps * length - player;
    if (q.slot > 0) out.set(q, ahead = Math.max(gap, ahead + 8.5));
    else out.set(q, behind = Math.min(gap, behind - 8.5));
  }
  return out;
}

// The same, but following the live order: every car sits at its gap of this moment, a car length clear of the next.
export function follow(field, leads, lap, length, time) {
  const player = lap.distance(time);
  const metres = (q) => {
    const t = time + (leads.get(q.team) ?? 0);
    const laps = Math.floor(t / lap.total);
    return lap.distance(t - laps * lap.total) + laps * length - player;
  };
  const rank = [...leads.keys()]; // best first
  const sorted = field.map((q) => [q, leads.get(q.team) ?? 0, metres(q)]).sort((a, b) => b[1] - a[1] || rank.indexOf(a[0].team) - rank.indexOf(b[0].team));
  const split = sorted.findIndex(([q, lead]) => lead < 0 || (lead === 0 && q.team.behind));
  const out = new Map();
  const cut = split < 0 ? sorted.length : split;
  let edge = 0;
  for (const [q, , m] of sorted.slice(0, cut).reverse()) out.set(q, edge = Math.max(m, edge + 8.5));
  edge = 0;
  for (const [q, , m] of sorted.slice(cut)) out.set(q, edge = Math.min(m, edge - 8.5));
  return out;
}

export function positions(field, gaps, length, share, fraction) {
  return field.map((q) => ({
    index: q.index, team: q.team, slot: q.slot, lead: leadOf(q, fraction),
    share: ((share + gaps.get(q) / length) % 1 + 1) % 1,
  }));
}

export function mapReplay({ trace, seconds, rivals, live }, length) {
  const lap = lapClock(trace, length, seconds);
  const field = fieldOf(rivals);
  const laps = live?.laps ?? 1;
  const duration = laps > 1 ? laps * 2.6 : 12;
  return {
    length: duration,
    // `whole` is how much of the replay has been driven, as in a frame
    atShare: (whole) => (laps > 1 ? whole * duration : duration * lap.time(whole * length) / lap.total),
    frame(sec) {
      const fraction = Math.min(1, sec / duration);
      const run = fraction * laps;
      const on = Math.min(laps - 1, Math.floor(run));
      const t = lap.total * (laps > 1 ? run - on : fraction);
      const s = lap.distance(t);
      const share = fraction === 1 ? 1 : s / length;
      const progress = laps > 1 ? run : share;
      const gaps = live ? follow(field, live.leads(progress), lap, length, t) : spread(field, lap, length, t);
      return { lap: t, speed: lap.speed(s) * 3.6, share, progress, whole: progress / laps, done: fraction === 1,
        field: positions(field, gaps, length, share, fraction) };
    },
  };
}
