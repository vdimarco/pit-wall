// Vercel function. vercel.json sends /api/* here.
import { createGame } from '../server/game.js';
import { supabaseStore } from '../server/store-supabase.js';
import { route } from '../server/http.js';

let game;

export default async function handler(req, res) {
  game ??= createGame({ store: supabaseStore({ url: process.env.SUPABASE_URL, key: process.env.SUPABASE_KEY, secret: process.env.PITWALL_SECRET }) });
  const { route: rest, ...query } = req.query;
  if (Number(req.headers['content-length'] ?? 0) > 10_000) return res.status(413).json({ error: 'Request too large' });
  let body = {};
  try { body = Object(req.body ?? {}); } catch { return res.status(400).json({ error: 'Bad request' }); }
  if (Buffer.byteLength(JSON.stringify(body)) > 10_000) return res.status(413).json({ error: 'Request too large' });
  const { status, out } = await route(game, {
    method: req.method, path: `/api/${[rest].flat().join('/')}`, query, body,
    token: req.headers.authorization?.replace(/^Bearer /, ''),
    ip: req.headers['x-real-ip'],
  });
  res.setHeader('cache-control', 'no-store');
  res.status(status).json(out);
}
