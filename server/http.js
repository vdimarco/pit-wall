// Routes shared by the local server and the hosted function.
import { createHash } from 'node:crypto';
import { GameError } from './game.js';

// changes with every deployment (locally: with every restart), so open pages know to reload
const VERSION = process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_URL ?? `local-${Date.now()}`;

export async function route(game, { method, path, query, token, body, ip }) {
  const key = `${method} ${path}`;
  try {
    let out;
    if (key === 'POST /api/join') out = await game.join(body, ip && createHash('sha256').update(ip).digest('hex'));
    else if (key === 'GET /api/state') out = await game.state(token, query);
    else if (key === 'POST /api/run') out = await game.run(token, body);
    else if (key === 'POST /api/command') out = await game.command(token, body);
    else if (key === 'POST /api/replan') out = await game.replan(token, body);
    else if (key === 'GET /api/telemetry') out = await game.telemetry(token, query);
    else if (key === 'GET /api/board') out = await game.board(token, query);
    else if (key === 'GET /api/season') out = await game.season(token, query);
    else if (key === 'POST /api/league') out = await game.createLeague(token, body);
    else if (key === 'POST /api/league/join') out = await game.joinLeague(token, body);
    else if (key === 'GET /api/version') out = { version: VERSION };
    else throw new GameError('Not found', 404);
    return { status: 200, out };
  } catch (error) {
    const known = error instanceof GameError;
    if (!known) console.error(error);
    return { status: known ? error.status : 500, out: { error: known ? error.message : 'Something broke' } };
  }
}
