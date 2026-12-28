# Pit Wall

- Use Node 24 or newer and `npm install`. Run `npm start` for the local SQLite game on port 4650. Use `PITWALL_DB=:memory:` and an alternate `PORT` for a disposable game.
- Run `npm test` for game, storage and replay regressions. Run `npm run playtest` for the browser journey. Run `npm run playtest:audio` to check engine previews, replay audio and silence. Set `AUDIO_CAPTURE=name` to save engine-only WAVs in `previews/audio-name/`. Run `npm run playtest:career` to check two tabs and career persistence. Use `npm run playtest:command` for delayed and late race orders. Each browser test starts its own server and uses Playwright Chromium. Set `CHROMIUM_PATH` for a system browser. Use `npm run playtest -- --gpu` to require hardware WebGL.
- Use `npm run balance` for the simulation sweep, `npm run balance:command` to compare practice strategies and `node tools/circuits.mjs` for road geometry and replay clocks. `tools/smoke.js` writes teams and runs to its target.
- Keep daily scoring deterministic. Gate scoring changes by race day so historical competitions keep their rules. Cover both sides of a rule change with tests.
- The hosted handler and local server share `server/http.js`. Keep SQLite and Supabase storage behaviour aligned. Register new public entry files in `server/server.js`.
- Read `LOOK.md` before working on the renderer. Check the SVG fallback and narrow portrait and landscape screens. When the screen structure changes, bump `sameRelease` in `public/app.js` and `--screens` in `public/style.css` together.
