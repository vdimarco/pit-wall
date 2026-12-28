// Fractions of the tuned top speed at redline, as in server/sim.js.
const ratios = [0.27, 0.37, 0.47, 0.57, 0.68, 0.79, 0.89, 1];

export function powertrain({ trace, gears }, length, gearing = 6) {
  const limit = 330 + 9 * (gearing - 1); // km/h
  const n = trace.length, step = length / n;
  // Samples are equally spaced in metres. Estimate acceleration in m/s²
  // across two intervals to soften the rounding of the recorded speeds.
  const loads = trace.map((_, i) => {
    const before = trace[(i + n - 1) % n] / 3.6, after = trace[(i + 1) % n] / 3.6;
    const a = (after ** 2 - before ** 2) / (4 * step);
    // Coasting sits halfway between the (stronger) brakes and full power.
    return 0.5 + 0.5 * Math.tanh(a / (a < 0 ? 7 : 3));
  });

  return ({ share, speed, launching }) => {
    // Use the replay's interpolated speed and the recorded shift points
    // for both the gear display and sound, even at accelerated map speed.
    const pos = share * n;
    const gear = launching ? ratios.findIndex(r => speed <= r * limit * 1.001) + 1 || 8
      : gears?.[Math.min(n - 1, Math.floor(pos))];
    if (!ratios[gear - 1]) return null;
    const revs = Math.min(1, Math.max(0, speed / (limit * ratios[gear - 1])));
    // Like lapClock, blend between the centres of the two nearest samples.
    const i = Math.floor(pos - 0.5), mix = pos - 0.5 - i;
    const load = loads[(i + n) % n] * (1 - mix) + loads[(i + 1) % n] * mix;
    return { gear, revs, load: launching ? 1 : load };
  };
}
