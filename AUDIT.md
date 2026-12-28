# Pit Wall gameplay audit

Reviewed the phone-first racing manager at `1ff1190`. The original 25 tests passed. Playing through a new team, repeated attempts and a day of races exposed gaps in what those tests covered.

## Findings and changes

| Priority | What happened | Change |
| --- | --- | --- |
| High | On 12 of 1,000 sampled Grand Prix seeds, the common engine draw beat even the safest human setup. Nobody could finish. | From 28 December 2026 UTC a sufficiently cooled Kestrel in Save can lose power but will finish. Cooling 10 covers maximum attack. Earlier races keep their original rules. |
| High | Race feedback evaluated qualifying conditions. Following one cooling recommendation made race 3606 slower by 1.277 s. | The radio tests proposed changes against the same race, grid, weather, mode and attack. After retirement the driver focuses on finishing. |
| High | A standings lookup failure after a successful write could report the whole run as failed. | The saved result and authoritative runs left survive a board outage. Standings have a retry action. |
| High | A clean checkout lacked ignored Three.js files. Without accelerated graphics, the map replay lost timing and controls. | Local routes serve the installed dependency. The 3D view and circuit map share timing, gaps, sectors, pause, resume and skip. A WebGL loss continues on the map. |
| Medium | Identical plans used another limited attempt. Switching races could overwrite a tuned car. | Repeat warnings account for the starting grid. Daily drafts stay separate. The run log compares setups and lets players load or undo a plan without using an attempt. |
| Medium | A first run offered little guidance. Short phones hid the radio. Incorrect lap totals were easy to submit. | Briefings give an objective and a benchmark. Radio calls lead to relevant decisions. Stint edits transfer laps and enforce the dry-tyre rule before submission. |
| Medium | Navigating ten races took many taps. Closed results were hard to interpret against today's track. | The race picker shows conditions and device results. Yesterday's standings identify their circuit and reveal the full setup for each team. |
| Medium | Season calculations transferred practice results and lap telemetry. Historical single-race days could include an open race. | Standings fetch compact scores. Calendar queries isolate closed days and handle future race-ID overlap. |

## Follow-up implementation

- Race Command runs a separate, unscored race against nine AI teams. Pit calls and engine modes change the simulation. Weather, safety cars and heavy tyre wear pause the race for a decision. The circuit view interpolates between lap results. In one trial on race 361, staying out finished P10 and fitting wets before lap 8 finished P5.
- The engine failure preview and scored race use one calculation. Comparing 300 scored simulations before and after extracting that calculation found no differences.
- Hot Lap telemetry compares AI sector deltas, braking, acceleration and speed by distance. Time-synced markers show the gap along the shared racing line. The physics model does not simulate rival-specific lateral lines.
- The Team tab adds career rewards, rival targets, contracts, development, milestones and circuit records. These persist in the browser and leave competitive budgets and scoring unchanged. Season standings show yesterday’s points and the gap to the next team.
- Two open tabs could overwrite each other’s run history. Accepted runs now merge by circuit, event and attempt number. A browser test also verifies that a second tab picks up the first tab’s upgrade and both rewards survive reload.

## Verification

- The original audit passed 40 Node tests. The expanded suite covers 56 tests. The HTTP smoke test exercised two temporary teams, leagues, board visibility and the run limit.
- Both Chromium playtests passed using hardware WebGL and the SVG map. Each exercised all four modes, restoring a setup, duplicate warnings, race changes, rotation, board retry, a damaged local draft and reload.
- In an independent phone-size playtest at Altamira Ring, following the radio and moving rear wing from 6 to 4 improved the lap by 0.505 s. Loading and undoing the previous setup consumed no run.
- Captures covered widths from 320 to 1366 pixels. The 3D and map replays both finished at the recorded 1:10.612. Checks also covered reduced motion, loss of WebGL during a paused replay, repeated playback and all five circuit layouts.
- The balance sweep and circuit diagnostics completed. The SQLite adapter and the Supabase function were exercised locally, the latter in a PostgreSQL-compatible PGlite database. In a two-team sample, the season query returned 718 bytes versus 18,377 with full replays. This measures payload size for that sample only.

## Remaining limits

Physical iPhone and Android performance, Safari, audio quality by ear and production traffic remain unverified. The game still stores team access in this browser. Clearing site data loses access. A real-device test should include a wet replay, rotation and backgrounding the browser.

For the hosted standings optimization, replace the function definition in `db/supabase.sql` on the existing database. The previous function remains compatible.
