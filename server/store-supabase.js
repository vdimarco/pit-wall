// Hosted storage: one Postgres function (db/supabase.sql), guarded by a server-only secret.
export function supabaseStore({ url, key, secret }) {
  if (!url || !key || !secret) throw new Error('Set SUPABASE_URL, SUPABASE_KEY and PITWALL_SECRET');
  async function call(op, args) {
    const res = await fetch(`${url}/rest/v1/rpc/pitwall`, {
      method: 'POST',
      headers: { apikey: key, 'content-type': 'application/json' },
      body: JSON.stringify({ secret, op, args }),
    });
    if (!res.ok) throw new Error(`Database ${op} failed: ${res.status} ${await res.text()}`);
    return res.json();
  }
  return {
    findPlayer: (hash) => call('findPlayer', { hash }),
    addPlayer: (player) => call('addPlayer', player),
    runCounts: (player, round) => call('runCounts', { player, round }),
    addRun: (run) => call('addRun', run),
    bestRuns: (from, to, { scores, player, event } = {}) => call('bestRuns', { from, to, scores, player, event }),
    leaguesOf: (player) => call('leaguesOf', { player }),
    leagueMembers: (player, code) => call('leagueMembers', { player, code }),
    createLeague: (player, code, name) => call('createLeague', { player, code, name }),
    joinLeague: (player, code) => call('joinLeague', { player, code }),
  };
}
