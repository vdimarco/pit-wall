// Race 0 keeps its original day number until it would overlap the extra races.
// The other IDs are day * 10 + race.
export const RACES = 10;
const FIRST_DAY = 359; // the first day with more than one race
const LONG_IDS = FIRST_DAY * 10;

export const raceId = (day, race) => (race || day >= LONG_IDS ? day * 10 + race : day);
export const dayOf = (id) => (id >= LONG_IDS ? Math.floor(id / 10) : id);
export const raceOf = (id) => (id >= LONG_IDS ? id % 10 : 0);
// Race 0 has only the short form until the first possible collision.
export const isRaceId = (id) => Number.isInteger(id) && id >= 0 && raceId(dayOf(id), raceOf(id)) === id;
export const racesOn = (day) => (day >= FIRST_DAY ? RACES : 1);
// the same race a day earlier, or that day's only race
export const dayBefore = (id) => raceId(dayOf(id) - 1, dayOf(id) > FIRST_DAY ? raceOf(id) : 0);

// Query the two ID ranges separately. Before multi-race days, a fabricated range
// for the extra races could include today's (still open) single race.
export function seasonRanges(day) {
  const first = Math.max(0, day - 30);
  const last = day - 1;
  const ranges = [];
  if (first <= last && first < LONG_IDS) ranges.push([first, Math.min(last, LONG_IDS - 1)]);
  const start = Math.max(first, FIRST_DAY);
  if (start <= last) ranges.push([raceId(start, start < LONG_IDS ? 1 : 0), raceId(last, RACES - 1)]);
  return ranges;
}
