// Shared by the setup preview and the server. No race draws or scheduled events.
export const RELIABLE_FROM = 361;
export const MODES = {
  save: { power: 0.97, heat: 0.94, risk: 0.4 },
  normal: { power: 1, heat: 1, risk: 1 },
  push: { power: 1.03, heat: 1.08, risk: 2.2 },
};
const ENGINE_RISK = { kestrel: 0.03, aurora: 0.05, tornado: 0.09 };

export const coolingDemand = (engine, attack, mode, temp) =>
  engine.heat * (1 + (temp - 25) / 28) * 6 * (1 + 0.04 * (attack - 3)) * mode.heat;

// A cool Kestrel in Save can lose power but always makes it home from day 361.
// Only round for display. The simulator needs both unrounded probabilities.
export function engineRisk(engine, cooling, attack, mode, temp, day = RELIABLE_FROM) {
  const demand = coolingDemand(engine, attack, MODES[mode], temp);
  const overheat = Math.max(0, demand - cooling);
  const base = Math.min(0.6, ENGINE_RISK[engine.id] * MODES[mode].risk * (1 + 0.5 * overheat));
  const reliable = day >= RELIABLE_FROM && engine.id === 'kestrel' && mode === 'save' && !overheat;
  const failure = reliable ? 0 : base;
  return { risk: Math.round(failure * 100), hot: overheat > 0, need: Math.ceil(demand), failure, trouble: Math.min(1, base * 2) };
}
