// Rebuilds a submitted plan from known fields only, so nothing else is scored, stored or shown to rivals.
import { PARTS, SETUP, TYRES } from './data.js';

const tyre = (id) => (typeof id === 'string' && Object.hasOwn(TYRES, id) ? id : null);

export function cleanInput(event, body) {
  const pick = (from, keys) => Object.fromEntries(keys.map((k) => [k, Object(from)[k]]));
  const input = { car: pick(body.car, Object.keys(PARTS)), setup: pick(body.setup, SETUP.map((s) => s.id)) };
  if (event === 'long') return { ...input, compound: tyre(body.compound), laps: body.laps, attack: body.attack };
  if (event !== 'race') return { ...input, compound: tyre(body.compound) };
  const stints = Array.isArray(body.stints) ? body.stints.slice(0, 5) : [];
  const calls = (Array.isArray(body.calls) ? body.calls.slice(0, 16) : []).map((c) => ({ lap: c?.lap,
    ...(c?.pit !== undefined && { pit: c.pit === 'stay' ? 'stay' : tyre(c.pit) }), ...(['save', 'normal', 'push'].includes(c?.mode) && { mode: c.mode }),
    ...(c?.attack !== undefined && { attack: c.attack }) }));
  return { ...input, ...(calls.length && { calls }), stints: stints.map((s) => ({ compound: tyre(s?.compound), laps: s?.laps })), attack: body.attack,
    mode: ['save', 'push'].includes(body.mode) ? body.mode : 'normal',
    onRain: body.onRain === 'stay' ? 'stay' : 'switch',
    onSafety: body.onSafety === 'stay' ? 'stay' : 'pit' };
}
