import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { createGame } from './game.js';
import { sqliteStore } from './store-sqlite.js';
import { route } from './http.js';

const PUBLIC = new URL('../public/', import.meta.url);
const FILES = {
  '/': ['index.html', 'text/html'],
  '/command.js': ['command.js', 'text/javascript'],
  '/telemetry.css': ['telemetry.css', 'text/css'],
  '/command.css': ['command.css', 'text/css'],
  '/career.js': ['career.js', 'text/javascript'],
  '/career.css': ['career.css', 'text/css'],
  '/risk.js': ['risk.js', 'text/javascript'],
  '/progress.js': ['progress.js', 'text/javascript'],
  '/telemetry.js': ['telemetry.js', 'text/javascript'],
  '/app.js': ['app.js', 'text/javascript'],
  '/garage.js': ['garage.js', 'text/javascript'],
  '/graphics.js': ['graphics.js', 'text/javascript'],
  '/music.js': ['music.js', 'text/javascript'], '/engine.js': ['engine.js', 'text/javascript'], '/longrun.js': ['longrun.js', 'text/javascript'], '/reload.js': ['reload.js', 'text/javascript'], '/stage.js': ['stage.js', 'text/javascript'],
  '/audio/slip.mp3': ['audio/slip.mp3', 'audio/mpeg'],
  '/audio/night.mp3': ['audio/night.mp3', 'audio/mpeg'],
  '/lib/cockpit.js': ['lib/cockpit.js', 'text/javascript'],
  '/audio/exhaust.wav': ['audio/exhaust.wav', 'audio/wav'],
  '/audio/shift.wav': ['audio/shift.wav', 'audio/wav'],
  '/audio/v6.wav': ['audio/v6.wav', 'audio/wav'],
  '/audio/v8.wav': ['audio/v8.wav', 'audio/wav'],
  '/audio/v10.wav': ['audio/v10.wav', 'audio/wav'],
  '/sound.js': ['sound.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
  '/ui.css': ['ui.css', 'text/css'],
  '/skin.js': ['skin.js', 'text/javascript'],
  ...Object.fromEntries(['dunes', 'harbour', 'marsh', 'summit', 'velodrome'].map((id) => [`/posters/${id}.jpg`, [`posters/${id}.jpg`, 'image/jpeg']])),
  '/fonts/OFL.txt': ['fonts/OFL.txt', 'text/plain'],
  '/fonts/barlow-condensed-latin-800-italic.woff2': ['fonts/barlow-condensed-latin-800-italic.woff2', 'font/woff2'],
  '/fonts/barlow-semi-condensed-latin-600-normal.woff2': ['fonts/barlow-semi-condensed-latin-600-normal.woff2', 'font/woff2'],
  '/fonts/barlow-semi-condensed-latin-700-normal.woff2': ['fonts/barlow-semi-condensed-latin-700-normal.woff2', 'font/woff2'],
  // The Vercel build copies these into public/lib. Locally use the installed version directly.
  '/lib/three.core.min.js': ['../node_modules/three/build/three.core.min.js', 'text/javascript'],
  '/lib/three.module.min.js': ['../node_modules/three/build/three.module.min.js', 'text/javascript'],
};

mkdirSync(new URL('../var/', import.meta.url), { recursive: true });
const game = createGame({ store: sqliteStore(process.env.PITWALL_DB ?? new URL('../var/pitwall.db', import.meta.url).pathname) });

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (status, type, data) => {
    res.writeHead(status, { 'content-type': /^(audio|image)\//.test(type) ? type : `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(data);
  };
  if (req.method === 'GET') {
    const file = FILES[url.pathname] ?? (/^\/scene\/[a-z0-9.]+\.js$/.test(url.pathname) && [url.pathname.slice(1), 'text/javascript']);
    if (file) {
      const [name, type] = file;
      try { return send(200, type, await readFile(new URL(name, PUBLIC))); }
      catch { return send(404, 'application/json', '{"error":"Not found"}'); }
    }
  }
  let body = {};
  let text = '';
  const limit = url.pathname === '/api/command' ? 20_000 : 10_000;
  for await (const chunk of req) {
    text += chunk;
    if (Buffer.byteLength(text) > limit) return send(413, 'application/json', '{"error":"Request too large"}');
  }
  try { body = Object(JSON.parse(text || '{}')); } catch { return send(400, 'application/json', '{"error":"Bad request"}'); }
  const { status, out } = await route(game, {
    method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body,
    token: req.headers.authorization?.replace(/^Bearer /, ''), ip: req.socket.remoteAddress,
  });
  send(status, 'application/json', JSON.stringify(out));
});

const port = Number(process.env.PORT ?? 4650);
server.listen(port, () => console.log(`Pit Wall on http://localhost:${server.address().port}`));
