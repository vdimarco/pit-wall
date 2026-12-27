import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { createGame } from './game.js';
import { sqliteStore } from './store-sqlite.js';
import { route } from './http.js';

const PUBLIC = new URL('../public/', import.meta.url);
const FILES = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/graphics.js': ['graphics.js', 'text/javascript'],
  '/music.js': ['music.js', 'text/javascript'], '/engine.js': ['engine.js', 'text/javascript'], '/longrun.js': ['longrun.js', 'text/javascript'], '/reload.js': ['reload.js', 'text/javascript'], '/stage.js': ['stage.js', 'text/javascript'],
  '/sound.js': ['sound.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
};

mkdirSync(new URL('../var/', import.meta.url), { recursive: true });
const game = createGame({ store: sqliteStore(process.env.PITWALL_DB ?? new URL('../var/pitwall.db', import.meta.url).pathname) });

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (status, type, data) => {
    res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(data);
  };
  if (req.method === 'GET' && FILES[url.pathname]) {
    const [name, type] = FILES[url.pathname];
    return send(200, type, await readFile(new URL(name, PUBLIC)));
  }
  const part = req.method === 'GET' && /^\/(scene|lib)\/[a-z0-9.]+\.js$/.exec(url.pathname);
  if (part) { try { return send(200, 'text/javascript', await readFile(new URL(`.${part[0]}`, PUBLIC))); } catch { return send(404, 'application/json', '{"error":"Not found"}'); } }
  let body = {};
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 10_000) return send(413, 'application/json', '{"error":"Request too large"}');
  }
  try { body = Object(JSON.parse(text || '{}')); } catch { return send(400, 'application/json', '{"error":"Bad request"}'); }
  const { status, out } = await route(game, {
    method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body,
    token: req.headers.authorization?.replace(/^Bearer /, ''), ip: req.socket.remoteAddress,
  });
  send(status, 'application/json', JSON.stringify(out));
});

const port = Number(process.env.PORT ?? 4650);
server.listen(port, () => console.log(`Pit Wall on http://localhost:${port}`));
