# Pit Wall

A phone-first racing manager. No driving: you buy parts, set up the car, call the race, and compare results with other players. All teams, drivers and circuits are invented.

## Run

    npm start      # http://localhost:4650 (Node 24+, no dependencies)
    npm test
    npm run balance

## Rules

- Ten races are open every day (UTC), each with its own circuit, weather, runs and board. All ten close at midnight.
- Budget of 100 across engine, aero, suspension, brakes, driver and pit crew.
- Hot Lap (12 runs), Grand Prix (6), Speed Trap (6). Your best run counts.
- Grand Prix rules from 27 December 2026 (`server/grandprix.js`): your best hot lap sets your grid slot against the AI teams; rain, safety car and engine luck are the same for every player in a race; engine modes trade speed for breakdowns; a retirement scores no points. Earlier races keep the old rules.
- Long Run (12 a race): 10 or 20 practice laps showing lap times, tyre wear and fuel, next to the other tyres. Never scored.
- Results are calculated on the server. Rival cars are hidden until the round closes.
- After each run your driver reports what is costing time. Better drivers notice more (1 to 3 things).
- A strip on every screen shows position, gap, best, budget and runs. Its numbers come from `place` in `/api/state`.
- Turn the phone sideways for the landscape layout. Six music tracks and three engine sounds, all made live by the browser (`public/music.js`, `public/engine.js`), and open pages reload themselves when a new version is live.
- Season points go to the top 10 human teams in each closed race. A team's best result of the day in each competition counts (last 30 days). Races 2 to 10 pay only when at least two teams entered.

## Hosting

Live at https://pit-wall-vdimarcos-projects.vercel.app (Vercel project `pit-wall`). Scores are in a Supabase project, schema `pitwall`, reached through one function (`db/supabase.sql`). Locally it uses SQLite (`var/pitwall.db`, or `PITWALL_DB`). Check a deploy with `node tools/smoke.js <url>`, which creates test teams to delete afterwards.

## Known limits

- No passwords: a team is a token stored in the browser. Clearing storage loses the team.
- Join limiting is by connection address, so behind a proxy it is shared by everyone.
