// Race Command has one official split per car per lap. Between splits, use
// the player's speed trace as a shared pace profile. Each stop costs time at
// the line before the car rejoins. All views use the same estimated intervals.
import { lapClock } from './circuit.js';
import { powertrain } from './powertrain.js';

export function raceClock(start, end, length, gearing) {
  const data = end ?? start;
  const current = end?.history.at(-1);
  const last = start.history.at(-1);
  const pit = current?.pit || 0;
  const duration = current?.time;
  const launch = !last || pit ? [12, 10, 8][start.next.weather.rain] : 0;
  const lap = lapClock(data.trace, length, duration && duration - pit, launch);
  const motor = powertrain(data, length, gearing);
  const states = [
    { at: 0, heat: last?.heat ?? 0, wear: pit ? 0 : last?.wear ?? 0 },
    ...(end?.checkpoints ?? []),
    { at: 1, heat: current?.heat ?? last?.heat ?? 0, wear: current?.wear ?? last?.wear ?? 0 },
  ];
  const cars = start.order.map((r, index) => {
    const target = end?.order.find(o => o.grid === r.grid);
    const initial = last ? r.gap - last.gap : (index + 1 - start.position) * 0.26;
    const final = target ? target.gap - current.gap : initial;
    return { grid: r.grid, initial, final, loss: target?.pitLoss || 0, you: r.you };
  });
  return {
    lap, duration, pit,
    at(seconds) {
      seconds = Math.min(seconds, lap.total + pit);
      const t = Math.min(lap.total, Math.max(0, seconds - pit));
      const share = Math.min(1, lap.distance(t) / length);
      const speed = seconds < pit ? 0 : lap.speed(share * length) * 3.6;
      const launching = lap.launching(share * length);
      const index = states.findIndex((s, i) => i && s.at >= share);
      const a = states[index - 1], b = states[index];
      const level = key => Math.round(a[key] + (b[key] - a[key]) * (share - a.at) / (b.at - a.at));
      const gaps = new Map();
      const field = cars.map(({ grid, initial, final, loss, you }) => {
        const interval = you ? 0 : initial + Math.min(seconds, loss) - Math.min(seconds, pit)
          + (final - initial - loss + pit) * t / lap.total;
        const other = t - interval;
        const wraps = Math.floor(other / lap.total);
        const distance = lap.distance(other - wraps * lap.total) + (wraps - share) * length;
        // Preserve the starting rows while the pack accelerates off the grid.
        const gap = last ? distance : distance + (-initial * 42 - distance) * Math.max(0, 1 - t / 6);
        gaps.set(grid, gap);
        return { grid, interval, share: ((share + gap / length) % 1 + 1) % 1, you, pitting: seconds < loss };
      });
      field.sort((a, b) => a.interval - b.interval);
      return { lap, t, share, speed, heat: level('heat'), wear: level('wear'),
        motor: motor({ share, speed, launching }), gaps, field, service: Math.max(0, pit - seconds) };
    },
  };
}
