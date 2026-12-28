// Command-only team behaviour. Team identities persist when the qualifying order changes.
const teams = {
  bot0: ['Late charge', 'medium', 2],
  bot1: ['Undercut', 'soft', 3],
  bot2: ['Tyre saver', 'hard', 2],
  bot3: ['Rain specialist', 'medium', 3],
  bot4: ['Long stint', 'hard', 2],
  bot5: ['Attacker', 'soft', 3],
  bot6: ['Opportunist', 'medium', 3],
  bot7: ['Early stop', 'soft', 3],
  bot8: ['Gambler', 'hard', 2],
};

const gridRadio = {
  okafor: 'Let me settle in. Attacking early risks a lock-up.',
  lindqvist: 'I can stretch this set. Protect the tyres if we want a long first stint.',
  moreau: 'I trust the grip in the wet. Let me attack when the rain comes.',
  tanaka: 'Let me find a rhythm. We can save our push for the finish.',
  vasquez: 'Give me clean air. I can attack, but watch the rear tyres.',
};

const wetTyre = rain => rain === 2 ? 'wet' : 'inter';
export const slick = id => id !== 'wet' && id !== 'inter';

export function rivalPlan(id, rain) {
  const [style, tyre, attack] = teams[id];
  return { style, attack, compound: rain ? wetTyre(rain) : tyre };
}

// Decisions use only conditions on this lap, the previous time gaps and tyre age.
export function rivalCall(car, { lap, laps, weather, neutral }, changed, chasing) {
  const { rain } = weather;
  const left = laps - lap + 1;
  const attacking = (car.id === 'bot5' && chasing) || (car.id === 'bot3' && rain) ||
    (car.id === 'bot0' && left <= 3) || (car.id === 'bot8' && left === 1);
  const pace = neutral || car.wear > 0.7 ? 'protect' : attacking ? 'attack' :
    (car.id === 'bot2' || car.id === 'bot4') && left > 3 ? 'protect' : 'balanced';
  const mode = neutral || car.heat > 68 ? 'save' : attacking || left <= 2 ? 'push' : 'normal';
  const call = { mode, pace };
  if (lap === 1 || (!car.repair && changed && ['bot4', 'bot7', 'bot8'].includes(car.id))) return call;

  // A flat spot costs 1.2 s per green lap. Save an otherwise healthy set
  // unless a cheap stop or more tyre wear would cover the time in the lane.
  const damaged = car.flatSpot && left >= 5 && (car.wear > 0.45 || (neutral && left >= 9));
  if (car.repair || damaged) {
    call.pit = rain ? wetTyre(rain) : left > 7 ? 'hard' : 'medium';
  } else if (rain) {
    const wrong = car.compound !== wetTyre(rain);
    const worthSwitching = slick(car.compound) ? left >= 2 : left >= (neutral ? 4 : 6);
    if ((wrong && worthSwitching) || (car.wear > 0.73 && left >= 4)) call.pit = wetTyre(rain);
  } else if (!slick(car.compound)) {
    if (left >= 3) call.pit = left > 7 ? 'hard' : 'medium';
  } else if (left >= 3) {
    const projected = car.wear + left * car.wear / car.age;
    const early = car.id === 'bot7' || (car.id === 'bot1' && chasing);
    const threshold = early ? 0.44 : car.id === 'bot8' ? 0.75 : 0.54;
    const cheapStop = neutral && car.wear > (car.id === 'bot6' ? 0.23 : 0.36);
    if ((cheapStop && projected > 0.72) || (car.wear > threshold && projected > 0.85)) {
      call.pit = left > 6 ? 'hard' : 'medium';
    }
  }
  return call;
}

export function opportunity(player, next, field, laps) {
  const { lap, neutral, weather: { rain } } = next;
  if (lap === 1) {
    if (rain ? slick(player.compound) : !slick(player.compound)) {
      const choice = rain === 2 ? 'Wets' : rain === 1 ? 'Inters' : 'slicks';
      return `Wrong tyres for these conditions. We need ${choice} at the first stop.`;
    }
    return gridRadio[player.build.parts.driver.id];
  }
  if (rain && slick(player.compound)) return `Slicks on a wet track. Box for ${rain === 2 ? 'Wets' : 'Inters'}.`;
  if (!rain && !slick(player.compound)) return 'The track is dry. We need slicks.';
  if (player.flatSpot) return 'Flat spot. We lose 1.2 s per green lap until we box.';
  if (neutral) return `Safety car. A stop costs about ${next.pitLoss.toFixed(1)} s. Save cools the engine for the restart.`;
  if (rain === 2 && player.compound === 'inter') return 'Heavy rain. Full Wets offer more grip.';
  if (rain === 1 && player.compound === 'wet') return 'Damp track. Inters offer more grip.';
  if (player.heat > 80) return 'Power limited. Use Save to cool the engine.';
  if (player.wear > 0.65 && lap < laps) return 'Grip is fading. Box for fresh tyres or use Protect to nurse this set.';
  const ahead = field[field.indexOf(player) - 1];
  if (ahead && ahead.total + 1.2 >= player.total) return `${ahead.team} is in reach. Attack for a pass, or protect the tyres.`;
  if (player.heat < 45 && laps - lap < 2) return 'Engine cool. We can push to the flag.';
  if (ahead?.pit) return `${ahead.team} just stopped. Watch their fresh tyres.`;
  return null;
}
