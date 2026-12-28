// Local storage. Same interface as store-supabase.js.
import { DatabaseSync } from 'node:sqlite';

export function sqliteStore(file = ':memory:', now = () => Date.now()) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS players (id INTEGER PRIMARY KEY, token TEXT UNIQUE, team TEXT UNIQUE COLLATE NOCASE, color TEXT);
    CREATE TABLE IF NOT EXISTS joins (ip TEXT, at INTEGER);
    CREATE TABLE IF NOT EXISTS leagues (id INTEGER PRIMARY KEY, code TEXT UNIQUE, name TEXT);
    CREATE TABLE IF NOT EXISTS members (league INTEGER, player INTEGER, PRIMARY KEY (league, player));
    CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY, player INTEGER, round INTEGER, event TEXT, score REAL, input TEXT, result TEXT);
    CREATE INDEX IF NOT EXISTS runs_board ON runs (round, event, player);
  `);
  const q = (sql) => db.prepare(sql);
  // Rank narrow rows first. Standings only need scores, and state needs one player's replays.
  const BEST = `
    WITH ranked AS (
      SELECT r.id,
             ROW_NUMBER() OVER (PARTITION BY r.round, r.event, r.player
                                ORDER BY CASE WHEN r.event = 'trap' THEN -r.score ELSE r.score END, r.id) AS n
      FROM runs r WHERE r.round BETWEEN $start AND $end
        AND ($event IS NULL OR r.event = $event) AND (NOT $scores OR r.event <> 'long')
    )
    SELECT r.round, r.event, p.id, p.team, p.color, r.score, r.id AS run,
           CASE WHEN NOT $scores OR p.id = $player THEN r.input END AS input,
           CASE WHEN NOT $scores OR p.id = $player THEN r.result END AS result
    FROM ranked w JOIN runs r ON r.id = w.id JOIN players p ON p.id = r.player WHERE w.n = 1`;
  const parse = (r) => ({ ...r, input: JSON.parse(r.input), result: JSON.parse(r.result) });
  const myLeagues = (player) => q('SELECT COUNT(*) AS n FROM members WHERE player = ?').get(player).n;

  return {
    async findPlayer(hash) {
      return q('SELECT id, team, color FROM players WHERE token = ?').get(hash) ?? null;
    },
    async addPlayer({ hash, team, color, ip }) {
      if (ip) {
        if (q('SELECT COUNT(*) AS n FROM joins WHERE ip = ? AND at > ?').get(ip, now() - 3_600_000).n >= 20) return 'limit';
        q('INSERT INTO joins VALUES (?, ?)').run(ip, now());
      }
      if (q('SELECT 1 FROM players WHERE team = ?').get(team)) return 'taken';
      q('INSERT INTO players (token, team, color) VALUES (?, ?, ?)').run(hash, team, color);
      return 'ok';
    },
    async runCounts(player, round) {
      const rows = q('SELECT event, COUNT(*) AS n FROM runs WHERE player = ? AND round = ? GROUP BY event').all(player, round);
      return Object.fromEntries(rows.map((r) => [r.event, r.n]));
    },
    // Returns how many runs are now used, or null when the limit was already reached.
    async addRun({ player, round, event, score, input, result, limit }) {
      const used = q('SELECT COUNT(*) AS n FROM runs WHERE player = ? AND round = ? AND event = ?').get(player, round, event).n;
      if (used >= limit) return null;
      q('INSERT INTO runs (player, round, event, score, input, result) VALUES (?, ?, ?, ?, ?, ?)')
        .run(player, round, event, score, JSON.stringify(input), JSON.stringify(result));
      return used + 1;
    },
    async bestRuns(from, to, { scores = false, player = null, event = null } = {}) {
      return q(BEST).all({ start: from, end: to, scores: Number(scores), player, event }).map(parse);
    },
    async leaguesOf(player) {
      return q('SELECT l.code, l.name, (SELECT COUNT(*) FROM members WHERE league = l.id) AS size FROM leagues l JOIN members m ON m.league = l.id WHERE m.player = ?').all(player);
    },
    async leagueMembers(player, code) {
      const league = q('SELECT l.id FROM leagues l JOIN members m ON m.league = l.id WHERE l.code = ? AND m.player = ?').get(code, player);
      return league ? q('SELECT player FROM members WHERE league = ?').all(league.id).map((r) => r.player) : null;
    },
    async createLeague(player, code, name) {
      if (myLeagues(player) >= 10) return false;
      const { lastInsertRowid } = q('INSERT INTO leagues (code, name) VALUES (?, ?)').run(code, name);
      q('INSERT INTO members VALUES (?, ?)').run(lastInsertRowid, player);
      return true;
    },
    async joinLeague(player, code) {
      const league = q('SELECT id FROM leagues WHERE code = ?').get(code);
      if (!league) return false;
      q('INSERT OR IGNORE INTO members VALUES (?, ?)').run(league.id, player);
      return true;
    },
    close: () => db.close(),
  };
}
