# Pit Wall

A phone-first racing manager. No driving: you buy parts, set up the car, call the race, and compare results with other players. All teams, drivers and circuits are invented.

## Run

    npm install    # Node 24 or newer
    npm run build:audio  # optional for local play, see Audio below
    npm start      # http://localhost:4650
    npm test
    npm run balance
    node tools/circuits.mjs

For browser checks, run `npx playwright install chromium` or set `CHROMIUM_PATH` to an installed Chromium executable. `npm run playtest` plays all four modes on a temporary in-memory server with WebGL off. `npm run playtest -- --gpu` requires hardware WebGL and checks the same journey in 3D. Both include starting a team, a complete Race Command practice and a Hot Lap telemetry comparison. `npm run playtest:music` checks track switching, volume, saved preferences and engine-only playback. After `npm run build:audio`, `npm run playtest:audio` captures the browser's engine mix and checks for clipping, silence and playback after a pause. `npm run playtest:career` checks upgrades, rewards and run history across two tabs. `npm run playtest:command` exercises late orders, a slow connection and recovery after a failed lap. `npm run balance:command` compares 16 practice strategies over 60 races.

## Rules

- Ten races are open every day (UTC), each with its own circuit, weather, runs and board. All ten close at midnight.
- Tap the race number over the track for all ten circuits and starting conditions. Each race keeps its own parts, setup and strategy. A new race carries over your car and chooses tyres for its weather.
- Budget of 100 across engine, aero, suspension, brakes, driver and pit crew.
- Hot Lap (12 runs), Grand Prix (6), Speed Trap (6). Your best run counts.
- Grand Prix rules from 27 December 2026 (`server/grandprix.js`): your best hot lap sets your grid slot against the AI teams; rain, safety car and engine luck are the same for every player in a race; engine modes trade speed for breakdowns; a retirement scores no points. Earlier races keep the old rules.
- From 28 December 2026 UTC, a Kestrel in Save with enough cooling can finish every Grand Prix. Cooling 10 covers the hottest race at maximum attack. A loss of power is still possible.
- Under Grand Prix, open **Race command** to race nine AI teams without spending a run. Start on the first tyre from Setup, change engine modes and call your own stops. Orders take effect at the next lap boundary. Choose Next lap to step through the race, or watch at 1× to 8×. Weather, incidents and engine draws are separate from the daily competition. In practice, Push builds heat and power drops above 80%. Save cools the engine. Sustained trouble can also reduce power for the rest of the race. Slick wear under green flags depends on the circuit and engine mode. Try again compares your next race with the best in this practice session.
- After a Hot Lap, **Compare AI rivals** overlays a rival's speed and sector times. Start with the closest faster AI, compare against your previous best after another run, or pick a sector to see where you lost time. Scrub by distance or jump to the next braking zone. Both markers use the circuit's shared racing line. Acceleration and braking estimates use the 240 speed samples per lap.
- The **Team** tab tracks career progress on this device. Earn credits and XP for the first finish with each plan per event and race, beat rivals, develop parts and facilities, sign drivers and set circuit records. A changed Grand Prix grid slot also counts as a new plan. P1 rewards are for taking the lead at the time of a run. Upgrades affect career rewards only. Clearing site data removes team access and local progress.
- Long Run (12 a race): 10 or 20 practice laps showing lap times, tyre wear and fuel, next to the other tyres. Never scored.
- Run log & setups lets you load a previous build and undo the load. The log, practice results and drafts are saved locally for the day. Scored personal bests come from the server. Repeating an unchanged plan and grid produces the same result.
- The Grand Prix planner estimates end-of-stint wear and pit loss for the starting conditions under green flags. Weather, safety cars and automatic pit decisions can change the outcome.
- Results are calculated on the server. Rival cars are hidden until the round closes.
- After each run your driver reports what is costing time. Better drivers notice more (1 to 3 things).
- Pause, resume or skip a replay with its on-screen controls. Escape skips. Sound & replay controls automatic playback. Reduced motion disables automatic playback. Browsers without accelerated WebGL get a circuit map with timing and replay controls.
- A strip on every screen shows position, gap, best, budget and runs. Its numbers come from `place` in `/api/state`.
- Turn the phone sideways for the landscape layout. Open pages reload themselves when a new version is live.
- Under **Race → Sound & replay**, tap an engine to preview a launch, two upshifts and braking without using a run. The music recedes during replays and previews. Select **Engine only on track** to keep the music in the menus and hear the engine alone in replays.
- Season points go to the top 10 human teams in each closed race. A team's best result of the day in each competition counts (last 30 days). Races 2 to 10 pay only when at least two teams entered.

## Hosting

Live at https://pit-wall-vdimarcos-projects.vercel.app (Vercel project `pit-wall`). Scores are in a Supabase project, schema `pitwall`, reached through one function (`db/supabase.sql`). Locally it uses SQLite (`var/pitwall.db`, or `PITWALL_DB`). Check a deploy with `node tools/smoke.js <url>`, which creates test teams to delete afterwards.

For an existing hosted database, replacing only the `public.pitwall` function definition in `db/supabase.sql` enables smaller standings queries. The updated server also works with the previous function. The rest of the SQL file is for initial setup.

## Known limits

- No passwords: a team is a token stored in the browser. Clearing storage loses the team.
- Join limiting is by connection address, so behind a proxy it is shared by everyone.

## Audio

**V8 onboard** uses the [Williams FW29 cockpit recording by Pole Position Production](https://pole.se/product/f1-williams-fw29-2007/) from the [Sonniss 2016 Game Audio bundle](https://sonniss.com/gameaudiogdc/). The player follows the simulated car’s speed, gearing and load. It blends steady running, acceleration, shifting and engine braking from both cockpit microphones.

The Vercel build runs `npm run build:audio`. For local use, review the [Sonniss bundle license](https://sonniss.com/gdc-bundle-license/) before running that command. It retrieves selected ranges of take 3 from the bundle mirror, verifies their digests and builds the game player under `public/lib/`. Keep the source audio and generated player out of version control. The license covers the finished game and prohibits redistribution of the sound effects themselves.

Local builds without the onboard player use a generated V8. The V6 turbo and V10 also use generated effects. **Slipstream** and **Night Shift** are original instrumental tracks created with Sound and edited for looping. The six earlier synthesized tracks remain selectable. Music and engine preferences are saved separately.
