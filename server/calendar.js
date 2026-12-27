// Ten races are open every day, for everyone. Race 0 keeps the plain day number as its id, as it was when
// there was one race a day; the others are day * 10 + race.
export const RACES = 10;
const FIRST_DAY = 359; // the first day with more than one race
const LONG_IDS = FIRST_DAY * 10;

export const raceId = (day, race) => (race ? day * 10 + race : day);
export const dayOf = (id) => (id >= LONG_IDS ? Math.floor(id / 10) : id);
export const raceOf = (id) => (id >= LONG_IDS ? id % 10 : 0);
// day * 10 + 0 is not an id: race 0 has only the short form
export const isRaceId = (id) => Number.isInteger(id) && id >= 0 && (id < LONG_IDS || id % 10 !== 0);
export const racesOn = (day) => (day >= FIRST_DAY ? RACES : 1);
// the same race a day earlier, or that day's only race
export const dayBefore = (id) => raceId(dayOf(id) - 1, dayOf(id) > FIRST_DAY ? raceOf(id) : 0);
