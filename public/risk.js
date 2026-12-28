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

export const wingBalance = (tune, driver, rain) =>
  0.011 * (tune.fwing - tune.rwing) - driver.pref + 0.006 * rain;

// Green-flag wear uses the driver's care, setup and current weather. The planner
// holds the opening conditions constant and never inspects future race events.
export function tyreWear(tyre, compound, driver, tune, weather, attack) {
  const wrongTyre = weather.rain === 0 && (compound === 'wet' || compound === 'inter') ? 2 : 1;
  return (tyre.wear * wrongTyre * (1 + 0.2 * (attack - 3)) *
    (1 + Math.max(0, weather.temp - 28) * 0.02) * (1 + 0.025 * Math.max(0, 6 - (tune.fwing + tune.rwing) / 2)) *
    (1 + 2.5 * Math.abs(wingBalance(tune, driver, weather.rain)))) / driver.care;
}

export function stintPreview({ car, setup, attack, stints }, { parts, tyres }, weather) {
  const driver = parts.driver.items.find(item => item.id === car.driver);
  const crew = parts.crew.items.find(item => item.id === car.crew);
  let end = 0;
  const plan = stints.map(({ compound, laps }) => {
    const step = tyreWear(tyres[compound], compound, driver, setup, weather, attack);
    // Wear penalises grip at the start of a lap. Crossing 65% at pit entry is fine.
    const limit = Math.floor(.65 / step) + 1;
    const cliff = limit < laps ? end + limit + 1 : null;
    end += laps;
    return { compound, laps, end, cliff, wear: Math.min(100, Math.round(100 * step * laps)) };
  });
  return { plan, pitLoss: (stints.length - 1) * (19 + crew.stop + .2) };
}
