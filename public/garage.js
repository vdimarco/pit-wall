// The car and its strategy travel together. Only the current day's circuits stay on the device.
export function openGarage({ round, catalog, player }, previous) {
  const { number, day, weather, laps } = round;
  const compound = ['soft', 'inter', 'wet'][weather.rain];
  const stints = weather.rain ? [{ compound, laps }] : [
    { compound, laps: Math.ceil(laps / 2) }, { compound: 'medium', laps: Math.floor(laps / 2) },
  ];
  const last = previous && (!previous.team || previous.team === player.team) ? previous : {};
  const plans = last.day === day && last.plans && typeof last.plans === 'object' ? { ...last.plans } : {};
  if (last.day === day && Number.isInteger(last.round)) {
    const { plans: other, ...current } = last;
    plans[last.round] = current;
  }
  const plan = plans[number] ?? {};
  delete plans[number];
  // Carry parts and setup into an unvisited race, but pick tyres for its own weather.
  const car = { engine: 'kestrel', aero: 'blade', suspension: 'steel', brakes: 'stock', driver: 'lindqvist', crew: 'solid' };
  const setup = {};
  for (const [slot, group] of Object.entries(catalog.parts)) {
    const id = (plan.car ?? last.car)?.[slot];
    if (group.items.some(i => i.id === id)) car[slot] = id;
  }
  for (const s of catalog.setup) {
    const v = (plan.setup ?? last.setup)?.[s.id];
    setup[s.id] = Number.isInteger(v) && v >= s.min && v <= s.max ? v : s.def;
  }
  const tyre = id => typeof id === 'string' && Object.hasOwn(catalog.tyres, id);
  const valid = Array.isArray(plan.stints) && plan.stints.length > 0 && plan.stints.length <= 4
    && plan.stints.every(s => tyre(s?.compound) && Number.isInteger(s.laps) && s.laps >= 1)
    && plan.stints.reduce((sum, s) => sum + s.laps, 0) === laps;
  const attack = plan.attack ?? last.attack;
  const mode = plan.mode ?? last.mode;
  return {
    round: number, day, team: player.team, plans, car, setup,
    stints: valid ? structuredClone(plan.stints) : stints,
    compound: tyre(plan.compound) ? plan.compound : compound,
    attack: Number.isInteger(attack) && attack >= 1 && attack <= 5 ? attack : 3,
    longLaps: (plan.longLaps ?? last.longLaps) === 20 ? 20 : 10,
    mode: ['save', 'push'].includes(mode) ? mode : 'normal',
    onRain: (plan.onRain ?? last.onRain) === 'stay' ? 'stay' : 'switch',
    onSafety: (plan.onSafety ?? last.onSafety) === 'stay' ? 'stay' : 'pit',
  };
}

export function runInput(event, draft) {
  const { round, car, setup, compound, stints, attack, mode, onRain, onSafety, longLaps } = draft;
  return structuredClone({ event, round, car, setup,
    ...(event === 'race' ? { stints, attack, mode, onRain, onSafety } : { compound }),
    ...(event === 'long' && { laps: longLaps, attack }) });
}

export function loadInput(draft, input) {
  const { car, setup, compound, stints, attack, mode, onRain, onSafety, laps } = structuredClone(input);
  Object.assign(draft, { car, setup });
  if (compound) draft.compound = compound;
  if (attack) draft.attack = attack;
  if (laps) draft.longLaps = laps;
  if (stints) Object.assign(draft, { stints, mode, onRain, onSafety });
}

// A faster qualifying time can change a Grand Prix even with identical parts and strategy.
export function sameRun(input, run, grid) {
  const prev = run?.input;
  if (!prev || (input.event === 'race' && run.result?.grid !== grid)) return false;
  if (JSON.stringify(input.calls ?? []) !== JSON.stringify(prev.calls ?? [])) return false;
  return Object.entries(input).every(([key, value]) => {
    if (key === 'calls') return true;
    if (key === 'event' || key === 'round') return true;
    if (key === 'car' || key === 'setup') return Object.keys(value).every(k => value[k] === prev[key]?.[k]);
    if (key === 'stints') return value.length === prev.stints?.length && value.every((s, i) =>
      s.compound === prev.stints[i].compound && s.laps === prev.stints[i].laps);
    return value === prev[key];
  });
}

// Move a lap to or from the next stint, borrowing from further away only if necessary.
export function shiftLap(stints, i, delta) {
  const others = [...stints.slice(i + 1), ...stints.slice(0, i).reverse()];
  const partner = others.find(s => delta < 0 || s.laps > 1);
  if (!partner || stints[i].laps + delta < 1) return;
  partner.laps -= delta;
  stints[i].laps += delta;
}

export function addStop(stints) {
  if (stints.length >= 4) return;
  const longest = stints.reduce((a, b) => b.laps > a.laps ? b : a);
  const laps = Math.floor(longest.laps / 2);
  if (!laps) return;
  longest.laps -= laps;
  stints.splice(stints.indexOf(longest) + 1, 0, { compound: longest.compound, laps });
}

export function removeStop(stints, i) {
  if (stints.length <= 1) return;
  const [gone] = stints.splice(i, 1);
  stints[Math.max(0, i - 1)].laps += gone.laps;
}

// This tab owns its current edits, but another tab may have tuned a different circuit.
export function mergeGarage(current, stored) {
  if (!current || !stored || current.day !== stored.day || current.team !== stored.team) return current;
  const { plans, ...other } = stored;
  const merged = { ...current.plans, ...plans };
  if (Number.isInteger(other.round)) merged[other.round] = other;
  delete merged[current.round];
  return { ...current, plans: merged };
}

// Attempt numbers are unique within a circuit and event. Tabs can finish out of order.
export function mergeHistory(current, stored) {
  if (stored?.team !== current.team || stored.day !== current.day || !Array.isArray(stored.runs)) return current;
  const runs = new Map();
  for (const run of [...stored.runs, ...current.runs]) {
    if (run?.input) runs.set(`${run.input.round}/${run.input.event}/${run.number}`, run);
  }
  const practice = { ...stored.practice };
  for (const [id, last] of Object.entries(current.practice ?? {})) {
    if (!practice[id] || (last?.number ?? 0) >= (practice[id].number ?? 0)) practice[id] = last;
  }
  return { ...current, runs: [...runs.values()].sort((a, b) => a.number - b.number), practice };
}
