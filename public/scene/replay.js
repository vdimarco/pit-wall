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

export function positions(field, gaps, length, share, fraction) {
  return field.map((q) => ({
    index: q.index, team: q.team, slot: q.slot, lead: leadOf(q, fraction),
    share: ((share + gaps.get(q) / length) % 1 + 1) % 1,
  }));
}

export function mapReplay({ trace, seconds, rivals }, length) {
  const lap = lapClock(trace, length, seconds);
  const field = fieldOf(rivals);
  const duration = 12;
  return {
    length: duration,
    atShare: (share) => duration * lap.time(share * length) / lap.total,
    frame(sec) {
      const fraction = Math.min(1, sec / duration);
      const t = lap.total * fraction;
      const s = lap.distance(t);
      const share = fraction === 1 ? 1 : s / length;
      const gaps = spread(field, lap, length, t);
      return { lap: t, speed: lap.speed(s) * 3.6, share, done: fraction === 1,
        field: positions(field, gaps, length, share, fraction) };
    },
  };
}
